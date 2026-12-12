import { exportElementsToMarkdown, type BoardElement } from '@openboard/shared';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getBounds(elements: BoardElement[]): { minX: number; minY: number; maxX: number; maxY: number } {
  if (elements.length === 0) return { minX: 0, minY: 0, maxX: 1200, maxY: 800 };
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
  return { minX: minX - 40, minY: minY - 40, maxX: maxX + 40, maxY: maxY + 40 };
}

export function buildBoardSvg(title: string, elements: BoardElement[]): string {
  const b = getBounds(elements);
  const w = Math.max(400, b.maxX - b.minX);
  const h = Math.max(300, b.maxY - b.minY);
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${b.minX} ${b.minY} ${w} ${h}">`,
    `<title>${escapeXml(title)}</title>`,
    `<rect x="${b.minX}" y="${b.minY}" width="${w}" height="${h}" fill="#F8FAFC"/>`,
  ];

  const sorted = [...elements].sort((a, b2) => a.zIndex - b2.zIndex);
  for (const el of sorted) {
    if (el.type === 'frame') {
      parts.push(
        `<rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" rx="10" fill="${escapeXml(el.backgroundColor)}" stroke="#CBD5E1" stroke-width="2"/>`,
        `<text x="${el.x + 12}" y="${el.y - 8}" font-family="Inter, sans-serif" font-size="14" font-weight="600" fill="#475569">${escapeXml(el.title)}</text>`,
      );
    } else if (el.type === 'sticky') {
      parts.push(
        `<rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" rx="8" fill="${escapeXml(el.color)}" stroke="rgba(15,23,42,0.12)" stroke-width="1"/>`,
        `<foreignObject x="${el.x + 10}" y="${el.y + 10}" width="${Math.max(20, el.width - 20)}" height="${Math.max(20, el.height - 20)}">`,
        `<div xmlns="http://www.w3.org/1999/xhtml" style="font-family:Inter,sans-serif;font-size:${el.fontSize}px;color:${escapeXml(el.textColor)};white-space:pre-wrap;">${escapeXml(el.text)}</div>`,
        `</foreignObject>`,
      );
    } else if (el.type === 'shape') {
      parts.push(
        `<rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" rx="${el.shapeKind === 'circle' ? 999 : 10}" fill="${escapeXml(el.fill)}" stroke="${escapeXml(el.stroke)}" stroke-width="${el.strokeWidth}"/>`,
        `<text x="${el.x + el.width / 2}" y="${el.y + el.height / 2}" text-anchor="middle" dominant-baseline="middle" font-family="Inter, sans-serif" font-size="${el.fontSize}" fill="${escapeXml(el.textColor)}">${escapeXml(el.text)}</text>`,
      );
    } else if (el.type === 'connector') {
      parts.push(
        `<line x1="${el.fromPoint.x}" y1="${el.fromPoint.y}" x2="${el.toPoint.x}" y2="${el.toPoint.y}" stroke="${escapeXml(el.stroke)}" stroke-width="${el.strokeWidth}" ${el.strokeStyle === 'dashed' ? 'stroke-dasharray="6 4"' : ''}/>`,
      );
    } else if (el.type === 'freehand' && el.points.length > 1) {
      const d = el.points.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`).join(' ');
      parts.push(
        `<path d="${d}" fill="none" stroke="${escapeXml(el.stroke)}" stroke-width="${el.strokeWidth}" stroke-linecap="round" stroke-linejoin="round" opacity="${el.opacity}"/>`,
      );
    } else if (el.type === 'text') {
      parts.push(
        `<foreignObject x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}">`,
        `<div xmlns="http://www.w3.org/1999/xhtml" style="font-family:Inter,sans-serif;font-size:${el.fontSize}px;color:${escapeXml(el.textColor)};white-space:pre-wrap;">${escapeXml(el.text)}</div>`,
        `</foreignObject>`,
      );
    } else if (el.type === 'mindmap_node') {
      parts.push(
        `<rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" rx="12" fill="${escapeXml(el.color)}" />`,
        `<text x="${el.x + el.width / 2}" y="${el.y + el.height / 2}" text-anchor="middle" dominant-baseline="middle" font-family="Inter, sans-serif" font-size="14" font-weight="600" fill="#FFFFFF">${escapeXml(el.text)}</text>`,
      );
    }
  }

  parts.push('</svg>');
  return parts.join('\n');
}

function triggerDownload(filename: string, content: BlobPart, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function exportBoardAsSvg(title: string, elements: BoardElement[]): void {
  const svg = buildBoardSvg(title, elements);
  triggerDownload(`${slugify(title)}.svg`, svg, 'image/svg+xml');
}

export async function exportBoardAsPng(title: string, elements: BoardElement[]): Promise<void> {
  const svg = buildBoardSvg(title, elements);
  const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const canvas = document.createElement('canvas');
    const scale = 2;
    canvas.width = Math.min(6000, img.width * scale);
    canvas.height = Math.min(6000, img.height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.scale(canvas.width / img.width, canvas.height / img.height);
    ctx.drawImage(img, 0, 0);
    const pngBlob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
    if (pngBlob) {
      triggerDownload(`${slugify(title)}.png`, pngBlob, 'image/png');
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function exportBoardAsMarkdown(title: string, elements: BoardElement[]): void {
  const md = exportElementsToMarkdown(title, elements);
  triggerDownload(`${slugify(title)}.md`, md, 'text/markdown;charset=utf-8');
}

export function exportBoardAsJson(title: string, elements: BoardElement[]): void {
  triggerDownload(`${slugify(title)}.json`, JSON.stringify({ title, elements, exportedAt: new Date().toISOString() }, null, 2), 'application/json');
}

export function exportBoardAsPrintablePdf(title: string, elements: BoardElement[]): void {
  const svg = buildBoardSvg(title, elements);
  const win = window.open('', '_blank');
  if (!win) return;
  win.document.write(`<!doctype html><html><head><title>${escapeXml(title)}</title><style>body{margin:0;padding:16px;font-family:sans-serif}svg{max-width:100%;height:auto}</style></head><body><h2>${escapeXml(title)}</h2>${svg}<script>window.onload=()=>window.print()</script></body></html>`);
  win.document.close();
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'openboard';
}
