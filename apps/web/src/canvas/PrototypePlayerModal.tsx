import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, Smartphone, X } from 'lucide-react';
import type { BoardElement } from '@openboard/shared';
import { ShapeSvg } from './ShapeSvg.js';

type FrameEl = Extract<BoardElement, { type: 'frame' }>;

interface PrototypePlayerModalProps {
  frames: FrameEl[];
  elements: BoardElement[];
  initialFrameId?: string;
  onClose: () => void;
}

export const PrototypePlayerModal: React.FC<PrototypePlayerModalProps> = ({
  frames,
  elements,
  initialFrameId,
  onClose,
}) => {
  const ordered = [...frames].sort((a, b) => a.orderIndex - b.orderIndex);
  const [activeId, setActiveId] = useState(initialFrameId || ordered[0]?.id || '');
  const [transition, setTransition] = useState<'instant' | 'fade' | 'slide_left' | 'slide_right' | 'overlay'>('fade');

  const frame = ordered.find((f) => f.id === activeId) ?? ordered[0];
  if (!frame) return null;

  const frameIndex = ordered.findIndex((f) => f.id === frame.id);
  const children = elements.filter(
    (el) =>
      el.id !== frame.id &&
      el.type !== 'frame' &&
      el.type !== 'connector' &&
      el.x + el.width / 2 >= frame.x &&
      el.x + el.width / 2 <= frame.x + frame.width &&
      el.y + el.height / 2 >= frame.y &&
      el.y + el.height / 2 <= frame.y + frame.height,
  );

  const scale = Math.min(1, Math.min(720 / frame.width, 620 / frame.height));

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex flex-col">
      <div className="px-6 py-3 bg-slate-900 border-b border-slate-800 text-white flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Smartphone className="w-5 h-5 text-indigo-400" />
          <span className="font-bold text-sm">Interactive Prototype Player</span>
          <span className="text-xs text-slate-400">• {frame.title}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={frameIndex <= 0}
            onClick={() => {
              const prev = ordered[frameIndex - 1];
              if (prev) {
                setTransition('slide_right');
                setActiveId(prev.id);
              }
            }}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-xs font-mono text-slate-300">
            {frameIndex + 1} / {ordered.length}
          </span>
          <button
            type="button"
            disabled={frameIndex >= ordered.length - 1}
            onClick={() => {
              const next = ordered[frameIndex + 1];
              if (next) {
                setTransition('slide_left');
                setActiveId(next.id);
              }
            }}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="ml-4 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold flex items-center gap-1"
          >
            <X className="w-4 h-4" /> Close
          </button>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center p-6 overflow-auto">
        <div
          key={frame.id}
          className={`relative rounded-2xl shadow-2xl border-4 border-slate-700 overflow-hidden proto-anim-${transition}`}
          style={{
            width: frame.width * scale,
            height: frame.height * scale,
            backgroundColor: frame.backgroundColor,
          }}
        >
          <div
            style={{
              width: frame.width,
              height: frame.height,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
              position: 'relative',
            }}
          >
            {children.map((el) => {
              const left = el.x - frame.x;
              const top = el.y - frame.y;
              const hasTarget = Boolean(el.prototypeLink?.targetFrameId);
              return (
                <div
                  key={el.id}
                  onClick={() => {
                    if (el.prototypeLink?.targetFrameId) {
                      setTransition(el.prototypeLink.transition);
                      setActiveId(el.prototypeLink.targetFrameId);
                    }
                  }}
                  style={{
                    position: 'absolute',
                    left,
                    top,
                    width: el.width,
                    height: el.height,
                    cursor: hasTarget ? 'pointer' : 'default',
                  }}
                  className={hasTarget ? 'hover:ring-2 hover:ring-indigo-400 rounded-lg transition' : ''}
                >
                  {el.type === 'shape' && (
                    <div className="w-full h-full relative flex items-center justify-center p-2">
                      <ShapeSvg
                        kind={el.shapeKind}
                        width={el.width}
                        height={el.height}
                        fill={el.fill}
                        stroke={el.stroke}
                        strokeWidth={el.strokeWidth}
                        strokeStyle={el.strokeStyle}
                      />
                      <span className="relative z-10 text-center font-medium" style={{ color: el.textColor, fontSize: el.fontSize }}>
                        {el.text}
                      </span>
                    </div>
                  )}
                  {el.type === 'sticky' && (
                    <div className="w-full h-full rounded-xl p-3 shadow" style={{ backgroundColor: el.color, color: el.textColor }}>
                      {el.text}
                    </div>
                  )}
                  {el.type === 'text' && (
                    <div className="w-full h-full p-2" style={{ color: el.textColor, fontSize: el.fontSize }}>
                      {el.text}
                    </div>
                  )}
                  {el.type === 'image' && <img src={el.src} alt={el.alt} className="w-full h-full object-contain" />}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
