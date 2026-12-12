import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { Pool } from 'pg';
import type { AppConfig } from './config.js';

export type DbParam = string | number | boolean | Uint8Array | Buffer | null | undefined;

export interface DbClient {
  driver: 'sqlite' | 'postgres';
  query<T = Record<string, unknown>>(sql: string, params?: DbParam[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, params?: DbParam[]): Promise<T | null>;
  run(sql: string, params?: DbParam[]): Promise<void>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

function normalizeSqliteParams(sql: string, params: DbParam[]): { sql: string; values: SQLInputValue[] } {
  const values: SQLInputValue[] = [];
  const translated = sql.replace(/\$(\d+)/g, (_match, idxStr: string) => {
    const idx = Number(idxStr) - 1;
    const raw = params[idx];
    if (typeof raw === 'boolean') {
      values.push(raw ? 1 : 0);
    } else if (raw === undefined) {
      values.push(null);
    } else {
      values.push(raw as SQLInputValue);
    }
    return '?';
  });
  return { sql: translated, values };
}

export async function createDbClient(config: AppConfig): Promise<DbClient> {
  if (config.databaseUrl.startsWith('postgres://') || config.databaseUrl.startsWith('postgresql://')) {
    const pool = new Pool({ connectionString: config.databaseUrl });
    const client: DbClient = {
      driver: 'postgres',
      async query<T>(sql: string, params: DbParam[] = []): Promise<T[]> {
        const res = await pool.query(sql, params as unknown[]);
        return res.rows as T[];
      },
      async get<T>(sql: string, params: DbParam[] = []): Promise<T | null> {
        const res = await pool.query(sql, params as unknown[]);
        return (res.rows[0] as T | undefined) ?? null;
      },
      async run(sql: string, params: DbParam[] = []): Promise<void> {
        await pool.query(sql, params as unknown[]);
      },
      async exec(sql: string): Promise<void> {
        await pool.query(sql);
      },
      async close(): Promise<void> {
        await pool.end();
      },
    };
    await initSchema(client);
    return client;
  }

  const sqlite = new DatabaseSync(config.sqlitePath);
  sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;');

  const client: DbClient = {
    driver: 'sqlite',
    async query<T>(sql: string, params: DbParam[] = []): Promise<T[]> {
      const { sql: q, values } = normalizeSqliteParams(sql, params);
      const stmt = sqlite.prepare(q);
      return stmt.all(...values) as T[];
    },
    async get<T>(sql: string, params: DbParam[] = []): Promise<T | null> {
      const { sql: q, values } = normalizeSqliteParams(sql, params);
      const stmt = sqlite.prepare(q);
      const row = stmt.get(...values) as T | undefined;
      return row ?? null;
    },
    async run(sql: string, params: DbParam[] = []): Promise<void> {
      const { sql: q, values } = normalizeSqliteParams(sql, params);
      const stmt = sqlite.prepare(q);
      stmt.run(...values);
    },
    async exec(sql: string): Promise<void> {
      sqlite.exec(sql);
    },
    async close(): Promise<void> {
      sqlite.close();
    },
  };

  await initSchema(client);
  return client;
}

async function initSchema(db: DbClient): Promise<void> {
  const blobType = db.driver === 'postgres' ? 'BYTEA' : 'BLOB';
  const boolIntType = db.driver === 'postgres' ? 'BOOLEAN' : 'INTEGER';
  const boolFalse = db.driver === 'postgres' ? 'FALSE' : '0';
  const boolTrue = db.driver === 'postgres' ? 'TRUE' : '1';

  const statements = [
    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE,
      name TEXT NOT NULL,
      avatar_color TEXT NOT NULL,
      password_hash TEXT,
      is_guest ${boolIntType} NOT NULL DEFAULT ${boolFalse},
      oidc_subject TEXT,
      created_at BIGINT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sso_config_encrypted TEXT,
      sso_domain TEXT,
      sso_enforced ${boolIntType} NOT NULL DEFAULT ${boolFalse},
      ai_config_encrypted TEXT,
      created_at BIGINT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS workspace_members (
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      joined_at BIGINT NOT NULL,
      PRIMARY KEY (workspace_id, user_id)
    )`,
    `CREATE TABLE IF NOT EXISTS folders (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#6366F1',
      created_at BIGINT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS user_groups (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS user_group_members (
      group_id TEXT NOT NULL REFERENCES user_groups(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      added_at BIGINT NOT NULL,
      PRIMARY KEY (group_id, user_id)
    )`,
    `CREATE TABLE IF NOT EXISTS boards (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      visibility TEXT NOT NULL DEFAULT 'workspace',
      default_link_role TEXT NOT NULL DEFAULT 'editor',
      link_token TEXT UNIQUE,
      link_passcode_hash TEXT,
      link_expires_at BIGINT,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS board_permissions (
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      subject_type TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      role TEXT NOT NULL,
      PRIMARY KEY (board_id, subject_type, subject_id)
    )`,
    `CREATE TABLE IF NOT EXISTS board_snapshots (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      yjs_state ${blobType} NOT NULL,
      label TEXT NOT NULL DEFAULT 'Auto checkpoint',
      is_auto ${boolIntType} NOT NULL DEFAULT ${boolTrue},
      created_by TEXT,
      created_at BIGINT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS board_assets (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes BIGINT NOT NULL,
      storage_path TEXT NOT NULL,
      data_bytes ${blobType},
      created_by TEXT NOT NULL,
      created_at BIGINT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      element_id TEXT,
      x DOUBLE PRECISION NOT NULL,
      y DOUBLE PRECISION NOT NULL,
      author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      author_name TEXT NOT NULL,
      body TEXT NOT NULL,
      parent_id TEXT,
      resolved ${boolIntType} NOT NULL DEFAULT ${boolFalse},
      created_at BIGINT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS mcp_tokens (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      token_prefix TEXT NOT NULL,
      scopes TEXT NOT NULL DEFAULT 'read,write',
      last_used_at BIGINT,
      created_at BIGINT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS mcp_audit_logs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      token_id TEXT,
      tool_name TEXT NOT NULL,
      board_id TEXT,
      status TEXT NOT NULL,
      duration_ms INTEGER NOT NULL,
      detail TEXT,
      created_at BIGINT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS integrations (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      name TEXT NOT NULL,
      base_url TEXT NOT NULL DEFAULT '',
      project_key TEXT NOT NULL DEFAULT '',
      config_encrypted TEXT NOT NULL,
      status_mapping_json TEXT NOT NULL DEFAULT '{}',
      webhook_secret TEXT NOT NULL,
      enabled ${boolIntType} NOT NULL DEFAULT ${boolTrue},
      created_at BIGINT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS integration_links (
      id TEXT PRIMARY KEY,
      integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
      board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      element_id TEXT NOT NULL,
      sub_item_id TEXT,
      external_id TEXT NOT NULL,
      external_key TEXT NOT NULL,
      external_url TEXT NOT NULL DEFAULT '',
      sync_status TEXT NOT NULL DEFAULT 'synced',
      last_synced_at BIGINT NOT NULL,
      UNIQUE (board_id, element_id, sub_item_id)
    )`,
    `CREATE TABLE IF NOT EXISTS sandbox_issues (
      id TEXT PRIMARY KEY,
      integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      issue_key TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'To Do',
      priority TEXT NOT NULL DEFAULT 'Medium',
      assignee TEXT NOT NULL DEFAULT '',
      updated_at BIGINT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_boards_workspace ON boards(workspace_id, updated_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_snapshots_board ON board_snapshots(board_id, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_comments_board ON comments(board_id, created_at ASC)`,
    `CREATE INDEX IF NOT EXISTS idx_mcp_logs_ws ON mcp_audit_logs(workspace_id, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_integration_links_ext ON integration_links(integration_id, external_key)`,
  ];

  for (const sql of statements) {
    await db.exec(sql);
  }
}
