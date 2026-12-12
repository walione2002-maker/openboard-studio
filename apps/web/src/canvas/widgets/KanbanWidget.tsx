import React, { useState } from 'react';
import { ArrowRight, Link2, Plus, Trash2 } from 'lucide-react';
import type { BoardElement, KanbanCard } from '@openboard/shared';

type KanbanEl = Extract<BoardElement, { type: 'kanban' }>;

interface KanbanWidgetProps {
  element: KanbanEl;
  canEdit: boolean;
  onUpdate: (next: KanbanEl) => void;
  onPushExternal: (cardId: string, title: string, description: string, status: string, priority: string) => void;
}

const PRIO_BADGE: Record<string, string> = {
  low: 'bg-slate-100 text-slate-600',
  medium: 'bg-sky-100 text-sky-700',
  high: 'bg-amber-100 text-amber-800',
  urgent: 'bg-rose-100 text-rose-700',
};

export const KanbanWidget: React.FC<KanbanWidgetProps> = ({
  element,
  canEdit,
  onUpdate,
  onPushExternal,
}) => {
  const [draftColId, setDraftColId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [dragInfo, setDragInfo] = useState<{ fromColId: string; cardId: string } | null>(null);

  function addCard(colId: string) {
    if (!canEdit || !draftTitle.trim()) return;
    const card: KanbanCard = {
      id: `card_${Math.random().toString(36).slice(2, 8)}`,
      title: draftTitle.trim(),
      description: '',
      priority: 'medium',
      tags: [],
      checklist: [],
    };
    onUpdate({
      ...element,
      columns: element.columns.map((c) => (c.id === colId ? { ...c, cards: [...c.cards, card] } : c)),
      updatedAt: Date.now(),
    });
    setDraftTitle('');
    setDraftColId(null);
  }

  function moveCard(fromColId: string, toColId: string, cardId: string) {
    if (!canEdit || fromColId === toColId) return;
    const fromCol = element.columns.find((c) => c.id === fromColId);
    const card = fromCol?.cards.find((c) => c.id === cardId);
    if (!card) return;
    onUpdate({
      ...element,
      columns: element.columns.map((c) => {
        if (c.id === fromColId) return { ...c, cards: c.cards.filter((x) => x.id !== cardId) };
        if (c.id === toColId) return { ...c, cards: [...c.cards, card] };
        return c;
      }),
      updatedAt: Date.now(),
    });
  }

  function deleteCard(colId: string, cardId: string) {
    if (!canEdit) return;
    onUpdate({
      ...element,
      columns: element.columns.map((c) => (c.id === colId ? { ...c, cards: c.cards.filter((x) => x.id !== cardId) } : c)),
      updatedAt: Date.now(),
    });
  }

  return (
    <div
      className="w-full h-full bg-slate-100 rounded-2xl border border-slate-300 shadow-sm flex flex-col overflow-hidden"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2">
        <input
          type="text"
          readOnly={!canEdit}
          value={element.title}
          onChange={(e) => onUpdate({ ...element, title: e.target.value, updatedAt: Date.now() })}
          className="font-bold text-sm text-slate-900 bg-transparent outline-none flex-1"
        />
        <span className="text-[11px] font-semibold text-slate-400">Drag cards or click → to move</span>
      </div>

      <div className="flex-1 p-3 flex gap-3 overflow-x-auto">
        {element.columns.map((col, colIdx) => {
          const nextCol = element.columns[(colIdx + 1) % element.columns.length];
          return (
            <div
              key={col.id}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (dragInfo) {
                  moveCard(dragInfo.fromColId, col.id, dragInfo.cardId);
                  setDragInfo(null);
                }
              }}
              className="w-60 shrink-0 rounded-xl bg-white/90 border border-slate-200 p-2.5 flex flex-col gap-2"
            >
              <div className="flex items-center justify-between px-1">
                <div className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: col.color }} />
                  <span className="font-bold text-xs text-slate-800">{col.title}</span>
                </div>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                  {col.cards.length}
                </span>
              </div>

              <div className="flex-1 space-y-2 overflow-y-auto">
                {col.cards.map((card) => (
                  <div
                    key={card.id}
                    draggable={canEdit}
                    onDragStart={() => setDragInfo({ fromColId: col.id, cardId: card.id })}
                    className="p-2.5 rounded-xl bg-white border border-slate-200 shadow-xs space-y-1.5 cursor-grab active:cursor-grabbing"
                  >
                    <div className="flex items-start justify-between gap-1">
                      <div className="text-xs font-semibold text-slate-900 leading-snug">{card.title}</div>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => deleteCard(col.id, card.id)}
                          className="text-slate-300 hover:text-rose-500 shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    {card.description && (
                      <div className="text-[11px] text-slate-500 line-clamp-2">{card.description}</div>
                    )}
                    <div className="flex items-center justify-between gap-1 pt-1">
                      <div className="flex items-center gap-1">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${PRIO_BADGE[card.priority] || PRIO_BADGE.medium}`}>
                          {card.priority}
                        </span>
                        {card.externalLink ? (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-mono text-[10px] font-bold">
                            {card.externalLink.externalKey}
                          </span>
                        ) : (
                          canEdit && (
                            <button
                              type="button"
                              onClick={() =>
                                onPushExternal(card.id, card.title, card.description, col.title, card.priority)
                              }
                              className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-[10px] font-semibold flex items-center gap-0.5"
                              title="Push to Jira / Azure DevOps / Sandbox"
                            >
                              <Link2 className="w-2.5 h-2.5" /> Sync
                            </button>
                          )
                        )}
                      </div>
                      {canEdit && nextCol && nextCol.id !== col.id && (
                        <button
                          type="button"
                          onClick={() => moveCard(col.id, nextCol.id, card.id)}
                          className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-indigo-600"
                          title={`Move to ${nextCol.title}`}
                        >
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {canEdit &&
                (draftColId === col.id ? (
                  <div className="space-y-1.5 pt-1">
                    <input
                      type="text"
                      autoFocus
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') addCard(col.id);
                        if (e.key === 'Escape') setDraftColId(null);
                      }}
                      placeholder="Card title..."
                      className="w-full px-2 py-1.5 rounded-lg border border-indigo-400 text-xs outline-none"
                    />
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => addCard(col.id)}
                        className="flex-1 py-1 rounded-lg bg-indigo-600 text-white text-xs font-semibold"
                      >
                        Add
                      </button>
                      <button
                        type="button"
                        onClick={() => setDraftColId(null)}
                        className="px-2 py-1 rounded-lg border border-slate-200 text-xs"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftColId(col.id);
                      setDraftTitle('');
                    }}
                    className="w-full py-1.5 rounded-lg border border-dashed border-slate-300 hover:border-indigo-400 text-xs font-semibold text-slate-500 hover:text-indigo-600 flex items-center justify-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Card
                  </button>
                ))}
            </div>
          );
        })}
      </div>
    </div>
  );
};
