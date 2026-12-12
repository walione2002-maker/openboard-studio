import React, { useState } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, Play, Plus, RotateCw, Sparkles, Wand2 } from 'lucide-react';
import type { BoardElement } from '@openboard/shared';
import { renderRichMarkdown } from '../../lib/markdown.js';

type FlashcardDeckEl = Extract<BoardElement, { type: 'flashcard_deck' }>;
type AiWorkflowEl = Extract<BoardElement, { type: 'ai_workflow' }>;

interface FlashcardDeckWidgetProps {
  element: FlashcardDeckEl;
  userId: string;
  canEdit: boolean;
  onUpdate: (next: FlashcardDeckEl) => void;
}

export const FlashcardDeckWidget: React.FC<FlashcardDeckWidgetProps> = ({
  element,
  userId,
  canEdit,
  onUpdate,
}) => {
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [adding, setAdding] = useState(false);
  const [frontDraft, setFrontDraft] = useState('');
  const [backDraft, setBackDraft] = useState('');

  const cards = element.cards;
  const safeIdx = cards.length > 0 ? index % cards.length : 0;
  const card = cards[safeIdx];
  const progress = card ? element.studyProgress[userId]?.[card.id] : undefined;

  function rateCard(rating: 'again' | 'hard' | 'good' | 'easy') {
    if (!card) return;
    const prev = progress ?? { intervalDays: 1, easeFactor: 2.5, reps: 0, nextReviewAt: Date.now(), lastRating: 'good' as const };
    let nextInterval = 1;
    let nextEase = prev.easeFactor;
    if (rating === 'again') {
      nextInterval = 0.25;
      nextEase = Math.max(1.3, prev.easeFactor - 0.2);
    } else if (rating === 'hard') {
      nextInterval = Math.max(1, Math.round(prev.intervalDays * 1.2));
      nextEase = Math.max(1.3, prev.easeFactor - 0.15);
    } else if (rating === 'good') {
      nextInterval = prev.reps === 0 ? 1 : Math.round(prev.intervalDays * prev.easeFactor);
    } else {
      nextInterval = prev.reps === 0 ? 4 : Math.round(prev.intervalDays * prev.easeFactor * 1.3);
      nextEase = prev.easeFactor + 0.15;
    }

    const userMap = { ...(element.studyProgress[userId] ?? {}) };
    userMap[card.id] = {
      intervalDays: nextInterval,
      easeFactor: nextEase,
      reps: rating === 'again' ? 0 : prev.reps + 1,
      nextReviewAt: Date.now() + nextInterval * 24 * 3600 * 1000,
      lastRating: rating,
    };

    if (canEdit) {
      onUpdate({
        ...element,
        studyProgress: { ...element.studyProgress, [userId]: userMap },
        updatedAt: Date.now(),
      });
    }
    setFlipped(false);
    setIndex((i) => (i + 1) % Math.max(1, cards.length));
  }

  return (
    <div
      className="w-full h-full bg-gradient-to-br from-indigo-950 to-slate-900 text-white rounded-2xl border border-indigo-500/40 shadow-lg p-4 flex flex-col gap-3 overflow-hidden"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-300">
          <BookOpen className="w-4 h-4" />
          <span>{element.title}</span>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
          <span>
            {cards.length > 0 ? `${safeIdx + 1} / ${cards.length}` : '0 cards'}
          </span>
          {canEdit && (
            <button
              type="button"
              onClick={() => setAdding(!adding)}
              className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white font-semibold flex items-center gap-1"
            >
              <Plus className="w-3 h-3" /> Card
            </button>
          )}
        </div>
      </div>

      {adding ? (
        <div className="flex-1 flex flex-col gap-2 bg-white/10 rounded-xl p-3">
          <input
            type="text"
            value={frontDraft}
            onChange={(e) => setFrontDraft(e.target.value)}
            placeholder="Front (Question / Formula $...$)"
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
          />
          <textarea
            value={backDraft}
            onChange={(e) => setBackDraft(e.target.value)}
            placeholder="Back (Answer)"
            className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white resize-none"
          />
          <div className="flex justify-end gap-1.5">
            <button type="button" onClick={() => setAdding(false)} className="px-2.5 py-1 rounded-lg bg-white/10 text-xs">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (!frontDraft.trim() || !backDraft.trim()) return;
                onUpdate({
                  ...element,
                  cards: [...element.cards, { id: `fc_${Math.random().toString(36).slice(2, 7)}`, front: frontDraft.trim(), back: backDraft.trim(), tags: [] }],
                  updatedAt: Date.now(),
                });
                setFrontDraft('');
                setBackDraft('');
                setAdding(false);
              }}
              className="px-3 py-1 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-xs font-semibold"
            >
              Save Card
            </button>
          </div>
        </div>
      ) : card ? (
        <>
          <button
            type="button"
            onClick={() => setFlipped(!flipped)}
            className="flex-1 rounded-xl bg-white text-slate-900 p-4 text-left flex flex-col justify-between shadow-inner overflow-y-auto cursor-pointer"
          >
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-indigo-600">
              <span>{flipped ? 'Answer (Back)' : 'Prompt (Front)'}</span>
              <span className="flex items-center gap-1 text-slate-400">
                <RotateCw className="w-3 h-3" /> Click to flip
              </span>
            </div>
            <div
              className="markdown-body text-sm font-medium my-auto"
              dangerouslySetInnerHTML={{ __html: renderRichMarkdown(flipped ? card.back : card.front) }}
            />
            {progress && (
              <div className="text-[10px] text-slate-400">
                Next review: {progress.intervalDays}d • Last: {progress.lastRating}
              </div>
            )}
          </button>

          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => {
                  setFlipped(false);
                  setIndex((i) => (i - 1 + cards.length) % cards.length);
                }}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setFlipped(false);
                  setIndex((i) => (i + 1) % cards.length);
                }}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <div className="flex gap-1 text-[11px] font-bold">
              {(['again', 'hard', 'good', 'easy'] as const).map((rating) => (
                <button
                  key={rating}
                  type="button"
                  onClick={() => rateCard(rating)}
                  className={`px-2 py-1 rounded-lg capitalize ${
                    rating === 'again'
                      ? 'bg-rose-500/80 hover:bg-rose-500'
                      : rating === 'hard'
                        ? 'bg-amber-500/80 hover:bg-amber-500'
                        : rating === 'good'
                          ? 'bg-emerald-500/80 hover:bg-emerald-500'
                          : 'bg-sky-500/80 hover:bg-sky-500'
                  }`}
                >
                  {rating}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : (
        <div className="flex-1 flex items-center justify-center text-xs text-slate-400">Add a card to start studying</div>
      )}
    </div>
  );
};

interface AiWorkflowWidgetProps {
  element: AiWorkflowEl;
  canEdit: boolean;
  onUpdate: (next: AiWorkflowEl) => void;
  onRun: () => void;
}

export const AiWorkflowWidget: React.FC<AiWorkflowWidgetProps> = ({
  element,
  canEdit,
  onUpdate,
  onRun,
}) => {
  return (
    <div
      className="w-full h-full bg-white rounded-2xl border-2 border-violet-400 shadow-lg flex flex-col overflow-hidden"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="px-3.5 py-2.5 bg-gradient-to-r from-violet-600 to-indigo-600 text-white flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold">
          <Wand2 className="w-4 h-4" />
          <input
            type="text"
            readOnly={!canEdit}
            value={element.title}
            onChange={(e) => onUpdate({ ...element, title: e.target.value, updatedAt: Date.now() })}
            className="bg-transparent outline-none font-bold text-white"
          />
        </div>
        {canEdit && (
          <button
            type="button"
            disabled={element.status === 'running'}
            onClick={onRun}
            className="px-2.5 py-1 rounded-lg bg-white text-indigo-700 hover:bg-indigo-50 text-xs font-bold flex items-center gap-1 disabled:opacity-60"
          >
            <Play className="w-3 h-3" />
            {element.status === 'running' ? 'Running...' : 'Run Flow'}
          </button>
        )}
      </div>

      <div className="flex-1 p-3 space-y-2.5 overflow-y-auto text-xs">
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Input Source</label>
            <select
              disabled={!canEdit}
              value={element.sourceMode}
              onChange={(e) =>
                onUpdate({ ...element, sourceMode: e.target.value as 'selection' | 'frame' | 'prompt', updatedAt: Date.now() })
              }
              className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 font-medium"
            >
              <option value="prompt">Custom Prompt + Board</option>
              <option value="selection">Currently Selected Items</option>
              <option value="frame">Entire Board Context</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Spawn Output As</label>
            <select
              disabled={!canEdit}
              value={element.outputType}
              onChange={(e) =>
                onUpdate({
                  ...element,
                  outputType: e.target.value as AiWorkflowEl['outputType'],
                  updatedAt: Date.now(),
                })
              }
              className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 font-medium"
            >
              <option value="mindmap">Mind Map</option>
              <option value="flashcards">Flashcard Deck</option>
              <option value="quiz">Interactive Quiz</option>
              <option value="data_table">Data Table</option>
              <option value="diagram">Flowchart Diagram</option>
              <option value="sticky_cluster">Sticky Note Cluster</option>
              <option value="markdown_note">Markdown Summary</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">Topic / Prompt</label>
          <textarea
            readOnly={!canEdit}
            rows={2}
            value={element.customPrompt}
            onChange={(e) => onUpdate({ ...element, customPrompt: e.target.value, updatedAt: Date.now() })}
            placeholder="Paste lecture notes, topic, or instructions..."
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs resize-none"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase text-slate-500">Pipeline Steps ({element.steps.length})</span>
            {canEdit && (
              <button
                type="button"
                onClick={() =>
                  onUpdate({
                    ...element,
                    steps: [
                      ...element.steps,
                      {
                        id: `stp_${Math.random().toString(36).slice(2, 7)}`,
                        name: `Step ${element.steps.length + 1}`,
                        instruction: 'Synthesize and structure the previous output.',
                      },
                    ],
                    updatedAt: Date.now(),
                  })
                }
                className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800"
              >
                + Add Step
              </button>
            )}
          </div>

          {element.steps.map((step, idx) => (
            <div key={step.id} className="p-2 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="flex items-center justify-between gap-1">
                <span className="font-bold text-indigo-700 flex items-center gap-1">
                  <Sparkles className="w-3 h-3" />
                  {idx + 1}. {step.name}
                </span>
              </div>
              <input
                type="text"
                readOnly={!canEdit}
                value={step.instruction}
                onChange={(e) => {
                  const next = element.steps.map((s) => (s.id === step.id ? { ...s, instruction: e.target.value } : s));
                  onUpdate({ ...element, steps: next, updatedAt: Date.now() });
                }}
                className="w-full bg-white px-2 py-1 rounded border border-slate-200 text-[11px]"
              />
              {step.lastOutput && (
                <div className="text-[10px] text-slate-500 bg-white p-1.5 rounded border border-slate-100 max-h-14 overflow-y-auto font-mono">
                  {step.lastOutput}
                </div>
              )}
            </div>
          ))}
        </div>

        {element.errorMessage && (
          <div className="p-2 rounded-lg bg-rose-50 text-rose-700 text-[11px]">{element.errorMessage}</div>
        )}
      </div>
    </div>
  );
};
