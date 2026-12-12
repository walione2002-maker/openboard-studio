import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { workspaceRoleAtLeast, type WorkspaceRole, type WorkspaceSummary } from '@openboard/shared';
import type { AppConfig } from './config.js';
import type { DbClient } from './db.js';
import { decryptSecret, encryptSecret, randomId } from './crypto.js';
import { getRequestUser } from './auth.js';
import { getWorkspaceRole } from './rbac-service.js';

export interface WorkspaceAiConfig {
  provider: 'ollama' | 'openai' | 'anthropic' | 'gemini' | 'openai_compatible';
  model: string;
  baseUrl?: string;
  apiKey?: string;
}

export async function getWorkspaceAiConfig(
  db: DbClient,
  workspaceId: string,
  config: AppConfig,
): Promise<WorkspaceAiConfig> {
  const row = await db.get<{ ai_config_encrypted: string | null }>(
    `SELECT ai_config_encrypted FROM workspaces WHERE id = $1`,
    [workspaceId],
  );
  if (row?.ai_config_encrypted) {
    try {
      return JSON.parse(decryptSecret(row.ai_config_encrypted, config.encryptionKey)) as WorkspaceAiConfig;
    } catch {
      // Fallback to env defaults
    }
  }
  if (config.openaiApiKey) {
    return { provider: 'openai', model: 'gpt-4o-mini', apiKey: config.openaiApiKey };
  }
  if (config.geminiApiKey) {
    return { provider: 'gemini', model: 'gemini-2.5-flash', apiKey: config.geminiApiKey };
  }
  if (config.anthropicApiKey) {
    return { provider: 'anthropic', model: 'claude-3-5-sonnet-latest', apiKey: config.anthropicApiKey };
  }
  return {
    provider: 'ollama',
    model: 'llama3.2',
    baseUrl: config.ollamaBaseUrl,
  };
}

export function registerWorkspaceRoutes(app: FastifyInstance, db: DbClient, config: AppConfig): void {
  app.get('/api/workspaces', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });

    const rows = await db.query<{
      id: string;
      name: string;
      slug: string;
      owner_id: string;
      role: WorkspaceRole;
      sso_config_encrypted: string | null;
      sso_domain: string | null;
      sso_enforced: number | boolean;
      ai_config_encrypted: string | null;
      created_at: number;
    }>(
      `SELECT w.*, wm.role FROM workspaces w
       INNER JOIN workspace_members wm ON wm.workspace_id = w.id
       WHERE wm.user_id = $1
       ORDER BY w.created_at ASC`,
      [user.id],
    );

    const summaries: WorkspaceSummary[] = [];
    for (const w of rows) {
      const counts = await db.get<{ board_count: number; member_count: number }>(
        `SELECT
          (SELECT COUNT(*) FROM boards WHERE workspace_id = $1) AS board_count,
          (SELECT COUNT(*) FROM workspace_members WHERE workspace_id = $1) AS member_count`,
        [w.id],
      );
      let aiProvider: string | null = null;
      if (w.ai_config_encrypted) {
        try {
          const parsed = JSON.parse(decryptSecret(w.ai_config_encrypted, config.encryptionKey)) as WorkspaceAiConfig;
          aiProvider = parsed.provider;
        } catch {
          aiProvider = null;
        }
      }
      summaries.push({
        id: w.id,
        name: w.name,
        slug: w.slug,
        ownerId: w.owner_id,
        role: w.role,
        hasSso: Boolean(w.sso_config_encrypted),
        ssoDomain: w.sso_domain,
        ssoEnforced: Boolean(w.sso_enforced),
        aiProvider,
        boardCount: Number(counts?.board_count ?? 0),
        memberCount: Number(counts?.member_count ?? 0),
        createdAt: Number(w.created_at),
      });
    }

    return { workspaces: summaries };
  });

  app.post('/api/workspaces', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    if (user.isGuest) return reply.code(403).send({ error: 'Sign in with a full account to create workspaces' });

    const body = z.object({ name: z.string().min(1).max(80) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Workspace name required' });

    const wsId = randomId('ws');
    const now = Date.now();
    const baseSlug = body.data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workspace';
    const slug = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`;

    await db.run(
      `INSERT INTO workspaces (id, name, slug, owner_id, created_at) VALUES ($1, $2, $3, $4, $5)`,
      [wsId, body.data.name.trim(), slug, user.id, now],
    );
    await db.run(
      `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at) VALUES ($1, $2, 'owner', $3)`,
      [wsId, user.id, now],
    );
    await db.run(
      `INSERT INTO folders (id, workspace_id, name, color, created_at) VALUES ($1, $2, 'General', '#6366F1', $3)`,
      [randomId('fld'), wsId, now],
    );

    return {
      workspace: {
        id: wsId,
        name: body.data.name.trim(),
        slug,
        ownerId: user.id,
        role: 'owner' as const,
        hasSso: false,
        boardCount: 0,
        memberCount: 1,
        createdAt: now,
      },
    };
  });

  // Folders
  app.get('/api/workspaces/:workspaceId/folders', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!role) return reply.code(403).send({ error: 'Not a workspace member' });

    const folders = await db.query<{ id: string; workspace_id: string; name: string; color: string; created_at: number }>(
      `SELECT * FROM folders WHERE workspace_id = $1 ORDER BY created_at ASC`,
      [workspaceId],
    );
    return { folders };
  });

  app.post('/api/workspaces/:workspaceId/folders', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!workspaceRoleAtLeast(role, 'member')) return reply.code(403).send({ error: 'Insufficient permissions' });

    const body = z
      .object({ name: z.string().min(1).max(60), color: z.string().default('#6366F1') })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid folder payload' });

    const folder = {
      id: randomId('fld'),
      workspace_id: workspaceId,
      name: body.data.name.trim(),
      color: body.data.color,
      created_at: Date.now(),
    };
    await db.run(
      `INSERT INTO folders (id, workspace_id, name, color, created_at) VALUES ($1, $2, $3, $4, $5)`,
      [folder.id, folder.workspace_id, folder.name, folder.color, folder.created_at],
    );
    return { folder };
  });

  // Unlimited Members & Guests
  app.get('/api/workspaces/:workspaceId/members', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!role) return reply.code(403).send({ error: 'Not a workspace member' });

    const members = await db.query<{
      user_id: string;
      role: WorkspaceRole;
      joined_at: number;
      name: string;
      email: string | null;
      avatar_color: string;
      is_guest: number | boolean;
    }>(
      `SELECT wm.user_id, wm.role, wm.joined_at, u.name, u.email, u.avatar_color, u.is_guest
       FROM workspace_members wm
       INNER JOIN users u ON u.id = wm.user_id
       WHERE wm.workspace_id = $1
       ORDER BY wm.joined_at ASC`,
      [workspaceId],
    );
    return {
      members: members.map((m) => ({
        userId: m.user_id,
        role: m.role,
        joinedAt: Number(m.joined_at),
        name: m.name,
        email: m.email,
        avatarColor: m.avatar_color,
        isGuest: Boolean(m.is_guest),
      })),
    };
  });

  app.post('/api/workspaces/:workspaceId/members', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!workspaceRoleAtLeast(role, 'admin')) return reply.code(403).send({ error: 'Admin access required' });

    const body = z
      .object({
        email: z.string().email(),
        name: z.string().min(1).max(80).optional(),
        role: z.enum(['admin', 'member', 'guest']).default('member'),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Valid email required' });

    const email = body.data.email.trim().toLowerCase();
    let target = await db.get<{ id: string; name: string; email: string; avatar_color: string }>(
      `SELECT id, name, email, avatar_color FROM users WHERE email = $1`,
      [email],
    );

    const now = Date.now();
    if (!target) {
      const newId = randomId('usr');
      const newName = body.data.name?.trim() || email.split('@')[0] || 'Collaborator';
      const color = '#0EA5E9';
      await db.run(
        `INSERT INTO users (id, email, name, avatar_color, is_guest, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
        [newId, email, newName, color, db.driver === 'postgres' ? body.data.role === 'guest' : body.data.role === 'guest' ? 1 : 0, now],
      );
      target = { id: newId, name: newName, email, avatar_color: color };
    }

    const existingMembership = await db.get(
      `SELECT user_id FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
      [workspaceId, target.id],
    );
    if (existingMembership) {
      await db.run(
        `UPDATE workspace_members SET role = $1 WHERE workspace_id = $2 AND user_id = $3`,
        [body.data.role, workspaceId, target.id],
      );
    } else {
      await db.run(
        `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at) VALUES ($1, $2, $3, $4)`,
        [workspaceId, target.id, body.data.role, now],
      );
    }

    return {
      member: {
        userId: target.id,
        role: body.data.role,
        joinedAt: now,
        name: target.name,
        email: target.email,
        avatarColor: target.avatar_color,
        isGuest: body.data.role === 'guest',
      },
    };
  });

  app.delete('/api/workspaces/:workspaceId/members/:targetUserId', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId, targetUserId } = req.params as { workspaceId: string; targetUserId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!workspaceRoleAtLeast(role, 'admin')) return reply.code(403).send({ error: 'Admin access required' });
    if (targetUserId === user.id) return reply.code(400).send({ error: 'Cannot remove yourself as owner/admin' });

    await db.run(`DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND role != 'owner'`, [
      workspaceId,
      targetUserId,
    ]);
    return { ok: true };
  });

  // User Groups
  app.get('/api/workspaces/:workspaceId/groups', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!role) return reply.code(403).send({ error: 'Not a workspace member' });

    const groups = await db.query<{ id: string; workspace_id: string; name: string; description: string; created_at: number }>(
      `SELECT * FROM user_groups WHERE workspace_id = $1 ORDER BY created_at ASC`,
      [workspaceId],
    );
    const result = [];
    for (const g of groups) {
      const members = await db.query<{ user_id: string; name: string; email: string | null; avatar_color: string }>(
        `SELECT u.id as user_id, u.name, u.email, u.avatar_color
         FROM user_group_members gm
         INNER JOIN users u ON u.id = gm.user_id
         WHERE gm.group_id = $1`,
        [g.id],
      );
      result.push({
        id: g.id,
        workspaceId: g.workspace_id,
        name: g.name,
        description: g.description,
        createdAt: Number(g.created_at),
        members: members.map((m) => ({
          userId: m.user_id,
          name: m.name,
          email: m.email,
          avatarColor: m.avatar_color,
        })),
      });
    }
    return { groups: result };
  });

  app.post('/api/workspaces/:workspaceId/groups', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!workspaceRoleAtLeast(role, 'admin')) return reply.code(403).send({ error: 'Admin access required' });

    const body = z
      .object({
        name: z.string().min(1).max(60),
        description: z.string().max(240).default(''),
        memberIds: z.array(z.string()).default([]),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid group payload' });

    const groupId = randomId('grp');
    const now = Date.now();
    await db.run(
      `INSERT INTO user_groups (id, workspace_id, name, description, created_at) VALUES ($1, $2, $3, $4, $5)`,
      [groupId, workspaceId, body.data.name.trim(), body.data.description, now],
    );
    for (const memberId of body.data.memberIds) {
      await db.run(
        `INSERT INTO user_group_members (group_id, user_id, added_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [groupId, memberId, now],
      );
    }
    return { id: groupId, name: body.data.name.trim(), description: body.data.description, createdAt: now };
  });

  app.post('/api/workspaces/:workspaceId/groups/:groupId/members', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId, groupId } = req.params as { workspaceId: string; groupId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!workspaceRoleAtLeast(role, 'admin')) return reply.code(403).send({ error: 'Admin access required' });

    const body = z.object({ userId: z.string() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'userId required' });

    await db.run(
      `INSERT INTO user_group_members (group_id, user_id, added_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [groupId, body.data.userId, Date.now()],
    );
    return { ok: true };
  });

  app.delete('/api/workspaces/:workspaceId/groups/:groupId/members/:targetUserId', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId, groupId, targetUserId } = req.params as {
      workspaceId: string;
      groupId: string;
      targetUserId: string;
    };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!workspaceRoleAtLeast(role, 'admin')) return reply.code(403).send({ error: 'Admin access required' });

    await db.run(`DELETE FROM user_group_members WHERE group_id = $1 AND user_id = $2`, [groupId, targetUserId]);
    return { ok: true };
  });

  app.delete('/api/workspaces/:workspaceId/groups/:groupId', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId, groupId } = req.params as { workspaceId: string; groupId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!workspaceRoleAtLeast(role, 'admin')) return reply.code(403).send({ error: 'Admin access required' });

    await db.run(`DELETE FROM user_groups WHERE id = $1 AND workspace_id = $2`, [groupId, workspaceId]);
    return { ok: true };
  });

  // Workspace SSO (OIDC) Settings
  app.get('/api/workspaces/:workspaceId/settings/sso', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!workspaceRoleAtLeast(role, 'admin')) return reply.code(403).send({ error: 'Admin access required' });

    const row = await db.get<{
      sso_config_encrypted: string | null;
      sso_domain: string | null;
      sso_enforced: number | boolean;
    }>(`SELECT sso_config_encrypted, sso_domain, sso_enforced FROM workspaces WHERE id = $1`, [workspaceId]);

    if (!row?.sso_config_encrypted) {
      return { configured: false, ssoDomain: row?.sso_domain ?? '', ssoEnforced: Boolean(row?.sso_enforced) };
    }
    const parsed = JSON.parse(decryptSecret(row.sso_config_encrypted, config.encryptionKey)) as {
      issuer: string;
      clientId: string;
      redirectUri?: string;
      defaultRole?: string;
    };
    return {
      configured: true,
      issuer: parsed.issuer,
      clientId: parsed.clientId,
      hasClientSecret: true,
      redirectUri: parsed.redirectUri || `${config.appOrigin}/api/auth/oidc/callback`,
      defaultRole: parsed.defaultRole || 'member',
      ssoDomain: row.sso_domain ?? '',
      ssoEnforced: Boolean(row.sso_enforced),
    };
  });

  app.put('/api/workspaces/:workspaceId/settings/sso', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!workspaceRoleAtLeast(role, 'admin')) return reply.code(403).send({ error: 'Admin access required' });

    const body = z
      .object({
        enabled: z.boolean().default(true),
        issuer: z.string().url().optional(),
        clientId: z.string().min(1).optional(),
        clientSecret: z.string().optional(),
        redirectUri: z.string().optional(),
        defaultRole: z.enum(['member', 'guest', 'admin']).default('member'),
        ssoDomain: z.string().optional(),
        ssoEnforced: z.boolean().default(false),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid SSO configuration', details: body.error.flatten() });

    if (!body.data.enabled) {
      await db.run(
        `UPDATE workspaces SET sso_config_encrypted = NULL, sso_domain = NULL, sso_enforced = $1 WHERE id = $2`,
        [db.driver === 'postgres' ? false : 0, workspaceId],
      );
      return { configured: false };
    }

    if (!body.data.issuer || !body.data.clientId) {
      return reply.code(400).send({ error: 'Issuer URL and Client ID are required' });
    }

    const existing = await db.get<{ sso_config_encrypted: string | null }>(
      `SELECT sso_config_encrypted FROM workspaces WHERE id = $1`,
      [workspaceId],
    );
    let clientSecret = body.data.clientSecret || '';
    if (!clientSecret && existing?.sso_config_encrypted) {
      const prev = JSON.parse(decryptSecret(existing.sso_config_encrypted, config.encryptionKey)) as {
        clientSecret?: string;
      };
      clientSecret = prev.clientSecret || '';
    }
    if (!clientSecret) return reply.code(400).send({ error: 'Client Secret is required' });

    const encrypted = encryptSecret(
      JSON.stringify({
        issuer: body.data.issuer.trim(),
        clientId: body.data.clientId.trim(),
        clientSecret,
        redirectUri: body.data.redirectUri?.trim() || `${config.appOrigin}/api/auth/oidc/callback`,
        defaultRole: body.data.defaultRole,
      }),
      config.encryptionKey,
    );

    await db.run(
      `UPDATE workspaces SET sso_config_encrypted = $1, sso_domain = $2, sso_enforced = $3 WHERE id = $4`,
      [
        encrypted,
        body.data.ssoDomain?.trim().toLowerCase() || null,
        db.driver === 'postgres' ? body.data.ssoEnforced : body.data.ssoEnforced ? 1 : 0,
        workspaceId,
      ],
    );

    return { configured: true };
  });

  // Workspace AI Settings (BYOK + Free Local Ollama)
  app.get('/api/workspaces/:workspaceId/settings/ai', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!role) return reply.code(403).send({ error: 'Not a workspace member' });

    const ai = await getWorkspaceAiConfig(db, workspaceId, config);
    return {
      provider: ai.provider,
      model: ai.model,
      baseUrl: ai.baseUrl || '',
      hasApiKey: Boolean(ai.apiKey),
      creditsRemaining: 'Unlimited',
    };
  });

  app.put('/api/workspaces/:workspaceId/settings/ai', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!workspaceRoleAtLeast(role, 'admin')) return reply.code(403).send({ error: 'Admin access required' });

    const body = z
      .object({
        provider: z.enum(['ollama', 'openai', 'anthropic', 'gemini', 'openai_compatible']),
        model: z.string().min(1),
        baseUrl: z.string().optional(),
        apiKey: z.string().optional(),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid AI settings' });

    const existing = await getWorkspaceAiConfig(db, workspaceId, config);
    const nextConfig: WorkspaceAiConfig = {
      provider: body.data.provider,
      model: body.data.model.trim(),
      baseUrl: body.data.baseUrl?.trim() || (body.data.provider === 'ollama' ? config.ollamaBaseUrl : undefined),
      apiKey: body.data.apiKey?.trim() || (body.data.provider === existing.provider ? existing.apiKey : undefined),
    };

    const encrypted = encryptSecret(JSON.stringify(nextConfig), config.encryptionKey);
    await db.run(`UPDATE workspaces SET ai_config_encrypted = $1 WHERE id = $2`, [encrypted, workspaceId]);
    return {
      provider: nextConfig.provider,
      model: nextConfig.model,
      baseUrl: nextConfig.baseUrl || '',
      hasApiKey: Boolean(nextConfig.apiKey),
      creditsRemaining: 'Unlimited',
    };
  });
}
