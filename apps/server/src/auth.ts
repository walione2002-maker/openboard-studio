import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import * as oauth from 'oauth4webapi';
import type { UserProfile } from '@openboard/shared';
import type { AppConfig } from './config.js';
import type { DbClient } from './db.js';
import {
  decryptSecret,
  hashPassword,
  randomId,
  randomToken,
  sha256Hex,
  signHmac,
  verifyHmac,
  verifyPassword,
} from './crypto.js';

export const SESSION_COOKIE = 'ob_session';
export const UNLOCKED_COOKIE = 'ob_unlocked';
const OIDC_STATE_COOKIE = 'ob_oidc_state';

const AVATAR_COLORS = ['#4F46E5', '#0EA5E9', '#10B981', '#F59E0B', '#EC4899', '#8B5CF6', '#EF4444', '#14B8A6'];

function pickAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]!;
}

export interface UserRow {
  id: string;
  email: string | null;
  name: string;
  avatar_color: string;
  password_hash: string | null;
  is_guest: number | boolean;
  oidc_subject: string | null;
  created_at: number;
}

export function toUserProfile(row: UserRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarColor: row.avatar_color,
    isGuest: Boolean(row.is_guest),
    createdAt: Number(row.created_at),
  };
}

export async function createSessionForUser(
  db: DbClient,
  reply: FastifyReply,
  userId: string,
  config: AppConfig,
): Promise<string> {
  const rawToken = randomToken('sess');
  const tokenHash = sha256Hex(rawToken);
  const now = Date.now();
  const expiresAt = now + 30 * 24 * 60 * 60 * 1000;
  await db.run(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES ($1, $2, $3, $4, $5)`,
    [randomId('sid'), userId, tokenHash, expiresAt, now],
  );
  reply.setCookie(SESSION_COOKIE, rawToken, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.nodeEnv === 'production' && config.appOrigin.startsWith('https://'),
    maxAge: 30 * 24 * 60 * 60,
  });
  return rawToken;
}

export async function getRequestUser(db: DbClient, req: FastifyRequest): Promise<UserProfile | null> {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token) return null;
  return getUserBySessionToken(db, token);
}

export async function getUserBySessionToken(db: DbClient, rawToken: string): Promise<UserProfile | null> {
  const row = await db.get<UserRow>(
    `SELECT u.* FROM users u
     INNER JOIN sessions s ON s.user_id = u.id
     WHERE s.token_hash = $1 AND s.expires_at > $2`,
    [sha256Hex(rawToken), Date.now()],
  );
  return row ? toUserProfile(row) : null;
}

export async function ensureDefaultWorkspace(db: DbClient, user: UserProfile): Promise<string> {
  const existing = await db.get<{ workspace_id: string }>(
    `SELECT workspace_id FROM workspace_members WHERE user_id = $1 LIMIT 1`,
    [user.id],
  );
  if (existing) return existing.workspace_id;

  const wsId = randomId('ws');
  const now = Date.now();
  const slugBase = user.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'study';
  const slug = `${slugBase}-${Math.random().toString(36).slice(2, 6)}`;

  await db.run(
    `INSERT INTO workspaces (id, name, slug, owner_id, created_at) VALUES ($1, $2, $3, $4, $5)`,
    [wsId, `${user.name}'s Workspace`, slug, user.id, now],
  );
  await db.run(
    `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at) VALUES ($1, $2, 'owner', $3)`,
    [wsId, user.id, now],
  );
  await db.run(
    `INSERT INTO folders (id, workspace_id, name, color, created_at) VALUES ($1, $2, $3, $4, $5)`,
    [randomId('fld'), wsId, 'Study Hub', '#6366F1', now],
  );
  await db.run(
    `INSERT INTO folders (id, workspace_id, name, color, created_at) VALUES ($1, $2, $3, $4, $5)`,
    [randomId('fld'), wsId, 'Engineering & Architecture', '#0EA5E9', now],
  );
  return wsId;
}

interface OidcConfigPayload {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri?: string;
  defaultRole?: 'member' | 'guest' | 'admin';
}

export function registerAuthRoutes(app: FastifyInstance, db: DbClient, config: AppConfig): void {
  const RegisterSchema = z.object({
    email: z.string().email(),
    password: z.string().min(6),
    name: z.string().min(1).max(80),
  });

  app.post('/api/auth/register', async (req, reply) => {
    const parsed = RegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid registration payload', details: parsed.error.flatten() });
    }

    const email = parsed.data.email.trim().toLowerCase();
    const existing = await db.get<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [email]);
    if (existing) {
      return reply.code(409).send({ error: 'An account with this email already exists' });
    }

    // Check domain-enforced SSO workspace
    const domain = email.split('@')[1];
    if (domain) {
      const enforcedWs = await db.get<{ slug: string; name: string }>(
        `SELECT slug, name FROM workspaces WHERE sso_domain = $1 AND sso_enforced = $2 LIMIT 1`,
        [domain, db.driver === 'postgres' ? true : 1],
      );
      if (enforcedWs) {
        return reply.code(403).send({
          error: `Domain @${domain} enforces SSO via workspace "${enforcedWs.name}".`,
          ssoWorkspaceSlug: enforcedWs.slug,
        });
      }
    }

    const userId = randomId('usr');
    const now = Date.now();
    const userRow: UserRow = {
      id: userId,
      email,
      name: parsed.data.name.trim(),
      avatar_color: pickAvatarColor(email),
      password_hash: hashPassword(parsed.data.password),
      is_guest: 0,
      oidc_subject: null,
      created_at: now,
    };

    await db.run(
      `INSERT INTO users (id, email, name, avatar_color, password_hash, is_guest, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        userRow.id,
        userRow.email,
        userRow.name,
        userRow.avatar_color,
        userRow.password_hash,
        db.driver === 'postgres' ? false : 0,
        now,
      ],
    );

    const profile = toUserProfile(userRow);
    await ensureDefaultWorkspace(db, profile);
    await createSessionForUser(db, reply, userId, config);
    return { user: profile };
  });

  const LoginSchema = z.object({
    email: z.string().email(),
    password: z.string().min(1),
  });

  app.post('/api/auth/login', async (req, reply) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid email or password format' });
    }

    const email = parsed.data.email.trim().toLowerCase();
    const userRow = await db.get<UserRow>(`SELECT * FROM users WHERE email = $1`, [email]);
    if (!userRow || !userRow.password_hash || !verifyPassword(parsed.data.password, userRow.password_hash)) {
      return reply.code(401).send({ error: 'Invalid email or password' });
    }

    const domain = email.split('@')[1];
    if (domain) {
      const enforcedWs = await db.get<{ slug: string; name: string }>(
        `SELECT slug, name FROM workspaces WHERE sso_domain = $1 AND sso_enforced = $2 LIMIT 1`,
        [domain, db.driver === 'postgres' ? true : 1],
      );
      if (enforcedWs) {
        return reply.code(403).send({
          error: `SSO is enforced for @${domain}. Please sign in with Workspace SSO.`,
          ssoWorkspaceSlug: enforcedWs.slug,
        });
      }
    }

    await createSessionForUser(db, reply, userRow.id, config);
    return { user: toUserProfile(userRow) };
  });

  const GuestSchema = z.object({
    name: z.string().min(1).max(60).optional(),
  });

  app.post('/api/auth/guest', async (req, reply) => {
    const parsed = GuestSchema.safeParse(req.body ?? {});
    const name = parsed.success && parsed.data.name ? parsed.data.name.trim() : `Guest ${Math.floor(100 + Math.random() * 900)}`;
    const userId = randomId('gst');
    const now = Date.now();
    const userRow: UserRow = {
      id: userId,
      email: null,
      name,
      avatar_color: pickAvatarColor(userId),
      password_hash: null,
      is_guest: 1,
      oidc_subject: null,
      created_at: now,
    };

    await db.run(
      `INSERT INTO users (id, email, name, avatar_color, password_hash, is_guest, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        userRow.id,
        null,
        userRow.name,
        userRow.avatar_color,
        null,
        db.driver === 'postgres' ? true : 1,
        now,
      ],
    );

    const profile = toUserProfile(userRow);
    await ensureDefaultWorkspace(db, profile);
    await createSessionForUser(db, reply, userId, config);
    return { user: profile };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (token) {
      await db.run(`DELETE FROM sessions WHERE token_hash = $1`, [sha256Hex(token)]);
    }
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => {
    const user = await getRequestUser(db, req);
    return { user };
  });

  app.get('/api/auth/oidc/providers', async () => {
    const rows = await db.query<{ id: string; name: string; slug: string; sso_domain: string | null }>(
      `SELECT id, name, slug, sso_domain FROM workspaces WHERE sso_config_encrypted IS NOT NULL`,
    );
    const providers = rows.map((r) => ({
      workspaceId: r.id,
      workspaceName: r.name,
      workspaceSlug: r.slug,
      domain: r.sso_domain,
    }));
    if (config.oidcIssuer && config.oidcClientId) {
      providers.unshift({
        workspaceId: 'global',
        workspaceName: 'Organization SSO',
        workspaceSlug: 'global',
        domain: null,
      });
    }
    return { providers };
  });

  app.get('/api/auth/oidc/login', async (req, reply) => {
    const query = req.query as { workspaceSlug?: string; returnTo?: string };
    const wsSlug = query.workspaceSlug || 'global';
    const returnTo = query.returnTo && query.returnTo.startsWith('/') ? query.returnTo : '/';

    let oidcConfig: OidcConfigPayload | null = null;
    let workspaceId: string | null = null;

    if (wsSlug !== 'global') {
      const ws = await db.get<{ id: string; sso_config_encrypted: string | null }>(
        `SELECT id, sso_config_encrypted FROM workspaces WHERE slug = $1`,
        [wsSlug],
      );
      if (ws?.sso_config_encrypted) {
        oidcConfig = JSON.parse(decryptSecret(ws.sso_config_encrypted, config.encryptionKey)) as OidcConfigPayload;
        workspaceId = ws.id;
      }
    } else if (config.oidcIssuer && config.oidcClientId && config.oidcClientSecret) {
      oidcConfig = {
        issuer: config.oidcIssuer,
        clientId: config.oidcClientId,
        clientSecret: config.oidcClientSecret,
        redirectUri: config.oidcRedirectUri,
      };
    }

    if (!oidcConfig) {
      return reply.code(404).send({ error: 'OIDC SSO provider not configured for this workspace' });
    }

    try {
      const issuerUrl = new URL(oidcConfig.issuer);
      const discoveryRes = await oauth.discoveryRequest(issuerUrl);
      const as = await oauth.processDiscoveryResponse(issuerUrl, discoveryRes);

      const codeVerifier = oauth.generateRandomCodeVerifier();
      const codeChallenge = await oauth.calculatePKCECodeChallenge(codeVerifier);
      const state = oauth.generateRandomState();
      const nonce = oauth.generateRandomNonce();
      const redirectUri = oidcConfig.redirectUri || `${config.appOrigin}/api/auth/oidc/callback`;

      const statePayload = Buffer.from(
        JSON.stringify({ state, nonce, codeVerifier, wsSlug, workspaceId, redirectUri, returnTo }),
      ).toString('base64url');
      const sig = signHmac(statePayload, config.sessionSecret);
      reply.setCookie(OIDC_STATE_COOKIE, `${statePayload}.${sig}`, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        maxAge: 600,
      });

      const authUrl = new URL(as.authorization_endpoint!);
      authUrl.searchParams.set('client_id', oidcConfig.clientId);
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('scope', 'openid email profile');
      authUrl.searchParams.set('code_challenge', codeChallenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');
      authUrl.searchParams.set('state', state);
      authUrl.searchParams.set('nonce', nonce);

      return reply.redirect(authUrl.toString());
    } catch (err) {
      return reply.code(502).send({ error: `OIDC discovery failed: ${(err as Error).message}` });
    }
  });

  app.get('/api/auth/oidc/callback', async (req, reply) => {
    const rawCookie = req.cookies?.[OIDC_STATE_COOKIE];
    if (!rawCookie) return reply.code(400).send({ error: 'Missing OIDC state cookie' });
    const [payloadB64, sig] = rawCookie.split('.');
    if (!payloadB64 || !sig || !verifyHmac(payloadB64, sig, config.sessionSecret)) {
      return reply.code(400).send({ error: 'Invalid OIDC state signature' });
    }

    const stored = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      state: string;
      nonce: string;
      codeVerifier: string;
      wsSlug: string;
      workspaceId: string | null;
      redirectUri: string;
      returnTo: string;
    };
    reply.clearCookie(OIDC_STATE_COOKIE, { path: '/' });

    let oidcConfig: OidcConfigPayload | null = null;
    if (stored.workspaceId) {
      const ws = await db.get<{ sso_config_encrypted: string | null }>(
        `SELECT sso_config_encrypted FROM workspaces WHERE id = $1`,
        [stored.workspaceId],
      );
      if (ws?.sso_config_encrypted) {
        oidcConfig = JSON.parse(decryptSecret(ws.sso_config_encrypted, config.encryptionKey)) as OidcConfigPayload;
      }
    } else if (config.oidcIssuer && config.oidcClientId && config.oidcClientSecret) {
      oidcConfig = {
        issuer: config.oidcIssuer,
        clientId: config.oidcClientId,
        clientSecret: config.oidcClientSecret,
        redirectUri: stored.redirectUri,
      };
    }

    if (!oidcConfig) {
      return reply.code(400).send({ error: 'OIDC configuration no longer available' });
    }

    try {
      const issuerUrl = new URL(oidcConfig.issuer);
      const discoveryRes = await oauth.discoveryRequest(issuerUrl);
      const as = await oauth.processDiscoveryResponse(issuerUrl, discoveryRes);
      const client: oauth.Client = { client_id: oidcConfig.clientId };
      const clientAuth = oauth.ClientSecretPost(oidcConfig.clientSecret);
      const currentUrl = new URL(`${config.appOrigin}${req.url}`);

      const params = oauth.validateAuthResponse(as, client, currentUrl, stored.state);
      const tokenResponse = await oauth.authorizationCodeGrantRequest(
        as,
        client,
        clientAuth,
        params,
        stored.redirectUri,
        stored.codeVerifier,
      );
      const tokenResult = await oauth.processAuthorizationCodeResponse(as, client, tokenResponse, {
        expectedNonce: stored.nonce,
        requireIdToken: true,
      });
      const claims = oauth.getValidatedIdTokenClaims(tokenResult);
      if (!claims) {
        return reply.code(401).send({ error: 'Invalid OIDC ID token' });
      }

      const email = typeof claims.email === 'string' ? claims.email.toLowerCase() : null;
      const name = typeof claims.name === 'string' ? claims.name : email?.split('@')[0] || 'SSO User';
      const subject = `${oidcConfig.issuer}#${claims.sub}`;

      let userRow = await db.get<UserRow>(
        `SELECT * FROM users WHERE oidc_subject = $1 OR ($2 IS NOT NULL AND email = $2) LIMIT 1`,
        [subject, email],
      );
      const now = Date.now();
      if (!userRow) {
        const userId = randomId('usr');
        userRow = {
          id: userId,
          email,
          name,
          avatar_color: pickAvatarColor(email || subject),
          password_hash: null,
          is_guest: 0,
          oidc_subject: subject,
          created_at: now,
        };
        await db.run(
          `INSERT INTO users (id, email, name, avatar_color, password_hash, is_guest, oidc_subject, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            userRow.id,
            userRow.email,
            userRow.name,
            userRow.avatar_color,
            null,
            db.driver === 'postgres' ? false : 0,
            subject,
            now,
          ],
        );
      } else if (!userRow.oidc_subject) {
        await db.run(`UPDATE users SET oidc_subject = $1 WHERE id = $2`, [subject, userRow.id]);
      }

      if (stored.workspaceId) {
        const existingMember = await db.get(
          `SELECT user_id FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
          [stored.workspaceId, userRow.id],
        );
        if (!existingMember) {
          await db.run(
            `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at) VALUES ($1, $2, $3, $4)`,
            [stored.workspaceId, userRow.id, oidcConfig.defaultRole || 'member', now],
          );
        }
      } else {
        await ensureDefaultWorkspace(db, toUserProfile(userRow));
      }

      await createSessionForUser(db, reply, userRow.id, config);
      return reply.redirect(stored.returnTo || '/');
    } catch (err) {
      return reply.code(401).send({ error: `OIDC callback failed: ${(err as Error).message}` });
    }
  });
}
