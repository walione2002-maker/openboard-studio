import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  boardRoleAtLeast,
  workspaceRoleAtLeast,
  type BoardElement,
  type ExternalLink,
  type ExternalProvider,
} from '@openboard/shared';
import type { AppConfig } from './config.js';
import type { DbClient } from './db.js';
import { decryptSecret, encryptSecret, randomId, randomToken } from './crypto.js';
import { getRequestUser } from './auth.js';
import { getWorkspaceRole, resolveBoardAccess } from './rbac-service.js';
import type { BoardRoomManager } from './yjs-rooms.js';

interface IntegrationRow {
  id: string;
  workspace_id: string;
  provider: ExternalProvider;
  name: string;
  base_url: string;
  project_key: string;
  config_encrypted: string;
  status_mapping_json: string;
  webhook_secret: string;
  enabled: number | boolean;
  created_at: number;
}

interface IntegrationCredentials {
  email?: string;
  apiToken?: string;
  organization?: string;
}

interface IntegrationLinkRow {
  id: string;
  integration_id: string;
  board_id: string;
  element_id: string;
  sub_item_id: string | null;
  external_id: string;
  external_key: string;
  external_url: string;
  sync_status: 'synced' | 'pending' | 'error';
  last_synced_at: number;
}

function applyExternalUpdateToBoardElement(
  el: BoardElement,
  subItemId: string | null,
  patch: { title?: string; status?: string; priority?: string; assignee?: string; externalUrl?: string },
): BoardElement {
  const now = Date.now();
  if (el.type === 'sticky') {
    return {
      ...el,
      text: patch.title ?? el.text,
      externalLink: el.externalLink
        ? { ...el.externalLink, syncStatus: 'synced', lastSyncedAt: now, externalUrl: patch.externalUrl ?? el.externalLink.externalUrl }
        : undefined,
      updatedAt: now,
    };
  }
  if (el.type === 'kanban' && subItemId) {
    const allCards = el.columns.flatMap((c) => c.cards);
    const targetCard = allCards.find((c) => c.id === subItemId);
    if (!targetCard) return el;
    const updatedCard = {
      ...targetCard,
      title: patch.title ?? targetCard.title,
      assigneeName: patch.assignee ?? targetCard.assigneeName,
      externalLink: targetCard.externalLink
        ? { ...targetCard.externalLink, syncStatus: 'synced' as const, lastSyncedAt: now }
        : undefined,
    };
    const destCol = patch.status
      ? el.columns.find((c) => c.title.toLowerCase() === patch.status!.toLowerCase())
      : null;

    const nextCols = el.columns.map((col) => {
      const filtered = col.cards.filter((c) => c.id !== subItemId);
      if (destCol) {
        return col.id === destCol.id ? { ...col, cards: [...filtered, updatedCard] } : { ...col, cards: filtered };
      }
      return {
        ...col,
        cards: col.cards.map((c) => (c.id === subItemId ? updatedCard : c)),
      };
    });
    return { ...el, columns: nextCols, updatedAt: now };
  }
  if (el.type === 'data_table' && subItemId) {
    const nextRows = el.rows.map((row) => {
      if (row.id !== subItemId) return row;
      const nextCells = { ...row.cells };
      const titleCol = el.columns.find((c) => c.kind === 'text');
      const statusCol = el.columns.find((c) => c.kind === 'status');
      const prioCol = el.columns.find((c) => c.kind === 'priority');
      if (titleCol && patch.title) nextCells[titleCol.id] = patch.title;
      if (statusCol && patch.status) nextCells[statusCol.id] = patch.status;
      if (prioCol && patch.priority) nextCells[prioCol.id] = patch.priority;
      return {
        ...row,
        cells: nextCells,
        externalLink: row.externalLink
          ? { ...row.externalLink, syncStatus: 'synced' as const, lastSyncedAt: now }
          : undefined,
      };
    });
    return { ...el, rows: nextRows, updatedAt: now };
  }
  return el;
}

export function registerIntegrationRoutes(
  app: FastifyInstance,
  db: DbClient,
  config: AppConfig,
  roomManager: BoardRoomManager,
): void {
  // List integrations in workspace
  app.get('/api/workspaces/:workspaceId/integrations', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!role) return reply.code(403).send({ error: 'Not a workspace member' });

    const rows = await db.query<IntegrationRow>(
      `SELECT * FROM integrations WHERE workspace_id = $1 ORDER BY created_at DESC`,
      [workspaceId],
    );
    return {
      integrations: rows.map((r) => ({
        id: r.id,
        workspaceId: r.workspace_id,
        provider: r.provider,
        name: r.name,
        baseUrl: r.base_url,
        projectKey: r.project_key,
        webhookUrl: `${config.appOrigin}/api/webhooks/integration/${r.id}/${r.webhook_secret}`,
        enabled: Boolean(r.enabled),
        createdAt: Number(r.created_at),
      })),
    };
  });

  // Create Jira / Azure DevOps / GitHub / Sandbox integration
  app.post('/api/workspaces/:workspaceId/integrations', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!workspaceRoleAtLeast(role, 'admin')) return reply.code(403).send({ error: 'Admin access required' });

    const body = z
      .object({
        provider: z.enum(['jira', 'azure_devops', 'github', 'sandbox']),
        name: z.string().min(1).max(80),
        baseUrl: z.string().default(''),
        projectKey: z.string().default('STUDY'),
        email: z.string().optional(),
        apiToken: z.string().optional(),
        organization: z.string().optional(),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid integration payload' });

    const id = randomId('int');
    const secret = randomToken('whsec');
    const now = Date.now();
    const credsEncrypted = encryptSecret(
      JSON.stringify({
        email: body.data.email,
        apiToken: body.data.apiToken,
        organization: body.data.organization,
      }),
      config.encryptionKey,
    );

    await db.run(
      `INSERT INTO integrations (id, workspace_id, provider, name, base_url, project_key, config_encrypted, webhook_secret, enabled, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        id,
        workspaceId,
        body.data.provider,
        body.data.name.trim(),
        body.data.baseUrl.trim(),
        body.data.projectKey.trim() || 'PROJ',
        credsEncrypted,
        secret,
        db.driver === 'postgres' ? true : 1,
        now,
      ],
    );

    return {
      integration: {
        id,
        workspaceId,
        provider: body.data.provider,
        name: body.data.name.trim(),
        baseUrl: body.data.baseUrl.trim(),
        projectKey: body.data.projectKey.trim() || 'PROJ',
        webhookUrl: `${config.appOrigin}/api/webhooks/integration/${id}/${secret}`,
        enabled: true,
        createdAt: now,
      },
    };
  });

  app.delete('/api/workspaces/:workspaceId/integrations/:integrationId', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId, integrationId } = req.params as { workspaceId: string; integrationId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!workspaceRoleAtLeast(role, 'admin')) return reply.code(403).send({ error: 'Admin access required' });

    await db.run(`DELETE FROM integrations WHERE id = $1 AND workspace_id = $2`, [integrationId, workspaceId]);
    return { ok: true };
  });

  // Push a Sticky Note / Kanban Card / Table Row to Jira, Azure DevOps, GitHub, or Sandbox
  app.post('/api/boards/:boardId/integrations/push', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { boardId } = req.params as { boardId: string };
    const access = await resolveBoardAccess(db, { boardId, userId: user.id });
    if (!access || !boardRoleAtLeast(access.effectiveRole, 'editor')) {
      return reply.code(403).send({ error: 'Editor access required' });
    }

    const body = z
      .object({
        integrationId: z.string(),
        elementId: z.string(),
        subItemId: z.string().nullable().optional(),
        title: z.string().min(1),
        description: z.string().default(''),
        status: z.string().default('To Do'),
        priority: z.string().default('Medium'),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid sync payload' });

    const integration = await db.get<IntegrationRow>(
      `SELECT * FROM integrations WHERE id = $1 AND workspace_id = $2`,
      [body.data.integrationId, access.board.workspace_id],
    );
    if (!integration) return reply.code(404).send({ error: 'Integration not found' });

    const creds = JSON.parse(decryptSecret(integration.config_encrypted, config.encryptionKey)) as IntegrationCredentials;
    const subItemId = body.data.subItemId ?? null;
    const existingLink = await db.get<IntegrationLinkRow>(
      `SELECT * FROM integration_links WHERE board_id = $1 AND element_id = $2 AND (sub_item_id = $3 OR ($3 IS NULL AND sub_item_id IS NULL))`,
      [boardId, body.data.elementId, subItemId],
    );

    let externalId = existingLink?.external_id ?? '';
    let externalKey = existingLink?.external_key ?? '';
    let externalUrl = existingLink?.external_url ?? '';
    const now = Date.now();

    if (integration.provider === 'sandbox') {
      if (existingLink) {
        await db.run(
          `UPDATE sandbox_issues SET title = $1, description = $2, status = $3, priority = $4, updated_at = $5 WHERE id = $6`,
          [body.data.title, body.data.description, body.data.status, body.data.priority, now, existingLink.external_id],
        );
      } else {
        const countRow = await db.get<{ cnt: number }>(
          `SELECT COUNT(*) as cnt FROM sandbox_issues WHERE integration_id = $1`,
          [integration.id],
        );
        const seq = Number(countRow?.cnt ?? 0) + 1;
        externalId = randomId('sbx');
        externalKey = `${integration.project_key || 'SBX'}-${seq}`;
        externalUrl = `#sandbox-issue/${externalKey}`;
        await db.run(
          `INSERT INTO sandbox_issues (id, integration_id, provider, issue_key, title, description, status, priority, assignee, updated_at)
           VALUES ($1, $2, 'sandbox', $3, $4, $5, $6, $7, $8, $9)`,
          [externalId, integration.id, externalKey, body.data.title, body.data.description, body.data.status, body.data.priority, user.name, now],
        );
      }
    } else if (integration.provider === 'jira') {
      if (!integration.base_url || !creds.email || !creds.apiToken) {
        return reply.code(400).send({ error: 'Jira baseUrl, email, and API token are required' });
      }
      const base = integration.base_url.replace(/\/$/, '');
      const auth = Buffer.from(`${creds.email}:${creds.apiToken}`).toString('base64');
      if (existingLink) {
        const res = await fetch(`${base}/rest/api/3/issue/${encodeURIComponent(existingLink.external_key)}`, {
          method: 'PUT',
          headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ fields: { summary: body.data.title } }),
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) return reply.code(502).send({ error: `Jira update failed (${res.status})` });
      } else {
        const res = await fetch(`${base}/rest/api/3/issue`, {
          method: 'POST',
          headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fields: {
              project: { key: integration.project_key },
              summary: body.data.title,
              issuetype: { name: 'Task' },
              description: {
                type: 'doc',
                version: 1,
                content: [{ type: 'paragraph', content: [{ type: 'text', text: body.data.description || body.data.title }] }],
              },
            },
          }),
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) return reply.code(502).send({ error: `Jira create failed (${res.status})` });
        const created = (await res.json()) as { id: string; key: string };
        externalId = created.id;
        externalKey = created.key;
        externalUrl = `${base}/browse/${created.key}`;
      }
    } else if (integration.provider === 'azure_devops') {
      if (!integration.base_url || !creds.apiToken) {
        return reply.code(400).send({ error: 'Azure DevOps organization URL and PAT token are required' });
      }
      const base = integration.base_url.replace(/\/$/, '');
      const auth = Buffer.from(`:${creds.apiToken}`).toString('base64');
      const patchOps = [
        { op: 'add', path: '/fields/System.Title', value: body.data.title },
        { op: 'add', path: '/fields/System.Description', value: body.data.description || '' },
      ];
      if (existingLink) {
        const res = await fetch(
          `${base}/${encodeURIComponent(integration.project_key)}/_apis/wit/workitems/${encodeURIComponent(existingLink.external_id)}?api-version=7.1`,
          {
            method: 'PATCH',
            headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json-patch+json' },
            body: JSON.stringify(patchOps),
            signal: AbortSignal.timeout(15000),
          },
        );
        if (!res.ok) return reply.code(502).send({ error: `Azure DevOps update failed (${res.status})` });
      } else {
        const res = await fetch(
          `${base}/${encodeURIComponent(integration.project_key)}/_apis/wit/workitems/$Task?api-version=7.1`,
          {
            method: 'POST',
            headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json-patch+json' },
            body: JSON.stringify(patchOps),
            signal: AbortSignal.timeout(15000),
          },
        );
        if (!res.ok) return reply.code(502).send({ error: `Azure DevOps create failed (${res.status})` });
        const created = (await res.json()) as { id: number; _links?: { html?: { href?: string } } };
        externalId = String(created.id);
        externalKey = `ADO #${created.id}`;
        externalUrl = created._links?.html?.href || `${base}/${integration.project_key}/_workitems/edit/${created.id}`;
      }
    } else if (integration.provider === 'github') {
      if (!integration.project_key || !creds.apiToken) {
        return reply.code(400).send({ error: 'GitHub owner/repo (projectKey) and token required' });
      }
      const res = await fetch(`https://api.github.com/repos/${integration.project_key}/issues`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.apiToken}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title: body.data.title, body: body.data.description }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return reply.code(502).send({ error: `GitHub issue create failed (${res.status})` });
      const created = (await res.json()) as { id: number; number: number; html_url: string };
      externalId = String(created.id);
      externalKey = `#${created.number}`;
      externalUrl = created.html_url;
    }

    if (!existingLink) {
      await db.run(
        `INSERT INTO integration_links (id, integration_id, board_id, element_id, sub_item_id, external_id, external_key, external_url, sync_status, last_synced_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'synced', $9)`,
        [randomId('ilnk'), integration.id, boardId, body.data.elementId, subItemId, externalId, externalKey, externalUrl, now],
      );
    } else {
      await db.run(`UPDATE integration_links SET last_synced_at = $1, sync_status = 'synced' WHERE id = $2`, [
        now,
        existingLink.id,
      ]);
    }

    const linkObj: ExternalLink = {
      provider: integration.provider,
      integrationId: integration.id,
      externalId,
      externalKey,
      externalUrl,
      syncStatus: 'synced',
      lastSyncedAt: now,
    };

    await roomManager.mutateBoard(boardId, (liveMap) => {
      const el = liveMap.get(body.data.elementId) as BoardElement | undefined;
      if (!el) return;
      if (el.type === 'sticky') {
        liveMap.set(el.id, { ...el, externalLink: linkObj, updatedAt: now });
      } else if (el.type === 'kanban' && subItemId) {
        const nextCols = el.columns.map((col) => ({
          ...col,
          cards: col.cards.map((c) => (c.id === subItemId ? { ...c, externalLink: linkObj } : c)),
        }));
        liveMap.set(el.id, { ...el, columns: nextCols, updatedAt: now });
      } else if (el.type === 'data_table' && subItemId) {
        const nextRows = el.rows.map((r) => (r.id === subItemId ? { ...r, externalLink: linkObj } : r));
        liveMap.set(el.id, { ...el, rows: nextRows, updatedAt: now });
      }
    });

    return { link: linkObj };
  });

  // Sandbox Issues Inspector + Simulated Tracker -> Board Two-Way Push
  app.get('/api/workspaces/:workspaceId/integrations/:integrationId/sandbox-issues', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId, integrationId } = req.params as { workspaceId: string; integrationId: string };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!role) return reply.code(403).send({ error: 'Access denied' });

    const issues = await db.query(
      `SELECT * FROM sandbox_issues WHERE integration_id = $1 ORDER BY updated_at DESC`,
      [integrationId],
    );
    return { issues };
  });

  app.patch('/api/workspaces/:workspaceId/integrations/:integrationId/sandbox-issues/:issueId', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId, integrationId, issueId } = req.params as {
      workspaceId: string;
      integrationId: string;
      issueId: string;
    };
    const role = await getWorkspaceRole(db, user.id, workspaceId);
    if (!workspaceRoleAtLeast(role, 'member')) return reply.code(403).send({ error: 'Member access required' });

    const body = z
      .object({
        title: z.string().optional(),
        status: z.string().optional(),
        priority: z.string().optional(),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid issue update' });

    const issue = await db.get<{
      id: string;
      issue_key: string;
      title: string;
      status: string;
      priority: string;
    }>(`SELECT * FROM sandbox_issues WHERE id = $1 AND integration_id = $2`, [issueId, integrationId]);
    if (!issue) return reply.code(404).send({ error: 'Sandbox issue not found' });

    const nextTitle = body.data.title ?? issue.title;
    const nextStatus = body.data.status ?? issue.status;
    const nextPrio = body.data.priority ?? issue.priority;
    await db.run(`UPDATE sandbox_issues SET title = $1, status = $2, priority = $3, updated_at = $4 WHERE id = $5`, [
      nextTitle,
      nextStatus,
      nextPrio,
      Date.now(),
      issueId,
    ]);

    // Push live update back onto linked boards via Yjs!
    const links = await db.query<IntegrationLinkRow>(
      `SELECT * FROM integration_links WHERE integration_id = $1 AND (external_id = $2 OR external_key = $3)`,
      [integrationId, issueId, issue.issue_key],
    );
    for (const link of links) {
      await roomManager.mutateBoard(link.board_id, (liveMap) => {
        const el = liveMap.get(link.element_id) as BoardElement | undefined;
        if (!el) return;
        liveMap.set(
          el.id,
          applyExternalUpdateToBoardElement(el, link.sub_item_id, {
            title: nextTitle,
            status: nextStatus,
            priority: nextPrio,
          }),
        );
      });
    }

    return { ok: true, syncedBoards: links.length };
  });

  // Inbound Webhook Receiver from Jira Cloud or Azure DevOps Service Hooks
  app.post('/api/webhooks/integration/:integrationId/:secret', async (req, reply) => {
    const { integrationId, secret } = req.params as { integrationId: string; secret: string };
    const integration = await db.get<IntegrationRow>(`SELECT * FROM integrations WHERE id = $1`, [integrationId]);
    if (!integration || integration.webhook_secret !== secret) {
      return reply.code(401).send({ error: 'Invalid webhook secret' });
    }

    const payload = (req.body ?? {}) as Record<string, unknown>;
    let externalKey = '';
    let title: string | undefined;
    let status: string | undefined;
    let priority: string | undefined;

    if (integration.provider === 'jira') {
      const issue = payload.issue as { key?: string; fields?: { summary?: string; status?: { name?: string }; priority?: { name?: string } } } | undefined;
      externalKey = issue?.key || '';
      title = issue?.fields?.summary;
      status = issue?.fields?.status?.name;
      priority = issue?.fields?.priority?.name;
    } else if (integration.provider === 'azure_devops') {
      const resource = payload.resource as { id?: number; fields?: Record<string, unknown> } | undefined;
      if (resource?.id) externalKey = `ADO #${resource.id}`;
      title = typeof resource?.fields?.['System.Title'] === 'string' ? resource.fields['System.Title'] : undefined;
      status = typeof resource?.fields?.['System.State'] === 'string' ? resource.fields['System.State'] : undefined;
    } else {
      externalKey = String(payload.externalKey || '');
      title = typeof payload.title === 'string' ? payload.title : undefined;
      status = typeof payload.status === 'string' ? payload.status : undefined;
      priority = typeof payload.priority === 'string' ? payload.priority : undefined;
    }

    if (!externalKey) return { ok: true, ignored: true };

    const links = await db.query<IntegrationLinkRow>(
      `SELECT * FROM integration_links WHERE integration_id = $1 AND external_key = $2`,
      [integrationId, externalKey],
    );
    for (const link of links) {
      await roomManager.mutateBoard(link.board_id, (liveMap) => {
        const el = liveMap.get(link.element_id) as BoardElement | undefined;
        if (!el) return;
        liveMap.set(el.id, applyExternalUpdateToBoardElement(el, link.sub_item_id, { title, status, priority }));
      });
    }
    return { ok: true, syncedLinks: links.length };
  });
}
