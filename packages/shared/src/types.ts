import { z } from 'zod';

export const WorkspaceRoleSchema = z.enum(['owner', 'admin', 'member', 'guest']);
export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;

export const BoardRoleSchema = z.enum(['admin', 'editor', 'commenter', 'viewer']);
export type BoardRole = z.infer<typeof BoardRoleSchema>;

export const BoardVisibilitySchema = z.enum(['private', 'workspace', 'link']);
export type BoardVisibility = z.infer<typeof BoardVisibilitySchema>;

export const ExternalProviderSchema = z.enum(['jira', 'azure_devops', 'github', 'sandbox']);
export type ExternalProvider = z.infer<typeof ExternalProviderSchema>;

export const ExternalLinkSchema = z.object({
  provider: ExternalProviderSchema,
  integrationId: z.string(),
  externalId: z.string(),
  externalKey: z.string(),
  externalUrl: z.string().optional(),
  syncStatus: z.enum(['synced', 'pending', 'error']).default('synced'),
  lastSyncedAt: z.number().optional(),
  errorMessage: z.string().optional(),
});
export type ExternalLink = z.infer<typeof ExternalLinkSchema>;

export const PrototypeLinkSchema = z.object({
  targetFrameId: z.string().optional(),
  transition: z.enum(['instant', 'fade', 'slide_left', 'slide_right', 'overlay']).default('fade'),
  trigger: z.enum(['click', 'hover']).default('click'),
});
export type PrototypeLink = z.infer<typeof PrototypeLinkSchema>;

export const BaseElementSchema = z.object({
  id: z.string(),
  x: z.number(),
  y: z.number(),
  width: z.number().min(4),
  height: z.number().min(4),
  rotation: z.number().default(0),
  zIndex: z.number().default(1),
  locked: z.boolean().default(false),
  parentId: z.string().nullable().optional(),
  groupId: z.string().nullable().optional(),
  createdBy: z.string().default('system'),
  createdByName: z.string().default('User'),
  createdAt: z.number(),
  updatedAt: z.number(),
  prototypeLink: PrototypeLinkSchema.optional(),
});

export const StickyElementSchema = BaseElementSchema.extend({
  type: z.literal('sticky'),
  text: z.string(),
  color: z.string().default('#FEF08A'),
  textColor: z.string().default('#1E293B'),
  fontSize: z.number().default(16),
  tags: z.array(z.string()).default([]),
  reactions: z.record(z.string(), z.array(z.string())).default({}),
  dotVotes: z.array(z.string()).default([]),
  externalLink: ExternalLinkSchema.optional(),
});

export const ShapeKindSchema = z.enum([
  'rect',
  'rounded_rect',
  'circle',
  'diamond',
  'triangle',
  'hexagon',
  'parallelogram',
  'cylinder',
  'cloud',
  'server',
  'queue',
  'api_gateway',
  'actor',
  'document',
  'wireframe_browser',
  'wireframe_mobile',
  'wireframe_button',
  'wireframe_input',
  'wireframe_navbar',
  'wireframe_modal',
  'wireframe_toggle',
  'wireframe_tabs',
  'wireframe_avatar',
  'wireframe_chart',
]);
export type ShapeKind = z.infer<typeof ShapeKindSchema>;

export const ShapeElementSchema = BaseElementSchema.extend({
  type: z.literal('shape'),
  shapeKind: ShapeKindSchema.default('rounded_rect'),
  text: z.string().default(''),
  fill: z.string().default('#DBEAFE'),
  stroke: z.string().default('#2563EB'),
  strokeWidth: z.number().default(2),
  strokeStyle: z.enum(['solid', 'dashed', 'dotted']).default('solid'),
  textColor: z.string().default('#0F172A'),
  fontSize: z.number().default(15),
  metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});

export const AnchorSideSchema = z.enum(['top', 'right', 'bottom', 'left', 'center']);
export type AnchorSide = z.infer<typeof AnchorSideSchema>;

export const PointSchema = z.object({ x: z.number(), y: z.number() });

export const ConnectorElementSchema = BaseElementSchema.extend({
  type: z.literal('connector'),
  fromElementId: z.string().nullable().optional(),
  fromAnchor: AnchorSideSchema.default('right'),
  fromPoint: PointSchema,
  toElementId: z.string().nullable().optional(),
  toAnchor: AnchorSideSchema.default('left'),
  toPoint: PointSchema,
  routeType: z.enum(['straight', 'orthogonal', 'curved']).default('orthogonal'),
  startArrow: z.enum(['none', 'arrow', 'dot', 'diamond']).default('none'),
  endArrow: z.enum(['none', 'arrow', 'dot', 'diamond']).default('arrow'),
  stroke: z.string().default('#334155'),
  strokeWidth: z.number().default(2),
  strokeStyle: z.enum(['solid', 'dashed', 'dotted']).default('solid'),
  label: z.string().default(''),
});

export const TextElementSchema = BaseElementSchema.extend({
  type: z.literal('text'),
  text: z.string(),
  fontSize: z.number().default(16),
  fontFamily: z.enum(['sans', 'serif', 'mono']).default('sans'),
  textColor: z.string().default('#0F172A'),
  backgroundColor: z.string().default('transparent'),
  align: z.enum(['left', 'center', 'right']).default('left'),
  markdown: z.boolean().default(true),
});

export const FreehandPointSchema = z.object({
  x: z.number(),
  y: z.number(),
  p: z.number().optional(),
});

export const FreehandElementSchema = BaseElementSchema.extend({
  type: z.literal('freehand'),
  points: z.array(FreehandPointSchema),
  stroke: z.string().default('#0F172A'),
  strokeWidth: z.number().default(3),
  tool: z.enum(['pen', 'highlighter']).default('pen'),
  opacity: z.number().default(1),
});

export const FramePresetSchema = z.enum([
  'custom',
  'desktop_1440',
  'mobile_390',
  'slide_16_9',
  'a4_portrait',
  'cornell_notes',
]);
export type FramePreset = z.infer<typeof FramePresetSchema>;

export const FrameElementSchema = BaseElementSchema.extend({
  type: z.literal('frame'),
  title: z.string().default('Frame'),
  preset: FramePresetSchema.default('custom'),
  backgroundColor: z.string().default('#FFFFFF'),
  orderIndex: z.number().default(0),
  hideBorder: z.boolean().default(false),
});

export const MindmapNodeElementSchema = BaseElementSchema.extend({
  type: z.literal('mindmap_node'),
  parentNodeId: z.string().nullable(),
  rootId: z.string(),
  side: z.enum(['root', 'left', 'right']).default('right'),
  text: z.string(),
  color: z.string().default('#6366F1'),
  collapsed: z.boolean().default(false),
  notes: z.string().default(''),
});

export const ImageElementSchema = BaseElementSchema.extend({
  type: z.literal('image'),
  assetId: z.string().optional(),
  src: z.string(),
  alt: z.string().default('Board image'),
  caption: z.string().default(''),
});

export const TableColumnSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['text', 'number', 'status', 'priority', 'date', 'checkbox', 'assignee', 'url', 'tag']).default('text'),
  width: z.number().default(140),
  options: z.array(z.string()).optional(),
});
export type TableColumn = z.infer<typeof TableColumnSchema>;

export const TableRowSchema = z.object({
  id: z.string(),
  cells: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  externalLink: ExternalLinkSchema.optional(),
});
export type TableRow = z.infer<typeof TableRowSchema>;

export const DataTableElementSchema = BaseElementSchema.extend({
  type: z.literal('data_table'),
  title: z.string().default('Project Data Table'),
  columns: z.array(TableColumnSchema),
  rows: z.array(TableRowSchema),
});

export const KanbanCardSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().default(''),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
  dueDate: z.string().optional(),
  assigneeName: z.string().optional(),
  tags: z.array(z.string()).default([]),
  checklist: z.array(z.object({ id: z.string(), text: z.string(), done: z.boolean() })).default([]),
  externalLink: ExternalLinkSchema.optional(),
});
export type KanbanCard = z.infer<typeof KanbanCardSchema>;

export const KanbanColumnSchema = z.object({
  id: z.string(),
  title: z.string(),
  color: z.string().default('#E2E8F0'),
  cards: z.array(KanbanCardSchema),
});
export type KanbanColumn = z.infer<typeof KanbanColumnSchema>;

export const KanbanElementSchema = BaseElementSchema.extend({
  type: z.literal('kanban'),
  title: z.string().default('Sprint & Study Kanban'),
  columns: z.array(KanbanColumnSchema),
});

export const PollElementSchema = BaseElementSchema.extend({
  type: z.literal('poll'),
  question: z.string(),
  options: z.array(z.object({ id: z.string(), text: z.string() })),
  allowMultiple: z.boolean().default(false),
  anonymous: z.boolean().default(false),
  closed: z.boolean().default(false),
  revealResults: z.boolean().default(true),
  votes: z.record(z.string(), z.array(z.string())).default({}),
});

export const QuizQuestionSchema = z.object({
  id: z.string(),
  prompt: z.string(),
  options: z.array(z.string()).min(2),
  correctIndex: z.number().int().min(0),
  explanation: z.string().default(''),
});
export type QuizQuestion = z.infer<typeof QuizQuestionSchema>;

export const QuizResponseSchema = z.object({
  optionIndex: z.number().int(),
  isCorrect: z.boolean(),
  timeMs: z.number(),
});

export const QuizElementSchema = BaseElementSchema.extend({
  type: z.literal('quiz'),
  title: z.string().default('Live Study Quiz'),
  timeLimitSec: z.number().default(30),
  status: z.enum(['draft', 'active', 'finished']).default('draft'),
  currentQuestionIndex: z.number().default(0),
  questions: z.array(QuizQuestionSchema),
  responses: z.record(z.string(), z.record(z.string(), QuizResponseSchema)).default({}),
});

export const FlashcardItemSchema = z.object({
  id: z.string(),
  front: z.string(),
  back: z.string(),
  tags: z.array(z.string()).default([]),
});
export type FlashcardItem = z.infer<typeof FlashcardItemSchema>;

export const FlashcardProgressSchema = z.object({
  intervalDays: z.number(),
  easeFactor: z.number(),
  reps: z.number(),
  nextReviewAt: z.number(),
  lastRating: z.enum(['again', 'hard', 'good', 'easy']),
});

export const FlashcardDeckElementSchema = BaseElementSchema.extend({
  type: z.literal('flashcard_deck'),
  title: z.string().default('Study Flashcards'),
  cards: z.array(FlashcardItemSchema),
  studyProgress: z.record(z.string(), z.record(z.string(), FlashcardProgressSchema)).default({}),
});

export const AIWorkflowStepSchema = z.object({
  id: z.string(),
  name: z.string(),
  instruction: z.string(),
  lastOutput: z.string().optional(),
});

export const AIWorkflowElementSchema = BaseElementSchema.extend({
  type: z.literal('ai_workflow'),
  title: z.string().default('Multi-Step AI Workflow'),
  sourceMode: z.enum(['selection', 'frame', 'prompt']).default('prompt'),
  sourceRefId: z.string().optional(),
  customPrompt: z.string().default(''),
  steps: z.array(AIWorkflowStepSchema),
  outputType: z
    .enum(['mindmap', 'flashcards', 'quiz', 'data_table', 'diagram', 'sticky_cluster', 'markdown_note'])
    .default('mindmap'),
  status: z.enum(['idle', 'running', 'completed', 'error']).default('idle'),
  errorMessage: z.string().optional(),
  lastRunAt: z.number().optional(),
});

export const TimelineItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  color: z.string().default('#3B82F6'),
  status: z.string().default('Planned'),
  owner: z.string().optional(),
});

export const TimelineElementSchema = BaseElementSchema.extend({
  type: z.literal('timeline'),
  title: z.string().default('Study & Project Roadmap'),
  items: z.array(TimelineItemSchema),
});

export const BoardElementSchema = z.discriminatedUnion('type', [
  StickyElementSchema,
  ShapeElementSchema,
  ConnectorElementSchema,
  TextElementSchema,
  FreehandElementSchema,
  FrameElementSchema,
  MindmapNodeElementSchema,
  ImageElementSchema,
  DataTableElementSchema,
  KanbanElementSchema,
  PollElementSchema,
  QuizElementSchema,
  FlashcardDeckElementSchema,
  AIWorkflowElementSchema,
  TimelineElementSchema,
]);
export type BoardElement = z.infer<typeof BoardElementSchema>;

export const BoardTimerMetaSchema = z.object({
  durationSec: z.number().default(1500),
  remainingSec: z.number().default(1500),
  running: z.boolean().default(false),
  startedAt: z.number().nullable().default(null),
  mode: z.enum(['countdown', 'pomodoro_focus', 'pomodoro_break']).default('pomodoro_focus'),
});
export type BoardTimerMeta = z.infer<typeof BoardTimerMetaSchema>;

export const DotVotingMetaSchema = z.object({
  active: z.boolean().default(false),
  maxVotesPerUser: z.number().default(3),
  blind: z.boolean().default(true),
  title: z.string().default('Team Voting Session'),
  startedBy: z.string().nullable().default(null),
});
export type DotVotingMeta = z.infer<typeof DotVotingMetaSchema>;

export const BoardSessionMetaSchema = z.object({
  timer: BoardTimerMetaSchema.default({
    durationSec: 1500,
    remainingSec: 1500,
    running: false,
    startedAt: null,
    mode: 'pomodoro_focus',
  }),
  dotVoting: DotVotingMetaSchema.default({
    active: false,
    maxVotesPerUser: 3,
    blind: true,
    title: 'Team Voting Session',
    startedBy: null,
  }),
  spotlightUserId: z.string().nullable().default(null),
  presenterFrameId: z.string().nullable().default(null),
});
export type BoardSessionMeta = z.infer<typeof BoardSessionMetaSchema>;

export interface UserProfile {
  id: string;
  email: string | null;
  name: string;
  avatarColor: string;
  isGuest: boolean;
  createdAt: number;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  ownerId: string;
  role: WorkspaceRole;
  hasSso: boolean;
  ssoDomain?: string | null;
  ssoEnforced?: boolean;
  aiProvider?: string | null;
  boardCount: number;
  memberCount: number;
  createdAt: number;
}

export interface BoardSummary {
  id: string;
  workspaceId: string;
  folderId: string | null;
  title: string;
  ownerId: string;
  visibility: BoardVisibility;
  defaultLinkRole: BoardRole;
  linkToken: string | null;
  hasPasscode: boolean;
  linkExpiresAt: number | null;
  effectiveRole: BoardRole;
  updatedAt: number;
  createdAt: number;
}
