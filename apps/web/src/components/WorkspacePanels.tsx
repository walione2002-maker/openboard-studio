import React, { useEffect, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Key,
  Link2,
  Plus,
  RefreshCw,
  Shield,
  Terminal,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import type { WorkspaceSummary } from '@openboard/shared';
import { api, type IntegrationDto, type McpTokenDto, type UserGroupDto, type WorkspaceMemberDto } from '../lib/api.js';

interface WorkspacePanelsProps {
  workspace: WorkspaceSummary;
  tab: 'members' | 'groups' | 'sso' | 'ai' | 'mcp' | 'integrations';
}

export const WorkspacePanels: React.FC<WorkspacePanelsProps> = ({ workspace, tab }) => {
  const [members, setMembers] = useState<WorkspaceMemberDto[]>([]);
  const [groups, setGroups] = useState<UserGroupDto[]>([]);
  const [mcpTokens, setMcpTokens] = useState<McpTokenDto[]>([]);
  const [mcpLogs, setMcpLogs] = useState<
    Array<{ id: string; toolName: string; boardId: string | null; status: string; durationMs: number; detail: string | null; createdAt: number }>
  >([]);
  const [mcpEndpoint, setMcpEndpoint] = useState('');
  const [newTokenRaw, setNewTokenRaw] = useState('');
  const [integrations, setIntegrations] = useState<IntegrationDto[]>([]);
  const [sandboxIssues, setSandboxIssues] = useState<
    Record<string, Array<{ id: string; issue_key: string; title: string; status: string; priority: string }>>
  >({});

  // Form states
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'member' | 'guest' | 'admin'>('member');
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');

  // SSO form
  const [ssoIssuer, setSsoIssuer] = useState('');
  const [ssoClientId, setSsoClientId] = useState('');
  const [ssoSecret, setSsoSecret] = useState('');
  const [ssoDomain, setSsoDomain] = useState('');
  const [ssoEnforced, setSsoEnforced] = useState(false);
  const [ssoConfigured, setSsoConfigured] = useState(false);

  // AI form
  const [aiProvider, setAiProvider] = useState('ollama');
  const [aiModel, setAiModel] = useState('llama3.2');
  const [aiBaseUrl, setAiBaseUrl] = useState('http://127.0.0.1:11434');
  const [aiKey, setAiKey] = useState('');
  const [aiHasKey, setAiHasKey] = useState(false);
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [ollamaOnline, setOllamaOnline] = useState(false);

  // MCP form
  const [tokenName, setTokenName] = useState('Claude Desktop');
  const [copiedId, setCopiedId] = useState('');

  // Integration form
  const [intProvider, setIntProvider] = useState<'sandbox' | 'jira' | 'azure_devops' | 'github'>('sandbox');
  const [intName, setIntName] = useState('Jira / ADO Sandbox');
  const [intBaseUrl, setIntBaseUrl] = useState('');
  const [intProjectKey, setIntProjectKey] = useState('STUDY');
  const [intEmail, setIntEmail] = useState('');
  const [intToken, setIntToken] = useState('');

  const [notice, setNotice] = useState('');

  const isAdmin = workspace.role === 'owner' || workspace.role === 'admin';

  useEffect(() => {
    setNotice('');
    if (tab === 'members' || tab === 'groups') {
      void api.listMembers(workspace.id).then((r) => setMembers(r.members)).catch(() => {});
    }
    if (tab === 'groups') {
      void api.listGroups(workspace.id).then((r) => setGroups(r.groups)).catch(() => {});
    }
    if (tab === 'sso' && isAdmin) {
      void api.getSsoSettings(workspace.id).then((r) => {
        setSsoConfigured(r.configured);
        setSsoIssuer(r.issuer || '');
        setSsoClientId(r.clientId || '');
        setSsoDomain(r.ssoDomain || '');
        setSsoEnforced(Boolean(r.ssoEnforced));
      }).catch(() => {});
    }
    if (tab === 'ai') {
      void api.getAiSettings(workspace.id).then((r) => {
        setAiProvider(r.provider);
        setAiModel(r.model);
        setAiBaseUrl(r.baseUrl || '');
        setAiHasKey(r.hasApiKey);
      }).catch(() => {});
      void api.listOllamaModels(workspace.id).then((r) => {
        setOllamaModels(r.models);
        setOllamaOnline(r.ollamaReachable);
      }).catch(() => {});
    }
    if (tab === 'mcp') {
      void api.listMcpTokens(workspace.id).then((r) => {
        setMcpTokens(r.tokens);
        setMcpEndpoint(r.endpoint);
      }).catch(() => {});
      void api.listMcpLogs(workspace.id).then((r) => setMcpLogs(r.logs)).catch(() => {});
    }
    if (tab === 'integrations') {
      void loadIntegrations();
    }
  }, [tab, workspace.id]);

  async function loadIntegrations() {
    const res = await api.listIntegrations(workspace.id);
    setIntegrations(res.integrations);
    for (const i of res.integrations) {
      if (i.provider === 'sandbox') {
        const sbx = await api.listSandboxIssues(workspace.id, i.id);
        setSandboxIssues((prev) => ({ ...prev, [i.id]: sbx.issues }));
      }
    }
  }

  function flash(msg: string) {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3500);
  }

  function copyText(text: string, id: string) {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(''), 1800);
  }

  return (
    <div className="space-y-6">
      {notice && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium">
          {notice}
        </div>
      )}

      {tab === 'members' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Unlimited Members & Guests</h2>
              <p className="text-xs text-slate-500">Invite as many collaborators, students, and guests as you want — zero seat fees.</p>
            </div>
            <span className="px-3 py-1 rounded-full bg-indigo-50 text-indigo-700 text-xs font-semibold">
              {members.length} Active
            </span>
          </div>

          {isAdmin && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await api.inviteMember(workspace.id, inviteEmail, inviteRole);
                setInviteEmail('');
                const r = await api.listMembers(workspace.id);
                setMembers(r.members);
                flash('Collaborator added to workspace.');
              }}
              className="flex flex-wrap gap-2"
            >
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="teammate@company.com"
                className="flex-1 min-w-[220px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as 'member' | 'guest' | 'admin')}
                className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              >
                <option value="member">Member (Full Edit)</option>
                <option value="guest">Guest (Free Unlimited)</option>
                <option value="admin">Admin</option>
              </select>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold flex items-center gap-1.5"
              >
                <UserPlus className="w-4 h-4" />
                Add
              </button>
            </form>
          )}

          <div className="divide-y divide-slate-100">
            {members.map((m) => (
              <div key={m.userId} className="py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className="w-9 h-9 rounded-full flex items-center justify-center text-white text-sm font-bold"
                    style={{ backgroundColor: m.avatarColor }}
                  >
                    {m.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{m.name}</div>
                    <div className="text-xs text-slate-500">{m.email || 'Guest link collaborator'}</div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold uppercase">
                    {m.role}
                  </span>
                  {isAdmin && m.role !== 'owner' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.removeMember(workspace.id, m.userId);
                        setMembers((prev) => prev.filter((x) => x.userId !== m.userId));
                      }}
                      className="p-1.5 text-slate-400 hover:text-rose-600"
                      title="Remove member"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'groups' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
          <div>
            <h2 className="text-lg font-bold text-slate-900">User Groups</h2>
            <p className="text-xs text-slate-500">Organize students, study cohorts, or engineering squads and share boards with entire groups.</p>
          </div>

          {isAdmin && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await api.createGroup(workspace.id, groupName, groupDesc, []);
                setGroupName('');
                setGroupDesc('');
                const r = await api.listGroups(workspace.id);
                setGroups(r.groups);
                flash('User group created.');
              }}
              className="grid grid-cols-1 md:grid-cols-3 gap-2"
            >
              <input
                type="text"
                required
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="Group name (e.g. CS 401 Study Team)"
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <input
                type="text"
                value={groupDesc}
                onChange={(e) => setGroupDesc(e.target.value)}
                placeholder="Description"
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                Create Group
              </button>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {groups.map((g) => (
              <div key={g.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-indigo-600" />
                    <div>
                      <div className="font-semibold text-sm text-slate-900">{g.name}</div>
                      <div className="text-xs text-slate-500">{g.description || 'No description'}</div>
                    </div>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteGroup(workspace.id, g.id);
                        setGroups((prev) => prev.filter((x) => x.id !== g.id));
                      }}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {g.members.map((gm) => (
                    <span
                      key={gm.userId}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-slate-200 text-xs font-medium"
                    >
                      {gm.name}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.removeGroupMember(workspace.id, g.id, gm.userId);
                            const r = await api.listGroups(workspace.id);
                            setGroups(r.groups);
                          }}
                          className="text-slate-400 hover:text-rose-600 ml-0.5"
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>

                {isAdmin && members.length > 0 && (
                  <select
                    defaultValue=""
                    onChange={async (e) => {
                      const uid = e.target.value;
                      if (!uid) return;
                      await api.addGroupMember(workspace.id, g.id, uid);
                      const r = await api.listGroups(workspace.id);
                      setGroups(r.groups);
                      e.target.value = '';
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                  >
                    <option value="">+ Add workspace member to group...</option>
                    {members
                      .filter((m) => !g.members.some((gm) => gm.userId === m.userId))
                      .map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.name} ({m.email || 'Guest'})
                        </option>
                      ))}
                  </select>
                )}
              </div>
            ))}
            {groups.length === 0 && (
              <div className="text-sm text-slate-500 col-span-2">No user groups created yet.</div>
            )}
          </div>
        </div>
      )}

      {tab === 'sso' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Shield className="w-5 h-5 text-indigo-600" />
                Single Sign-On (OpenID Connect SSO)
              </h2>
              <p className="text-xs text-slate-500">Connect Google Workspace, Microsoft Entra ID, Okta, Keycloak, or Authentik with PKCE.</p>
            </div>
            <span
              className={`px-3 py-1 rounded-full text-xs font-semibold ${
                ssoConfigured ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
              }`}
            >
              {ssoConfigured ? 'SSO Active' : 'Not Configured'}
            </span>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs flex items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-slate-700">Callback / Redirect URI: </span>
              <code className="text-indigo-700">{window.location.origin}/api/auth/oidc/callback</code>
            </div>
            <button
              type="button"
              onClick={() => copyText(`${window.location.origin}/api/auth/oidc/callback`, 'sso-cb')}
              className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-semibold"
            >
              {copiedId === 'sso-cb' ? 'Copied' : 'Copy'}
            </button>
          </div>

          {!isAdmin ? (
            <div className="text-sm text-slate-500">Workspace admin access is required to modify SSO settings.</div>
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await api.saveSsoSettings(workspace.id, {
                  enabled: true,
                  issuer: ssoIssuer,
                  clientId: ssoClientId,
                  clientSecret: ssoSecret || undefined,
                  ssoDomain,
                  ssoEnforced,
                });
                setSsoConfigured(true);
                setSsoSecret('');
                flash('OIDC SSO settings saved & encrypted.');
              }}
              className="space-y-4"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">OIDC Issuer URL</label>
                  <input
                    type="url"
                    required
                    value={ssoIssuer}
                    onChange={(e) => setSsoIssuer(e.target.value)}
                    placeholder="https://accounts.google.com"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Client ID</label>
                  <input
                    type="text"
                    required
                    value={ssoClientId}
                    onChange={(e) => setSsoClientId(e.target.value)}
                    placeholder="client-id-from-idp"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Client Secret</label>
                  <input
                    type="password"
                    value={ssoSecret}
                    onChange={(e) => setSsoSecret(e.target.value)}
                    placeholder={ssoConfigured ? '•••••••• (unchanged if blank)' : 'Enter client secret'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Verified Email Domain (Optional)</label>
                  <input
                    type="text"
                    value={ssoDomain}
                    onChange={(e) => setSsoDomain(e.target.value)}
                    placeholder="university.edu"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={ssoEnforced}
                  onChange={(e) => setSsoEnforced(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Enforce SSO login for users matching this email domain
              </label>
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold"
                >
                  Save OIDC Configuration
                </button>
                {ssoConfigured && (
                  <button
                    type="button"
                    onClick={async () => {
                      await api.saveSsoSettings(workspace.id, { enabled: false });
                      setSsoConfigured(false);
                      flash('SSO disabled.');
                    }}
                    className="px-4 py-2 rounded-xl border border-rose-200 text-rose-700 hover:bg-rose-50 text-sm font-semibold"
                  >
                    Disable SSO
                  </button>
                )}
              </div>
            </form>
          )}
        </div>
      )}

      {tab === 'ai' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Bot className="w-5 h-5 text-indigo-600" />
                Unlimited AI Providers (Free Local Ollama & BYOK)
              </h2>
              <p className="text-xs text-slate-500">
                No 50-credit caps! Run 100% free locally with Ollama or bring your own Gemini / OpenAI / Claude key.
              </p>
            </div>
            <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold">
              Unlimited Credits
            </span>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await api.saveAiSettings(workspace.id, {
                provider: aiProvider,
                model: aiModel,
                baseUrl: aiBaseUrl,
                apiKey: aiKey || undefined,
              });
              setAiKey('');
              setAiHasKey(true);
              flash('AI provider configuration saved.');
            }}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Provider</label>
                <select
                  value={aiProvider}
                  onChange={(e) => {
                    const next = e.target.value;
                    setAiProvider(next);
                    if (next === 'ollama') {
                      setAiModel(ollamaModels[0] || 'llama3.2');
                      setAiBaseUrl('http://127.0.0.1:11434');
                    } else if (next === 'gemini') {
                      setAiModel('gemini-2.5-flash');
                    } else if (next === 'openai') {
                      setAiModel('gpt-4o-mini');
                    } else if (next === 'anthropic') {
                      setAiModel('claude-3-5-sonnet-latest');
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="ollama">Ollama (100% Free Local Offline)</option>
                  <option value="gemini">Google Gemini (BYOK)</option>
                  <option value="openai">OpenAI (BYOK)</option>
                  <option value="anthropic">Anthropic Claude (BYOK)</option>
                  <option value="openai_compatible">OpenAI-Compatible Endpoint</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Model Name</label>
                <input
                  type="text"
                  value={aiModel}
                  onChange={(e) => setAiModel(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                {aiProvider === 'ollama' && ollamaOnline && ollamaModels.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {ollamaModels.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setAiModel(m)}
                        className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[11px] font-medium hover:bg-indigo-100"
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {(aiProvider === 'ollama' || aiProvider === 'openai_compatible') && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Base URL</label>
                  <input
                    type="text"
                    value={aiBaseUrl}
                    onChange={(e) => setAiBaseUrl(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
              )}

              {aiProvider !== 'ollama' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">API Key (AES-256 Encrypted)</label>
                  <input
                    type="password"
                    value={aiKey}
                    onChange={(e) => setAiKey(e.target.value)}
                    placeholder={aiHasKey ? '•••••••• (saved)' : 'Paste API key'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
              )}
            </div>

            {isAdmin && (
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold"
              >
                Save AI Settings
              </button>
            )}
          </form>
        </div>
      )}

      {tab === 'mcp' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Terminal className="w-5 h-5 text-indigo-600" />
                MCP Server for Claude, ChatGPT & Coding Agents
              </h2>
              <p className="text-xs text-slate-500">
                External AI tools connect over Streamable HTTP and push live diagrams, tables, stickies, and flashcards directly onto open boards.
              </p>
            </div>
            <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold">
              Unlimited Calls/Day
            </span>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await api.createMcpToken(workspace.id, tokenName);
              setNewTokenRaw(res.token);
              const list = await api.listMcpTokens(workspace.id);
              setMcpTokens(list.tokens);
              flash('MCP access token created. Copy it now!');
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              required
              value={tokenName}
              onChange={(e) => setTokenName(e.target.value)}
              placeholder="Client label (e.g. Claude Desktop)"
              className="flex-1 px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold flex items-center gap-1.5"
            >
              <Key className="w-4 h-4" />
              Generate Token
            </button>
          </form>

          {newTokenRaw && (
            <div className="p-4 rounded-xl bg-slate-900 text-slate-100 space-y-2">
              <div className="flex items-center justify-between text-xs text-emerald-300 font-semibold">
                <span>New MCP Token (copy & paste into Claude / ChatGPT / Cursor)</span>
                <button
                  type="button"
                  onClick={() => copyText(newTokenRaw, 'new-mcp')}
                  className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-white flex items-center gap-1"
                >
                  {copiedId === 'new-mcp' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  Copy Token
                </button>
              </div>
              <code className="block text-xs break-all text-amber-300">{newTokenRaw}</code>
            </div>
          )}

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700">MCP Client Config Snippet (Streamable HTTP)</span>
              <button
                type="button"
                onClick={() =>
                  copyText(
                    JSON.stringify(
                      {
                        mcpServers: {
                          openboard: {
                            type: 'http',
                            url: `${window.location.origin}/mcp`,
                            headers: { Authorization: `Bearer ${newTokenRaw || '<YOUR_MCP_TOKEN>'}` },
                          },
                        },
                      },
                      null,
                      2,
                    ),
                    'mcp-cfg',
                  )
                }
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
              >
                {copiedId === 'mcp-cfg' ? 'Copied JSON!' : 'Copy Config JSON'}
              </button>
            </div>
            <pre className="text-[11px] bg-slate-900 text-slate-200 p-3 rounded-lg overflow-x-auto">
{JSON.stringify(
  {
    mcpServers: {
      openboard: {
        type: 'http',
        url: mcpEndpoint || `${window.location.origin}/mcp`,
        headers: { Authorization: `Bearer ${newTokenRaw || '<YOUR_MCP_TOKEN>'}` },
      },
    },
  },
  null,
  2,
)}
            </pre>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-bold text-slate-700 uppercase mb-3">Active Tokens</div>
              <div className="space-y-2">
                {mcpTokens.map((t) => (
                  <div key={t.id} className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 last:border-0">
                    <div>
                      <div className="font-semibold text-slate-900">{t.name}</div>
                      <div className="text-slate-500 font-mono">{t.tokenPrefix}…</div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteMcpToken(workspace.id, t.id);
                        setMcpTokens((prev) => prev.filter((x) => x.id !== t.id));
                      }}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                {mcpTokens.length === 0 && <div className="text-xs text-slate-400">No tokens yet.</div>}
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-bold text-slate-700 uppercase">Recent MCP Calls</span>
                <button
                  type="button"
                  onClick={() => void api.listMcpLogs(workspace.id).then((r) => setMcpLogs(r.logs))}
                  className="text-slate-500 hover:text-slate-800"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {mcpLogs.map((l) => (
                  <div key={l.id} className="text-xs flex items-center justify-between border-b border-slate-100 pb-1">
                    <div>
                      <span className="font-mono font-semibold text-indigo-700">{l.toolName}</span>
                      <span className="text-slate-400 ml-2">{l.durationMs}ms</span>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        l.status === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      {l.status}
                    </span>
                  </div>
                ))}
                {mcpLogs.length === 0 && <div className="text-xs text-slate-400">No MCP calls recorded yet.</div>}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'integrations' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <Link2 className="w-5 h-5 text-indigo-600" />
              Two-Way Integrations (Jira, Azure DevOps, GitHub & Sandbox)
            </h2>
            <p className="text-xs text-slate-500">
              Push sticky notes, Kanban cards, and table rows to issue trackers and receive live two-way webhook updates directly onto open boards.
            </p>
          </div>

          {isAdmin && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await api.createIntegration(workspace.id, {
                  provider: intProvider,
                  name: intName,
                  baseUrl: intBaseUrl,
                  projectKey: intProjectKey,
                  email: intEmail,
                  apiToken: intToken,
                });
                setIntToken('');
                await loadIntegrations();
                flash('Integration connected.');
              }}
              className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200"
            >
              <select
                value={intProvider}
                onChange={(e) => {
                  const p = e.target.value as 'sandbox' | 'jira' | 'azure_devops' | 'github';
                  setIntProvider(p);
                  if (p === 'sandbox') setIntName('Local Jira/ADO Sandbox');
                  if (p === 'jira') setIntName('Jira Cloud');
                  if (p === 'azure_devops') setIntName('Azure DevOps');
                  if (p === 'github') setIntName('GitHub Issues');
                }}
                className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              >
                <option value="sandbox">Built-in Sandbox Simulator (No Creds Needed)</option>
                <option value="jira">Jira Cloud (REST v3 + Webhooks)</option>
                <option value="azure_devops">Azure DevOps (REST v7.1 + Service Hooks)</option>
                <option value="github">GitHub Issues</option>
              </select>
              <input
                type="text"
                required
                value={intName}
                onChange={(e) => setIntName(e.target.value)}
                placeholder="Display Name"
                className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              />
              <input
                type="text"
                required
                value={intProjectKey}
                onChange={(e) => setIntProjectKey(e.target.value)}
                placeholder={intProvider === 'github' ? 'owner/repo' : 'Project Key (e.g. ENG)'}
                className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              />
              {intProvider !== 'sandbox' && (
                <>
                  {intProvider !== 'github' && (
                    <input
                      type="url"
                      value={intBaseUrl}
                      onChange={(e) => setIntBaseUrl(e.target.value)}
                      placeholder={intProvider === 'jira' ? 'https://org.atlassian.net' : 'https://dev.azure.com/org'}
                      className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                    />
                  )}
                  {intProvider === 'jira' && (
                    <input
                      type="email"
                      value={intEmail}
                      onChange={(e) => setIntEmail(e.target.value)}
                      placeholder="Atlassian Account Email"
                      className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                    />
                  )}
                  <input
                    type="password"
                    value={intToken}
                    onChange={(e) => setIntToken(e.target.value)}
                    placeholder="API Token / PAT"
                    className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                  />
                </>
              )}
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold"
              >
                + Connect Integration
              </button>
            </form>
          )}

          <div className="space-y-4">
            {integrations.map((intg) => (
              <div key={intg.id} className="p-4 rounded-xl border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[11px] font-bold uppercase">
                        {intg.provider}
                      </span>
                      <span className="font-bold text-sm text-slate-900">{intg.name}</span>
                      <span className="text-xs text-slate-500">Project: {intg.projectKey}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1 font-mono break-all">
                      Inbound Webhook: {intg.webhookUrl}
                    </div>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteIntegration(workspace.id, intg.id);
                        await loadIntegrations();
                      }}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {intg.provider === 'sandbox' && (
                  <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
                    <div className="text-xs font-semibold text-slate-700 mb-2">
                      Sandbox Two-Way Issues (edit status/title here to watch linked boards update live!)
                    </div>
                    <div className="space-y-2">
                      {(sandboxIssues[intg.id] ?? []).map((iss) => (
                        <div key={iss.id} className="flex flex-wrap items-center gap-2 bg-white p-2 rounded-lg border border-slate-200 text-xs">
                          <span className="font-mono font-bold text-indigo-700">{iss.issue_key}</span>
                          <input
                            type="text"
                            defaultValue={iss.title}
                            onBlur={async (e) => {
                              if (e.target.value !== iss.title) {
                                await api.updateSandboxIssue(workspace.id, intg.id, iss.id, { title: e.target.value });
                                flash(`Synced ${iss.issue_key} back to board!`);
                              }
                            }}
                            className="flex-1 min-w-[180px] px-2 py-1 rounded border border-slate-200"
                          />
                          <select
                            value={iss.status}
                            onChange={async (e) => {
                              await api.updateSandboxIssue(workspace.id, intg.id, iss.id, { status: e.target.value });
                              await loadIntegrations();
                              flash(`Synced ${iss.issue_key} status (${e.target.value}) to live board!`);
                            }}
                            className="px-2 py-1 rounded border border-slate-200 bg-white"
                          >
                            <option value="To Do">To Do</option>
                            <option value="In Progress">In Progress</option>
                            <option value="Review">Review</option>
                            <option value="Done">Done</option>
                          </select>
                        </div>
                      ))}
                      {(sandboxIssues[intg.id] ?? []).length === 0 && (
                        <div className="text-xs text-slate-400">
                          No linked items yet — push any Sticky Note, Kanban Card, or Data Table row from a board!
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
