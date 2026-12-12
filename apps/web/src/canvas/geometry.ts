import RBush from 'rbush';
import type { AnchorSide, BoardElement } from '@openboard/shared';

export interface ViewportState {
  x: number;
  y: number;
  zoom: number;
}

export interface SpatialItem {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  id: string;
}

export function screenToWorld(
  sx: number,
  sy: number,
  vp: ViewportState,
): { x: number; y: number } {
  return {
    x: (sx - vp.x) / vp.zoom,
    y: (sy - vp.y) / vp.zoom,
  };
}

export function worldToScreen(
  wx: number,
  wy: number,
  vp: ViewportState,
): { x: number; y: number } {
  return {
    x: wx * vp.zoom + vp.x,
    y: wy * vp.zoom + vp.y,
  };
}

export function snapValue(val: number, gridSize: number, enabled: boolean): number {
  if (!enabled) return Math.round(val);
  return Math.round(val / gridSize) * gridSize;
}

export function getElementAnchorPoint(el: BoardElement, side: AnchorSide): { x: number; y: number } {
  switch (side) {
    case 'top':
      return { x: el.x + el.width / 2, y: el.y };
    case 'right':
      return { x: el.x + el.width, y: el.y + el.height / 2 };
    case 'bottom':
      return { x: el.x + el.width / 2, y: el.y + el.height };
    case 'left':
      return { x: el.x, y: el.y + el.height / 2 };
    case 'center':
    default:
      return { x: el.x + el.width / 2, y: el.y + el.height / 2 };
  }
}

export function findNearestAnchor(
  el: BoardElement,
  point: { x: number; y: number },
): { side: AnchorSide; point: { x: number; y: number }; dist: number } {
  const sides: AnchorSide[] = ['top', 'right', 'bottom', 'left'];
  let bestSide: AnchorSide = 'right';
  let bestPt = getElementAnchorPoint(el, 'right');
  let bestDist = Infinity;
  for (const side of sides) {
    const pt = getElementAnchorPoint(el, side);
    const d = Math.hypot(pt.x - point.x, pt.y - point.y);
    if (d < bestDist) {
      bestDist = d;
      bestSide = side;
      bestPt = pt;
    }
  }
  return { side: bestSide, point: bestPt, dist: bestDist };
}

export function buildConnectorSvgPath(
  from: { x: number; y: number },
  to: { x: number; y: number },
  routeType: 'straight' | 'orthogonal' | 'curved',
): { d: string; mid: { x: number; y: number } } {
  if (routeType === 'straight') {
    return {
      d: `M ${from.x} ${from.y} L ${to.x} ${to.y}`,
      mid: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 },
    };
  }
  if (routeType === 'curved') {
    const dx = Math.abs(to.x - from.x);
    const dy = Math.abs(to.y - from.y);
    const offset = Math.max(40, Math.min(180, (dx + dy) * 0.35));
    const c1x = from.x + (to.x >= from.x ? offset : -offset);
    const c2x = to.x + (to.x >= from.x ? -offset : offset);
    return {
      d: `M ${from.x} ${from.y} C ${c1x} ${from.y}, ${c2x} ${to.y}, ${to.x} ${to.y}`,
      mid: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 },
    };
  }
  // Orthogonal elbow routing
  const midX = (from.x + to.x) / 2;
  return {
    d: `M ${from.x} ${from.y} L ${midX} ${from.y} L ${midX} ${to.y} L ${to.x} ${to.y}`,
    mid: { x: midX, y: (from.y + to.y) / 2 },
  };
}

export function buildSpatialIndex(elements: BoardElement[]): RBush<SpatialItem> {
  const tree = new RBush<SpatialItem>();
  const items: SpatialItem[] = elements.map((el) => {
    if (el.type === 'connector') {
      const minX = Math.min(el.fromPoint.x, el.toPoint.x) - 40;
      const minY = Math.min(el.fromPoint.y, el.toPoint.y) - 40;
      const maxX = Math.max(el.fromPoint.x, el.toPoint.x) + 40;
      const maxY = Math.max(el.fromPoint.y, el.toPoint.y) + 40;
      return { minX, minY, maxX, maxY, id: el.id };
    }
    return {
      minX: el.x,
      minY: el.y,
      maxX: el.x + el.width,
      maxY: el.y + el.height,
      id: el.id,
    };
  });
  tree.load(items);
  return tree;
}

export function queryVisibleIds(
  tree: RBush<SpatialItem>,
  vp: ViewportState,
  width: number,
  height: number,
): Set<string> {
  const topLeft = screenToWorld(-200, -200, vp);
  const bottomRight = screenToWorld(width + 200, height + 200, vp);
  const hits = tree.search({
    minX: topLeft.x,
    minY: topLeft.y,
    maxX: bottomRight.x,
    maxY: bottomRight.y,
  });
  return new Set(hits.map((h) => h.id));
}
