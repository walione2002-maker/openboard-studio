import React, { useEffect, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  FolderPlus,
  Folder,
  Globe,
  LayoutGrid,
  Link2,
  Lock,
  LogOut,
  Plus,
  Search,
  Share2,
  Shield,
  Sparkles,
  Terminal,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  BOARD_TEMPLATES,
  type BoardSummary,
  type UserProfile,
  type WorkspaceSummary,
} from '@openboard/shared';
import { api, type FolderDto } from '../lib/api.js';
import { WorkspacePanels } from './WorkspacePanels.js';
import { ShareModal } from './ShareModal.js';

interface DashboardProps {
  user: UserProfile;
  onLogout: () => void;
  onOpenBoard: (boardId: string) => void;
}

type NavTab = 'boards' | 'members' | 'groups' | 'sso' | 'ai' | 'mcp' | 'integrations';

export const Dashboard: React.FC<DashboardProps> = ({ user, onLogout, onOpenBoard }) => {
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [workspacesLoaded, setWorkspacesLoaded] = useState(false);
  const [activeWsId, setActiveWsId] = useState<string>('');
  const [folders, setFolders] = useState<FolderDto[]>([]);
  const [activeFolderId, setActiveFolderId] = useState<string>('');
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<NavTab>('boards');

  const [newWsName, setNewWsName] = useState('');
  const [showNewWs, setShowNewWs] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [newBoardTitle, setNewBoardTitle] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState('study_cornell');
  const [shareBoard, setShareBoard] = useState<BoardSummary | null>(null);

  useEffect(() => {
    void loadWorkspaces();
  }, []);

  async function loadWorkspaces() {
    try {
      const res = await api.listWorkspaces();
      setWorkspaces(res.workspaces);
      if (res.workspaces.length > 0 && !activeWsId) {
        setActiveWsId(res.workspaces[0]!.id);
      }
    } finally {
      setWorkspacesLoaded(true);
    }
  }

  const activeWs = workspaces.find((w) => w.id === activeWsId) ?? workspaces[0];

  useEffect(() => {
    if (!activeWs) return;
    void api.listFolders(activeWs.id).then((r) => setFolders(r.folders)).catch(() => {});
    void loadBoards(activeWs.id, search, activeFolderId);
  }, [activeWs?.id, activeFolderId]);

  async function loadBoards(wsId: string, q?: string, folderId?: string) {
    const res = await api.listBoards(wsId, q || undefined, folderId || undefined);
    setBoards(res.boards);
  }

  async function handleCreateBoard(e: React.FormEvent) {
    e.preventDefault();
    if (!activeWs) return;
    const tpl = BOARD_TEMPLATES.find((t) => t.id === selectedTemplateId);
    const title = newBoardTitle.trim() || tpl?.name || 'Untitled Board';
    const res = await api.createBoard({
      workspaceId: activeWs.id,
      title,
      templateId: selectedTemplateId,
      folderId: activeFolderId || null,
      visibility: 'workspace',
    });
    setShowTemplateModal(false);
    setNewBoardTitle('');
    onOpenBoard(res.board.id);
  }

  async function quickStartTemplate(templateId: string, title: string) {
    if (!activeWs) return;
    const res = await api.createBoard({
      workspaceId: activeWs.id,
      title,
      templateId,
      folderId: activeFolderId || null,
      visibility: 'workspace',
    });
    onOpenBoard(res.board.id);
  }

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Sidebar */}
      <aside className="w-72 bg-slate-950 text-slate-200 flex flex-col border-r border-slate-800 shrink-0">
        <div className="p-5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-400 flex items-center justify-center text-white font-black text-sm">
              OB
            </div>
            <div>
              <div className="font-bold text-sm text-white leading-tight">OpenBoard Studio</div>
              <div className="text-[10px] text-emerald-400 font-semibold">PRO + BUSINESS FREE</div>
            </div>
          </div>
        </div>

        {/* Workspace Switcher */}
        <div className="p-4 border-b border-slate-800 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
            <span>Workspaces (Unlimited)</span>
            {!user.isGuest && (
              <button
                type="button"
                onClick={() => setShowNewWs(!showNewWs)}
                className="text-indigo-400 hover:text-indigo-300"
                title="Create new workspace"
              >
                <Plus className="w-4 h-4" />
              </button>
            )}
          </div>
          <select
            value={activeWs?.id || ''}
            onChange={(e) => {
              setActiveWsId(e.target.value);
              setActiveFolderId('');
            }}
            className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white font-medium"
          >
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} ({w.boardCount})
              </option>
            ))}
          </select>

          {showNewWs && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newWsName.trim()) return;
                const res = await api.createWorkspace(newWsName);
                setWorkspaces((prev) => [...prev, res.workspace]);
                setActiveWsId(res.workspace.id);
                setNewWsName('');
                setShowNewWs(false);
              }}
              className="flex gap-1.5 pt-1"
            >
              <input
                type="text"
                value={newWsName}
                onChange={(e) => setNewWsName(e.target.value)}
                placeholder="New workspace..."
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
              />
              <button type="submit" className="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-xs font-semibold text-white">
                Add
              </button>
            </form>
          )}
        </div>

        {/* Navigation */}
        <nav className="p-3 space-y-1 flex-1 overflow-y-auto">
          {[
            { id: 'boards' as const, label: 'All Boards', icon: LayoutGrid },
            { id: 'members' as const, label: 'Members & Guests', icon: UserPlus },
            { id: 'groups' as const, label: 'User Groups', icon: Users },
            { id: 'ai' as const, label: 'AI (Free Ollama/BYOK)', icon: Bot },
            { id: 'mcp' as const, label: 'MCP (Claude / ChatGPT)', icon: Terminal },
            { id: 'integrations' as const, label: 'Jira & Azure DevOps', icon: Link2 },
            { id: 'sso' as const, label: 'Single Sign-On (SSO)', icon: Shield },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium transition ${
                tab === item.id
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-300 hover:bg-slate-900 hover:text-white'
              }`}
            >
              <item.icon className="w-4 h-4" />
              {item.label}
            </button>
          ))}

          {tab === 'boards' && (
            <div className="pt-4 mt-4 border-t border-slate-800 space-y-1.5">
              <div className="px-2 flex items-center justify-between text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                <span>Folders / Spaces</span>
              </div>
              <button
                type="button"
                onClick={() => setActiveFolderId('')}
                className={`w-full flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium ${
                  activeFolderId === '' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Folder className="w-3.5 h-3.5" />
                Everything
              </button>
              {folders.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setActiveFolderId(f.id)}
                  className={`w-full flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium ${
                    activeFolderId === f.id ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: f.color }} />
                  {f.name}
                </button>
              ))}
              {activeWs && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!newFolderName.trim()) return;
                    const res = await api.createFolder(activeWs.id, newFolderName, '#10B981');
                    setFolders((prev) => [...prev, res.folder]);
                    setNewFolderName('');
                  }}
                  className="flex gap-1 pt-1 px-1"
                >
                  <input
                    type="text"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="+ New folder"
                    className="flex-1 px-2 py-1 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-200"
                  />
                  <button type="submit" className="p-1 text-slate-400 hover:text-white" title="Create folder">
                    <FolderPlus className="w-3.5 h-3.5" />
                  </button>
                </form>
              )}
            </div>
          )}
        </nav>

        {/* User Footer */}
        <div className="p-4 border-t border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0"
              style={{ backgroundColor: user.avatarColor }}
            >
              {user.name.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">{user.name}</div>
              <div className="text-[10px] text-slate-400 truncate">{user.email || 'Guest Session'}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            title="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-6 lg:p-10">
        {!workspacesLoaded ? (
          <div className="text-center py-20 text-slate-500">
            Loading workspace...
          </div>
        ) : !activeWs ? (
          <div className="max-w-md mx-auto text-center py-20 space-y-4">
            <div className="text-lg font-bold text-slate-900">No Workspace Found</div>
            <p className="text-xs text-slate-500">
              Create a free workspace or sign in with an account to start building boards.
            </p>
            <div className="flex justify-center gap-2">
              <button
                type="button"
                onClick={() => void loadWorkspaces()}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold"
              >
                Sign Out / Switch Account
              </button>
            </div>
          </div>
        ) : tab !== 'boards' ? (
          <div className="max-w-5xl mx-auto">
            <WorkspacePanels workspace={activeWs} tab={tab} />
          </div>
        ) : (
          <div className="max-w-6xl mx-auto space-y-8">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-extrabold text-slate-900">{activeWs.name}</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Unlimited boards, live collaboration, study kits, AI workflows, MCP, and two-way Jira/ADO sync.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      void loadBoards(activeWs.id, e.target.value, activeFolderId);
                    }}
                    placeholder="Search boards..."
                    className="pl-9 pr-4 py-2 rounded-xl border border-slate-300 bg-white text-sm w-56 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowTemplateModal(true)}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold flex items-center gap-1.5 shadow-sm"
                >
                  <Plus className="w-4 h-4" />
                  New Board
                </button>
              </div>
            </div>

            {/* Study & Work Templates Ribbon */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                  Instant Study & Work Templates
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                {BOARD_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => void quickStartTemplate(tpl.id, tpl.name)}
                    className="text-left p-4 rounded-2xl bg-white border border-slate-200 hover:border-indigo-400 hover:shadow-md transition group"
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                        {tpl.badge}
                      </span>
                      <Plus className="w-4 h-4 text-slate-300 group-hover:text-indigo-600" />
                    </div>
                    <div className="font-bold text-sm text-slate-900 line-clamp-1">{tpl.name}</div>
                    <div className="text-[11px] text-slate-500 mt-1 line-clamp-2 leading-relaxed">{tpl.description}</div>
                  </button>
                ))}
              </div>
            </section>

            {/* Boards Grid */}
            <section className="space-y-3">
              <h2 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                Your Boards ({boards.length})
              </h2>
              {boards.length === 0 ? (
                <div className="p-12 rounded-2xl border-2 border-dashed border-slate-200 bg-white text-center space-y-3">
                  <div className="font-semibold text-slate-700">No boards here yet</div>
                  <p className="text-xs text-slate-500">Pick any Study or Engineering template above to start collaborating live.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {boards.map((b) => (
                    <div
                      key={b.id}
                      className="bg-white rounded-2xl border border-slate-200 hover:border-indigo-300 hover:shadow-md transition overflow-hidden flex flex-col"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenBoard(b.id)}
                        className="h-32 bg-gradient-to-br from-slate-100 via-indigo-50/40 to-cyan-50/50 border-b border-slate-100 p-4 flex flex-col justify-between text-left relative"
                      >
                        <div className="flex items-center justify-between w-full">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/90 border border-slate-200 text-[10px] font-semibold text-slate-600">
                            {b.visibility === 'link' ? (
                              <>
                                <Globe className="w-3 h-3 text-emerald-600" /> Shared Link
                              </>
                            ) : b.visibility === 'private' ? (
                              <>
                                <Lock className="w-3 h-3 text-amber-600" /> Private
                              </>
                            ) : (
                              <>
                                <Users className="w-3 h-3 text-indigo-600" /> Workspace
                              </>
                            )}
                          </span>
                          <span className="text-[10px] font-bold uppercase text-indigo-700 bg-indigo-100 px-2 py-0.5 rounded">
                            {b.effectiveRole}
                          </span>
                        </div>
                        <div className="text-xs text-slate-400 font-mono">Click to open live canvas →</div>
                      </button>

                      <div className="p-4 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => onOpenBoard(b.id)}
                            className="font-bold text-sm text-slate-900 hover:text-indigo-700 truncate block text-left"
                          >
                            {b.title}
                          </button>
                          <div className="text-[11px] text-slate-400">
                            Updated {new Date(b.updatedAt).toLocaleString()}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setShareBoard(b)}
                            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-indigo-600"
                            title="Share board"
                          >
                            <Share2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const dup = await api.duplicateBoard(b.id);
                              setBoards((prev) => [dup.board, ...prev]);
                            }}
                            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-900"
                            title="Duplicate board"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                          {b.effectiveRole === 'admin' && (
                            <button
                              type="button"
                              onClick={async () => {
                                await api.deleteBoard(b.id);
                                setBoards((prev) => prev.filter((x) => x.id !== b.id));
                              }}
                              className="p-1.5 rounded-lg hover:bg-rose-50 text-slate-400 hover:text-rose-600"
                              title="Delete board"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </main>

      {/* New Board Modal */}
      {showTemplateModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateBoard}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl p-6 space-y-5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Create New Board</h3>
              <button
                type="button"
                onClick={() => setShowTemplateModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                ✕
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Board Title</label>
              <input
                type="text"
                value={newBoardTitle}
                onChange={(e) => setNewBoardTitle(e.target.value)}
                placeholder="e.g. Operating Systems Midterm Prep or Q1 Architecture"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
              />
            </div>
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-600">Select Template</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-64 overflow-y-auto">
                {BOARD_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setSelectedTemplateId(tpl.id)}
                    className={`p-3 rounded-xl border text-left transition ${
                      selectedTemplateId === tpl.id
                        ? 'border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-500/20'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs text-slate-900">{tpl.name}</span>
                      {selectedTemplateId === tpl.id && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">{tpl.description}</div>
                  </button>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowTemplateModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold"
              >
                Create & Open
              </button>
            </div>
          </form>
        </div>
      )}

      {shareBoard && (
        <ShareModal
          board={shareBoard}
          onClose={() => setShareBoard(null)}
          onUpdated={(updated) => {
            setShareBoard(updated);
            setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
          }}
        />
      )}
    </div>
  );
};
