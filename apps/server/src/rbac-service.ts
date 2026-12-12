import {
  boardRoleAtLeast,
  highestBoardRole,
  workspaceRoleToBoardRole,
  type BoardRole,
  type BoardVisibility,
  type WorkspaceRole,
} from '@openboard/shared';
import type { DbClient } from './db.js';
import { verifyHmac } from './crypto.js';

export interface BoardRow {
  id: string;
  workspace_id: string;
  folder_id: string | null;
  title: string;
  owner_id: string;
  visibility: BoardVisibility;
  default_link_role: BoardRole;
  link_token: string | null;
  link_passcode_hash: string | null;
  link_expires_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface BoardAccessResult {
  board: BoardRow;
  effectiveRole: BoardRole | null;
  requiresPasscode: boolean;
}

export async function getWorkspaceRole(
  db: DbClient,
  userId: string,
  workspaceId: string,
): Promise<WorkspaceRole | null> {
  const row = await db.get<{ role: WorkspaceRole }>(
    `SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
    [workspaceId, userId],
  );
  return row?.role ?? null;
}

export function parseUnlockedCookie(rawCookie: string | undefined, secret: string): Set<string> {
  const unlocked = new Set<string>();
  if (!rawCookie) return unlocked;
  for (const part of rawCookie.split(',')) {
    const [boardId, sig] = part.split('.');
    if (boardId && sig && verifyHmac(`unlock:${boardId}`, sig, secret)) {
      unlocked.add(boardId);
    }
  }
  return unlocked;
}

export async function resolveBoardAccess(
  db: DbClient,
  opts: {
    boardId: string;
    userId?: string | null;
    shareToken?: string | null;
    unlockedBoards?: Set<string>;
  },
): Promise<BoardAccessResult | null> {
  const board = await db.get<BoardRow>(`SELECT * FROM boards WHERE id = $1`, [opts.boardId]);
  if (!board) return null;

  const candidates: Array<BoardRole | null> = [];
  let requiresPasscode = false;

  if (opts.userId) {
    if (board.owner_id === opts.userId) {
      candidates.push('admin');
    }

    const direct = await db.get<{ role: BoardRole }>(
      `SELECT role FROM board_permissions WHERE board_id = $1 AND subject_type = 'user' AND subject_id = $2`,
      [board.id, opts.userId],
    );
    if (direct) candidates.push(direct.role);

    const groupRoles = await db.query<{ role: BoardRole }>(
      `SELECT bp.role FROM board_permissions bp
       INNER JOIN user_group_members ugm ON bp.subject_id = ugm.group_id
       WHERE bp.board_id = $1 AND bp.subject_type = 'group' AND ugm.user_id = $2`,
      [board.id, opts.userId],
    );
    for (const gr of groupRoles) candidates.push(gr.role);

    const wsRole = await getWorkspaceRole(db, opts.userId, board.workspace_id);
    if (wsRole) {
      if (wsRole === 'owner' || wsRole === 'admin') {
        candidates.push('admin');
      } else if (board.visibility !== 'private') {
        candidates.push(workspaceRoleToBoardRole(wsRole));
      }
    }
  }

  if (board.visibility === 'link' && opts.shareToken && board.link_token === opts.shareToken) {
    const notExpired = !board.link_expires_at || Number(board.link_expires_at) > Date.now();
    if (notExpired) {
      if (board.link_passcode_hash && !opts.unlockedBoards?.has(board.id)) {
        requiresPasscode = true;
      } else {
        candidates.push(board.default_link_role);
      }
    }
  }

  const effectiveRole = highestBoardRole(candidates);
  return {
    board,
    effectiveRole,
    requiresPasscode: !effectiveRole && requiresPasscode,
  };
}

export function canEditBoard(role: BoardRole | null | undefined): boolean {
  return boardRoleAtLeast(role, 'editor');
}
