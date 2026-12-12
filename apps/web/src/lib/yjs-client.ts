import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { IndexeddbPersistence } from 'y-indexeddb';
import type { BoardElement, BoardSessionMeta, UserProfile } from '@openboard/shared';

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;

export interface RemotePresence {
  clientId: number;
  userId: string;
  name: string;
  color: string;
  cursor?: { x: number; y: number } | null;
  chat?: string | null;
  selectedIds?: string[];
  viewport?: { x: number; y: number; zoom: number } | null;
}

export class YjsBoardProvider {
  public readonly doc: Y.Doc;
  public readonly elementsMap: Y.Map<BoardElement>;
  public readonly metaMap: Y.Map<unknown>;
  public readonly awareness: awarenessProtocol.Awareness;
  public readonly undoManager: Y.UndoManager;
  private idb: IndexeddbPersistence;
  private ws: WebSocket | null = null;
  private destroyed = false;
  private reconnectTimer: number | null = null;
  private backoffMs = 400;
  private statusListeners = new Set<(status: 'connecting' | 'connected' | 'offline') => void>();
  public status: 'connecting' | 'connected' | 'offline' = 'connecting';

  constructor(
    public readonly boardId: string,
    private readonly shareToken: string | null,
    private readonly user: UserProfile,
    private readonly canEdit: boolean,
  ) {
    this.doc = new Y.Doc();
    this.elementsMap = this.doc.getMap<BoardElement>('elements');
    this.metaMap = this.doc.getMap<unknown>('meta');
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    this.undoManager = new Y.UndoManager([this.elementsMap], {
      trackedOrigins: new Set(['local-ui']),
      captureTimeout: 450,
    });

    this.idb = new IndexeddbPersistence(`openboard:${boardId}`, this.doc);

    this.awareness.setLocalState({
      userId: user.id,
      name: user.name,
      color: user.avatarColor,
      cursor: null,
      chat: null,
      selectedIds: [],
      viewport: null,
    });

    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === 'remote' || origin === this.idb) return;
      if (!this.canEdit) return;
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, MSG_SYNC);
        syncProtocol.writeUpdate(enc, update);
        this.ws.send(encoding.toUint8Array(enc));
      }
    });

    this.awareness.on(
      'update',
      ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
        if (origin === 'remote') return;
        const changed = added.concat(updated, removed);
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          const enc = encoding.createEncoder();
          encoding.writeVarUint(enc, MSG_AWARENESS);
          encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed));
          this.ws.send(encoding.toUint8Array(enc));
        }
      },
    );

    this.connect();
  }

  public onStatus(cb: (status: 'connecting' | 'connected' | 'offline') => void): () => void {
    this.statusListeners.add(cb);
    cb(this.status);
    return () => this.statusListeners.delete(cb);
  }

  private setStatus(next: 'connecting' | 'connected' | 'offline'): void {
    this.status = next;
    for (const cb of this.statusListeners) cb(next);
  }

  private connect(): void {
    if (this.destroyed) return;
    this.setStatus('connecting');
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const qs = this.shareToken ? `?shareToken=${encodeURIComponent(this.shareToken)}` : '';
    const url = `${proto}//${window.location.host}/ws/boards/${this.boardId}${qs}`;

    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      this.backoffMs = 400;
      this.setStatus('connected');

      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeSyncStep1(enc, this.doc);
      ws.send(encoding.toUint8Array(enc));

      const awEnc = encoding.createEncoder();
      encoding.writeVarUint(awEnc, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        awEnc,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]),
      );
      ws.send(encoding.toUint8Array(awEnc));
    };

    ws.onmessage = (evt: MessageEvent<ArrayBuffer>) => {
      const decoder = decoding.createDecoder(new Uint8Array(evt.data));
      const msgType = decoding.readVarUint(decoder);
      if (msgType === MSG_SYNC) {
        const reply = encoding.createEncoder();
        encoding.writeVarUint(reply, MSG_SYNC);
        syncProtocol.readSyncMessage(decoder, reply, this.doc, 'remote');
        if (encoding.length(reply) > 1 && ws.readyState === WebSocket.OPEN) {
          ws.send(encoding.toUint8Array(reply));
        }
      } else if (msgType === MSG_AWARENESS) {
        const update = decoding.readVarUint8Array(decoder);
        awarenessProtocol.applyAwarenessUpdate(this.awareness, update, 'remote');
      }
    };

    ws.onclose = () => {
      this.ws = null;
      if (this.destroyed) return;
      this.setStatus('offline');
      const delay = this.backoffMs;
      this.backoffMs = Math.min(8000, this.backoffMs * 1.8);
      this.reconnectTimer = window.setTimeout(() => this.connect(), delay);
    };

    ws.onerror = () => {
      ws.close();
    };
  }

  public transactLocal(fn: () => void): void {
    if (!this.canEdit) return;
    this.doc.transact(fn, 'local-ui');
  }

  public upsertElement(el: BoardElement): void {
    this.transactLocal(() => {
      this.elementsMap.set(el.id, el);
    });
  }

  public upsertMany(els: BoardElement[]): void {
    this.transactLocal(() => {
      for (const el of els) {
        this.elementsMap.set(el.id, el);
      }
    });
  }

  public deleteElements(ids: string[]): void {
    this.transactLocal(() => {
      for (const id of ids) {
        this.elementsMap.delete(id);
      }
    });
  }

  public updateSessionMeta(updater: (prev: BoardSessionMeta) => BoardSessionMeta): void {
    this.transactLocal(() => {
      const curr = (this.metaMap.get('session') as BoardSessionMeta | undefined) ?? {
        timer: { durationSec: 1500, remainingSec: 1500, running: false, startedAt: null, mode: 'pomodoro_focus' },
        dotVoting: { active: false, maxVotesPerUser: 3, blind: true, title: 'Team Voting', startedBy: null },
        spotlightUserId: null,
        presenterFrameId: null,
      };
      this.metaMap.set('session', updater(curr));
    });
  }

  public setLocalPresence(patch: Partial<RemotePresence>): void {
    const prev = (this.awareness.getLocalState() ?? {}) as Record<string, unknown>;
    this.awareness.setLocalState({ ...prev, ...patch });
  }

  public getRemotePresences(): RemotePresence[] {
    const out: RemotePresence[] = [];
    this.awareness.getStates().forEach((state, clientId) => {
      if (clientId === this.doc.clientID) return;
      if (!state || typeof state !== 'object') return;
      const s = state as Partial<RemotePresence>;
      out.push({
        clientId,
        userId: s.userId || String(clientId),
        name: s.name || 'Collaborator',
        color: s.color || '#6366F1',
        cursor: s.cursor ?? null,
        chat: s.chat ?? null,
        selectedIds: s.selectedIds ?? [],
        viewport: s.viewport ?? null,
      });
    });
    return out;
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], 'local');
    this.ws?.close();
    void this.idb.destroy();
    this.doc.destroy();
  }
}
