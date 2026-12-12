import * as pdfjsLib from 'pdfjs-dist';
import type { BoardElement } from '@openboard/shared';
import { api } from './api.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

export async function importPdfToBoardElements(
  boardId: string,
  file: File,
  origin: { x: number; y: number },
  author: { id: string; name: string },
  shareToken?: string | null,
  onProgress?: (page: number, total: number) => void,
): Promise<BoardElement[]> {
  const bytes = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
  const maxPages = Math.min(pdf.numPages, 25);
  const elements: BoardElement[] = [];
  const now = Date.now();

  let cursorX = origin.x;
  const baseY = origin.y;

  for (let p = 1; p <= maxPages; p += 1) {
    onProgress?.(p, maxPages);
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale: 1.5 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext('2d')!;
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;

    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
    if (!blob) continue;

    const uploaded = await api.uploadAsset(
      boardId,
      blob,
      `${file.name.replace(/\.pdf$/i, '')}-page-${p}.png`,
      shareToken,
    );

    const frameWidth = Math.min(720, Math.max(460, Math.round(viewport.width * 0.72)));
    const frameHeight = Math.round((frameWidth / viewport.width) * viewport.height) + 44;

    elements.push({
      id: `frame_pdf_${Math.random().toString(36).slice(2, 10)}`,
      type: 'frame',
      x: cursorX,
      y: baseY,
      width: frameWidth,
      height: frameHeight,
      rotation: 0,
      zIndex: 0,
      locked: false,
      title: `${file.name} — Slide ${p}/${pdf.numPages}`,
      preset: 'slide_16_9',
      backgroundColor: '#FFFFFF',
      orderIndex: p - 1,
      hideBorder: false,
      createdBy: author.id,
      createdByName: author.name,
      createdAt: now,
      updatedAt: now,
    });

    elements.push({
      id: `img_pdf_${Math.random().toString(36).slice(2, 10)}`,
      type: 'image',
      x: cursorX + 12,
      y: baseY + 32,
      width: frameWidth - 24,
      height: frameHeight - 44,
      rotation: 0,
      zIndex: 1,
      locked: false,
      assetId: uploaded.assetId,
      src: uploaded.url,
      alt: `${file.name} page ${p}`,
      caption: `Page ${p}`,
      createdBy: author.id,
      createdByName: author.name,
      createdAt: now,
      updatedAt: now,
    });

    cursorX += frameWidth + 60;
  }

  return elements;
}
