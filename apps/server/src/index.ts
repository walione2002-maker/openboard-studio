import type http from 'node:http';
import type { Duplex } from 'node:stream';
import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'node:querystring';
import Fastify from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';
import { WebSocketServer } from 'ws';
import { loadConfig, type AppConfig } from './config.js';
import { createDbClient, type DbClient } from './db.js';
import { SESSION_COOKIE, UNLOCKED_COOKIE, getUserBySessionToken, registerAuthRoutes } from './auth.js';
import { parseUnlockedCookie, resolveBoardAccess } from './rbac-service.js';
import { BoardRoomManager } from './yjs-rooms.js';
import { registerWorkspaceRoutes } from './workspaces.js';
import { registerBoardRoutes } from './boards.js';
import { registerAiRoutes } from './ai-service.js';
import { registerMcpRoutes } from './mcp-server.js';
import { registerIntegrationRoutes } from './integrations.js';

export interface AppRuntime {
  app: ReturnType<typeof Fastify>;
  db: DbClient;
  roomManager: BoardRoomManager;
  config: AppConfig;
  handleUpgrade: (request: http.IncomingMessage, socket: Duplex, head: Buffer) => Promise<void>;
}

function parseRawCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    out[key] = val;
  }
  return out;
}

export async function buildApp(overrides?: Partial<AppConfig>): Promise<AppRuntime> {
  const config = { ...loadConfig(), ...overrides };
  const db = await createDbClient(config);
  const roomManager = new BoardRoomManager(db);

  const app = Fastify({
    logger: config.nodeEnv !== 'test',
    bodyLimit: Math.max(config.maxUploadBytes, 10 * 1024 * 1024),
  });

  await app.register(fastifyCookie);
  await app.register(fastifyMultipart, {
    limits: { fileSize: config.maxUploadBytes },
  });

  app.get('/healthz', async () => ({
    ok: true,
    db: db.driver,
    persistent: db.driver === 'postgres' || !process.env.VERCEL,
    time: Date.now(),
  }));
  app.get('/readyz', async () => {
    await db.get('SELECT 1 AS ok');
    return { ready: true };
  });

  registerAuthRoutes(app, db, config);
  registerWorkspaceRoutes(app, db, config);
  registerBoardRoutes(app, db, config, roomManager);
  registerAiRoutes(app, db, config, roomManager);
  registerMcpRoutes(app, db, config, roomManager);
  registerIntegrationRoutes(app, db, config, roomManager);

  // Serve built frontend in standalone production (Vercel CDN serves apps/web/dist directly)
  const webDistDir = path.resolve(import.meta.dirname, '../../web/dist');
  if (!process.env.VERCEL && fs.existsSync(webDistDir)) {
    const { default: fastifyStatic } = await import('@fastify/static');
    await app.register(fastifyStatic, {
      root: webDistDir,
      prefix: '/',
      wildcard: false,
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/ws/') || req.url.startsWith('/mcp')) {
        return reply.code(404).send({ error: 'Not found' });
      }
      return reply.sendFile('index.html');
    });
  }

  // Attach Yjs CRDT WebSocket Server on /ws/boards/:boardId
  const wss = new WebSocketServer({ noServer: true });
  const handleUpgrade = async (request: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    try {
      const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      const match = url.pathname.match(/^\/ws\/boards\/([A-Za-z0-9_-]+)$/);
      if (!match || !match[1]) {
        socket.destroy();
        return;
      }

      const boardId = match[1];
      const shareToken = url.searchParams.get('shareToken') || cookieParser.parse(url.search.slice(1)).shareToken;
      const rawCookies = parseRawCookies(request.headers.cookie);
      const sessionToken = rawCookies[SESSION_COOKIE];
      const user = sessionToken ? await getUserBySessionToken(db, sessionToken) : null;
      const unlocked = parseUnlockedCookie(rawCookies[UNLOCKED_COOKIE], config.sessionSecret);

      const access = await resolveBoardAccess(db, {
        boardId,
        userId: user?.id,
        shareToken: typeof shareToken === 'string' ? shareToken : null,
        unlockedBoards: unlocked,
      });

      if (!access || !access.effectiveRole) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        void roomManager.attachClient(boardId, ws, user?.id || 'anonymous', access.effectiveRole!);
      });
    } catch {
      socket.destroy();
    }
  };

  app.server.on('upgrade', (request, socket, head) => {
    void handleUpgrade(request, socket, head);
  });

  return { app, db, roomManager, config, handleUpgrade };
}

async function main(): Promise<void> {
  const runtime = await buildApp();
  await runtime.app.listen({ port: runtime.config.port, host: runtime.config.host });
  console.log(`OpenBoard Studio server listening on http://${runtime.config.host}:${runtime.config.port}`);

  const shutdown = async () => {
    await runtime.roomManager.closeAll();
    await runtime.app.close();
    await runtime.db.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
