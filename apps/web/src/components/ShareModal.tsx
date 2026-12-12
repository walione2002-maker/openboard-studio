import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Globe,
  Lock,
  RefreshCw,
  Share2,
  Shield,
  Users,
  X,
} from 'lucide-react';
import type { BoardRole, BoardSummary } from '@openboard/shared';
import { api, type UserGroupDto, type WorkspaceMemberDto } from '../lib/api.js';

interface ShareModalProps {
  board: BoardSummary;
  onClose: () => void;
  onUpdated: (board: BoardSummary) => void;
}

export const ShareModal: React.FC<ShareModalProps> = ({ board, onClose, onUpdated }) => {
  const [enabled, setEnabled] = useState(board.visibility === 'link');
  const [linkRole, setLinkRole] = useState<'viewer' | 'commenter' | 'editor'>(
    board.defaultLinkRole === 'admin' ? 'editor' : board.defaultLinkRole,
  );
  const [passcode, setPasscode] = useState('');
  const [clearPasscode, setClearPasscode] = useState(false);
  const [expiresHours, setExpiresHours] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);

  const [members, setMembers] = useState<WorkspaceMemberDto[]>([]);
  const [groups, setGroups] = useState<UserGroupDto[]>([]);
  const [perms, setPerms] = useState<Array<{ subject_type: 'user' | 'group'; subject_id: string; role: BoardRole }>>([]);
  const [subjectValue, setSubjectValue] = useState('');
  const [subjectRole, setSubjectRole] = useState<BoardRole>('editor');

  useEffect(() => {
    void api.listMembers(board.workspaceId).then((r) => setMembers(r.members)).catch(() => {});
    void api.listGroups(board.workspaceId).then((r) => setGroups(r.groups)).catch(() => {});
    void api.getBoardPermissions(board.id).then((r) => setPerms(r.permissions)).catch(() => {});
  }, [board.id, board.workspaceId]);

  const shareUrl = board.linkToken ? `${window.location.origin}/share/${board.linkToken}` : '';

  async function saveLinkSettings(rotateToken = false) {
    setSaving(true);
    try {
      const res = await api.configureShareLink(board.id, {
        enabled,
        defaultLinkRole: linkRole,
        passcode: clearPasscode ? null : passcode || undefined,
        expiresInHours: expiresHours ? Number(expiresHours) : null,
        rotateToken,
      });
      setPasscode('');
      setClearPasscode(false);
      onUpdated(res.board);
    } finally {
      setSaving(false);
    }
  }

  async function addSubjectPerm() {
    if (!subjectValue) return;
    const [type, id] = subjectValue.split(':');
    if ((type !== 'user' && type !== 'group') || !id) return;
    await api.setBoardPermission(board.id, type, id, subjectRole);
    const r = await api.getBoardPermissions(board.id);
    setPerms(r.permissions);
    setSubjectValue('');
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Share2 className="w-5 h-5 text-indigo-600" />
            <h3 className="font-bold text-slate-900">Share “{board.title}”</h3>
          </div>
          <button type="button" aria-label="Close share modal" onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100 text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {enabled ? <Globe className="w-4 h-4 text-emerald-600" /> : <Lock className="w-4 h-4 text-slate-500" />}
                <div>
                  <div className="text-sm font-semibold text-slate-900">Live Collaboration Share Link</div>
                  <div className="text-xs text-slate-500">Anyone with the link joins live updates in real time (unlimited guests).</div>
                </div>
              </div>
              <input
                type="checkbox"
                aria-label="Enable live collaboration share link"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="w-4 h-4 accent-indigo-600"
              />
            </div>

            {enabled && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Link Access Role</label>
                    <select
                      value={linkRole}
                      onChange={(e) => setLinkRole(e.target.value as 'viewer' | 'commenter' | 'editor')}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium"
                    >
                      <option value="editor">Can Edit Live</option>
                      <option value="commenter">Can Comment & Vote in Polls/Quizzes</option>
                      <option value="viewer">Can View Only</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Expires (Optional Hours)</label>
                    <input
                      type="number"
                      min={1}
                      value={expiresHours}
                      onChange={(e) => setExpiresHours(e.target.value)}
                      placeholder="Never expires"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder={board.hasPasscode ? 'Update passcode (currently protected)' : 'Optional link passcode'}
                    className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                  {board.hasPasscode && (
                    <label className="text-xs flex items-center gap-1 text-slate-600">
                      <input type="checkbox" checked={clearPasscode} onChange={(e) => setClearPasscode(e.target.checked)} />
                      Remove
                    </label>
                  )}
                </div>

                {shareUrl && (
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="text"
                      readOnly
                      value={shareUrl}
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-700"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(shareUrl);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1800);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1"
                    >
                      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? 'Copied' : 'Copy Link'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void saveLinkSettings(true)}
                      title="Rotate link token"
                      className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-600"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </>
            )}

            <button
              type="button"
              disabled={saving}
              onClick={() => void saveLinkSettings(false)}
              className="w-full py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition"
            >
              {saving ? 'Updating Link...' : 'Save Share Link Settings'}
            </button>
          </div>

          <div className="space-y-3">
            <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-indigo-600" />
              User & User Group Permissions
            </div>
            <div className="flex gap-2">
              <select
                value={subjectValue}
                onChange={(e) => setSubjectValue(e.target.value)}
                className="flex-1 px-2.5 py-2 rounded-xl border border-slate-300 text-xs bg-white"
              >
                <option value="">Select user or group...</option>
                {groups.map((g) => (
                  <option key={g.id} value={`group:${g.id}`}>
                    [Group] {g.name}
                  </option>
                ))}
                {members.map((m) => (
                  <option key={m.userId} value={`user:${m.userId}`}>
                    [User] {m.name} ({m.email || 'Guest'})
                  </option>
                ))}
              </select>
              <select
                value={subjectRole}
                onChange={(e) => setSubjectRole(e.target.value as BoardRole)}
                className="px-2.5 py-2 rounded-xl border border-slate-300 text-xs bg-white"
              >
                <option value="editor">Editor</option>
                <option value="commenter">Commenter</option>
                <option value="viewer">Viewer</option>
                <option value="admin">Admin</option>
              </select>
              <button
                type="button"
                onClick={() => void addSubjectPerm()}
                className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold"
              >
                Assign
              </button>
            </div>

            <div className="space-y-1.5">
              {perms.map((p) => {
                const label =
                  p.subject_type === 'group'
                    ? groups.find((g) => g.id === p.subject_id)?.name || p.subject_id
                    : members.find((m) => m.userId === p.subject_id)?.name || p.subject_id;
                return (
                  <div
                    key={`${p.subject_type}:${p.subject_id}`}
                    className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <Users className="w-3.5 h-3.5 text-indigo-600" />
                      <span className="font-semibold text-slate-800">{label}</span>
                      <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">
                        {p.subject_type}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-indigo-700 uppercase">{p.role}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.setBoardPermission(board.id, p.subject_type, p.subject_id, null);
                          setPerms((prev) =>
                            prev.filter((x) => !(x.subject_type === p.subject_type && x.subject_id === p.subject_id)),
                          );
                        }}
                        className="text-slate-400 hover:text-rose-600"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
