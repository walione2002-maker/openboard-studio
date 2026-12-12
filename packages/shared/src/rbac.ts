import type { BoardRole, WorkspaceRole } from './types.js';

const BOARD_ROLE_RANK: Record<BoardRole, number> = {
  viewer: 1,
  commenter: 2,
  editor: 3,
  admin: 4,
};

const WORKSPACE_ROLE_RANK: Record<WorkspaceRole, number> = {
  guest: 1,
  member: 2,
  admin: 3,
  owner: 4,
};

export function boardRoleAtLeast(actual: BoardRole | null | undefined, required: BoardRole): boolean {
  if (!actual) return false;
  return BOARD_ROLE_RANK[actual] >= BOARD_ROLE_RANK[required];
}

export function workspaceRoleAtLeast(actual: WorkspaceRole | null | undefined, required: WorkspaceRole): boolean {
  if (!actual) return false;
  return WORKSPACE_ROLE_RANK[actual] >= WORKSPACE_ROLE_RANK[required];
}

export function highestBoardRole(roles: Array<BoardRole | null | undefined>): BoardRole | null {
  let best: BoardRole | null = null;
  for (const r of roles) {
    if (!r) continue;
    if (!best || BOARD_ROLE_RANK[r] > BOARD_ROLE_RANK[best]) {
      best = r;
    }
  }
  return best;
}

export function workspaceRoleToBoardRole(role: WorkspaceRole | null | undefined): BoardRole | null {
  if (!role) return null;
  if (role === 'owner' || role === 'admin') return 'admin';
  if (role === 'member') return 'editor';
  return 'viewer';
}
