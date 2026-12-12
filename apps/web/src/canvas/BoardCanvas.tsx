import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  Calendar,
  Circle,
  Cloud,
  Columns3,
  Cpu,
  Database,
  Diamond,
  Download,
  Eraser,
  FileText,
  FileUp,
  Frame,
  GitBranch,
  Highlighter,
  History,
  Image as ImageIcon,
  Layers,
  Link2,
  Maximize2,
  MessageSquare,
  Minus,
  MousePointer,
  PenTool,
  Play,
  Plus,
  Presentation,
  Redo2,
  RotateCcw,
  Share2,
  Sparkles,
  Square,
  StickyNote,
  Table2,
  Timer,
  Trash2,
  Trophy,
  Type,
  Undo2,
  Users,
  Vote,
  Wand2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  boardRoleAtLeast,
  parseMermaidToElements,
  type AnchorSide,
  type BoardElement,
  type BoardSessionMeta,
  type BoardSummary,
  type ShapeKind,
  type UserProfile,
} from '@openboard/shared';
import { api, type CommentDto, type IntegrationDto, type VersionDto } from '../lib/api.js';
import {
  exportBoardAsJson,
  exportBoardAsMarkdown,
  exportBoardAsPng,
  exportBoardAsPrintablePdf,
  exportBoardAsSvg,
} from '../lib/exporter.js';
import { importPdfToBoardElements } from '../lib/pdf-importer.js';
import { YjsBoardProvider, type RemotePresence } from '../lib/yjs-client.js';
import {
  buildConnectorSvgPath,
  buildSpatialIndex,
  findNearestAnchor,
  getElementAnchorPoint,
  queryVisibleIds,
  screenToWorld,
  snapValue,
  type ViewportState,
} from './geometry.js';
import { ElementRenderer } from './ElementRenderer.js';
import { PrototypePlayerModal } from './PrototypePlayerModal.js';
import { ShareModal } from '../components/ShareModal.js';

interface BoardCanvasProps {
  board: BoardSummary;
  user: UserProfile;
  shareToken: string | null;
  onBack: () => void;
  onBoardUpdated: (b: BoardSummary) => void;
}

type ActiveTool =
  | 'select'
  | 'pan'
  | 'sticky'
  | 'shape'
  | 'connector'
  | 'text'
  | 'pen'
  | 'highlighter'
  | 'eraser'
  | 'laser'
  | 'frame'
  | 'mindmap'
  | 'comment';

const STICKY_COLORS = ['#FEF08A', '#BFDBFE', '#BBF7D0', '#FDE68A', '#E9D5FF', '#FECDD3'];

function makeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export const BoardCanvas: React.FC<BoardCanvasProps> = ({
  board,
  user,
  shareToken,
  onBack,
  onBoardUpdated,
}) => {
  const canEdit = boardRoleAtLeast(board.effectiveRole, 'editor');
  const canComment = boardRoleAtLeast(board.effectiveRole, 'commenter');
  const isAdmin = boardRoleAtLeast(board.effectiveRole, 'admin');

  const [provider, setProvider] = useState<YjsBoardProvider | null>(null);
  const [connStatus, setConnStatus] = useState<'connecting' | 'connected' | 'offline'>('connecting');
  const [elements, setElements] = useState<BoardElement[]>([]);
  const [sessionMeta, setSessionMeta] = useState<BoardSessionMeta>({
    timer: { durationSec: 1500, remainingSec: 1500, running: false, startedAt: null, mode: 'pomodoro_focus' },
    dotVoting: { active: false, maxVotesPerUser: 3, blind: true, title: 'Team Voting', startedBy: null },
    spotlightUserId: null,
    presenterFrameId: null,
  });
  const [presences, setPresences] = useState<RemotePresence[]>([]);

  // Viewport & Canvas Interaction
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState({ width: 1200, height: 800 });
  const [viewport, setViewport] = useState<ViewportState>({ x: 80, y: 80, zoom: 1 });
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [tool, setTool] = useState<ActiveTool>(canEdit ? 'select' : 'pan');
  const [shapePreset, setShapePreset] = useState<ShapeKind>('rounded_rect');
  const [stickyColor, setStickyColor] = useState(STICKY_COLORS[0]!);
  const [penColor, setPenColor] = useState('#0F172A');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [followingUserId, setFollowingUserId] = useState<string | null>(null);
  const [cursorChatOpen, setCursorChatOpen] = useState(false);
  const [cursorChatText, setCursorChatText] = useState('');

  // Drag / Resize / Draw / Marquee / Connector refs
  const dragRef = useRef<{
    mode: 'pan' | 'move' | 'resize' | 'draw' | 'marquee' | 'connect' | 'laser';
    startScreenX: number;
    startScreenY: number;
    startWorldX: number;
    startWorldY: number;
    startVp: ViewportState;
    origins?: Map<string, { x: number; y: number; w: number; h: number }>;
    resizeHandle?: string;
    drawId?: string;
    connectFrom?: { elementId: string | null; side: AnchorSide; point: { x: number; y: number } };
  } | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [connectDraft, setConnectDraft] = useState<{ from: { x: number; y: number }; to: { x: number; y: number } } | null>(null);
  const [laserTrail, setLaserTrail] = useState<Array<{ x: number; y: number; ts: number }>>([]);
  const [spacePressed, setSpacePressed] = useState(false);

  // Panels & Modals
  const [rightPanel, setRightPanel] = useState<'none' | 'comments' | 'history' | 'ai' | 'shapes' | 'sync' | 'export'>('none');
  const [showShare, setShowShare] = useState(false);
  const [prototypePlay, setPrototypePlay] = useState<{ open: boolean; frameId?: string }>({ open: false });
  const [prototypeEditMode, setPrototypeEditMode] = useState(false);
  const [protoSourceEl, setProtoSourceEl] = useState<BoardElement | null>(null);
  const [presentationMode, setPresentationMode] = useState(false);
  const [presIndex, setPresIndex] = useState(0);

  // Comments, Versions, AI, Mermaid, Integrations, Timer
  const [comments, setComments] = useState<CommentDto[]>([]);
  const [commentDraft, setCommentDraft] = useState<{ x: number; y: number; text: string } | null>(null);
  const [versions, setVersions] = useState<VersionDto[]>([]);
  const [versionLabel, setVersionLabel] = useState('');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiStatus, setAiStatus] = useState('');
  const [mermaidOpen, setMermaidOpen] = useState(false);
  const [mermaidText, setMermaidText] = useState(
    'flowchart LR\n  A[Lecture Notes] --> B(Concept Map)\n  B --> C{Mastered?}\n  C -->|Yes| D[(Flashcard Bank)]\n  C -->|No| E[Review Slides]',
  );
  const [integrations, setIntegrations] = useState<IntegrationDto[]>([]);
  const [selectedIntId, setSelectedIntId] = useState('');
  const [pdfProgress, setPdfProgress] = useState('');
  const [timerNowTick, setTimerNowTick] = useState(Date.now());
  const [toast, setToast] = useState('');

  // Initialize Yjs Live CRDT Provider
  useEffect(() => {
    const p = new YjsBoardProvider(board.id, shareToken, user, canEdit);
    setProvider(p);

    const unsubStatus = p.onStatus((s) => setConnStatus(s));

    const syncElementsFromDoc = () => {
      const list: BoardElement[] = [];
      p.elementsMap.forEach((val) => {
        if (val && typeof val === 'object') list.push(val);
      });
      setElements(list);
    };

    const syncMetaFromDoc = () => {
      const m = p.metaMap.get('session') as BoardSessionMeta | undefined;
      if (m) setSessionMeta(m);
    };

    const syncAwareness = () => {
      setPresences(p.getRemotePresences());
    };

    p.elementsMap.observe(syncElementsFromDoc);
    p.metaMap.observe(syncMetaFromDoc);
    p.awareness.on('change', syncAwareness);
    syncElementsFromDoc();
    syncMetaFromDoc();
    syncAwareness();

    return () => {
      unsubStatus();
      p.elementsMap.unobserve(syncElementsFromDoc);
      p.metaMap.unobserve(syncMetaFromDoc);
      p.awareness.off('change', syncAwareness);
      p.destroy();
    };
  }, [board.id, shareToken, user.id, canEdit]);

  // Load comments & workspace integrations
  useEffect(() => {
    void api.listComments(board.id, shareToken).then((r) => setComments(r.comments)).catch(() => {});
    if (canEdit && !user.isGuest) {
      void api.listIntegrations(board.workspaceId).then((r) => {
        setIntegrations(r.integrations);
        if (r.integrations[0]) setSelectedIntId(r.integrations[0].id);
      }).catch(() => {});
    }
  }, [board.id, board.workspaceId, shareToken, canEdit, user.isGuest]);

  // Measure canvas container
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerSize({ width: entry.contentRect.width, height: entry.contentRect.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Timer tick & laser trail expiry
  useEffect(() => {
    const id = window.setInterval(() => {
      setTimerNowTick(Date.now());
      setLaserTrail((prev) => prev.filter((pt) => Date.now() - pt.ts < 1400));
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  // Follow collaborator viewport & spotlight
  useEffect(() => {
    const targetId = followingUserId || sessionMeta.spotlightUserId;
    if (!targetId || targetId === user.id) return;
    const target = presences.find((p) => p.userId === targetId);
    if (target?.viewport) {
      setViewport(target.viewport);
    }
  }, [presences, followingUserId, sessionMeta.spotlightUserId, user.id]);

  // Sync own viewport & selection into Awareness
  useEffect(() => {
    provider?.setLocalPresence({ selectedIds, viewport });
  }, [provider, selectedIds, viewport]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.code === 'Space') {
        setSpacePressed(true);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) provider?.undoManager.redo();
        else provider?.undoManager.undo();
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (canEdit && selectedIds.length > 0) {
          provider?.deleteElements(selectedIds);
          setSelectedIds([]);
        }
      }
      if (e.key === '/' && !cursorChatOpen) {
        e.preventDefault();
        setCursorChatOpen(true);
      }
      if (e.key === 'Escape') {
        setSelectedIds([]);
        setCursorChatOpen(false);
        setProtoSourceEl(null);
        setTool('select');
      }
      if (!e.ctrlKey && !e.metaKey) {
        if (e.key === 'v') setTool('select');
        if (e.key === 'h') setTool('pan');
        if (e.key === 's' && canEdit) setTool('sticky');
        if (e.key === 'r' && canEdit) setTool('shape');
        if (e.key === 't' && canEdit) setTool('text');
        if (e.key === 'p' && canEdit) setTool('pen');
        if (e.key === 'f' && canEdit) setTool('frame');
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [provider, canEdit, selectedIds, cursorChatOpen]);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  }

  // Spatial index culling
  const spatialTree = useMemo(() => buildSpatialIndex(elements), [elements]);
  const visibleIds = useMemo(
    () => queryVisibleIds(spatialTree, viewport, containerSize.width, containerSize.height),
    [spatialTree, viewport, containerSize],
  );

  // Collapsed mindmap descendants filtering
  const hiddenMindmapIds = useMemo(() => {
    const map = new Map<string, Extract<BoardElement, { type: 'mindmap_node' }>>();
    for (const el of elements) {
      if (el.type === 'mindmap_node') map.set(el.id, el);
    }
    const hidden = new Set<string>();
    for (const node of map.values()) {
      let curr: string | null = node.parentNodeId;
      while (curr) {
        const parent = map.get(curr);
        if (!parent) break;
        if (parent.collapsed) {
          hidden.add(node.id);
          break;
        }
        curr = parent.parentNodeId;
      }
    }
    return hidden;
  }, [elements]);

  const elementById = useMemo(() => {
    const m = new Map<string, BoardElement>();
    for (const el of elements) m.set(el.id, el);
    return m;
  }, [elements]);

  const frames = useMemo(
    () =>
      elements
        .filter((e): e is Extract<BoardElement, { type: 'frame' }> => e.type === 'frame')
        .sort((a, b) => a.orderIndex - b.orderIndex),
    [elements],
  );

  const visibleElements = useMemo(
    () =>
      elements
        .filter((el) => (visibleIds.has(el.id) || selectedIds.includes(el.id)) && !hiddenMindmapIds.has(el.id))
        .sort((a, b) => a.zIndex - b.zIndex),
    [elements, visibleIds, selectedIds, hiddenMindmapIds],
  );

  function spawnElementAtCenter(factory: (cx: number, cy: number, now: number) => BoardElement) {
    if (!provider || !canEdit) return;
    const center = screenToWorld(containerSize.width / 2, containerSize.height / 2, viewport);
    const el = factory(
      snapValue(center.x, 16, snapToGrid),
      snapValue(center.y, 16, snapToGrid),
      Date.now(),
    );
    provider.upsertElement(el);
    setSelectedIds([el.id]);
    setTool('select');
  }

  function addMindmapChild(parent: Extract<BoardElement, { type: 'mindmap_node' }>) {
    if (!provider || !canEdit) return;
    const now = Date.now();
    const siblings = elements.filter((e) => e.type === 'mindmap_node' && e.parentNodeId === parent.id);
    const palette = ['#6366F1', '#0EA5E9', '#10B981', '#F59E0B', '#EC4899'];
    const child: Extract<BoardElement, { type: 'mindmap_node' }> = {
      id: makeId('mm'),
      type: 'mindmap_node',
      x: parent.x + parent.width + 65,
      y: parent.y + siblings.length * 70 - 20,
      width: 185,
      height: 50,
      rotation: 0,
      zIndex: 3,
      locked: false,
      parentNodeId: parent.id,
      rootId: parent.rootId,
      side: 'right',
      text: 'New Branch',
      color: parent.parentNodeId ? parent.color : palette[siblings.length % palette.length]!,
      collapsed: false,
      notes: '',
      createdBy: user.id,
      createdByName: user.name,
      createdAt: now,
      updatedAt: now,
    };
    provider.upsertElement(child);
    setSelectedIds([child.id]);
  }

  function addMindmapSibling(node: Extract<BoardElement, { type: 'mindmap_node' }>) {
    if (!node.parentNodeId) return;
    const parent = elementById.get(node.parentNodeId);
    if (parent && parent.type === 'mindmap_node') addMindmapChild(parent);
  }

  function updateElementAndConnectors(next: BoardElement) {
    if (!provider || !canEdit) return;
    provider.transactLocal(() => {
      provider.elementsMap.set(next.id, next);
      // Update attached connectors
      provider.elementsMap.forEach((raw) => {
        if (raw.type !== 'connector') return;
        let changed = false;
        let updated = raw;
        if (raw.fromElementId === next.id) {
          updated = { ...updated, fromPoint: getElementAnchorPoint(next, raw.fromAnchor) };
          changed = true;
        }
        if (raw.toElementId === next.id) {
          updated = { ...updated, toPoint: getElementAnchorPoint(next, raw.toAnchor) };
          changed = true;
        }
        if (changed) {
          provider.elementsMap.set(updated.id, updated);
        }
      });
    });
  }

  // Canvas Pointer Handlers
  function handleCanvasPointerDown(e: React.PointerEvent) {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = screenToWorld(sx, sy, viewport);

    if (tool === 'pan' || spacePressed || e.button === 1) {
      dragRef.current = {
        mode: 'pan',
        startScreenX: e.clientX,
        startScreenY: e.clientY,
        startWorldX: world.x,
        startWorldY: world.y,
        startVp: viewport,
      };
      return;
    }

    if (tool === 'comment' && canComment) {
      setCommentDraft({ x: world.x, y: world.y, text: '' });
      setRightPanel('comments');
      setTool('select');
      return;
    }

    if (tool === 'laser') {
      dragRef.current = {
        mode: 'laser',
        startScreenX: e.clientX,
        startScreenY: e.clientY,
        startWorldX: world.x,
        startWorldY: world.y,
        startVp: viewport,
      };
      setLaserTrail((prev) => [...prev, { x: world.x, y: world.y, ts: Date.now() }]);
      return;
    }

    if (!canEdit) {
      dragRef.current = {
        mode: 'pan',
        startScreenX: e.clientX,
        startScreenY: e.clientY,
        startWorldX: world.x,
        startWorldY: world.y,
        startVp: viewport,
      };
      return;
    }

    const now = Date.now();
    const wx = snapValue(world.x, 16, snapToGrid);
    const wy = snapValue(world.y, 16, snapToGrid);

    if (tool === 'sticky') {
      const el: BoardElement = {
        id: makeId('stk'),
        type: 'sticky',
        x: wx - 100,
        y: wy - 85,
        width: 200,
        height: 170,
        rotation: 0,
        zIndex: 3,
        locked: false,
        text: '',
        color: stickyColor,
        textColor: '#1E293B',
        fontSize: 16,
        tags: [],
        reactions: {},
        dotVotes: [],
        createdBy: user.id,
        createdByName: user.name,
        createdAt: now,
        updatedAt: now,
      };
      provider?.upsertElement(el);
      setSelectedIds([el.id]);
      setTool('select');
      return;
    }

    if (tool === 'shape') {
      const el: BoardElement = {
        id: makeId('shp'),
        type: 'shape',
        shapeKind: shapePreset,
        x: wx - 90,
        y: wy - 45,
        width: 180,
        height: 90,
        rotation: 0,
        zIndex: 2,
        locked: false,
        text: shapePreset.replace(/_/g, ' '),
        fill: '#DBEAFE',
        stroke: '#2563EB',
        strokeWidth: 2,
        strokeStyle: 'solid',
        textColor: '#0F172A',
        fontSize: 14,
        createdBy: user.id,
        createdByName: user.name,
        createdAt: now,
        updatedAt: now,
      };
      provider?.upsertElement(el);
      setSelectedIds([el.id]);
      setTool('select');
      return;
    }

    if (tool === 'text') {
      const el: BoardElement = {
        id: makeId('txt'),
        type: 'text',
        x: wx - 130,
        y: wy - 40,
        width: 280,
        height: 120,
        rotation: 0,
        zIndex: 3,
        locked: false,
        text: '### Study Note\nWrite Markdown or math like $E = mc^2$',
        fontSize: 15,
        fontFamily: 'sans',
        textColor: '#0F172A',
        backgroundColor: '#FFFFFF',
        align: 'left',
        markdown: true,
        createdBy: user.id,
        createdByName: user.name,
        createdAt: now,
        updatedAt: now,
      };
      provider?.upsertElement(el);
      setSelectedIds([el.id]);
      setTool('select');
      return;
    }

    if (tool === 'frame') {
      const el: BoardElement = {
        id: makeId('frm'),
        type: 'frame',
        x: wx,
        y: wy,
        width: 640,
        height: 440,
        rotation: 0,
        zIndex: 0,
        locked: false,
        title: `Frame ${frames.length + 1}`,
        preset: 'custom',
        backgroundColor: '#FFFFFF',
        orderIndex: frames.length,
        hideBorder: false,
        createdBy: user.id,
        createdByName: user.name,
        createdAt: now,
        updatedAt: now,
      };
      provider?.upsertElement(el);
      setSelectedIds([el.id]);
      setTool('select');
      return;
    }

    if (tool === 'mindmap') {
      const id = makeId('mm');
      const el: BoardElement = {
        id,
        type: 'mindmap_node',
        x: wx - 90,
        y: wy - 26,
        width: 190,
        height: 52,
        rotation: 0,
        zIndex: 3,
        locked: false,
        parentNodeId: null,
        rootId: id,
        side: 'root',
        text: 'Central Topic',
        color: '#1E293B',
        collapsed: false,
        notes: '',
        createdBy: user.id,
        createdByName: user.name,
        createdAt: now,
        updatedAt: now,
      };
      provider?.upsertElement(el);
      setSelectedIds([el.id]);
      setTool('select');
      return;
    }

    if (tool === 'pen' || tool === 'highlighter') {
      const drawId = makeId('ink');
      const el: BoardElement = {
        id: drawId,
        type: 'freehand',
        x: world.x,
        y: world.y,
        width: 10,
        height: 10,
        rotation: 0,
        zIndex: 5,
        locked: false,
        points: [{ x: world.x, y: world.y }],
        stroke: tool === 'highlighter' ? '#FACC15' : penColor,
        strokeWidth: tool === 'highlighter' ? 16 : 3,
        tool,
        opacity: tool === 'highlighter' ? 0.45 : 1,
        createdBy: user.id,
        createdByName: user.name,
        createdAt: now,
        updatedAt: now,
      };
      provider?.upsertElement(el);
      dragRef.current = {
        mode: 'draw',
        startScreenX: e.clientX,
        startScreenY: e.clientY,
        startWorldX: world.x,
        startWorldY: world.y,
        startVp: viewport,
        drawId,
      };
      return;
    }

    if (tool === 'eraser') {
      const hit = elements.find(
        (el) =>
          el.type === 'freehand' &&
          el.points.some((pt) => Math.hypot(pt.x - world.x, pt.y - world.y) < 18),
      );
      if (hit) provider?.deleteElements([hit.id]);
      return;
    }

    if (tool === 'connector') {
      dragRef.current = {
        mode: 'connect',
        startScreenX: e.clientX,
        startScreenY: e.clientY,
        startWorldX: world.x,
        startWorldY: world.y,
        startVp: viewport,
        connectFrom: { elementId: null, side: 'center', point: world },
      };
      setConnectDraft({ from: world, to: world });
      return;
    }

    // Marquee selection
    setSelectedIds([]);
    dragRef.current = {
      mode: 'marquee',
      startScreenX: e.clientX,
      startScreenY: e.clientY,
      startWorldX: world.x,
      startWorldY: world.y,
      startVp: viewport,
    };
  }

  function handleCanvasPointerMove(e: React.PointerEvent) {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = screenToWorld(sx, sy, viewport);

    provider?.setLocalPresence({ cursor: world });

    const d = dragRef.current;
    if (!d) return;

    if (d.mode === 'pan') {
      setViewport({
        ...d.startVp,
        x: d.startVp.x + (e.clientX - d.startScreenX),
        y: d.startVp.y + (e.clientY - d.startScreenY),
      });
      return;
    }

    if (d.mode === 'laser') {
      setLaserTrail((prev) => [...prev, { x: world.x, y: world.y, ts: Date.now() }]);
      return;
    }

    if (d.mode === 'marquee') {
      const x = Math.min(d.startWorldX, world.x);
      const y = Math.min(d.startWorldY, world.y);
      const w = Math.abs(world.x - d.startWorldX);
      const h = Math.abs(world.y - d.startWorldY);
      setMarqueeBox({ x, y, w, h });
      return;
    }

    if (d.mode === 'connect' && d.connectFrom) {
      setConnectDraft({ from: d.connectFrom.point, to: world });
      return;
    }

    if (d.mode === 'draw' && d.drawId && provider) {
      const curr = provider.elementsMap.get(d.drawId);
      if (curr && curr.type === 'freehand') {
        const nextPts = [...curr.points, { x: world.x, y: world.y }];
        const xs = nextPts.map((p) => p.x);
        const ys = nextPts.map((p) => p.y);
        const minX = Math.min(...xs);
        const minY = Math.min(...ys);
        provider.upsertElement({
          ...curr,
          x: minX,
          y: minY,
          width: Math.max(10, Math.max(...xs) - minX),
          height: Math.max(10, Math.max(...ys) - minY),
          points: nextPts,
          updatedAt: Date.now(),
        });
      }
      return;
    }

    if (d.mode === 'move' && d.origins && provider && canEdit) {
      const dx = world.x - d.startWorldX;
      const dy = world.y - d.startWorldY;
      provider.transactLocal(() => {
        for (const [id, orig] of d.origins!.entries()) {
          const el = provider.elementsMap.get(id);
          if (!el || el.locked) continue;
          const nextEl: BoardElement = {
            ...el,
            x: snapValue(orig.x + dx, 16, snapToGrid),
            y: snapValue(orig.y + dy, 16, snapToGrid),
            updatedAt: Date.now(),
          };
          provider.elementsMap.set(id, nextEl);
          // Re-anchor connected arrows
          provider.elementsMap.forEach((raw) => {
            if (raw.type !== 'connector') return;
            if (raw.fromElementId === id) {
              provider.elementsMap.set(raw.id, { ...raw, fromPoint: getElementAnchorPoint(nextEl, raw.fromAnchor) });
            } else if (raw.toElementId === id) {
              provider.elementsMap.set(raw.id, { ...raw, toPoint: getElementAnchorPoint(nextEl, raw.toAnchor) });
            }
          });
        }
      });
      return;
    }

    if (d.mode === 'resize' && d.origins && provider && canEdit) {
      const dx = world.x - d.startWorldX;
      const dy = world.y - d.startWorldY;
      const [id, orig] = Array.from(d.origins.entries())[0]!;
      const el = provider.elementsMap.get(id);
      if (el && !el.locked) {
        const nextEl: BoardElement = {
          ...el,
          width: Math.max(60, snapValue(orig.w + dx, 16, snapToGrid)),
          height: Math.max(40, snapValue(orig.h + dy, 16, snapToGrid)),
          updatedAt: Date.now(),
        };
        updateElementAndConnectors(nextEl);
      }
    }
  }

  function handleCanvasPointerUp(e: React.PointerEvent) {
    const d = dragRef.current;
    dragRef.current = null;

    if (d?.mode === 'marquee' && marqueeBox) {
      const hits = elements
        .filter(
          (el) =>
            el.type !== 'connector' &&
            el.x < marqueeBox.x + marqueeBox.w &&
            el.x + el.width > marqueeBox.x &&
            el.y < marqueeBox.y + marqueeBox.h &&
            el.y + el.height > marqueeBox.y,
        )
        .map((el) => el.id);
      setSelectedIds(hits);
      setMarqueeBox(null);
      return;
    }

    if (d?.mode === 'connect' && d.connectFrom && provider && canEdit) {
      const rect = containerRef.current?.getBoundingClientRect();
      if (rect) {
        const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, viewport);
        const hitEl = elements.find(
          (el) =>
            el.id !== d.connectFrom!.elementId &&
            el.type !== 'connector' &&
            el.type !== 'freehand' &&
            world.x >= el.x - 16 &&
            world.x <= el.x + el.width + 16 &&
            world.y >= el.y - 16 &&
            world.y <= el.y + el.height + 16,
        );
        const target = hitEl ? findNearestAnchor(hitEl, world) : null;
        const toPt = target ? target.point : world;
        const fromPt = d.connectFrom.point;
        const now = Date.now();
        if (Math.hypot(toPt.x - fromPt.x, toPt.y - fromPt.y) > 12) {
          provider.upsertElement({
            id: makeId('conn'),
            type: 'connector',
            x: Math.min(fromPt.x, toPt.x),
            y: Math.min(fromPt.y, toPt.y),
            width: Math.max(20, Math.abs(toPt.x - fromPt.x)),
            height: Math.max(20, Math.abs(toPt.y - fromPt.y)),
            rotation: 0,
            zIndex: 1,
            locked: false,
            fromElementId: d.connectFrom.elementId,
            fromAnchor: d.connectFrom.side,
            fromPoint: fromPt,
            toElementId: hitEl?.id ?? null,
            toAnchor: target?.side ?? 'center',
            toPoint: toPt,
            routeType: 'orthogonal',
            startArrow: 'none',
            endArrow: 'arrow',
            stroke: '#334155',
            strokeWidth: 2,
            strokeStyle: 'solid',
            label: '',
            createdBy: user.id,
            createdByName: user.name,
            createdAt: now,
            updatedAt: now,
          });
        }
      }
      setConnectDraft(null);
    }
  }

  function handleElementPointerDown(e: React.PointerEvent, el: BoardElement) {
    e.stopPropagation();

    // Prototype linking target assignment
    if (protoSourceEl && el.type === 'frame' && canEdit) {
      updateElementAndConnectors({
        ...protoSourceEl,
        prototypeLink: {
          targetFrameId: el.id,
          transition: 'slide_left',
          trigger: 'click',
        },
        updatedAt: Date.now(),
      });
      setProtoSourceEl(null);
      showToast(`Linked prototype flow to "${el.title}"`);
      return;
    }

    if (tool !== 'select') return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, viewport);

    const nextSelection = e.shiftKey
      ? selectedIds.includes(el.id)
        ? selectedIds.filter((id) => id !== el.id)
        : [...selectedIds, el.id]
      : selectedIds.includes(el.id)
        ? selectedIds
        : [el.id];

    setSelectedIds(nextSelection);

    if (!canEdit) return;
    const origins = new Map<string, { x: number; y: number; w: number; h: number }>();
    for (const id of nextSelection) {
      const target = elementById.get(id);
      if (target) origins.set(id, { x: target.x, y: target.y, w: target.width, h: target.height });
    }
    dragRef.current = {
      mode: 'move',
      startScreenX: e.clientX,
      startScreenY: e.clientY,
      startWorldX: world.x,
      startWorldY: world.y,
      startVp: viewport,
      origins,
    };
  }

  function handleWheel(e: React.WheelEvent) {
    e.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0) {
      const factor = e.deltaY < 0 ? 1.08 : 0.92;
      const nextZoom = Math.min(3.5, Math.max(0.15, viewport.zoom * factor));
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const worldX = (sx - viewport.x) / viewport.zoom;
      const worldY = (sy - viewport.y) / viewport.zoom;
      setViewport({
        zoom: nextZoom,
        x: sx - worldX * nextZoom,
        y: sy - worldY * nextZoom,
      });
    }
  }

  function zoomToFrame(frame: Extract<BoardElement, { type: 'frame' }>) {
    const pad = 60;
    const zx = (containerSize.width - pad * 2) / frame.width;
    const zy = (containerSize.height - pad * 2) / frame.height;
    const nextZoom = Math.min(1.6, Math.max(0.25, Math.min(zx, zy)));
    setViewport({
      zoom: nextZoom,
      x: containerSize.width / 2 - (frame.x + frame.width / 2) * nextZoom,
      y: containerSize.height / 2 - (frame.y + frame.height / 2) * nextZoom,
    });
  }

  function fitAll() {
    if (elements.length === 0) {
      setViewport({ x: 80, y: 80, zoom: 1 });
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const el of elements) {
      minX = Math.min(minX, el.x);
      minY = Math.min(minY, el.y);
      maxX = Math.max(maxX, el.x + el.width);
      maxY = Math.max(maxY, el.y + el.height);
    }
    const bw = Math.max(200, maxX - minX);
    const bh = Math.max(200, maxY - minY);
    const nextZoom = Math.min(1.4, Math.max(0.2, Math.min((containerSize.width - 120) / bw, (containerSize.height - 120) / bh)));
    setViewport({
      zoom: nextZoom,
      x: containerSize.width / 2 - ((minX + maxX) / 2) * nextZoom,
      y: containerSize.height / 2 - ((minY + maxY) / 2) * nextZoom,
    });
  }

  // Computed live timer seconds
  const liveTimerSec = useMemo(() => {
    const t = sessionMeta.timer;
    if (!t.running || !t.startedAt) return t.remainingSec;
    const elapsed = Math.floor((timerNowTick - t.startedAt) / 1000);
    return Math.max(0, t.remainingSec - elapsed);
  }, [sessionMeta.timer, timerNowTick]);

  const timerMM = String(Math.floor(liveTimerSec / 60)).padStart(2, '0');
  const timerSS = String(liveTimerSec % 60).padStart(2, '0');

  async function handlePdfUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !provider || !canEdit) return;
    const center = screenToWorld(containerSize.width / 2, containerSize.height / 2, viewport);
    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      try {
        const els = await importPdfToBoardElements(
          board.id,
          file,
          { x: center.x - 240, y: center.y - 200 },
          { id: user.id, name: user.name },
          shareToken,
          (p, total) => setPdfProgress(`Rendering PDF slide ${p}/${total}...`),
        );
        provider.upsertMany(els);
        showToast(`Imported ${els.length / 2} PDF slides onto board!`);
      } catch (err) {
        showToast(`PDF import failed: ${(err as Error).message}`);
      } finally {
        setPdfProgress('');
      }
    } else {
      const uploaded = await api.uploadAsset(board.id, file, file.name, shareToken);
      const now = Date.now();
      provider.upsertElement({
        id: makeId('img'),
        type: 'image',
        x: center.x - 180,
        y: center.y - 140,
        width: 360,
        height: 260,
        rotation: 0,
        zIndex: 2,
        locked: false,
        assetId: uploaded.assetId,
        src: uploaded.url,
        alt: file.name,
        caption: file.name,
        createdBy: user.id,
        createdByName: user.name,
        createdAt: now,
        updatedAt: now,
      });
    }
    e.target.value = '';
  }

  async function pushToExternal(payload: {
    elementId: string;
    subItemId?: string | null;
    title: string;
    description: string;
    status: string;
    priority: string;
  }) {
    if (!selectedIntId) {
      setRightPanel('sync');
      showToast('Connect or select a Jira/Azure DevOps/Sandbox integration first.');
      return;
    }
    try {
      const res = await api.pushToIntegration(board.id, {
        integrationId: selectedIntId,
        ...payload,
      });
      const link = res.link as { externalKey?: string };
      showToast(`Synced to ${link.externalKey || 'tracker'}!`);
    } catch (err) {
      showToast((err as Error).message);
    }
  }

  const singleSelected = selectedIds.length === 1 ? elementById.get(selectedIds[0]!) : undefined;

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-100 overflow-hidden select-none">
      {/* Top Bar */}
      {!presentationMode && (
        <header className="h-14 bg-white border-b border-slate-200 px-3 flex items-center justify-between gap-2 z-30 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="p-2 rounded-xl hover:bg-slate-100 text-slate-600"
              title="Back to Dashboard"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <input
              type="text"
              readOnly={!canEdit}
              defaultValue={board.title}
              onBlur={async (e) => {
                if (canEdit && e.target.value.trim() && e.target.value !== board.title) {
                  const r = await api.updateBoard(board.id, { title: e.target.value.trim() });
                  onBoardUpdated(r.board);
                }
              }}
              className="font-bold text-sm text-slate-900 bg-transparent hover:bg-slate-50 px-2 py-1 rounded-lg outline-none max-w-[220px] truncate"
            />
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                connStatus === 'connected'
                  ? 'bg-emerald-50 text-emerald-700'
                  : connStatus === 'connecting'
                    ? 'bg-amber-50 text-amber-700'
                    : 'bg-rose-50 text-rose-700'
              }`}
            >
              {connStatus === 'connected' ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
              {connStatus === 'connected' ? 'Live' : connStatus}
            </span>
          </div>

          {/* Center Collaborative Controls: Timer, Dot Voting, Undo/Redo */}
          <div className="hidden lg:flex items-center gap-2">
            {canEdit && (
              <div className="flex items-center bg-slate-100 rounded-xl p-0.5">
                <button
                  type="button"
                  onClick={() => provider?.undoManager.undo()}
                  className="p-1.5 rounded-lg hover:bg-white text-slate-600"
                  title="Undo (Ctrl+Z)"
                >
                  <Undo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => provider?.undoManager.redo()}
                  className="p-1.5 rounded-lg hover:bg-white text-slate-600"
                  title="Redo (Ctrl+Shift+Z)"
                >
                  <Redo2 className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Live Pomodoro / Session Timer */}
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-100 text-xs font-mono font-bold text-slate-800">
              <Timer className="w-3.5 h-3.5 text-indigo-600" />
              <span>
                {timerMM}:{timerSS}
              </span>
              {canEdit && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      provider?.updateSessionMeta((prev) => {
                        if (prev.timer.running) {
                          return {
                            ...prev,
                            timer: { ...prev.timer, remainingSec: liveTimerSec, running: false, startedAt: null },
                          };
                        }
                        return {
                          ...prev,
                          timer: {
                            ...prev.timer,
                            remainingSec: liveTimerSec > 0 ? liveTimerSec : prev.timer.durationSec,
                            running: true,
                            startedAt: Date.now(),
                          },
                        };
                      });
                    }}
                    className="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-sans font-bold"
                  >
                    {sessionMeta.timer.running ? 'Pause' : 'Start'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      provider?.updateSessionMeta((prev) => ({
                        ...prev,
                        timer: { ...prev.timer, remainingSec: 1500, durationSec: 1500, running: false, startedAt: null },
                      }));
                    }}
                    className="text-slate-400 hover:text-slate-700"
                    title="Reset 25m Pomodoro"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                </>
              )}
            </div>

            {canEdit && (
              <button
                type="button"
                onClick={() =>
                  provider?.updateSessionMeta((prev) => ({
                    ...prev,
                    dotVoting: { ...prev.dotVoting, active: !prev.dotVoting.active },
                  }))
                }
                className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1 border transition ${
                  sessionMeta.dotVoting.active
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Vote className="w-3.5 h-3.5" />
                Dot Vote
              </button>
            )}
          </div>

          {/* Right Presence, Actions, Share */}
          <div className="flex items-center gap-2">
            {/* Live Avatars + Follow */}
            <div className="flex items-center -space-x-1.5 mr-1">
              <div
                className="w-7 h-7 rounded-full border-2 border-white flex items-center justify-center text-[10px] font-bold text-white shadow-xs"
                style={{ backgroundColor: user.avatarColor }}
                title={`${user.name} (You)`}
              >
                {user.name.slice(0, 2).toUpperCase()}
              </div>
              {presences.map((p) => (
                <button
                  key={p.clientId}
                  type="button"
                  onClick={() => setFollowingUserId((curr) => (curr === p.userId ? null : p.userId))}
                  className={`w-7 h-7 rounded-full border-2 flex items-center justify-center text-[10px] font-bold text-white shadow-xs transition ${
                    followingUserId === p.userId ? 'border-amber-400 scale-110' : 'border-white'
                  }`}
                  style={{ backgroundColor: p.color }}
                  title={`Click to follow ${p.name}`}
                >
                  {p.name.slice(0, 2).toUpperCase()}
                </button>
              ))}
            </div>

            {canEdit && (
              <button
                type="button"
                onClick={() =>
                  provider?.updateSessionMeta((prev) => ({
                    ...prev,
                    spotlightUserId: prev.spotlightUserId === user.id ? null : user.id,
                  }))
                }
                className={`hidden sm:flex px-2.5 py-1.5 rounded-xl text-xs font-semibold items-center gap-1 border ${
                  sessionMeta.spotlightUserId === user.id
                    ? 'bg-amber-500 text-white border-amber-500'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
                title="Bring all collaborators to follow your screen"
              >
                <Users className="w-3.5 h-3.5" />
                {sessionMeta.spotlightUserId === user.id ? 'Leading' : 'Bring All'}
              </button>
            )}

            <button
              type="button"
              onClick={() => setPrototypePlay({ open: true, frameId: frames[0]?.id })}
              disabled={frames.length === 0}
              className="px-2.5 py-1.5 rounded-xl bg-violet-50 hover:bg-violet-100 text-violet-700 text-xs font-semibold flex items-center gap-1 disabled:opacity-40"
              title="Run interactive wireframe prototype"
            >
              <Play className="w-3.5 h-3.5" />
              Prototype
            </button>

            <button
              type="button"
              onClick={() => {
                setPresIndex(0);
                setPresentationMode(true);
                if (frames[0]) zoomToFrame(frames[0]);
              }}
              disabled={frames.length === 0}
              className="hidden md:flex px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold items-center gap-1 disabled:opacity-40"
            >
              <Presentation className="w-3.5 h-3.5" />
              Present
            </button>

            <button
              type="button"
              onClick={() => setRightPanel((p) => (p === 'ai' ? 'none' : 'ai'))}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1 ${
                rightPanel === 'ai' ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              AI
            </button>

            <button
              type="button"
              onClick={() => setRightPanel((p) => (p === 'comments' ? 'none' : 'comments'))}
              className="p-2 rounded-xl hover:bg-slate-100 text-slate-600 relative"
              title="Comments"
            >
              <MessageSquare className="w-4 h-4" />
              {comments.filter((c) => !c.resolved).length > 0 && (
                <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-indigo-600" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setRightPanel((p) => (p === 'history' ? 'none' : 'history'));
                void api.listVersions(board.id, shareToken).then((r) => setVersions(r.versions)).catch(() => {});
              }}
              className="p-2 rounded-xl hover:bg-slate-100 text-slate-600"
              title="Version History"
            >
              <History className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setRightPanel((p) => (p === 'export' ? 'none' : 'export'))}
              className="p-2 rounded-xl hover:bg-slate-100 text-slate-600"
              title="Export & Sync"
            >
              <Download className="w-4 h-4" />
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowShare(true)}
                className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs"
              >
                <Share2 className="w-3.5 h-3.5" />
                Share
              </button>
            )}
          </div>
        </header>
      )}

      <div className="flex-1 relative flex overflow-hidden">
        {/* Left Creation Toolbar */}
        {!presentationMode && (
          <aside className="absolute left-3 top-3 z-20 bg-white/95 backdrop-blur border border-slate-200 rounded-2xl shadow-lg p-1.5 flex flex-col gap-1 max-h-[calc(100vh-5.5rem)] overflow-y-auto">
            {[
              { id: 'select' as const, label: 'Select (V)', icon: MousePointer, editOnly: false },
              { id: 'pan' as const, label: 'Hand Pan (H)', icon: Layers, editOnly: false },
              { id: 'sticky' as const, label: 'Sticky Note (S)', icon: StickyNote, editOnly: true },
              { id: 'shape' as const, label: 'Shapes & Systems (R)', icon: Square, editOnly: true },
              { id: 'connector' as const, label: 'Connector Arrow', icon: GitBranch, editOnly: true },
              { id: 'text' as const, label: 'Markdown & KaTeX Math (T)', icon: Type, editOnly: true },
              { id: 'mindmap' as const, label: 'Mind Map', icon: Cpu, editOnly: true },
              { id: 'pen' as const, label: 'Pen (P)', icon: PenTool, editOnly: true },
              { id: 'highlighter' as const, label: 'Highlighter', icon: Highlighter, editOnly: true },
              { id: 'eraser' as const, label: 'Eraser', icon: Eraser, editOnly: true },
              { id: 'laser' as const, label: 'Laser Pointer', icon: Sparkles, editOnly: false },
              { id: 'frame' as const, label: 'Frame (F)', icon: Frame, editOnly: true },
              { id: 'comment' as const, label: 'Pin Comment', icon: MessageSquare, editOnly: false },
            ]
              .filter((t) => (!t.editOnly || canEdit) && (t.id !== 'comment' || canComment))
              .map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setTool(t.id);
                    if (t.id === 'shape') setRightPanel('shapes');
                  }}
                  title={t.label}
                  className={`p-2 rounded-xl transition ${
                    tool === t.id
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <t.icon className="w-4 h-4" />
                </button>
              ))}

            {canEdit && (
              <>
                <div className="h-px bg-slate-200 my-0.5" />
                <button
                  type="button"
                  title="Insert Data Table"
                  onClick={() =>
                    spawnElementAtCenter((cx, cy, now) => ({
                      id: makeId('tbl'),
                      type: 'data_table',
                      x: cx - 320,
                      y: cy - 140,
                      width: 660,
                      height: 270,
                      rotation: 0,
                      zIndex: 3,
                      locked: false,
                      title: 'Project & Study Data Table',
                      columns: [
                        { id: 'c1', name: 'Topic / Task', kind: 'text', width: 210 },
                        { id: 'c2', name: 'Status', kind: 'status', width: 125, options: ['To Do', 'In Progress', 'Done'] },
                        { id: 'c3', name: 'Priority', kind: 'priority', width: 110, options: ['Low', 'Medium', 'High'] },
                        { id: 'c4', name: 'Done', kind: 'checkbox', width: 80 },
                      ],
                      rows: [
                        { id: makeId('row'), cells: { c1: 'Review Core Architecture', c2: 'In Progress', c3: 'High', c4: false } },
                      ],
                      createdBy: user.id,
                      createdByName: user.name,
                      createdAt: now,
                      updatedAt: now,
                    }))
                  }
                  className="p-2 rounded-xl text-slate-600 hover:bg-slate-100 hover:text-indigo-600"
                >
                  <Table2 className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  title="Insert Kanban Board"
                  onClick={() =>
                    spawnElementAtCenter((cx, cy, now) => ({
                      id: makeId('kb'),
                      type: 'kanban',
                      x: cx - 380,
                      y: cy - 180,
                      width: 760,
                      height: 360,
                      rotation: 0,
                      zIndex: 3,
                      locked: false,
                      title: 'Sprint & Study Kanban',
                      columns: [
                        { id: 'todo', title: 'To Do', color: '#E2E8F0', cards: [] },
                        { id: 'doing', title: 'In Progress', color: '#DBEAFE', cards: [] },
                        { id: 'done', title: 'Done', color: '#DCFCE7', cards: [] },
                      ],
                      createdBy: user.id,
                      createdByName: user.name,
                      createdAt: now,
                      updatedAt: now,
                    }))
                  }
                  className="p-2 rounded-xl text-slate-600 hover:bg-slate-100 hover:text-indigo-600"
                >
                  <Columns3 className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  title="Insert Live Poll"
                  onClick={() =>
                    spawnElementAtCenter((cx, cy, now) => ({
                      id: makeId('poll'),
                      type: 'poll',
                      x: cx - 170,
                      y: cy - 140,
                      width: 340,
                      height: 290,
                      rotation: 0,
                      zIndex: 3,
                      locked: false,
                      question: 'What should we tackle next?',
                      options: [
                        { id: 'o1', text: 'Option A' },
                        { id: 'o2', text: 'Option B' },
                      ],
                      allowMultiple: false,
                      anonymous: false,
                      closed: false,
                      revealResults: true,
                      votes: {},
                      createdBy: user.id,
                      createdByName: user.name,
                      createdAt: now,
                      updatedAt: now,
                    }))
                  }
                  className="p-2 rounded-xl text-slate-600 hover:bg-slate-100 hover:text-indigo-600"
                >
                  <BarChart3 className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  title="Insert Live Quiz"
                  onClick={() =>
                    spawnElementAtCenter((cx, cy, now) => ({
                      id: makeId('quiz'),
                      type: 'quiz',
                      x: cx - 200,
                      y: cy - 160,
                      width: 400,
                      height: 330,
                      rotation: 0,
                      zIndex: 3,
                      locked: false,
                      title: 'Study Check Quiz',
                      timeLimitSec: 30,
                      status: 'draft',
                      currentQuestionIndex: 0,
                      questions: [
                        {
                          id: makeId('qq'),
                          prompt: 'Which data structure supports O(1) average lookup?',
                          options: ['Hash Table', 'Linked List', 'Binary Tree', 'Queue'],
                          correctIndex: 0,
                          explanation: 'Hash tables map keys directly via hash buckets in O(1) expected time.',
                        },
                      ],
                      responses: {},
                      createdBy: user.id,
                      createdByName: user.name,
                      createdAt: now,
                      updatedAt: now,
                    }))
                  }
                  className="p-2 rounded-xl text-slate-600 hover:bg-slate-100 hover:text-indigo-600"
                >
                  <Trophy className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  title="Insert Spaced-Repetition Flashcards"
                  onClick={() =>
                    spawnElementAtCenter((cx, cy, now) => ({
                      id: makeId('deck'),
                      type: 'flashcard_deck',
                      x: cx - 220,
                      y: cy - 140,
                      width: 440,
                      height: 280,
                      rotation: 0,
                      zIndex: 3,
                      locked: false,
                      title: 'Active Recall Flashcards',
                      cards: [
                        {
                          id: makeId('fc'),
                          front: 'What is Bayes Theorem? $P(A|B) = ?$',
                          back: '$P(A|B) = \\frac{P(B|A)P(A)}{P(B)}$',
                          tags: ['math'],
                        },
                      ],
                      studyProgress: {},
                      createdBy: user.id,
                      createdByName: user.name,
                      createdAt: now,
                      updatedAt: now,
                    }))
                  }
                  className="p-2 rounded-xl text-slate-600 hover:bg-slate-100 hover:text-indigo-600"
                >
                  <BookOpen className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  title="Insert Multi-Step AI Workflow Node"
                  onClick={() =>
                    spawnElementAtCenter((cx, cy, now) => ({
                      id: makeId('aiwf'),
                      type: 'ai_workflow',
                      x: cx - 190,
                      y: cy - 190,
                      width: 390,
                      height: 400,
                      rotation: 0,
                      zIndex: 3,
                      locked: false,
                      title: 'Study & Synthesis Pipeline',
                      sourceMode: 'prompt',
                      customPrompt: 'Distributed Consensus Algorithms (Raft vs Paxos)',
                      steps: [
                        { id: 's1', name: 'Extract Key Concepts', instruction: 'Identify core invariants, roles, and tradeoffs.' },
                        { id: 's2', name: 'Format Output', instruction: 'Turn the concepts into the selected board artifact.' },
                      ],
                      outputType: 'mindmap',
                      status: 'idle',
                      createdBy: user.id,
                      createdByName: user.name,
                      createdAt: now,
                      updatedAt: now,
                    }))
                  }
                  className="p-2 rounded-xl text-violet-600 hover:bg-violet-50"
                >
                  <Wand2 className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  title="Insert Timeline / Study Roadmap"
                  onClick={() =>
                    spawnElementAtCenter((cx, cy, now) => ({
                      id: makeId('tl'),
                      type: 'timeline',
                      x: cx - 260,
                      y: cy - 130,
                      width: 520,
                      height: 260,
                      rotation: 0,
                      zIndex: 3,
                      locked: false,
                      title: 'Exam & Project Timeline',
                      items: [
                        { id: 'i1', label: 'Literature Review & Notes', startDate: '2026-12-12', endDate: '2026-12-16', color: '#6366F1', status: 'Active' },
                        { id: 'i2', label: 'Practice Mock Quiz', startDate: '2026-12-17', endDate: '2026-12-20', color: '#10B981', status: 'Planned' },
                      ],
                      createdBy: user.id,
                      createdByName: user.name,
                      createdAt: now,
                      updatedAt: now,
                    }))
                  }
                  className="p-2 rounded-xl text-slate-600 hover:bg-slate-100 hover:text-indigo-600"
                >
                  <Calendar className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  title="Import Mermaid Diagram"
                  onClick={() => setMermaidOpen(true)}
                  className="p-2 rounded-xl text-slate-600 hover:bg-slate-100 hover:text-indigo-600"
                >
                  <FileText className="w-4 h-4" />
                </button>

                <label
                  title="Upload Image or Lecture PDF Slides"
                  className="p-2 rounded-xl text-slate-600 hover:bg-slate-100 hover:text-indigo-600 cursor-pointer"
                >
                  <FileUp className="w-4 h-4" />
                  <input type="file" accept="image/*,.pdf" onChange={handlePdfUpload} className="hidden" />
                </label>

                <button
                  type="button"
                  title="Wireframe Prototype Linking Mode"
                  onClick={() => {
                    setPrototypeEditMode((v) => !v);
                    setProtoSourceEl(null);
                  }}
                  className={`p-2 rounded-xl transition ${
                    prototypeEditMode ? 'bg-violet-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Link2 className="w-4 h-4" />
                </button>
              </>
            )}
          </aside>
        )}

        {/* Contextual Toolbar for Selected Sticky / Shape */}
        {!presentationMode && singleSelected && canEdit && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 bg-white border border-slate-200 rounded-2xl shadow-lg px-3 py-1.5 flex items-center gap-2 text-xs">
            {singleSelected.type === 'sticky' && (
              <div className="flex items-center gap-1">
                {STICKY_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      setStickyColor(c);
                      updateElementAndConnectors({ ...singleSelected, color: c, updatedAt: Date.now() });
                    }}
                    className="w-5 h-5 rounded-full border border-black/15"
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            )}
            {singleSelected.type === 'shape' && (
              <div className="flex items-center gap-1.5">
                {['#DBEAFE', '#DCFCE7', '#FEF3C7', '#EDE9FE', '#FFFFFF'].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => updateElementAndConnectors({ ...singleSelected, fill: c, updatedAt: Date.now() })}
                    className="w-5 h-5 rounded-full border border-slate-300"
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() =>
                updateElementAndConnectors({ ...singleSelected, zIndex: singleSelected.zIndex + 1, updatedAt: Date.now() })
              }
              className="px-2 py-1 rounded-lg hover:bg-slate-100 font-semibold"
            >
              Bring Forward
            </button>
            <button
              type="button"
              onClick={() => {
                provider?.deleteElements([singleSelected.id]);
                setSelectedIds([]);
              }}
              className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-600"
              title="Delete"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Infinite Canvas Viewport */}
        <div
          ref={containerRef}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onWheel={handleWheel}
          className={`flex-1 relative overflow-hidden ${
            tool === 'pan' || spacePressed ? 'cursor-grab active:cursor-grabbing' : tool === 'select' ? 'cursor-default' : 'cursor-crosshair'
          }`}
          style={{
            backgroundColor: '#F8FAFC',
            backgroundImage: 'radial-gradient(#CBD5E1 1.1px, transparent 1.1px)',
            backgroundSize: `${24 * viewport.zoom}px ${24 * viewport.zoom}px`,
            backgroundPosition: `${viewport.x}px ${viewport.y}px`,
          }}
        >
          {/* World Transform Container */}
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              transform: `translate3d(${viewport.x}px, ${viewport.y}px, 0) scale(${viewport.zoom})`,
              transformOrigin: '0 0',
              willChange: 'transform',
            }}
          >
            {/* SVG Layer: Mindmap Curves, Connectors, Freehand Ink, Prototype Links, Laser */}
            <svg
              style={{ position: 'absolute', left: -20000, top: -20000, width: 40000, height: 40000, overflow: 'visible' }}
              viewBox="-20000 -20000 40000 40000"
              className="pointer-events-none"
            >
              <defs>
                <marker id="arrow-end" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto">
                  <path d="M 0 1 L 9 5 L 0 9 z" fill="#334155" />
                </marker>
              </defs>

              {/* Mind map curved branches */}
              {elements
                .filter((e): e is Extract<BoardElement, { type: 'mindmap_node' }> => e.type === 'mindmap_node' && Boolean(e.parentNodeId) && !hiddenMindmapIds.has(e.id))
                .map((node) => {
                  const parent = elementById.get(node.parentNodeId!);
                  if (!parent) return null;
                  const from = { x: parent.x + parent.width, y: parent.y + parent.height / 2 };
                  const to = { x: node.x, y: node.y + node.height / 2 };
                  const { d } = buildConnectorSvgPath(from, to, 'curved');
                  return <path key={`mm_${node.id}`} d={d} fill="none" stroke={node.color} strokeWidth={2.5} opacity={0.8} />;
                })}

              {/* Smart Connectors */}
              {visibleElements
                .filter((e): e is Extract<BoardElement, { type: 'connector' }> => e.type === 'connector')
                .map((conn) => {
                  const { d, mid } = buildConnectorSvgPath(conn.fromPoint, conn.toPoint, conn.routeType);
                  return (
                    <g key={conn.id}>
                      <path
                        d={d}
                        fill="none"
                        stroke={conn.stroke}
                        strokeWidth={conn.strokeWidth}
                        strokeDasharray={conn.strokeStyle === 'dashed' ? '7 5' : undefined}
                        markerEnd={conn.endArrow === 'arrow' ? 'url(#arrow-end)' : undefined}
                      />
                      {conn.label && (
                        <g transform={`translate(${mid.x}, ${mid.y})`}>
                          <rect x={-44} y={-11} width={88} height={22} rx={6} fill="#FFFFFF" stroke="#CBD5E1" />
                          <text textAnchor="middle" dominantBaseline="middle" fontSize={11} fontWeight={600} fill="#334155">
                            {conn.label}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

              {/* Freehand Strokes */}
              {visibleElements
                .filter((e): e is Extract<BoardElement, { type: 'freehand' }> => e.type === 'freehand')
                .map((ink) => {
                  if (ink.points.length < 2) return null;
                  const d = ink.points.map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`).join(' ');
                  return (
                    <path
                      key={ink.id}
                      d={d}
                      fill="none"
                      stroke={ink.stroke}
                      strokeWidth={ink.strokeWidth}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      opacity={ink.opacity}
                    />
                  );
                })}

              {/* Prototype Flow Noodles */}
              {prototypeEditMode &&
                elements
                  .filter((e) => e.prototypeLink?.targetFrameId)
                  .map((el) => {
                    const target = elementById.get(el.prototypeLink!.targetFrameId!);
                    if (!target) return null;
                    const from = { x: el.x + el.width, y: el.y + el.height / 2 };
                    const to = { x: target.x, y: target.y + 40 };
                    const { d } = buildConnectorSvgPath(from, to, 'curved');
                    return (
                      <path
                        key={`proto_${el.id}`}
                        d={d}
                        fill="none"
                        stroke="#7C3AED"
                        strokeWidth={2.5}
                        strokeDasharray="6 4"
                        markerEnd="url(#arrow-end)"
                      />
                    );
                  })}

              {/* Live Connector Draft */}
              {connectDraft && (
                <path
                  d={buildConnectorSvgPath(connectDraft.from, connectDraft.to, 'orthogonal').d}
                  fill="none"
                  stroke="#4F46E5"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                />
              )}

              {/* Laser Pointer Trail */}
              {laserTrail.length > 1 && (
                <path
                  d={laserTrail.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ')}
                  fill="none"
                  stroke="#EF4444"
                  strokeWidth={4}
                  strokeLinecap="round"
                />
              )}
            </svg>

            {/* DOM Elements Layer */}
            {visibleElements.map((el) => {
              const remoteSelector = presences.find((p) => p.selectedIds?.includes(el.id));
              return (
                <ElementRenderer
                  key={el.id}
                  element={el}
                  selected={selectedIds.includes(el.id)}
                  remoteSelector={remoteSelector ? { name: remoteSelector.name, color: remoteSelector.color } : null}
                  userId={user.id}
                  canEdit={canEdit}
                  canComment={canComment}
                  dotVotingActive={sessionMeta.dotVoting.active}
                  prototypeEditMode={prototypeEditMode}
                  onSelect={handleElementPointerDown}
                  onStartConnector={(ev, sourceEl, side) => {
                    const pt = getElementAnchorPoint(sourceEl, side);
                    dragRef.current = {
                      mode: 'connect',
                      startScreenX: ev.clientX,
                      startScreenY: ev.clientY,
                      startWorldX: pt.x,
                      startWorldY: pt.y,
                      startVp: viewport,
                      connectFrom: { elementId: sourceEl.id, side, point: pt },
                    };
                    setConnectDraft({ from: pt, to: pt });
                  }}
                  onUpdate={updateElementAndConnectors}
                  onAddMindmapChild={addMindmapChild}
                  onAddMindmapSibling={addMindmapSibling}
                  onVotePoll={(elId, optId) => void api.votePoll(board.id, elId, optId, shareToken)}
                  onAnswerQuiz={(elId, qId, optIdx) => void api.answerQuiz(board.id, elId, qId, optIdx, 1200, shareToken)}
                  onDotVote={(elId) =>
                    void api.toggleDotVote(board.id, elId, shareToken).catch((err: Error) => showToast(err.message))
                  }
                  onRunAiWorkflow={(wfId) =>
                    void api
                      .runAiWorkflow(board.id, wfId, selectedIds)
                      .then((r) => showToast(`AI Workflow spawned ${r.spawnedCount} item(s) via ${r.providerUsed}`))
                      .catch((err: Error) => showToast(err.message))
                  }
                  onPushExternal={(p) => void pushToExternal(p)}
                  onTriggerPrototype={(frameId) => setPrototypePlay({ open: true, frameId })}
                  onStartPrototypeLink={(source) => {
                    setProtoSourceEl(source);
                    showToast('Click any target Frame to link this prototype interaction.');
                  }}
                />
              );
            })}

            {/* Resize Handle on Single Selected Element */}
            {singleSelected && canEdit && singleSelected.type !== 'connector' && singleSelected.type !== 'freehand' && (
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  const rect = containerRef.current?.getBoundingClientRect();
                  if (!rect) return;
                  const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, viewport);
                  const origins = new Map([[singleSelected.id, { x: singleSelected.x, y: singleSelected.y, w: singleSelected.width, h: singleSelected.height }]]);
                  dragRef.current = {
                    mode: 'resize',
                    startScreenX: e.clientX,
                    startScreenY: e.clientY,
                    startWorldX: world.x,
                    startWorldY: world.y,
                    startVp: viewport,
                    origins,
                  };
                }}
                style={{
                  position: 'absolute',
                  left: singleSelected.x + singleSelected.width - 7,
                  top: singleSelected.y + singleSelected.height - 7,
                  zIndex: 999,
                }}
                className="w-3.5 h-3.5 rounded-sm bg-white border-2 border-indigo-600 cursor-nwse-resize shadow"
              />
            )}

            {/* Comment Pins */}
            {comments
              .filter((c) => !c.parentId && !c.resolved)
              .map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRightPanel('comments');
                  }}
                  style={{ position: 'absolute', left: c.x, top: c.y, zIndex: 900 }}
                  className="w-7 h-7 -translate-x-1/2 -translate-y-full rounded-full rounded-bl-none bg-amber-400 border-2 border-white shadow-md flex items-center justify-center text-[11px] font-bold text-slate-900"
                  title={`${c.authorName}: ${c.body}`}
                >
                  {c.authorName.slice(0, 1).toUpperCase()}
                </button>
              ))}

            {/* Marquee Selection Box */}
            {marqueeBox && (
              <div
                style={{
                  position: 'absolute',
                  left: marqueeBox.x,
                  top: marqueeBox.y,
                  width: marqueeBox.w,
                  height: marqueeBox.h,
                  zIndex: 999,
                }}
                className="bg-indigo-500/10 border border-indigo-600 pointer-events-none"
              />
            )}

            {/* Live Collaborator Cursors */}
            {presences.map((p) => {
              if (!p.cursor) return null;
              return (
                <div
                  key={p.clientId}
                  style={{
                    position: 'absolute',
                    left: p.cursor.x,
                    top: p.cursor.y,
                    zIndex: 1000,
                  }}
                  className="pointer-events-none transition-transform duration-75"
                >
                  <svg width="20" height="20" viewBox="0 0 20 20">
                    <path d="M2 2 L16 9 L9 11 L7 18 Z" fill={p.color} stroke="#FFFFFF" strokeWidth="1.5" />
                  </svg>
                  <div
                    className="ml-3 -mt-1 px-2 py-0.5 rounded-full text-[11px] font-bold text-white shadow whitespace-nowrap"
                    style={{ backgroundColor: p.color }}
                  >
                    {p.name}
                    {p.chat ? `: ${p.chat}` : ''}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Cursor Chat Input (Press /) */}
          {cursorChatOpen && (
            <div className="absolute bottom-16 left-1/2 -translate-x-1/2 z-30 bg-slate-900 text-white rounded-full px-4 py-2 shadow-xl flex items-center gap-2">
              <span className="text-xs font-bold text-indigo-300">Cursor Chat:</span>
              <input
                autoFocus
                type="text"
                value={cursorChatText}
                onChange={(e) => {
                  setCursorChatText(e.target.value);
                  provider?.setLocalPresence({ chat: e.target.value });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') {
                    setCursorChatOpen(false);
                    setCursorChatText('');
                    provider?.setLocalPresence({ chat: null });
                  }
                }}
                placeholder="Type live cursor message..."
                className="bg-transparent text-xs outline-none w-56"
              />
            </div>
          )}

          {/* Bottom Zoom & Minimap Bar */}
          {!presentationMode ? (
            <div className="absolute bottom-3 right-3 z-20 bg-white/95 backdrop-blur border border-slate-200 rounded-2xl shadow-md px-2.5 py-1.5 flex items-center gap-2 text-xs font-semibold text-slate-700">
              <button type="button" onClick={() => setSnapToGrid(!snapToGrid)} className={`px-2 py-1 rounded-lg ${snapToGrid ? 'bg-indigo-50 text-indigo-700' : 'text-slate-500'}`}>
                Snap
              </button>
              <button type="button" onClick={fitAll} className="p-1 rounded-lg hover:bg-slate-100" title="Fit to screen">
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewport((v) => ({ ...v, zoom: Math.max(0.15, v.zoom * 0.85) }))}
                className="p-1 rounded-lg hover:bg-slate-100"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="w-11 text-center font-mono">{Math.round(viewport.zoom * 100)}%</span>
              <button
                type="button"
                onClick={() => setViewport((v) => ({ ...v, zoom: Math.min(3.5, v.zoom * 1.15) }))}
                className="p-1 rounded-lg hover:bg-slate-100"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 bg-slate-900/95 text-white px-4 py-2 rounded-2xl shadow-2xl flex items-center gap-3 text-xs font-semibold">
              <button
                type="button"
                disabled={presIndex <= 0}
                onClick={() => {
                  const next = presIndex - 1;
                  setPresIndex(next);
                  if (frames[next]) zoomToFrame(frames[next]!);
                }}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40"
              >
                ← Prev Frame
              </button>
              <span>
                Slide {presIndex + 1} / {frames.length} ({frames[presIndex]?.title})
              </span>
              <button
                type="button"
                disabled={presIndex >= frames.length - 1}
                onClick={() => {
                  const next = presIndex + 1;
                  setPresIndex(next);
                  if (frames[next]) zoomToFrame(frames[next]!);
                }}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40"
              >
                Next Frame →
              </button>
              <button
                type="button"
                onClick={() => setPresentationMode(false)}
                className="ml-2 px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500"
              >
                Exit
              </button>
            </div>
          )}

          {/* Toast & PDF Progress */}
          {(toast || pdfProgress) && (
            <div className="absolute bottom-4 left-16 z-30 bg-slate-900 text-white px-4 py-2 rounded-xl shadow-lg text-xs font-semibold">
              {pdfProgress || toast}
            </div>
          )}
        </div>

        {/* Right Side Drawer */}
        {rightPanel !== 'none' && !presentationMode && (
          <aside className="w-80 bg-white border-l border-slate-200 flex flex-col z-30 shrink-0 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <span className="font-bold text-sm text-slate-900 capitalize">
                {rightPanel === 'ai'
                  ? 'AI Study & Work Assistant'
                  : rightPanel === 'shapes'
                    ? 'Systems & Wireframe Kit'
                    : rightPanel === 'export'
                      ? 'Export & Sync Settings'
                      : rightPanel}
              </span>
              <button type="button" onClick={() => setRightPanel('none')} className="text-slate-400 hover:text-slate-700 text-sm">
                ✕
              </button>
            </div>

            <div className="flex-1 p-4 overflow-y-auto space-y-4">
              {rightPanel === 'shapes' && (
                <div className="space-y-4">
                  <div className="text-xs font-bold text-slate-500 uppercase">Flowchart & Architecture</div>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { k: 'rounded_rect' as const, label: 'Process', icon: Square },
                      { k: 'diamond' as const, label: 'Decision', icon: Diamond },
                      { k: 'circle' as const, label: 'State / Start', icon: Circle },
                      { k: 'cylinder' as const, label: 'Database', icon: Database },
                      { k: 'cloud' as const, label: 'Cloud', icon: Cloud },
                      { k: 'server' as const, label: 'Microservice', icon: Cpu },
                      { k: 'queue' as const, label: 'Message Queue', icon: Layers },
                      { k: 'api_gateway' as const, label: 'API Gateway', icon: GitBranch },
                    ].map((s) => (
                      <button
                        key={s.k}
                        type="button"
                        onClick={() => {
                          setShapePreset(s.k);
                          setTool('shape');
                        }}
                        className={`p-2.5 rounded-xl border text-left text-xs font-semibold flex items-center gap-2 ${
                          shapePreset === s.k ? 'border-indigo-600 bg-indigo-50 text-indigo-800' : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <s.icon className="w-4 h-4 shrink-0" />
                        {s.label}
                      </button>
                    ))}
                  </div>

                  <div className="text-xs font-bold text-slate-500 uppercase pt-2">UI Wireframe Kit</div>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { k: 'wireframe_browser' as const, label: 'Browser Frame' },
                      { k: 'wireframe_mobile' as const, label: 'Mobile Screen' },
                      { k: 'wireframe_navbar' as const, label: 'Nav Header' },
                      { k: 'wireframe_button' as const, label: 'CTA Button' },
                      { k: 'wireframe_input' as const, label: 'Text Input' },
                      { k: 'wireframe_modal' as const, label: 'Modal Card' },
                      { k: 'wireframe_chart' as const, label: 'Analytics Chart' },
                      { k: 'wireframe_toggle' as const, label: 'Toggle Switch' },
                    ].map((s) => (
                      <button
                        key={s.k}
                        type="button"
                        onClick={() => {
                          setShapePreset(s.k);
                          setTool('shape');
                        }}
                        className={`p-2 rounded-xl border text-left text-xs font-semibold ${
                          shapePreset === s.k ? 'border-indigo-600 bg-indigo-50 text-indigo-800' : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {rightPanel === 'ai' && (
                <div className="space-y-3">
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                    <strong>Unlimited Free AI:</strong> Uses your Workspace Ollama / BYOK key, with instant offline fallback.
                  </div>
                  <textarea
                    rows={3}
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder="Topic or instructions (or select items on canvas)..."
                    className="w-full p-2.5 rounded-xl border border-slate-300 text-xs"
                  />
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { id: 'generate_mindmap', label: 'Generate Mind Map' },
                      { id: 'generate_flashcards', label: 'Create Study Flashcard Deck' },
                      { id: 'generate_quiz', label: 'Create Interactive Study Quiz' },
                      { id: 'generate_diagram', label: 'Generate Flowchart Diagram' },
                      { id: 'generate_table', label: 'Extract Structured Data Table' },
                      { id: 'cluster_stickies', label: 'Cluster Ideas into Sticky Notes' },
                      { id: 'summarize', label: 'Summarize Board to Markdown' },
                    ].map((act) => (
                      <button
                        key={act.id}
                        type="button"
                        disabled={!canEdit}
                        onClick={async () => {
                          setAiStatus(`Running ${act.label}...`);
                          try {
                            const center = screenToWorld(containerSize.width / 2, containerSize.height / 2, viewport);
                            const r = await api.runAiAction(board.id, {
                              action: act.id,
                              prompt: aiPrompt,
                              selectedIds,
                              origin: { x: Math.round(center.x - 160), y: Math.round(center.y - 100) },
                            });
                            setAiStatus(`Created ${r.createdCount} item(s) via ${r.providerUsed}`);
                          } catch (err) {
                            setAiStatus((err as Error).message);
                          }
                        }}
                        className="w-full py-2 px-3 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-xs font-semibold text-left flex items-center justify-between"
                      >
                        <span>{act.label}</span>
                        <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                      </button>
                    ))}
                  </div>
                  {aiStatus && <div className="text-xs font-medium text-indigo-700 bg-indigo-50 p-2 rounded-lg">{aiStatus}</div>}
                </div>
              )}

              {rightPanel === 'comments' && (
                <div className="space-y-3">
                  {commentDraft && canComment && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                      <div className="text-[11px] font-bold text-amber-900">New Pin Comment</div>
                      <textarea
                        rows={2}
                        value={commentDraft.text}
                        onChange={(e) => setCommentDraft({ ...commentDraft, text: e.target.value })}
                        placeholder="Write feedback or @mention..."
                        className="w-full p-2 rounded-lg border border-amber-300 bg-white text-xs"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button type="button" onClick={() => setCommentDraft(null)} className="px-2 py-1 text-xs">
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!commentDraft.text.trim()) return;
                            const res = await api.createComment(
                              board.id,
                              { x: commentDraft.x, y: commentDraft.y, body: commentDraft.text },
                              shareToken,
                            );
                            setComments((prev) => [...prev, res.comment]);
                            setCommentDraft(null);
                          }}
                          className="px-3 py-1 rounded-lg bg-indigo-600 text-white text-xs font-semibold"
                        >
                          Post
                        </button>
                      </div>
                    </div>
                  )}

                  {comments.map((c) => (
                    <div key={c.id} className={`p-3 rounded-xl border text-xs space-y-1.5 ${c.resolved ? 'bg-slate-50 opacity-60' : 'bg-white border-slate-200'}`}>
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-900">{c.authorName}</span>
                        {canComment && (
                          <button
                            type="button"
                            onClick={async () => {
                              await api.resolveComment(board.id, c.id, !c.resolved, shareToken);
                              setComments((prev) => prev.map((x) => (x.id === c.id ? { ...x, resolved: !c.resolved } : x)));
                            }}
                            className="text-[10px] font-semibold text-indigo-600"
                          >
                            {c.resolved ? 'Reopen' : 'Resolve'}
                          </button>
                        )}
                      </div>
                      <div className="text-slate-700">{c.body}</div>
                    </div>
                  ))}
                  {comments.length === 0 && !commentDraft && (
                    <div className="text-xs text-slate-400">Select the Pin Comment tool on the left toolbar and click anywhere on the canvas.</div>
                  )}
                </div>
              )}

              {rightPanel === 'history' && (
                <div className="space-y-3">
                  {canEdit && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!versionLabel.trim()) return;
                        await api.createVersion(board.id, versionLabel);
                        setVersionLabel('');
                        const r = await api.listVersions(board.id, shareToken);
                        setVersions(r.versions);
                      }}
                      className="flex gap-1.5"
                    >
                      <input
                        type="text"
                        value={versionLabel}
                        onChange={(e) => setVersionLabel(e.target.value)}
                        placeholder="Checkpoint label..."
                        className="flex-1 px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs"
                      />
                      <button type="submit" className="px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold">
                        Save
                      </button>
                    </form>
                  )}

                  <div className="space-y-2">
                    {versions.map((v) => (
                      <div key={v.id} className="p-2.5 rounded-xl border border-slate-200 text-xs flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900">{v.label}</div>
                          <div className="text-[10px] text-slate-500">{new Date(v.createdAt).toLocaleString()}</div>
                        </div>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={async () => {
                              await api.restoreVersion(board.id, v.id);
                              showToast(`Restored "${v.label}"`);
                            }}
                            className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-indigo-100 text-indigo-700 font-semibold"
                          >
                            Restore
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(rightPanel === 'export' || rightPanel === 'sync') && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-slate-500 uppercase">Two-Way Issue Tracker Target</div>
                    <select
                      value={selectedIntId}
                      onChange={(e) => setSelectedIntId(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs bg-white"
                    >
                      <option value="">Select connected Jira / ADO / Sandbox...</option>
                      {integrations.map((i) => (
                        <option key={i.id} value={i.id}>
                          [{i.provider.toUpperCase()}] {i.name} ({i.projectKey})
                        </option>
                      ))}
                    </select>
                    {integrations.length === 0 && (
                      <div className="text-[11px] text-slate-500">
                        Connect Jira, Azure DevOps, or the Sandbox Simulator from Dashboard → Jira & Azure DevOps.
                      </div>
                    )}
                  </div>

                  <div className="space-y-2 pt-2 border-t border-slate-100">
                    <div className="text-xs font-bold text-slate-500 uppercase">Export Board</div>
                    <button
                      type="button"
                      onClick={() => void exportBoardAsPng(board.title, elements)}
                      className="w-full py-2 px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold flex items-center gap-2"
                    >
                      <ImageIcon className="w-4 h-4 text-indigo-600" /> Export High-Res PNG
                    </button>
                    <button
                      type="button"
                      onClick={() => exportBoardAsSvg(board.title, elements)}
                      className="w-full py-2 px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold flex items-center gap-2"
                    >
                      <Layers className="w-4 h-4 text-indigo-600" /> Export Vector SVG
                    </button>
                    <button
                      type="button"
                      onClick={() => exportBoardAsPrintablePdf(board.title, elements)}
                      className="w-full py-2 px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold flex items-center gap-2"
                    >
                      <FileText className="w-4 h-4 text-indigo-600" /> Print / Save as PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => exportBoardAsMarkdown(board.title, elements)}
                      className="w-full py-2 px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold flex items-center gap-2"
                    >
                      <BookOpen className="w-4 h-4 text-indigo-600" /> Export Study Guide Markdown
                    </button>
                    <button
                      type="button"
                      onClick={() => exportBoardAsJson(board.title, elements)}
                      className="w-full py-2 px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold flex items-center gap-2"
                    >
                      <Download className="w-4 h-4 text-indigo-600" /> Export JSON Backup
                    </button>
                  </div>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Mermaid Importer Modal */}
      {mermaidOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg p-6 space-y-4">
            <h3 className="font-bold text-slate-900">Import Mermaid Flowchart or Mind Map</h3>
            <textarea
              rows={7}
              value={mermaidText}
              onChange={(e) => setMermaidText(e.target.value)}
              className="w-full p-3 rounded-xl border border-slate-300 font-mono text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setMermaidOpen(false)} className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const center = screenToWorld(containerSize.width / 2, containerSize.height / 2, viewport);
                  const els = parseMermaidToElements(
                    mermaidText,
                    { x: center.x - 240, y: center.y - 120 },
                    { id: user.id, name: user.name },
                  );
                  provider?.upsertMany(els);
                  setMermaidOpen(false);
                  showToast(`Imported ${els.length} diagram elements!`);
                }}
                className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold"
              >
                Insert Editable Diagram
              </button>
            </div>
          </div>
        </div>
      )}

      {showShare && (
        <ShareModal
          board={board}
          onClose={() => setShowShare(false)}
          onUpdated={onBoardUpdated}
        />
      )}

      {prototypePlay.open && (
        <PrototypePlayerModal
          frames={frames}
          elements={elements}
          initialFrameId={prototypePlay.frameId}
          onClose={() => setPrototypePlay({ open: false })}
        />
      )}
    </div>
  );
};
