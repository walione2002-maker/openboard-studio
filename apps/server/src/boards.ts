import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  BOARD_TEMPLATES,
  BoardSessionMetaSchema,
  boardRoleAtLeast,
  type BoardElement,
  type BoardRole,
  type BoardSummary,
} from '@openboard/shared';
import type { AppConfig } from './config.js';
import type { DbClient } from './db.js';
import { hashPassword, randomId, randomToken, signHmac, verifyPassword } from './crypto.js';
import { UNLOCKED_COOKIE, getRequestUser } from './auth.js';
import {
  getWorkspaceRole,
  parseUnlockedCookie,
  resolveBoardAccess,
  type BoardRow,
} from './rbac-service.js';
import type { BoardRoomManager } from './yjs-rooms.js';

function toBoardSummary(row: BoardRow, effectiveRole: BoardRole): BoardSummary {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    folderId: row.folder_id,
    title: row.title,
    ownerId: row.owner_id,
    visibility: row.visibility,
    defaultLinkRole: row.default_link_role,
    linkToken: row.link_token,
    hasPasscode: Boolean(row.link_passcode_hash),
    linkExpiresAt: row.link_expires_at ? Number(row.link_expires_at) : null,
    effectiveRole,
    updatedAt: Number(row.updated_at),
    createdAt: Number(row.created_at),
  };
}

export function registerBoardRoutes(
  app: FastifyInstance,
  db: DbClient,
  config: AppConfig,
  roomManager: BoardRoomManager,
): void {
  // List boards in workspace
  app.get('/api/workspaces/:workspaceId/boards', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const wsRole = await getWorkspaceRole(db, user.id, workspaceId);
    if (!wsRole) return reply.code(403).send({ error: 'Not a workspace member' });

    const { folderId, q } = req.query as { folderId?: string; q?: string };
    const rows = await db.query<BoardRow>(
      `SELECT * FROM boards WHERE workspace_id = $1 ORDER BY updated_at DESC`,
      [workspaceId],
    );

    const results: BoardSummary[] = [];
    for (const row of rows) {
      if (folderId && row.folder_id !== folderId) continue;
      if (q && !row.title.toLowerCase().includes(q.toLowerCase())) continue;
      const access = await resolveBoardAccess(db, { boardId: row.id, userId: user.id });
      if (access?.effectiveRole) {
        results.push(toBoardSummary(row, access.effectiveRole));
      }
    }
    return { boards: results };
  });

  // Create board (optionally seeded with template)
  app.post('/api/boards', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const body = z
      .object({
        workspaceId: z.string(),
        folderId: z.string().nullable().optional(),
        title: z.string().min(1).max(120),
        templateId: z.string().optional(),
        visibility: z.enum(['private', 'workspace', 'link']).default('workspace'),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid board payload' });

    const wsRole = await getWorkspaceRole(db, user.id, body.data.workspaceId);
    if (!wsRole || wsRole === 'guest') {
      return reply.code(403).send({ error: 'Workspace member role required to create boards' });
    }

    const now = Date.now();
    const boardId = randomId('brd');
    const linkToken = body.data.visibility === 'link' ? randomToken('shr') : null;

    await db.run(
      `INSERT INTO boards (id, workspace_id, folder_id, title, owner_id, visibility, default_link_role, link_token, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'editor', $7, $8, $9)`,
      [
        boardId,
        body.data.workspaceId,
        body.data.folderId ?? null,
        body.data.title.trim(),
        user.id,
        body.data.visibility,
        linkToken,
        now,
        now,
      ],
    );

    const template = BOARD_TEMPLATES.find((t) => t.id === body.data.templateId);
    if (template) {
      const elements = template.buildElements({ id: user.id, name: user.name });
      if (elements.length > 0) {
        await roomManager.seedElements(boardId, elements, user.id);
      }
    }

    const row = await db.get<BoardRow>(`SELECT * FROM boards WHERE id = $1`, [boardId]);
    return { board: toBoardSummary(row!, 'admin') };
  });

  // Resolve share link token (without needing to know boardId beforehand)
  app.get('/api/share/:token', async (req, reply) => {
    const { token } = req.params as { token: string };
    const row = await db.get<BoardRow>(`SELECT * FROM boards WHERE link_token = $1`, [token]);
    if (!row || row.visibility !== 'link') {
      return reply.code(404).send({ error: 'Share link not found or disabled' });
    }
    if (row.link_expires_at && Number(row.link_expires_at) < Date.now()) {
      return reply.code(410).send({ error: 'This share link has expired' });
    }
    const user = await getRequestUser(db, req);
    const unlocked = parseUnlockedCookie(req.cookies?.[UNLOCKED_COOKIE], config.sessionSecret);
    const access = await resolveBoardAccess(db, {
      boardId: row.id,
      userId: user?.id,
      shareToken: token,
      unlockedBoards: unlocked,
    });

    return {
      boardId: row.id,
      title: row.title,
      workspaceId: row.workspace_id,
      requiresPasscode: Boolean(access?.requiresPasscode),
      effectiveRole: access?.effectiveRole ?? null,
    };
  });

  // Get single board metadata + live snapshot fallback
  app.get('/api/boards/:boardId', async (req, reply) => {
    const { boardId } = req.params as { boardId: string };
    const { shareToken } = req.query as { shareToken?: string };
    const user = await getRequestUser(db, req);
    const unlocked = parseUnlockedCookie(req.cookies?.[UNLOCKED_COOKIE], config.sessionSecret);
    const access = await resolveBoardAccess(db, {
      boardId,
      userId: user?.id,
      shareToken: shareToken || null,
      unlockedBoards: unlocked,
    });

    if (!access) return reply.code(404).send({ error: 'Board not found' });
    if (access.requiresPasscode) {
      return reply.code(401).send({ error: 'Passcode required', requiresPasscode: true, boardTitle: access.board.title });
    }
    if (!access.effectiveRole) {
      return reply.code(403).send({ error: 'You do not have access to this board' });
    }

    const snapshot = await roomManager.getBoardSnapshotData(boardId);
    return {
      board: toBoardSummary(access.board, access.effectiveRole),
      snapshot,
    };
  });

  // Unlock passcode-protected share link
  app.post('/api/boards/:boardId/unlock', async (req, reply) => {
    const { boardId } = req.params as { boardId: string };
    const body = z.object({ passcode: z.string().min(1), shareToken: z.string().min(1) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Passcode and share token required' });

    const row = await db.get<BoardRow>(`SELECT * FROM boards WHERE id = $1`, [boardId]);
    if (!row || row.link_token !== body.data.shareToken || !row.link_passcode_hash) {
      return reply.code(404).send({ error: 'Board share link not found' });
    }
    if (!verifyPassword(body.data.passcode, row.link_passcode_hash)) {
      return reply.code(401).send({ error: 'Incorrect passcode' });
    }

    const unlocked = parseUnlockedCookie(req.cookies?.[UNLOCKED_COOKIE], config.sessionSecret);
    unlocked.add(boardId);
    const serialized = Array.from(unlocked)
      .map((id) => `${id}.${signHmac(`unlock:${id}`, config.sessionSecret)}`)
      .join(',');
    reply.setCookie(UNLOCKED_COOKIE, serialized, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60,
    });
    return { ok: true };
  });

  // Update board title / folder / visibility
  app.patch('/api/boards/:boardId', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { boardId } = req.params as { boardId: string };
    const access = await resolveBoardAccess(db, { boardId, userId: user.id });
    if (!access || !boardRoleAtLeast(access.effectiveRole, 'editor')) {
      return reply.code(403).send({ error: 'Editor access required' });
    }

    const body = z
      .object({
        title: z.string().min(1).max(120).optional(),
        folderId: z.string().nullable().optional(),
        visibility: z.enum(['private', 'workspace', 'link']).optional(),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid board update' });

    const nextTitle = body.data.title?.trim() ?? access.board.title;
    const nextFolder = body.data.folderId !== undefined ? body.data.folderId : access.board.folder_id;
    const nextVis = body.data.visibility ?? access.board.visibility;
    let nextToken = access.board.link_token;
    if (nextVis === 'link' && !nextToken) {
      nextToken = randomToken('shr');
    }

    await db.run(
      `UPDATE boards SET title = $1, folder_id = $2, visibility = $3, link_token = $4, updated_at = $5 WHERE id = $6`,
      [nextTitle, nextFolder, nextVis, nextToken, Date.now(), boardId],
    );
    const updated = await db.get<BoardRow>(`SELECT * FROM boards WHERE id = $1`, [boardId]);
    return { board: toBoardSummary(updated!, access.effectiveRole!) };
  });

  // Configure share link (role, passcode, expiry, rotate)
  app.post('/api/boards/:boardId/share-link', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { boardId } = req.params as { boardId: string };
    const access = await resolveBoardAccess(db, { boardId, userId: user.id });
    if (!access || !boardRoleAtLeast(access.effectiveRole, 'admin')) {
      return reply.code(403).send({ error: 'Board admin access required' });
    }

    const body = z
      .object({
        enabled: z.boolean().default(true),
        defaultLinkRole: z.enum(['viewer', 'commenter', 'editor']).default('editor'),
        passcode: z.string().nullable().optional(),
        expiresInHours: z.number().positive().nullable().optional(),
        rotateToken: z.boolean().default(false),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid share link config' });

    const visibility = body.data.enabled ? 'link' : 'workspace';
    const linkToken =
      body.data.enabled && (!access.board.link_token || body.data.rotateToken)
        ? randomToken('shr')
        : access.board.link_token || randomToken('shr');

    let passcodeHash = access.board.link_passcode_hash;
    if (body.data.passcode === null || body.data.passcode === '') {
      passcodeHash = null;
    } else if (typeof body.data.passcode === 'string') {
      passcodeHash = hashPassword(body.data.passcode);
    }

    const expiresAt =
      body.data.expiresInHours === null
        ? null
        : typeof body.data.expiresInHours === 'number'
          ? Date.now() + body.data.expiresInHours * 3600 * 1000
          : access.board.link_expires_at;

    await db.run(
      `UPDATE boards SET visibility = $1, default_link_role = $2, link_token = $3, link_passcode_hash = $4, link_expires_at = $5, updated_at = $6 WHERE id = $7`,
      [visibility, body.data.defaultLinkRole, linkToken, passcodeHash, expiresAt, Date.now(), boardId],
    );
    const updated = await db.get<BoardRow>(`SELECT * FROM boards WHERE id = $1`, [boardId]);
    return { board: toBoardSummary(updated!, access.effectiveRole!) };
  });

  // Board permissions (User & User Group assignments)
  app.get('/api/boards/:boardId/permissions', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { boardId } = req.params as { boardId: string };
    const access = await resolveBoardAccess(db, { boardId, userId: user.id });
    if (!access || !access.effectiveRole) return reply.code(403).send({ error: 'Access denied' });

    const perms = await db.query<{ subject_type: 'user' | 'group'; subject_id: string; role: BoardRole }>(
      `SELECT subject_type, subject_id, role FROM board_permissions WHERE board_id = $1`,
      [boardId],
    );
    return { permissions: perms };
  });

  app.put('/api/boards/:boardId/permissions', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { boardId } = req.params as { boardId: string };
    const access = await resolveBoardAccess(db, { boardId, userId: user.id });
    if (!access || !boardRoleAtLeast(access.effectiveRole, 'admin')) {
      return reply.code(403).send({ error: 'Admin access required' });
    }

    const body = z
      .object({
        subjectType: z.enum(['user', 'group']),
        subjectId: z.string(),
        role: z.enum(['viewer', 'commenter', 'editor', 'admin']).nullable(),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid permission payload' });

    if (body.data.role === null) {
      await db.run(
        `DELETE FROM board_permissions WHERE board_id = $1 AND subject_type = $2 AND subject_id = $3`,
        [boardId, body.data.subjectType, body.data.subjectId],
      );
    } else {
      await db.run(
        `INSERT INTO board_permissions (board_id, subject_type, subject_id, role)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (board_id, subject_type, subject_id) DO UPDATE SET role = EXCLUDED.role`,
        [boardId, body.data.subjectType, body.data.subjectId, body.data.role],
      );
    }
    return { ok: true };
  });

  app.post('/api/boards/:boardId/duplicate', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { boardId } = req.params as { boardId: string };
    const access = await resolveBoardAccess(db, { boardId, userId: user.id });
    if (!access || !access.effectiveRole) return reply.code(403).send({ error: 'Access denied' });

    const newId = randomId('brd');
    const now = Date.now();
    await db.run(
      `INSERT INTO boards (id, workspace_id, folder_id, title, owner_id, visibility, default_link_role, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'workspace', 'editor', $6, $7)`,
      [newId, access.board.workspace_id, access.board.folder_id, `${access.board.title} (Copy)`, user.id, now, now],
    );

    const { elements } = await roomManager.getBoardSnapshotData(boardId);
    if (elements.length > 0) {
      await roomManager.seedElements(newId, elements, user.id);
    }
    const row = await db.get<BoardRow>(`SELECT * FROM boards WHERE id = $1`, [newId]);
    return { board: toBoardSummary(row!, 'admin') };
  });

  app.delete('/api/boards/:boardId', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { boardId } = req.params as { boardId: string };
    const access = await resolveBoardAccess(db, { boardId, userId: user.id });
    if (!access || !boardRoleAtLeast(access.effectiveRole, 'admin')) {
      return reply.code(403).send({ error: 'Board admin access required' });
    }
    await db.run(`DELETE FROM boards WHERE id = $1`, [boardId]);
    return { ok: true };
  });

  // Version History Checkpoints & Restore
  app.get('/api/boards/:boardId/versions', async (req, reply) => {
    const user = await getRequestUser(db, req);
    const { boardId } = req.params as { boardId: string };
    const { shareToken } = req.query as { shareToken?: string };
    const unlocked = parseUnlockedCookie(req.cookies?.[UNLOCKED_COOKIE], config.sessionSecret);
    const access = await resolveBoardAccess(db, { boardId, userId: user?.id, shareToken, unlockedBoards: unlocked });
    if (!access || !access.effectiveRole) return reply.code(403).send({ error: 'Access denied' });

    const versions = await db.query<{
      id: string;
      label: string;
      is_auto: number | boolean;
      created_by: string | null;
      created_at: number;
    }>(
      `SELECT id, label, is_auto, created_by, created_at FROM board_snapshots WHERE board_id = $1 ORDER BY created_at DESC LIMIT 40`,
      [boardId],
    );
    return {
      versions: versions.map((v) => ({
        id: v.id,
        label: v.label,
        isAuto: Boolean(v.is_auto),
        createdBy: v.created_by,
        createdAt: Number(v.created_at),
      })),
    };
  });

  app.post('/api/boards/:boardId/versions', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { boardId } = req.params as { boardId: string };
    const access = await resolveBoardAccess(db, { boardId, userId: user.id });
    if (!access || !boardRoleAtLeast(access.effectiveRole, 'editor')) {
      return reply.code(403).send({ error: 'Editor access required' });
    }

    const body = z.object({ label: z.string().min(1).max(100) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Checkpoint label required' });

    await roomManager.getOrLoadRoom(boardId);
    const id = await roomManager.flushRoom(boardId, {
      label: body.data.label.trim(),
      isAuto: false,
      createdBy: user.id,
    });
    return { id, label: body.data.label.trim() };
  });

  app.post('/api/boards/:boardId/versions/:versionId/restore', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { boardId, versionId } = req.params as { boardId: string; versionId: string };
    const access = await resolveBoardAccess(db, { boardId, userId: user.id });
    if (!access || !boardRoleAtLeast(access.effectiveRole, 'editor')) {
      return reply.code(403).send({ error: 'Editor access required' });
    }

    const snap = await db.get<{ yjs_state: Uint8Array | Buffer }>(
      `SELECT yjs_state FROM board_snapshots WHERE id = $1 AND board_id = $2`,
      [versionId, boardId],
    );
    if (!snap) return reply.code(404).send({ error: 'Version checkpoint not found' });

    const bytes = snap.yjs_state instanceof Uint8Array ? snap.yjs_state : new Uint8Array(snap.yjs_state);
    await roomManager.restoreFromBytes(boardId, bytes, user.id);
    return { ok: true };
  });

  // Spatial Comments & Threads
  app.get('/api/boards/:boardId/comments', async (req, reply) => {
    const user = await getRequestUser(db, req);
    const { boardId } = req.params as { boardId: string };
    const { shareToken } = req.query as { shareToken?: string };
    const unlocked = parseUnlockedCookie(req.cookies?.[UNLOCKED_COOKIE], config.sessionSecret);
    const access = await resolveBoardAccess(db, { boardId, userId: user?.id, shareToken, unlockedBoards: unlocked });
    if (!access || !access.effectiveRole) return reply.code(403).send({ error: 'Access denied' });

    const rows = await db.query<{
      id: string;
      board_id: string;
      element_id: string | null;
      x: number;
      y: number;
      author_id: string;
      author_name: string;
      body: string;
      parent_id: string | null;
      resolved: number | boolean;
      created_at: number;
    }>(`SELECT * FROM comments WHERE board_id = $1 ORDER BY created_at ASC`, [boardId]);

    return {
      comments: rows.map((c) => ({
        id: c.id,
        boardId: c.board_id,
        elementId: c.element_id,
        x: c.x,
        y: c.y,
        authorId: c.author_id,
        authorName: c.author_name,
        body: c.body,
        parentId: c.parent_id,
        resolved: Boolean(c.resolved),
        createdAt: Number(c.created_at),
      })),
    };
  });

  app.post('/api/boards/:boardId/comments', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Sign in or join as guest to comment' });
    const { boardId } = req.params as { boardId: string };
    const { shareToken } = req.query as { shareToken?: string };
    const unlocked = parseUnlockedCookie(req.cookies?.[UNLOCKED_COOKIE], config.sessionSecret);
    const access = await resolveBoardAccess(db, { boardId, userId: user.id, shareToken, unlockedBoards: unlocked });
    if (!access || !boardRoleAtLeast(access.effectiveRole, 'commenter')) {
      return reply.code(403).send({ error: 'Commenter access required' });
    }

    const body = z
      .object({
        elementId: z.string().nullable().optional(),
        x: z.number(),
        y: z.number(),
        body: z.string().min(1).max(2000),
        parentId: z.string().nullable().optional(),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid comment' });

    const id = randomId('cmt');
    const now = Date.now();
    await db.run(
      `INSERT INTO comments (id, board_id, element_id, x, y, author_id, author_name, body, parent_id, resolved, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        id,
        boardId,
        body.data.elementId ?? null,
        body.data.x,
        body.data.y,
        user.id,
        user.name,
        body.data.body.trim(),
        body.data.parentId ?? null,
        db.driver === 'postgres' ? false : 0,
        now,
      ],
    );
    return {
      comment: {
        id,
        boardId,
        elementId: body.data.elementId ?? null,
        x: body.data.x,
        y: body.data.y,
        authorId: user.id,
        authorName: user.name,
        body: body.data.body.trim(),
        parentId: body.data.parentId ?? null,
        resolved: false,
        createdAt: now,
      },
    };
  });

  app.patch('/api/boards/:boardId/comments/:commentId', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { boardId, commentId } = req.params as { boardId: string; commentId: string };
    const { shareToken } = req.query as { shareToken?: string };
    const access = await resolveBoardAccess(db, { boardId, userId: user.id, shareToken });
    if (!access || !boardRoleAtLeast(access.effectiveRole, 'commenter')) {
      return reply.code(403).send({ error: 'Commenter access required' });
    }

    const body = z.object({ resolved: z.boolean() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid update' });
    await db.run(`UPDATE comments SET resolved = $1 WHERE id = $2 AND board_id = $3`, [
      db.driver === 'postgres' ? body.data.resolved : body.data.resolved ? 1 : 0,
      commentId,
      boardId,
    ]);
    return { ok: true };
  });

  // Assets (Images & Lecture PDF uploads)
  app.post('/api/boards/:boardId/assets', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { boardId } = req.params as { boardId: string };
    const { shareToken } = req.query as { shareToken?: string };
    const access = await resolveBoardAccess(db, { boardId, userId: user.id, shareToken });
    if (!access || !boardRoleAtLeast(access.effectiveRole, 'editor')) {
      return reply.code(403).send({ error: 'Editor access required' });
    }

    const file = await req.file();
    if (!file) return reply.code(400).send({ error: 'No file uploaded' });
    const buffer = await file.toBuffer();
    if (buffer.byteLength > config.maxUploadBytes) {
      return reply.code(413).send({ error: 'File exceeds upload size limit' });
    }

    const assetId = randomId('ast');
    const safeExt = path.extname(file.filename || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
    const diskName = `${assetId}${safeExt}`;
    const storeInDb = db.driver === 'postgres' || Boolean(process.env.VERCEL);

    if (!storeInDb) {
      const storagePath = path.join(config.uploadDir, diskName);
      fs.writeFileSync(storagePath, buffer);
    }

    await db.run(
      `INSERT INTO board_assets (id, board_id, filename, mime_type, size_bytes, storage_path, data_bytes, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        assetId,
        boardId,
        file.filename,
        file.mimetype,
        buffer.byteLength,
        storeInDb ? 'db' : diskName,
        storeInDb ? buffer : null,
        user.id,
        Date.now(),
      ],
    );

    return {
      assetId,
      url: `/api/assets/${assetId}${shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : ''}`,
      filename: file.filename,
      mimeType: file.mimetype,
      sizeBytes: buffer.byteLength,
    };
  });

  app.get('/api/assets/:assetId', async (req, reply) => {
    const { assetId } = req.params as { assetId: string };
    const { shareToken } = req.query as { shareToken?: string };
    const asset = await db.get<{
      id: string;
      board_id: string;
      filename: string;
      mime_type: string;
      storage_path: string;
      data_bytes: Uint8Array | Buffer | null;
    }>(`SELECT * FROM board_assets WHERE id = $1`, [assetId]);
    if (!asset) return reply.code(404).send({ error: 'Asset not found' });

    const user = await getRequestUser(db, req);
    const unlocked = parseUnlockedCookie(req.cookies?.[UNLOCKED_COOKIE], config.sessionSecret);
    const access = await resolveBoardAccess(db, {
      boardId: asset.board_id,
      userId: user?.id,
      shareToken,
      unlockedBoards: unlocked,
    });
    if (!access || !access.effectiveRole) return reply.code(403).send({ error: 'Access denied' });

    reply.header('Content-Type', asset.mime_type);
    reply.header('Cache-Control', 'private, max-age=86400');

    if (asset.data_bytes) {
      return reply.send(Buffer.from(asset.data_bytes));
    }

    const fullPath = path.join(config.uploadDir, path.basename(asset.storage_path));
    if (!fs.existsSync(fullPath)) return reply.code(404).send({ error: 'File missing on storage' });

    return reply.send(fs.createReadStream(fullPath));
  });

  // Live Activities API (so Commenters & Editors can vote in Polls / Quizzes / Dot Voting safely)
  app.post('/api/boards/:boardId/activities/poll-vote', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Session required' });
    const { boardId } = req.params as { boardId: string };
    const { shareToken } = req.query as { shareToken?: string };
    const unlocked = parseUnlockedCookie(req.cookies?.[UNLOCKED_COOKIE], config.sessionSecret);
    const access = await resolveBoardAccess(db, { boardId, userId: user.id, shareToken, unlockedBoards: unlocked });
    if (!access || !boardRoleAtLeast(access.effectiveRole, 'commenter')) {
      return reply.code(403).send({ error: 'Commenter or Editor access required to vote' });
    }

    const body = z.object({ elementId: z.string(), optionId: z.string() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid poll vote' });

    await roomManager.mutateBoard(boardId, (elements) => {
      const el = elements.get(body.data.elementId) as BoardElement | undefined;
      if (!el || el.type !== 'poll' || el.closed) return;
      const nextVotes: Record<string, string[]> = { ...el.votes };
      if (!el.allowMultiple) {
        for (const key of Object.keys(nextVotes)) {
          nextVotes[key] = (nextVotes[key] ?? []).filter((u) => u !== user.id);
        }
      }
      const curr = new Set(nextVotes[body.data.optionId] ?? []);
      if (curr.has(user.id)) {
        curr.delete(user.id);
      } else {
        curr.add(user.id);
      }
      nextVotes[body.data.optionId] = Array.from(curr);
      elements.set(el.id, { ...el, votes: nextVotes, updatedAt: Date.now() });
    });

    return { ok: true };
  });

  app.post('/api/boards/:boardId/activities/quiz-answer', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Session required' });
    const { boardId } = req.params as { boardId: string };
    const { shareToken } = req.query as { shareToken?: string };
    const unlocked = parseUnlockedCookie(req.cookies?.[UNLOCKED_COOKIE], config.sessionSecret);
    const access = await resolveBoardAccess(db, { boardId, userId: user.id, shareToken, unlockedBoards: unlocked });
    if (!access || !boardRoleAtLeast(access.effectiveRole, 'commenter')) {
      return reply.code(403).send({ error: 'Commenter or Editor access required' });
    }

    const body = z
      .object({
        elementId: z.string(),
        questionId: z.string(),
        optionIndex: z.number().int().min(0),
        timeMs: z.number().min(0).default(1000),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid quiz answer' });

    await roomManager.mutateBoard(boardId, (elements) => {
      const el = elements.get(body.data.elementId) as BoardElement | undefined;
      if (!el || el.type !== 'quiz') return;
      const question = el.questions.find((q) => q.id === body.data.questionId);
      if (!question) return;
      const prevUser = el.responses[user.id] ?? {};
      const nextResponses = {
        ...el.responses,
        [user.id]: {
          ...prevUser,
          [body.data.questionId]: {
            optionIndex: body.data.optionIndex,
            isCorrect: body.data.optionIndex === question.correctIndex,
            timeMs: body.data.timeMs,
          },
        },
      };
      elements.set(el.id, { ...el, responses: nextResponses, updatedAt: Date.now() });
    });

    return { ok: true };
  });

  app.post('/api/boards/:boardId/activities/dot-vote', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Session required' });
    const { boardId } = req.params as { boardId: string };
    const { shareToken } = req.query as { shareToken?: string };
    const unlocked = parseUnlockedCookie(req.cookies?.[UNLOCKED_COOKIE], config.sessionSecret);
    const access = await resolveBoardAccess(db, { boardId, userId: user.id, shareToken, unlockedBoards: unlocked });
    if (!access || !boardRoleAtLeast(access.effectiveRole, 'commenter')) {
      return reply.code(403).send({ error: 'Commenter or Editor access required' });
    }

    const body = z.object({ elementId: z.string() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'elementId required' });

    const errorMsg = await roomManager.mutateBoard(boardId, (elements, meta) => {
      const sessionMeta = BoardSessionMetaSchema.parse(meta.get('session') ?? {});
      const el = elements.get(body.data.elementId) as BoardElement | undefined;
      if (!el || el.type !== 'sticky') return 'Sticky note not found';

      const votes = [...el.dotVotes];
      const existingIdx = votes.indexOf(user.id);
      if (existingIdx >= 0) {
        votes.splice(existingIdx, 1);
      } else {
        // Count total user dot votes across board
        let usedVotes = 0;
        elements.forEach((raw) => {
          const item = raw as BoardElement;
          if (item.type === 'sticky') {
            for (const v of item.dotVotes) {
              if (v === user.id) usedVotes += 1;
            }
          }
        });
        if (usedVotes >= sessionMeta.dotVoting.maxVotesPerUser) {
          return `Max ${sessionMeta.dotVoting.maxVotesPerUser} votes reached`;
        }
        votes.push(user.id);
      }
      elements.set(el.id, { ...el, dotVotes: votes, updatedAt: Date.now() });
      return null;
    });

    if (errorMsg) return reply.code(400).send({ error: errorMsg });
    return { ok: true };
  });
}
