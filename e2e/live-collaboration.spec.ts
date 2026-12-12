import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'playwright/test';
import { buildApp, type AppRuntime } from '../apps/server/src/index.js';

let runtime: AppRuntime;
let baseUrl = '';
let tmpDir = '';

test.beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openboard-e2e-'));
  runtime = await buildApp({
    nodeEnv: 'production',
    port: 0,
    host: '127.0.0.1',
    sqlitePath: path.join(tmpDir, 'e2e.db'),
    uploadDir: path.join(tmpDir, 'uploads'),
  });
  baseUrl = await runtime.app.listen({ port: 0, host: '127.0.0.1' });
});

test.afterAll(async () => {
  await runtime.roomManager.closeAll();
  await runtime.app.close();
  await runtime.db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('two live browser users collaborate over shared link with real-time canvas & poll updates', async ({ browser }) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();

  const errors: string[] = [];
  pageA.on('pageerror', (e) => errors.push(`A: ${e.message}`));
  pageB.on('pageerror', (e) => errors.push(`B: ${e.message}`));

  // 1. User A registers and opens the PM + Poll template
  await pageA.goto(baseUrl);
  await pageA.getByPlaceholder('Alex Rivera').fill('Alice Study');
  await pageA.getByPlaceholder('alex@university.edu').fill('alice-e2e@study.edu');
  await pageA.getByPlaceholder('••••••••').fill('secret123');
  await pageA.getByRole('button', { name: /Launch My Free Studio/i }).click();

  await expect(pageA.getByText('Instant Study & Work Templates')).toBeVisible();
  await pageA.getByRole('button', { name: /Project Kanban, Data Table/i }).click();

  await expect(pageA.getByText('Live', { exact: true })).toBeVisible();
  await expect(pageA.getByText('Design OAuth/SSO callback flow')).toBeVisible();

  // 2. Enable Share Link & grab URL
  await pageA.getByRole('button', { name: /^Share$/i }).click();
  await pageA.getByLabel('Enable live collaboration share link').check();
  await pageA.getByRole('button', { name: /Save Share Link Settings/i }).click();
  const shareInput = pageA.locator('input[readonly]');
  await expect(shareInput).toBeVisible();
  const shareUrl = await shareInput.inputValue();
  expect(shareUrl).toContain('/share/');
  await pageA.getByRole('button', { name: 'Close share modal' }).click();

  // 3. Guest User B opens the shared link and sees live board immediately
  await pageB.goto(shareUrl);
  await expect(pageB.getByText('Live', { exact: true })).toBeVisible();
  await expect(pageB.getByText('Design OAuth/SSO callback flow')).toBeVisible();

  // 4. User A runs AI Study Flashcards action -> User B sees Flashcards appear live without reload!
  await pageA.getByRole('button', { name: /^AI$/i }).click();
  await pageA.getByRole('button', { name: /Create Study Flashcard Deck/i }).click();
  await expect(pageB.getByText('Study Flashcards')).toBeVisible({ timeout: 10000 });

  // 5. Guest User B votes in the Live Poll -> User A sees vote count update live!
  await pageB.getByRole('button', { name: /System Architecture Review/i }).click();
  await expect(pageA.getByText('100% (1)')).toBeVisible({ timeout: 10000 });

  // 6. User A opens Prototype Player or Version History cleanly
  await pageA.getByRole('button', { name: 'Version History' }).click();
  await pageA.getByPlaceholder('Checkpoint label...').fill('E2E Verified Snapshot');
  await pageA.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(pageA.getByText('E2E Verified Snapshot')).toBeVisible();

  expect(errors).toEqual([]);
  await ctxA.close();
  await ctxB.close();
});
