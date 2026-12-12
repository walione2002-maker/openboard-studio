import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import type { WebSocket } from 'ws';
import {
  BoardElementSchema,
  BoardSessionMetaSchema,
  boardRoleAtLeast,
  type BoardElement,
  type BoardRole,
  type BoardSessionMeta,
} from '@openboard/shared';
import type { DbClient } from './db.js';
import { randomId } from './crypto.js';

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;

interface ConnInfo {
  ws: WebSocket;
  userId: string;
  role: BoardRole;
  controlledClientIds: Set<number>;
}

interface BoardRoom {
  boardId: string;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  conns: Map<WebSocket, ConnInfo>;
  saveTimer: NodeJS.Timeout | null;
  dirty: boolean;
  lastSavedAt: number;
  lastAutoSnapshotAt: number;
}

export class BoardRoomManager {
  private rooms = new Map<string, BoardRoom>();
  private loading = new Map<string, Promise<BoardRoom>>();

  constructor(private readonly db: DbClient) {}

  async getOrLoadRoom(boardId: string): Promise<BoardRoom> {
    const existing = this.rooms.get(boardId);
    if (existing) {
      if (process.env.VERCEL) {
        await this.pullNewerSnapshotIfAny(existing);
      }
      return existing;
    }

    const inflight = this.loading.get(boardId);
    if (inflight) return inflight;

    const promise = this.loadRoom(boardId).finally(() => {
      this.loading.delete(boardId);
    });
    this.loading.set(boardId, promise);
    return promise;
  }

  private async pullNewerSnapshotIfAny(room: BoardRoom): Promise<void> {
    const latest = await this.db.get<{ yjs_state: Uint8Array | Buffer; created_at: number }>(
      `SELECT yjs_state, created_at FROM board_snapshots WHERE board_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [room.boardId],
    );
    if (latest?.yjs_state && Number(latest.created_at) > room.lastSavedAt) {
      const bytes = latest.yjs_state instanceof Uint8Array ? latest.yjs_state : new Uint8Array(latest.yjs_state);
      if (bytes.byteLength > 0) {
        Y.applyUpdate(room.doc, bytes, 'db-load');
        room.lastSavedAt = Number(latest.created_at);
      }
    }
  }

  private async loadRoom(boardId: string): Promise<BoardRoom> {
    const doc = new Y.Doc();
    const awareness = new awarenessProtocol.Awareness(doc);

    const latest = await this.db.get<{ yjs_state: Uint8Array | Buffer; created_at: number }>(
      `SELECT yjs_state, created_at FROM board_snapshots WHERE board_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [boardId],
    );
    if (latest?.yjs_state) {
      const bytes = latest.yjs_state instanceof Uint8Array ? latest.yjs_state : new Uint8Array(latest.yjs_state);
      if (bytes.byteLength > 0) {
        Y.applyUpdate(doc, bytes, 'db-load');
      }
    }

    // Ensure root shared maps exist
    const metaMap = doc.getMap('meta');
    if (!metaMap.has('session')) {
      metaMap.set('session', BoardSessionMetaSchema.parse({}));
    }
    doc.getMap('elements');

    const room: BoardRoom = {
      boardId,
      doc,
      awareness,
      conns: new Map(),
      saveTimer: null,
      dirty: false,
      lastSavedAt: Date.now(),
      lastAutoSnapshotAt: Number(latest?.created_at ?? 0),
    };

    doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== 'db-load') {
        room.dirty = true;
        this.scheduleSave(room);
      }

      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      const payload = encoding.toUint8Array(encoder);

      for (const conn of room.conns.values()) {
        if (conn.ws !== origin && conn.ws.readyState === 1) {
          conn.ws.send(payload);
        }
      }
    });

    awareness.on(
      'update',
      (
        { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown,
      ) => {
        const changedClients = added.concat(updated, removed);
        if (origin && room.conns.has(origin as WebSocket)) {
          const conn = room.conns.get(origin as WebSocket)!;
          for (const id of added) conn.controlledClientIds.add(id);
          for (const id of removed) conn.controlledClientIds.delete(id);
        }
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MSG_AWARENESS);
        encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(awareness, changedClients));
        const payload = encoding.toUint8Array(encoder);
        for (const conn of room.conns.values()) {
          if (conn.ws !== origin && conn.ws.readyState === 1) {
            conn.ws.send(payload);
          }
        }
      },
    );

    this.rooms.set(boardId, room);
    return room;
  }

  async attachClient(boardId: string, ws: WebSocket, userId: string, role: BoardRole): Promise<void> {
    const room = await this.getOrLoadRoom(boardId);
    const conn: ConnInfo = {
      ws,
      userId,
      role,
      controlledClientIds: new Set(),
    };
    room.conns.set(ws, conn);

    // Send SyncStep1
    const syncEncoder = encoding.createEncoder();
    encoding.writeVarUint(syncEncoder, MSG_SYNC);
    syncProtocol.writeSyncStep1(syncEncoder, room.doc);
    ws.send(encoding.toUint8Array(syncEncoder));

    // Send initial awareness states
    const awarenessStates = room.awareness.getStates();
    if (awarenessStates.size > 0) {
      const awEncoder = encoding.createEncoder();
      encoding.writeVarUint(awEncoder, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        awEncoder,
        awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(awarenessStates.keys())),
      );
      ws.send(encoding.toUint8Array(awEncoder));
    }

    ws.on('message', (data: Buffer | ArrayBuffer | Buffer[]) => {
      try {
        const buf = Array.isArray(data)
          ? Buffer.concat(data)
          : data instanceof ArrayBuffer
            ? new Uint8Array(data)
            : new Uint8Array(data);
        const decoder = decoding.createDecoder(buf);
        const msgType = decoding.readVarUint(decoder);

        if (msgType === MSG_SYNC) {
          const syncType = decoding.peekVarUint(decoder);
          // Only editors/admins may push document mutations (SyncStep2 = 1, Update = 2)
          if (syncType !== 0 && !boardRoleAtLeast(conn.role, 'editor')) {
            return;
          }
          const replyEncoder = encoding.createEncoder();
          encoding.writeVarUint(replyEncoder, MSG_SYNC);
          syncProtocol.readSyncMessage(decoder, replyEncoder, room.doc, ws);
          if (encoding.length(replyEncoder) > 1) {
            ws.send(encoding.toUint8Array(replyEncoder));
          }
        } else if (msgType === MSG_AWARENESS) {
          const update = decoding.readVarUint8Array(decoder);
          awarenessProtocol.applyAwarenessUpdate(room.awareness, update, ws);
        }
      } catch {
        // Ignore malformed binary packets cleanly
      }
    });

    ws.on('close', () => {
      const info = room.conns.get(ws);
      room.conns.delete(ws);
      if (info && info.controlledClientIds.size > 0) {
        awarenessProtocol.removeAwarenessStates(
          room.awareness,
          Array.from(info.controlledClientIds),
          null,
        );
      }
      if (room.conns.size === 0 && room.dirty) {
        void this.flushRoom(boardId);
      }
    });
  }

  private scheduleSave(room: BoardRoom): void {
    if (room.saveTimer) return;
    room.saveTimer = setTimeout(() => {
      room.saveTimer = null;
      void this.flushRoom(room.boardId);
    }, 2500);
  }

  async flushRoom(boardId: string, options?: { label?: string; isAuto?: boolean; createdBy?: string }): Promise<string | null> {
    const room = this.rooms.get(boardId);
    if (!room) return null;
    if (!room.dirty && options?.isAuto !== false) return null;

    const state = Y.encodeStateAsUpdate(room.doc);
    const now = Date.now();
    const isAuto = options?.isAuto ?? true;
    const label = options?.label ?? 'Auto checkpoint';

    // Replace latest auto snapshot if within 5 minutes to avoid DB bloat, else insert new checkpoint
    const snapshotId = randomId('snap');
    if (isAuto && now - room.lastAutoSnapshotAt < 5 * 60 * 1000) {
      const recentAuto = await this.db.get<{ id: string }>(
        `SELECT id FROM board_snapshots WHERE board_id = $1 AND is_auto = $2 ORDER BY created_at DESC LIMIT 1`,
        [boardId, this.db.driver === 'postgres' ? true : 1],
      );
      if (recentAuto) {
        await this.db.run(
          `UPDATE board_snapshots SET yjs_state = $1, created_at = $2 WHERE id = $3`,
          [Buffer.from(state), now, recentAuto.id],
        );
        await this.db.run(`UPDATE boards SET updated_at = $1 WHERE id = $2`, [now, boardId]);
        room.dirty = false;
        room.lastSavedAt = now;
        return recentAuto.id;
      }
    }

    await this.db.run(
      `INSERT INTO board_snapshots (id, board_id, yjs_state, label, is_auto, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        snapshotId,
        boardId,
        Buffer.from(state),
        label,
        this.db.driver === 'postgres' ? isAuto : isAuto ? 1 : 0,
        options?.createdBy ?? null,
        now,
      ],
    );
    await this.db.run(`UPDATE boards SET updated_at = $1 WHERE id = $2`, [now, boardId]);

    if (isAuto) {
      room.lastAutoSnapshotAt = now;
      // Keep max 20 auto snapshots per board
      const autos = await this.db.query<{ id: string }>(
        `SELECT id FROM board_snapshots WHERE board_id = $1 AND is_auto = $2 ORDER BY created_at DESC`,
        [boardId, this.db.driver === 'postgres' ? true : 1],
      );
      for (const stale of autos.slice(20)) {
        await this.db.run(`DELETE FROM board_snapshots WHERE id = $1`, [stale.id]);
      }
    }

    room.dirty = false;
    room.lastSavedAt = now;
    return snapshotId;
  }

  async mutateBoard<T>(
    boardId: string,
    fn: (elements: Y.Map<unknown>, meta: Y.Map<unknown>, doc: Y.Doc) => T,
  ): Promise<T> {
    const room = await this.getOrLoadRoom(boardId);
    const elements = room.doc.getMap('elements');
    const meta = room.doc.getMap('meta');
    let result!: T;
    room.doc.transact(() => {
      result = fn(elements, meta, room.doc);
    }, 'server');
    room.dirty = true;
    await this.flushRoom(boardId);
    return result;
  }

  async getBoardSnapshotData(boardId: string): Promise<{ elements: BoardElement[]; meta: BoardSessionMeta }> {
    const room = await this.getOrLoadRoom(boardId);
    const elementsMap = room.doc.getMap('elements');
    const metaMap = room.doc.getMap('meta');
    const elements: BoardElement[] = [];
    elementsMap.forEach((raw) => {
      const parsed = BoardElementSchema.safeParse(raw);
      if (parsed.success) elements.push(parsed.data);
    });
    const metaParsed = BoardSessionMetaSchema.safeParse(metaMap.get('session') ?? {});
    return {
      elements,
      meta: metaParsed.success ? metaParsed.data : BoardSessionMetaSchema.parse({}),
    };
  }

  async seedElements(boardId: string, initialElements: BoardElement[], createdBy?: string): Promise<void> {
    await this.mutateBoard(boardId, (elements) => {
      for (const el of initialElements) {
        elements.set(el.id, el);
      }
    });
    await this.flushRoom(boardId, { label: 'Initial template', isAuto: false, createdBy });
  }

  async restoreFromBytes(boardId: string, yjsState: Uint8Array, restoredBy: string): Promise<void> {
    const tempDoc = new Y.Doc();
    Y.applyUpdate(tempDoc, yjsState);
    const oldElements = tempDoc.getMap('elements');
    const oldMeta = tempDoc.getMap('meta');

    await this.mutateBoard(boardId, (liveElements, liveMeta) => {
      const existingKeys = Array.from(liveElements.keys());
      for (const key of existingKeys) {
        if (!oldElements.has(key)) {
          liveElements.delete(key);
        }
      }
      oldElements.forEach((val, key) => {
        liveElements.set(key, val);
      });
      if (oldMeta.has('session')) {
        liveMeta.set('session', oldMeta.get('session'));
      }
    });

    await this.flushRoom(boardId, { label: 'Restored checkpoint', isAuto: false, createdBy: restoredBy });
  }

  async closeAll(): Promise<void> {
    for (const [boardId, room] of this.rooms.entries()) {
      if (room.saveTimer) clearTimeout(room.saveTimer);
      if (room.dirty) {
        await this.flushRoom(boardId);
      }
      for (const conn of room.conns.keys()) {
        conn.close();
      }
      room.doc.destroy();
    }
    this.rooms.clear();
  }
}
