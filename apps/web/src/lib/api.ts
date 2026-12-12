import type {
  BoardElement,
  BoardRole,
  BoardSessionMeta,
  BoardSummary,
  UserProfile,
  WorkspaceSummary,
} from '@openboard/shared';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public data?: Record<string, unknown>,
  ) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {};
  if (!(init?.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      ...headers,
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    throw new ApiError(res.status, String(data.error || `Request failed (${res.status})`), data);
  }
  return data as T;
}

export interface WorkspaceMemberDto {
  userId: string;
  role: string;
  joinedAt: number;
  name: string;
  email: string | null;
  avatarColor: string;
  isGuest: boolean;
}

export interface UserGroupDto {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  createdAt: number;
  members: Array<{ userId: string; name: string; email: string | null; avatarColor: string }>;
}

export interface FolderDto {
  id: string;
  workspace_id: string;
  name: string;
  color: string;
  created_at: number;
}

export interface CommentDto {
  id: string;
  boardId: string;
  elementId: string | null;
  x: number;
  y: number;
  authorId: string;
  authorName: string;
  body: string;
  parentId: string | null;
  resolved: boolean;
  createdAt: number;
}

export interface VersionDto {
  id: string;
  label: string;
  isAuto: boolean;
  createdBy: string | null;
  createdAt: number;
}

export interface McpTokenDto {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  lastUsedAt: number | null;
  createdAt: number;
}

export interface IntegrationDto {
  id: string;
  workspaceId: string;
  provider: 'jira' | 'azure_devops' | 'github' | 'sandbox';
  name: string;
  baseUrl: string;
  projectKey: string;
  webhookUrl: string;
  enabled: boolean;
  createdAt: number;
}

export const api = {
  // Auth
  me: () => request<{ user: UserProfile | null }>('/api/auth/me'),
  login: (email: string, password: string) =>
    request<{ user: UserProfile }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  register: (name: string, email: string, password: string) =>
    request<{ user: UserProfile }>('/api/auth/register', { method: 'POST', body: JSON.stringify({ name, email, password }) }),
  guest: (name?: string) =>
    request<{ user: UserProfile }>('/api/auth/guest', { method: 'POST', body: JSON.stringify({ name }) }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  oidcProviders: () =>
    request<{ providers: Array<{ workspaceId: string; workspaceName: string; workspaceSlug: string; domain: string | null }> }>(
      '/api/auth/oidc/providers',
    ),

  // Workspaces
  listWorkspaces: () => request<{ workspaces: WorkspaceSummary[] }>('/api/workspaces'),
  createWorkspace: (name: string) =>
    request<{ workspace: WorkspaceSummary }>('/api/workspaces', { method: 'POST', body: JSON.stringify({ name }) }),
  listFolders: (wsId: string) => request<{ folders: FolderDto[] }>(`/api/workspaces/${wsId}/folders`),
  createFolder: (wsId: string, name: string, color: string) =>
    request<{ folder: FolderDto }>(`/api/workspaces/${wsId}/folders`, { method: 'POST', body: JSON.stringify({ name, color }) }),
  listMembers: (wsId: string) => request<{ members: WorkspaceMemberDto[] }>(`/api/workspaces/${wsId}/members`),
  inviteMember: (wsId: string, email: string, role: string, name?: string) =>
    request<{ member: WorkspaceMemberDto }>(`/api/workspaces/${wsId}/members`, {
      method: 'POST',
      body: JSON.stringify({ email, role, name }),
    }),
  removeMember: (wsId: string, userId: string) =>
    request<{ ok: boolean }>(`/api/workspaces/${wsId}/members/${userId}`, { method: 'DELETE' }),
  listGroups: (wsId: string) => request<{ groups: UserGroupDto[] }>(`/api/workspaces/${wsId}/groups`),
  createGroup: (wsId: string, name: string, description: string, memberIds: string[]) =>
    request<{ id: string }>(`/api/workspaces/${wsId}/groups`, {
      method: 'POST',
      body: JSON.stringify({ name, description, memberIds }),
    }),
  addGroupMember: (wsId: string, groupId: string, userId: string) =>
    request<{ ok: boolean }>(`/api/workspaces/${wsId}/groups/${groupId}/members`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    }),
  removeGroupMember: (wsId: string, groupId: string, userId: string) =>
    request<{ ok: boolean }>(`/api/workspaces/${wsId}/groups/${groupId}/members/${userId}`, { method: 'DELETE' }),
  deleteGroup: (wsId: string, groupId: string) =>
    request<{ ok: boolean }>(`/api/workspaces/${wsId}/groups/${groupId}`, { method: 'DELETE' }),

  // SSO & AI Settings
  getSsoSettings: (wsId: string) =>
    request<{
      configured: boolean;
      issuer?: string;
      clientId?: string;
      hasClientSecret?: boolean;
      redirectUri?: string;
      defaultRole?: string;
      ssoDomain?: string;
      ssoEnforced?: boolean;
    }>(`/api/workspaces/${wsId}/settings/sso`),
  saveSsoSettings: (wsId: string, payload: Record<string, unknown>) =>
    request(`/api/workspaces/${wsId}/settings/sso`, { method: 'PUT', body: JSON.stringify(payload) }),
  getAiSettings: (wsId: string) =>
    request<{ provider: string; model: string; baseUrl: string; hasApiKey: boolean; creditsRemaining: string }>(
      `/api/workspaces/${wsId}/settings/ai`,
    ),
  saveAiSettings: (wsId: string, payload: Record<string, unknown>) =>
    request(`/api/workspaces/${wsId}/settings/ai`, { method: 'PUT', body: JSON.stringify(payload) }),
  listOllamaModels: (wsId: string) =>
    request<{ models: string[]; ollamaReachable: boolean }>(`/api/workspaces/${wsId}/ai/models`),

  // Boards
  listBoards: (wsId: string, q?: string, folderId?: string) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (folderId) params.set('folderId', folderId);
    const qs = params.toString();
    return request<{ boards: BoardSummary[] }>(`/api/workspaces/${wsId}/boards${qs ? `?${qs}` : ''}`);
  },
  createBoard: (payload: { workspaceId: string; title: string; templateId?: string; folderId?: string | null; visibility?: string }) =>
    request<{ board: BoardSummary }>('/api/boards', { method: 'POST', body: JSON.stringify(payload) }),
  getBoard: (boardId: string, shareToken?: string | null) =>
    request<{ board: BoardSummary; snapshot: { elements: BoardElement[]; meta: BoardSessionMeta } }>(
      `/api/boards/${boardId}${shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : ''}`,
    ),
  resolveShare: (token: string) =>
    request<{ boardId: string; title: string; workspaceId: string; requiresPasscode: boolean; effectiveRole: BoardRole | null }>(
      `/api/share/${token}`,
    ),
  unlockBoard: (boardId: string, shareToken: string, passcode: string) =>
    request<{ ok: boolean }>(`/api/boards/${boardId}/unlock`, {
      method: 'POST',
      body: JSON.stringify({ shareToken, passcode }),
    }),
  updateBoard: (boardId: string, payload: { title?: string; folderId?: string | null; visibility?: string }) =>
    request<{ board: BoardSummary }>(`/api/boards/${boardId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  duplicateBoard: (boardId: string) =>
    request<{ board: BoardSummary }>(`/api/boards/${boardId}/duplicate`, { method: 'POST' }),
  deleteBoard: (boardId: string) => request<{ ok: boolean }>(`/api/boards/${boardId}`, { method: 'DELETE' }),
  configureShareLink: (boardId: string, payload: Record<string, unknown>) =>
    request<{ board: BoardSummary }>(`/api/boards/${boardId}/share-link`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getBoardPermissions: (boardId: string) =>
    request<{ permissions: Array<{ subject_type: 'user' | 'group'; subject_id: string; role: BoardRole }> }>(
      `/api/boards/${boardId}/permissions`,
    ),
  setBoardPermission: (boardId: string, subjectType: 'user' | 'group', subjectId: string, role: BoardRole | null) =>
    request<{ ok: boolean }>(`/api/boards/${boardId}/permissions`, {
      method: 'PUT',
      body: JSON.stringify({ subjectType, subjectId, role }),
    }),

  // Versions & Comments & Assets
  listVersions: (boardId: string, shareToken?: string | null) =>
    request<{ versions: VersionDto[] }>(
      `/api/boards/${boardId}/versions${shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : ''}`,
    ),
  createVersion: (boardId: string, label: string) =>
    request<{ id: string; label: string }>(`/api/boards/${boardId}/versions`, {
      method: 'POST',
      body: JSON.stringify({ label }),
    }),
  restoreVersion: (boardId: string, versionId: string) =>
    request<{ ok: boolean }>(`/api/boards/${boardId}/versions/${versionId}/restore`, { method: 'POST' }),
  listComments: (boardId: string, shareToken?: string | null) =>
    request<{ comments: CommentDto[] }>(
      `/api/boards/${boardId}/comments${shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : ''}`,
    ),
  createComment: (boardId: string, payload: { elementId?: string | null; x: number; y: number; body: string; parentId?: string | null }, shareToken?: string | null) =>
    request<{ comment: CommentDto }>(
      `/api/boards/${boardId}/comments${shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : ''}`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  resolveComment: (boardId: string, commentId: string, resolved: boolean, shareToken?: string | null) =>
    request<{ ok: boolean }>(
      `/api/boards/${boardId}/comments/${commentId}${shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : ''}`,
      { method: 'PATCH', body: JSON.stringify({ resolved }) },
    ),
  uploadAsset: (boardId: string, file: File | Blob, filename?: string, shareToken?: string | null) => {
    const fd = new FormData();
    fd.append('file', file, filename || (file instanceof File ? file.name : 'upload.png'));
    return request<{ assetId: string; url: string; filename: string; mimeType: string }>(
      `/api/boards/${boardId}/assets${shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : ''}`,
      { method: 'POST', body: fd },
    );
  },

  // Live Activities
  votePoll: (boardId: string, elementId: string, optionId: string, shareToken?: string | null) =>
    request<{ ok: boolean }>(
      `/api/boards/${boardId}/activities/poll-vote${shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : ''}`,
      { method: 'POST', body: JSON.stringify({ elementId, optionId }) },
    ),
  answerQuiz: (boardId: string, elementId: string, questionId: string, optionIndex: number, timeMs: number, shareToken?: string | null) =>
    request<{ ok: boolean }>(
      `/api/boards/${boardId}/activities/quiz-answer${shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : ''}`,
      { method: 'POST', body: JSON.stringify({ elementId, questionId, optionIndex, timeMs }) },
    ),
  toggleDotVote: (boardId: string, elementId: string, shareToken?: string | null) =>
    request<{ ok: boolean }>(
      `/api/boards/${boardId}/activities/dot-vote${shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : ''}`,
      { method: 'POST', body: JSON.stringify({ elementId }) },
    ),

  // AI Actions & Workflows
  runAiAction: (
    boardId: string,
    payload: { action: string; prompt?: string; selectedIds?: string[]; origin?: { x: number; y: number } },
  ) =>
    request<{ createdCount: number; providerUsed: string; fallbackUsed: boolean }>(`/api/boards/${boardId}/ai/action`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  runAiWorkflow: (boardId: string, workflowElementId: string, selectedIds: string[] = []) =>
    request<{ ok: boolean; spawnedCount: number; providerUsed: string }>(`/api/boards/${boardId}/ai/workflow`, {
      method: 'POST',
      body: JSON.stringify({ workflowElementId, selectedIds }),
    }),

  // MCP
  listMcpTokens: (wsId: string) =>
    request<{ tokens: McpTokenDto[]; dailyLimit: string | number; endpoint: string }>(
      `/api/workspaces/${wsId}/mcp/tokens`,
    ),
  createMcpToken: (wsId: string, name: string, scopes: string[] = ['read', 'write']) =>
    request<{ id: string; token: string; tokenPrefix: string; name: string }>(`/api/workspaces/${wsId}/mcp/tokens`, {
      method: 'POST',
      body: JSON.stringify({ name, scopes }),
    }),
  deleteMcpToken: (wsId: string, tokenId: string) =>
    request<{ ok: boolean }>(`/api/workspaces/${wsId}/mcp/tokens/${tokenId}`, { method: 'DELETE' }),
  listMcpLogs: (wsId: string) =>
    request<{ logs: Array<{ id: string; toolName: string; boardId: string | null; status: string; durationMs: number; detail: string | null; createdAt: number }> }>(
      `/api/workspaces/${wsId}/mcp/logs`,
    ),

  // Integrations
  listIntegrations: (wsId: string) =>
    request<{ integrations: IntegrationDto[] }>(`/api/workspaces/${wsId}/integrations`),
  createIntegration: (wsId: string, payload: Record<string, unknown>) =>
    request<{ integration: IntegrationDto }>(`/api/workspaces/${wsId}/integrations`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteIntegration: (wsId: string, integrationId: string) =>
    request<{ ok: boolean }>(`/api/workspaces/${wsId}/integrations/${integrationId}`, { method: 'DELETE' }),
  pushToIntegration: (boardId: string, payload: Record<string, unknown>) =>
    request<{ link: Record<string, unknown> }>(`/api/boards/${boardId}/integrations/push`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listSandboxIssues: (wsId: string, integrationId: string) =>
    request<{ issues: Array<{ id: string; issue_key: string; title: string; status: string; priority: string; updated_at: number }> }>(
      `/api/workspaces/${wsId}/integrations/${integrationId}/sandbox-issues`,
    ),
  updateSandboxIssue: (wsId: string, integrationId: string, issueId: string, payload: { title?: string; status?: string; priority?: string }) =>
    request<{ ok: boolean; syncedBoards: number }>(
      `/api/workspaces/${wsId}/integrations/${integrationId}/sandbox-issues/${issueId}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
};
