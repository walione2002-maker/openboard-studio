import type { FastifyInstance } from 'fastify';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import {
  exportElementsToMarkdown,
  parseMermaidToElements,
  workspaceRoleAtLeast,
  type BoardElement,
} from '@openboard/shared';
import type { AppConfig } from './config.js';
import type { DbClient } from './db.js';
import { randomId, randomToken, sha256Hex } from './crypto.js';
import { getRequestUser } from './auth.js';
import { getWorkspaceRole } from './rbac-service.js';
import type { BoardRoomManager } from './yjs-rooms.js';

interface McpTokenRow {
  id: string;
  workspace_id: string;
  user_id: string;
  name: string;
  token_prefix: string;
  scopes: string;
  last_used_at: number | null;
  created_at: number;
}

export function registerMcpRoutes(
  app: FastifyInstance,
  db: DbClient,
  config: AppConfig,
  roomManager: BoardRoomManager,
): void {
  // Token Management UI Endpoints
  app.get('/api/workspaces/:workspaceId/mcp/tokens', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!workspaceRoleAtLeast(role, 'member')) return reply.code(403).send({ error: 'Workspace member required' });

    const tokens = await db.query<McpTokenRow>(
      `SELECT id, workspace_id, user_id, name, token_prefix, scopes, last_used_at, created_at
       FROM mcp_tokens WHERE workspace_id = $1 ORDER BY created_at DESC`,
      [workspaceId],
    );
    return {
      tokens: tokens.map((t) => ({
        id: t.id,
        name: t.name,
        tokenPrefix: t.token_prefix,
        scopes: t.scopes.split(','),
        lastUsedAt: t.last_used_at ? Number(t.last_used_at) : null,
        createdAt: Number(t.created_at),
      })),
      dailyLimit: config.mcpRateLimitPerDay === 0 ? 'Unlimited' : config.mcpRateLimitPerDay,
      endpoint: `${config.appOrigin}/mcp`,
    };
  });

  app.post('/api/workspaces/:workspaceId/mcp/tokens', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!workspaceRoleAtLeast(role, 'member')) return reply.code(403).send({ error: 'Workspace member required' });

    const body = z
      .object({
        name: z.string().min(1).max(80),
        scopes: z.array(z.enum(['read', 'write'])).default(['read', 'write']),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Token name required' });

    const rawToken = randomToken('mb_mcp');
    const id = randomId('mcpt');
    const now = Date.now();
    const prefix = rawToken.slice(0, 15);
    await db.run(
      `INSERT INTO mcp_tokens (id, workspace_id, user_id, name, token_hash, token_prefix, scopes, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, workspaceId, user.id, body.data.name.trim(), sha256Hex(rawToken), prefix, body.data.scopes.join(','), now],
    );
    return { id, token: rawToken, tokenPrefix: prefix, name: body.data.name.trim() };
  });

  app.delete('/api/workspaces/:workspaceId/mcp/tokens/:tokenId', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId, tokenId } = req.params as { workspaceId: string; tokenId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!workspaceRoleAtLeast(role, 'member')) return reply.code(403).send({ error: 'Access denied' });

    await db.run(`DELETE FROM mcp_tokens WHERE id = $1 AND workspace_id = $2`, [tokenId, workspaceId]);
    return { ok: true };
  });

  app.get('/api/workspaces/:workspaceId/mcp/logs', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!role) return reply.code(403).send({ error: 'Access denied' });

    const logs = await db.query<{
      id: string;
      tool_name: string;
      board_id: string | null;
      status: string;
      duration_ms: number;
      detail: string | null;
      created_at: number;
    }>(
      `SELECT id, tool_name, board_id, status, duration_ms, detail, created_at
       FROM mcp_audit_logs WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [workspaceId],
    );
    return {
      logs: logs.map((l) => ({
        id: l.id,
        toolName: l.tool_name,
        boardId: l.board_id,
        status: l.status,
        durationMs: l.duration_ms,
        detail: l.detail,
        createdAt: Number(l.created_at),
      })),
    };
  });

  // Streamable HTTP MCP Endpoint for Claude, ChatGPT, Antigravity, Cursor
  app.all('/mcp', async (req, reply) => {
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const queryToken = (req.query as { token?: string })?.token;
    const rawToken = bearer || queryToken;
    if (!rawToken) {
      return reply.code(401).send({ error: 'Missing MCP Bearer token' });
    }

    const tokenRow = await db.get<McpTokenRow>(
      `SELECT * FROM mcp_tokens WHERE token_hash = $1`,
      [sha256Hex(rawToken)],
    );
    if (!tokenRow) {
      return reply.code(401).send({ error: 'Invalid MCP token' });
    }

    const scopes = new Set(tokenRow.scopes.split(','));
    if (config.mcpRateLimitPerDay > 0) {
      const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
      const countRow = await db.get<{ cnt: number }>(
        `SELECT COUNT(*) as cnt FROM mcp_audit_logs WHERE workspace_id = $1 AND created_at > $2`,
        [tokenRow.workspace_id, dayAgo],
      );
      if (Number(countRow?.cnt ?? 0) >= config.mcpRateLimitPerDay) {
        return reply.code(429).send({ error: 'Configured daily MCP rate limit reached' });
      }
    }

    await db.run(`UPDATE mcp_tokens SET last_used_at = $1 WHERE id = $2`, [Date.now(), tokenRow.id]);

    const mcp = new McpServer({
      name: 'openboard-studio',
      version: '1.0.0',
    });

    async function audit<T>(toolName: string, boardId: string | null, fn: () => Promise<T>): Promise<T> {
      const started = Date.now();
      try {
        const res = await fn();
        await db.run(
          `INSERT INTO mcp_audit_logs (id, workspace_id, token_id, tool_name, board_id, status, duration_ms, created_at)
           VALUES ($1, $2, $3, $4, $5, 'ok', $6, $7)`,
          [randomId('mlog'), tokenRow!.workspace_id, tokenRow!.id, toolName, boardId, Date.now() - started, Date.now()],
        );
        return res;
      } catch (err) {
        await db.run(
          `INSERT INTO mcp_audit_logs (id, workspace_id, token_id, tool_name, board_id, status, duration_ms, detail, created_at)
           VALUES ($1, $2, $3, $4, $5, 'error', $6, $7, $8)`,
          [
            randomId('mlog'),
            tokenRow!.workspace_id,
            tokenRow!.id,
            toolName,
            boardId,
            Date.now() - started,
            (err as Error).message,
            Date.now(),
          ],
        );
        throw err;
      }
    }

    async function assertWorkspaceBoard(boardId: string, needWrite = false): Promise<void> {
      if (needWrite && !scopes.has('write')) {
        throw new Error('Token lacks write scope');
      }
      const board = await db.get<{ id: string }>(`SELECT id FROM boards WHERE id = $1 AND workspace_id = $2`, [
        boardId,
        tokenRow!.workspace_id,
      ]);
      if (!board) throw new Error(`Board ${boardId} not found in token workspace`);
    }

    mcp.tool('list_boards', 'List all boards in this OpenBoard Studio workspace', {}, async () =>
      audit('list_boards', null, async () => {
        const boards = await db.query<{ id: string; title: string; visibility: string; updated_at: number }>(
          `SELECT id, title, visibility, updated_at FROM boards WHERE workspace_id = $1 ORDER BY updated_at DESC`,
          [tokenRow.workspace_id],
        );
        return { content: [{ type: 'text', text: JSON.stringify(boards, null, 2) }] };
      }),
    );

    mcp.tool(
      'get_board_overview',
      'Inspect a board summary, element counts, and Markdown digest',
      { boardId: z.string() },
      async ({ boardId }) =>
        audit('get_board_overview', boardId, async () => {
          await assertWorkspaceBoard(boardId);
          const board = await db.get<{ title: string }>(`SELECT title FROM boards WHERE id = $1`, [boardId]);
          const { elements } = await roomManager.getBoardSnapshotData(boardId);
          const counts: Record<string, number> = {};
          for (const el of elements) {
            counts[el.type] = (counts[el.type] ?? 0) + 1;
          }
          const markdown = exportElementsToMarkdown(board?.title || 'Board', elements);
          return {
            content: [{ type: 'text', text: JSON.stringify({ boardId, title: board?.title, counts, markdown }, null, 2) }],
          };
        }),
    );

    mcp.tool(
      'query_board_elements',
      'Return structured JSON elements from a board, optionally filtered by type',
      { boardId: z.string(), type: z.string().optional() },
      async ({ boardId, type }) =>
        audit('query_board_elements', boardId, async () => {
          await assertWorkspaceBoard(boardId);
          const { elements } = await roomManager.getBoardSnapshotData(boardId);
          const filtered = type ? elements.filter((e) => e.type === type) : elements;
          return { content: [{ type: 'text', text: JSON.stringify(filtered, null, 2) }] };
        }),
    );

    mcp.tool(
      'create_sticky_notes',
      'Add sticky notes to a live board in real time',
      {
        boardId: z.string(),
        notes: z.array(
          z.object({
            text: z.string(),
            color: z.string().optional(),
            x: z.number().optional(),
            y: z.number().optional(),
            tags: z.array(z.string()).optional(),
          }),
        ),
      },
      async ({ boardId, notes }) =>
        audit('create_sticky_notes', boardId, async () => {
          await assertWorkspaceBoard(boardId, true);
          const now = Date.now();
          const createdIds: string[] = [];
          await roomManager.mutateBoard(boardId, (liveMap) => {
            notes.forEach((n, idx) => {
              const id = randomId('stk');
              createdIds.push(id);
              const el: BoardElement = {
                id,
                type: 'sticky',
                x: n.x ?? 120 + (idx % 4) * 220,
                y: n.y ?? 120 + Math.floor(idx / 4) * 200,
                width: 200,
                height: 170,
                rotation: 0,
                zIndex: 3,
                locked: false,
                text: n.text,
                color: n.color || '#FEF08A',
                textColor: '#1E293B',
                fontSize: 15,
                tags: n.tags ?? ['mcp'],
                reactions: {},
                dotVotes: [],
                createdBy: tokenRow.user_id,
                createdByName: 'MCP AI',
                createdAt: now,
                updatedAt: now,
              };
              liveMap.set(id, el);
            });
          });
          return { content: [{ type: 'text', text: JSON.stringify({ createdIds }) }] };
        }),
    );

    mcp.tool(
      'create_diagram',
      'Create an editable diagram or mind map on the board from Mermaid syntax',
      {
        boardId: z.string(),
        mermaid: z.string(),
        originX: z.number().default(160),
        originY: z.number().default(160),
      },
      async ({ boardId, mermaid, originX, originY }) =>
        audit('create_diagram', boardId, async () => {
          await assertWorkspaceBoard(boardId, true);
          const els = parseMermaidToElements(mermaid, { x: originX, y: originY }, {
            id: tokenRow.user_id,
            name: 'MCP AI',
          });
          await roomManager.mutateBoard(boardId, (liveMap) => {
            for (const el of els) liveMap.set(el.id, el);
          });
          return { content: [{ type: 'text', text: JSON.stringify({ createdCount: els.length }) }] };
        }),
    );

    mcp.tool(
      'create_data_table',
      'Create a live structured Data Table on the board',
      {
        boardId: z.string(),
        title: z.string(),
        columns: z.array(z.string()).min(1),
        rows: z.array(z.array(z.string())),
        x: z.number().default(140),
        y: z.number().default(140),
      },
      async ({ boardId, title, columns, rows, x, y }) =>
        audit('create_data_table', boardId, async () => {
          await assertWorkspaceBoard(boardId, true);
          const now = Date.now();
          const cols = columns.map((name, idx) => ({
            id: `col_${idx}`,
            name,
            kind: 'text' as const,
            width: 150,
          }));
          const tblId = randomId('tbl');
          const tableEl: BoardElement = {
            id: tblId,
            type: 'data_table',
            x,
            y,
            width: Math.max(480, cols.length * 160),
            height: Math.max(220, 110 + rows.length * 42),
            rotation: 0,
            zIndex: 3,
            locked: false,
            title,
            columns: cols,
            rows: rows.map((vals) => {
              const cells: Record<string, string> = {};
              cols.forEach((c, i) => {
                cells[c.id] = vals[i] ?? '';
              });
              return { id: randomId('row'), cells };
            }),
            createdBy: tokenRow.user_id,
            createdByName: 'MCP AI',
            createdAt: now,
            updatedAt: now,
          };
          await roomManager.mutateBoard(boardId, (liveMap) => {
            liveMap.set(tblId, tableEl);
          });
          return { content: [{ type: 'text', text: JSON.stringify({ tableId: tblId }) }] };
        }),
    );

    mcp.tool(
      'create_study_flashcard_deck',
      'Add an interactive spaced-repetition Flashcard Deck to a study board',
      {
        boardId: z.string(),
        title: z.string(),
        cards: z.array(z.object({ front: z.string(), back: z.string() })).min(1),
        x: z.number().default(140),
        y: z.number().default(140),
      },
      async ({ boardId, title, cards, x, y }) =>
        audit('create_study_flashcard_deck', boardId, async () => {
          await assertWorkspaceBoard(boardId, true);
          const now = Date.now();
          const deckId = randomId('deck');
          const el: BoardElement = {
            id: deckId,
            type: 'flashcard_deck',
            x,
            y,
            width: 440,
            height: 290,
            rotation: 0,
            zIndex: 3,
            locked: false,
            title,
            cards: cards.map((c) => ({ id: randomId('fc'), front: c.front, back: c.back, tags: ['mcp'] })),
            studyProgress: {},
            createdBy: tokenRow.user_id,
            createdByName: 'MCP AI',
            createdAt: now,
            updatedAt: now,
          };
          await roomManager.mutateBoard(boardId, (liveMap) => {
            liveMap.set(deckId, el);
          });
          return { content: [{ type: 'text', text: JSON.stringify({ deckId }) }] };
        }),
    );

    mcp.tool(
      'export_board_markdown',
      'Export the full board contents as clean Markdown for study guides or docs',
      { boardId: z.string() },
      async ({ boardId }) =>
        audit('export_board_markdown', boardId, async () => {
          await assertWorkspaceBoard(boardId);
          const board = await db.get<{ title: string }>(`SELECT title FROM boards WHERE id = $1`, [boardId]);
          const { elements } = await roomManager.getBoardSnapshotData(boardId);
          return { content: [{ type: 'text', text: exportElementsToMarkdown(board?.title || 'Board', elements) }] };
        }),
    );

    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    reply.hijack();
    await mcp.connect(transport);
    await transport.handleRequest(req.raw, reply.raw, req.body);
  });
}
