import type { BoardElement, ShapeKind } from './types.js';

interface ParsedNode {
  key: string;
  label: string;
  shapeKind: ShapeKind;
  fill: string;
  stroke: string;
}

interface ParsedEdge {
  from: string;
  to: string;
  label: string;
  dashed: boolean;
}

function makeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function parseNodeToken(raw: string): { key: string; label: string; shapeKind: ShapeKind } {
  const trimmed = raw.trim();
  // Match key[(label)], key([label]), key{label}, key((label)), key[label], key(label)
  const dbMatch = trimmed.match(/^([A-Za-z0-9_-]+)\[\((.+)\)\]$/);
  if (dbMatch && dbMatch[1] && dbMatch[2]) {
    return { key: dbMatch[1], label: dbMatch[2], shapeKind: 'cylinder' };
  }
  const decisionMatch = trimmed.match(/^([A-Za-z0-9_-]+)\{(.+)\}$/);
  if (decisionMatch && decisionMatch[1] && decisionMatch[2]) {
    return { key: decisionMatch[1], label: decisionMatch[2], shapeKind: 'diamond' };
  }
  const circleMatch = trimmed.match(/^([A-Za-z0-9_-]+)\(\((.+)\)\)$/);
  if (circleMatch && circleMatch[1] && circleMatch[2]) {
    return { key: circleMatch[1], label: circleMatch[2], shapeKind: 'circle' };
  }
  const roundMatch = trimmed.match(/^([A-Za-z0-9_-]+)\((.+)\)$/);
  if (roundMatch && roundMatch[1] && roundMatch[2]) {
    return { key: roundMatch[1], label: roundMatch[2], shapeKind: 'rounded_rect' };
  }
  const rectMatch = trimmed.match(/^([A-Za-z0-9_-]+)\[(.+)\]$/);
  if (rectMatch && rectMatch[1] && rectMatch[2]) {
    return { key: rectMatch[1], label: rectMatch[2], shapeKind: 'rect' };
  }
  return { key: trimmed, label: trimmed, shapeKind: 'rounded_rect' };
}

const SHAPE_COLORS: Record<string, { fill: string; stroke: string }> = {
  cylinder: { fill: '#ECFEFF', stroke: '#0891B2' },
  diamond: { fill: '#FEF3C7', stroke: '#D97706' },
  circle: { fill: '#EDE9FE', stroke: '#7C3AED' },
  rect: { fill: '#DBEAFE', stroke: '#2563EB' },
  rounded_rect: { fill: '#E0E7FF', stroke: '#4F46E5' },
};

/**
 * Parses Mermaid `flowchart` / `graph` or `mindmap` syntax into editable BoardElements.
 */
export function parseMermaidToElements(
  source: string,
  origin: { x: number; y: number } = { x: 120, y: 120 },
  author: { id: string; name: string } = { id: 'system', name: 'Diagram Importer' },
): BoardElement[] {
  const lines = source
    .split(/\r?\n/)
    .map((l) => l.replace(/%%.*$/, '').trimEnd())
    .filter((l) => l.trim().length > 0);

  if (lines.length === 0) return [];
  const now = Date.now();
  const firstLine = (lines[0] ?? '').trim().toLowerCase();

  if (firstLine.startsWith('mindmap')) {
    return parseMindmapLines(lines.slice(1), origin, author, now);
  }

  let direction: 'TD' | 'LR' = 'LR';
  if (/^(flowchart|graph)\s+(td|tb)/i.test(firstLine)) {
    direction = 'TD';
  }

  const nodeMap = new Map<string, ParsedNode>();
  const edges: ParsedEdge[] = [];

  const ensureNode = (token: string) => {
    const parsed = parseNodeToken(token);
    const existing = nodeMap.get(parsed.key);
    const palette = SHAPE_COLORS[parsed.shapeKind] ?? { fill: '#DBEAFE', stroke: '#2563EB' };
    if (!existing) {
      nodeMap.set(parsed.key, {
        key: parsed.key,
        label: parsed.label,
        shapeKind: parsed.shapeKind,
        fill: palette.fill,
        stroke: palette.stroke,
      });
    } else if (parsed.label !== parsed.key) {
      existing.label = parsed.label;
      existing.shapeKind = parsed.shapeKind;
      existing.fill = palette.fill;
      existing.stroke = palette.stroke;
    }
    return parsed.key;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^(flowchart|graph|subgraph|end|classDef|style|linkStyle)/i.test(line)) {
      continue;
    }

    // Match edges like A[Start] -->|label| B(Process) or A -.-> B
    const edgeMatch = line.match(
      /^(.+?)\s*(-->|-\.->|==>|---)\s*(?:\|([^|]+)\|)?\s*(.+)$/,
    );
    if (edgeMatch && edgeMatch[1] && edgeMatch[2] && edgeMatch[4]) {
      const fromKey = ensureNode(edgeMatch[1]);
      const toKey = ensureNode(edgeMatch[4]);
      const arrowToken = edgeMatch[2];
      edges.push({
        from: fromKey,
        to: toKey,
        label: (edgeMatch[3] ?? '').trim(),
        dashed: arrowToken.includes('.'),
      });
      continue;
    }

    // Standalone node declaration
    if (/^[A-Za-z0-9_-]+(\[|\(|\{)/.test(line)) {
      ensureNode(line);
    }
  }

  // Assign topological layers for readable layout
  const keys = Array.from(nodeMap.keys());
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const k of keys) {
    inDegree.set(k, 0);
    adj.set(k, []);
  }
  for (const e of edges) {
    adj.get(e.from)?.push(e.to);
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
  }

  const layer = new Map<string, number>();
  const queue: string[] = [];
  for (const k of keys) {
    if ((inDegree.get(k) ?? 0) === 0) {
      queue.push(k);
      layer.set(k, 0);
    }
  }
  if (queue.length === 0 && keys[0]) {
    queue.push(keys[0]);
    layer.set(keys[0], 0);
  }

  let head = 0;
  while (head < queue.length) {
    const curr = queue[head++]!;
    const currLayer = layer.get(curr) ?? 0;
    for (const next of adj.get(curr) ?? []) {
      const candidate = currLayer + 1;
      if ((layer.get(next) ?? -1) < candidate && candidate < keys.length + 2) {
        layer.set(next, candidate);
        queue.push(next);
      }
    }
  }
  for (const k of keys) {
    if (!layer.has(k)) layer.set(k, 0);
  }

  const layers = new Map<number, string[]>();
  for (const k of keys) {
    const l = layer.get(k) ?? 0;
    const arr = layers.get(l) ?? [];
    arr.push(k);
    layers.set(l, arr);
  }

  const elements: BoardElement[] = [];
  const keyToElementId = new Map<string, string>();
  const nodePositions = new Map<string, { x: number; y: number; w: number; h: number }>();

  const nodeW = 180;
  const nodeH = 76;
  const gapX = 90;
  const gapY = 70;

  for (const [lIdx, lKeys] of Array.from(layers.entries()).sort((a, b) => a[0] - b[0])) {
    lKeys.forEach((k, idx) => {
      const node = nodeMap.get(k)!;
      const x = direction === 'LR' ? origin.x + lIdx * (nodeW + gapX) : origin.x + idx * (nodeW + gapX);
      const y = direction === 'LR' ? origin.y + idx * (nodeH + gapY) : origin.y + lIdx * (nodeH + gapY);
      const id = makeId('shape');
      keyToElementId.set(k, id);
      nodePositions.set(k, { x, y, w: nodeW, h: nodeH });
      elements.push({
        id,
        type: 'shape',
        shapeKind: node.shapeKind,
        x,
        y,
        width: nodeW,
        height: nodeH,
        rotation: 0,
        zIndex: 2,
        locked: false,
        text: node.label,
        fill: node.fill,
        stroke: node.stroke,
        strokeWidth: 2,
        strokeStyle: 'solid',
        textColor: '#0F172A',
        fontSize: 14,
        createdBy: author.id,
        createdByName: author.name,
        createdAt: now,
        updatedAt: now,
      });
    });
  }

  for (const e of edges) {
    const fromId = keyToElementId.get(e.from);
    const toId = keyToElementId.get(e.to);
    const fromPos = nodePositions.get(e.from);
    const toPos = nodePositions.get(e.to);
    if (!fromId || !toId || !fromPos || !toPos) continue;

    const fromAnchor = direction === 'LR' ? 'right' : 'bottom';
    const toAnchor = direction === 'LR' ? 'left' : 'top';
    const fromPoint =
      direction === 'LR'
        ? { x: fromPos.x + fromPos.w, y: fromPos.y + fromPos.h / 2 }
        : { x: fromPos.x + fromPos.w / 2, y: fromPos.y + fromPos.h };
    const toPoint =
      direction === 'LR'
        ? { x: toPos.x, y: toPos.y + toPos.h / 2 }
        : { x: toPos.x + toPos.w / 2, y: toPos.y };

    elements.push({
      id: makeId('conn'),
      type: 'connector',
      x: Math.min(fromPoint.x, toPoint.x),
      y: Math.min(fromPoint.y, toPoint.y),
      width: Math.max(20, Math.abs(toPoint.x - fromPoint.x)),
      height: Math.max(20, Math.abs(toPoint.y - fromPoint.y)),
      rotation: 0,
      zIndex: 1,
      locked: false,
      fromElementId: fromId,
      fromAnchor,
      fromPoint,
      toElementId: toId,
      toAnchor,
      toPoint,
      routeType: 'orthogonal',
      startArrow: 'none',
      endArrow: 'arrow',
      stroke: '#334155',
      strokeWidth: 2,
      strokeStyle: e.dashed ? 'dashed' : 'solid',
      label: e.label,
      createdBy: author.id,
      createdByName: author.name,
      createdAt: now,
      updatedAt: now,
    });
  }

  return elements;
}

function parseMindmapLines(
  lines: string[],
  origin: { x: number; y: number },
  author: { id: string; name: string },
  now: number,
): BoardElement[] {
  interface TempNode {
    id: string;
    indent: number;
    text: string;
    parentId: string | null;
    depth: number;
    children: TempNode[];
  }
  const palette = ['#6366F1', '#0EA5E9', '#10B981', '#F59E0B', '#EC4899', '#8B5CF6'];
  const nodes: TempNode[] = [];
  const stack: TempNode[] = [];

  for (const raw of lines) {
    const match = raw.match(/^(\s*)(.+)$/);
    if (!match) continue;
    const indent = (match[1] ?? '').length;
    const text = (match[2] ?? '').replace(/^root\(\((.+)\)\)$/, '$1').replace(/^[-*]\s+/, '').trim();
    if (!text) continue;
    while (stack.length > 0 && stack[stack.length - 1]!.indent >= indent) {
      stack.pop();
    }
    const parent = stack[stack.length - 1] ?? null;
    const node: TempNode = {
      id: makeId('mm'),
      indent,
      text,
      parentId: parent ? parent.id : null,
      depth: parent ? parent.depth + 1 : 0,
      children: [],
    };
    if (parent) parent.children.push(node);
    nodes.push(node);
    stack.push(node);
  }

  if (nodes.length === 0) return [];
  const root = nodes[0]!;
  const elements: BoardElement[] = [];

  let leafCounter = 0;
  function layout(node: TempNode, colorIndex: number): number {
    let yCenter: number;
    if (node.children.length === 0) {
      yCenter = origin.y + leafCounter * 76;
      leafCounter += 1;
    } else {
      const childYs = node.children.map((c, idx) => layout(c, node.depth === 0 ? idx : colorIndex));
      yCenter = (Math.min(...childYs) + Math.max(...childYs)) / 2;
    }
    const x = origin.x + node.depth * 240;
    const color = node.depth === 0 ? '#1E293B' : palette[colorIndex % palette.length]!;
    elements.push({
      id: node.id,
      type: 'mindmap_node',
      x,
      y: yCenter,
      width: 185,
      height: 52,
      rotation: 0,
      zIndex: 3,
      locked: false,
      parentNodeId: node.parentId,
      rootId: root.id,
      side: node.depth === 0 ? 'root' : 'right',
      text: node.text,
      color,
      collapsed: false,
      notes: '',
      createdBy: author.id,
      createdByName: author.name,
      createdAt: now,
      updatedAt: now,
    });
    return yCenter;
  }

  layout(root, 0);
  return elements;
}

export function exportElementsToMarkdown(title: string, elements: BoardElement[]): string {
  const lines: string[] = [`# ${title}`, ''];
  const frames = elements.filter((e) => e.type === 'frame').sort((a, b) => a.orderIndex - b.orderIndex);
  const stickies = elements.filter((e) => e.type === 'sticky');
  const texts = elements.filter((e) => e.type === 'text');
  const tables = elements.filter((e) => e.type === 'data_table');
  const kanbans = elements.filter((e) => e.type === 'kanban');
  const flashcards = elements.filter((e) => e.type === 'flashcard_deck');
  const quizzes = elements.filter((e) => e.type === 'quiz');
  const mindmaps = elements.filter((e) => e.type === 'mindmap_node');

  if (frames.length > 0) {
    lines.push('## Frames');
    for (const f of frames) lines.push(`- **${f.title}**`);
    lines.push('');
  }
  if (texts.length > 0) {
    lines.push('## Notes');
    for (const t of texts) lines.push(t.text, '');
  }
  if (stickies.length > 0) {
    lines.push('## Sticky Notes');
    for (const s of stickies) {
      const tags = s.tags.length > 0 ? ` _(${s.tags.join(', ')})_` : '';
      lines.push(`- ${s.text.replace(/\n/g, ' ')}${tags}`);
    }
    lines.push('');
  }
  if (mindmaps.length > 0) {
    lines.push('## Mind Map');
    for (const m of mindmaps) {
      lines.push(`${m.parentNodeId ? '  - ' : '- '}**${m.text}**`);
    }
    lines.push('');
  }
  for (const tbl of tables) {
    lines.push(`## Table: ${tbl.title}`);
    lines.push(`| ${tbl.columns.map((c) => c.name).join(' | ')} |`);
    lines.push(`| ${tbl.columns.map(() => '---').join(' | ')} |`);
    for (const row of tbl.rows) {
      lines.push(`| ${tbl.columns.map((c) => String(row.cells[c.id] ?? '')).join(' | ')} |`);
    }
    lines.push('');
  }
  for (const kb of kanbans) {
    lines.push(`## Kanban: ${kb.title}`);
    for (const col of kb.columns) {
      lines.push(`### ${col.title}`);
      for (const card of col.cards) {
        lines.push(`- [${card.priority.toUpperCase()}] **${card.title}**${card.description ? `: ${card.description}` : ''}`);
      }
    }
    lines.push('');
  }
  for (const deck of flashcards) {
    lines.push(`## Flashcards: ${deck.title}`);
    for (const card of deck.cards) {
      lines.push(`- **Q:** ${card.front} | **A:** ${card.back}`);
    }
    lines.push('');
  }
  for (const quiz of quizzes) {
    lines.push(`## Quiz: ${quiz.title}`);
    quiz.questions.forEach((q, idx) => {
      lines.push(`${idx + 1}. ${q.prompt} _(Answer: ${q.options[q.correctIndex] ?? ''})_`);
    });
    lines.push('');
  }
  return lines.join('\n');
}
