import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import WebSocket from 'ws';
import { buildApp, type AppRuntime } from '../index.js';

function createTempPaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openboard-test-'));
  return {
    dir,
    sqlitePath: path.join(dir, 'test.db'),
    uploadDir: path.join(dir, 'uploads'),
  };
}

async function connectYjsWs(url: string, cookie?: string): Promise<{ ws: WebSocket; doc: Y.Doc; waitSynced: () => Promise<void> }> {
  const doc = new Y.Doc();
  const ws = new WebSocket(url, cookie ? { headers: { Cookie: cookie } } : undefined);

  let resolveSync: (() => void) | null = null;
  const syncedPromise = new Promise<void>((res) => {
    resolveSync = res;
  });

  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === 'remote') return;
    if (ws.readyState === WebSocket.OPEN) {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, 0);
      syncProtocol.writeUpdate(enc, update);
      ws.send(encoding.toUint8Array(enc));
    }
  });

  ws.on('message', (data: Buffer) => {
    const decoder = decoding.createDecoder(new Uint8Array(data));
    const msgType = decoding.readVarUint(decoder);
    if (msgType === 0) {
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, 0);
      const syncType = syncProtocol.readSyncMessage(decoder, reply, doc, 'remote');
      if (encoding.length(reply) > 1) {
        ws.send(encoding.toUint8Array(reply));
      }
      if (syncType === 1 || syncType === 2) {
        resolveSync?.();
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, 0);
      syncProtocol.writeSyncStep1(enc, doc);
      ws.send(encoding.toUint8Array(enc));
      resolve();
    });
    ws.once('error', reject);
  });

  return { ws, doc, waitSynced: () => syncedPromise };
}

describe('OpenBoard Studio Backend Integration', () => {
  let runtime: AppRuntime;
  let baseUrl = '';
  let wsBase = '';
  let tmp: { dir: string; sqlitePath: string; uploadDir: string };

  beforeAll(async () => {
    tmp = createTempPaths();
    runtime = await buildApp({
      nodeEnv: 'test',
      port: 0,
      host: '127.0.0.1',
      sqlitePath: tmp.sqlitePath,
      uploadDir: tmp.uploadDir,
    });
    const addr = await runtime.app.listen({ port: 0, host: '127.0.0.1' });
    baseUrl = addr;
    wsBase = addr.replace('http://', 'ws://');
  });

  afterAll(async () => {
    await runtime.roomManager.closeAll();
    await runtime.app.close();
    await runtime.db.close();
    fs.rmSync(tmp.dir, { recursive: true, force: true });
  });

  it('registers users, manages groups, shares boards with live Yjs CRDT, runs MCP tools, and syncs two-way sandbox', async () => {
    // 1. Register Owner
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@study.edu', password: 'password123', name: 'Alice' }),
    });
    expect(regRes.status).toBe(200);
    const ownerCookie = regRes.headers.get('set-cookie')!.split(';')[0]!;

    // 2. Fetch Workspace
    const wsRes = await fetch(`${baseUrl}/api/workspaces`, { headers: { Cookie: ownerCookie } });
    const { workspaces } = (await wsRes.json()) as { workspaces: Array<{ id: string }> };
    expect(workspaces.length).toBe(1);
    const workspaceId = workspaces[0]!.id;

    // 3. Create User Group
    const grpRes = await fetch(`${baseUrl}/api/workspaces/${workspaceId}/groups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ name: 'Algorithms Study Group', description: 'CS 401' }),
    });
    expect(grpRes.status).toBe(200);

    // 4. Create Board from Cornell Study Template
    const brdRes = await fetch(`${baseUrl}/api/boards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        workspaceId,
        title: 'Distributed Systems Lecture 1',
        templateId: 'study_cornell',
      }),
    });
    expect(brdRes.status).toBe(200);
    const { board } = (await brdRes.json()) as { board: { id: string } };

    // 5. Enable Share Link
    const shareRes = await fetch(`${baseUrl}/api/boards/${board.id}/share-link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ enabled: true, defaultLinkRole: 'editor' }),
    });
    expect(shareRes.status).toBe(200);
    const sharedBoard = ((await shareRes.json()) as { board: { linkToken: string } }).board;
    expect(sharedBoard.linkToken).toBeTruthy();

    // 6. Connect TWO live Yjs clients (Owner + Share-link Guest) and verify live CRDT sync
    const c1 = await connectYjsWs(`${wsBase}/ws/boards/${board.id}`, ownerCookie);
    const c2 = await connectYjsWs(`${wsBase}/ws/boards/${board.id}?shareToken=${sharedBoard.linkToken}`);
    await Promise.all([c1.waitSynced(), c2.waitSynced()]);

    expect(c1.doc.getMap('elements').size).toBeGreaterThan(0);
    expect(c2.doc.getMap('elements').size).toBe(c1.doc.getMap('elements').size);

    c1.doc.getMap('elements').set('live_stk_1', {
      id: 'live_stk_1',
      type: 'sticky',
      x: 50,
      y: 50,
      width: 200,
      height: 160,
      rotation: 0,
      zIndex: 4,
      locked: false,
      text: 'Live Note Sync Test',
      color: '#FEF08A',
      textColor: '#1E293B',
      fontSize: 15,
      tags: [],
      reactions: {},
      dotVotes: [],
      createdBy: 'usr_1',
      createdByName: 'Alice',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    await new Promise((r) => setTimeout(r, 150));
    expect(c2.doc.getMap('elements').has('live_stk_1')).toBe(true);

    // 7. Create MCP Token & invoke Streamable HTTP MCP tool -> updates live board immediately!
    const tokRes = await fetch(`${baseUrl}/api/workspaces/${workspaceId}/mcp/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ name: 'Claude Desktop' }),
    });
    const { token: mcpToken } = (await tokRes.json()) as { token: string };

    const mcpCall = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${mcpToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'create_sticky_notes',
          arguments: {
            boardId: board.id,
            notes: [{ text: 'Added via MCP live!', x: 300, y: 300 }],
          },
        },
      }),
    });
    expect(mcpCall.status).toBe(200);
    await new Promise((r) => setTimeout(r, 150));

    let foundMcpNote = false;
    c2.doc.getMap('elements').forEach((val) => {
      const el = val as { type?: string; text?: string };
      if (el.type === 'sticky' && el.text === 'Added via MCP live!') foundMcpNote = true;
    });
    expect(foundMcpNote).toBe(true);

    // 8. Two-Way Sandbox Integration Push + External Status Change Syncing Back Live
    const intRes = await fetch(`${baseUrl}/api/workspaces/${workspaceId}/integrations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({ provider: 'sandbox', name: 'Local Jira/ADO Sandbox', projectKey: 'CS401' }),
    });
    const { integration } = (await intRes.json()) as { integration: { id: string } };

    const pushRes = await fetch(`${baseUrl}/api/boards/${board.id}/integrations/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
      body: JSON.stringify({
        integrationId: integration.id,
        elementId: 'live_stk_1',
        title: 'Live Note Sync Test',
        status: 'To Do',
      }),
    });
    expect(pushRes.status).toBe(200);
    const { link } = (await pushRes.json()) as { link: { externalId: string; externalKey: string } };
    expect(link.externalKey).toBe('CS401-1');

    const sbxPatch = await fetch(
      `${baseUrl}/api/workspaces/${workspaceId}/integrations/${integration.id}/sandbox-issues/${link.externalId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: ownerCookie },
        body: JSON.stringify({ title: 'Updated from Jira Sandbox!', status: 'Done' }),
      },
    );
    expect(sbxPatch.status).toBe(200);
    await new Promise((r) => setTimeout(r, 150));
    const syncedSticky = c2.doc.getMap('elements').get('live_stk_1') as { text: string };
    expect(syncedSticky.text).toBe('Updated from Jira Sandbox!');

    c1.ws.close();
    c2.ws.close();
  });
});
