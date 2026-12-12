import fs from 'node:fs';
import path from 'node:path';

export interface AppConfig {
  nodeEnv: string;
  port: number;
  host: string;
  appOrigin: string;
  sqlitePath: string;
  databaseUrl: string;
  sessionSecret: string;
  encryptionKey: string;
  uploadDir: string;
  maxUploadBytes: number;
  ollamaBaseUrl: string;
  openaiApiKey: string;
  anthropicApiKey: string;
  geminiApiKey: string;
  oidcIssuer: string;
  oidcClientId: string;
  oidcClientSecret: string;
  oidcRedirectUri: string;
  mcpRateLimitPerDay: number;
}

export function loadConfig(): AppConfig {
  const cwd = process.cwd();
  const rootDir = cwd.endsWith('server') ? path.resolve(cwd, '../..') : cwd;
  const databaseUrl = process.env.DATABASE_URL || '';
  const isServerless = Boolean(process.env.VERCEL);
  const sqlitePath = isServerless
    ? '/tmp/openboard.db'
    : path.resolve(rootDir, process.env.SQLITE_PATH || './data/openboard.db');
  const uploadDir = isServerless
    ? '/tmp/openboard-uploads'
    : path.resolve(rootDir, process.env.UPLOAD_DIR || './data/uploads');

  if (!isServerless && !databaseUrl) {
    fs.mkdirSync(path.dirname(sqlitePath), { recursive: true });
  }
  if (!isServerless) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }

  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    port: Number(process.env.PORT || 4000),
    host: process.env.HOST || '0.0.0.0',
    appOrigin:
      process.env.APP_ORIGIN ||
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:5173'),
    sqlitePath,
    databaseUrl,
    sessionSecret: process.env.SESSION_SECRET || 'dev-session-secret-change-in-production-32-chars-min',
    encryptionKey: process.env.ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    uploadDir,
    maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 50) * 1024 * 1024,
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    oidcIssuer: process.env.OIDC_ISSUER || '',
    oidcClientId: process.env.OIDC_CLIENT_ID || '',
    oidcClientSecret: process.env.OIDC_CLIENT_SECRET || '',
    oidcRedirectUri: process.env.OIDC_REDIRECT_URI || 'http://localhost:5173/api/auth/oidc/callback',
    mcpRateLimitPerDay: Number(process.env.MCP_RATE_LIMIT_PER_DAY || 0),
  };
}
