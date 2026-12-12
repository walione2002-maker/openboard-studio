import React, { useState } from 'react';
import { BarChart3, CheckCircle2, Lock, Play, Plus, Trophy, Unlock } from 'lucide-react';
import type { BoardElement } from '@openboard/shared';

type PollEl = Extract<BoardElement, { type: 'poll' }>;
type QuizEl = Extract<BoardElement, { type: 'quiz' }>;
type TimelineEl = Extract<BoardElement, { type: 'timeline' }>;

interface PollWidgetProps {
  element: PollEl;
  userId: string;
  canEdit: boolean;
  canVote: boolean;
  onUpdate: (next: PollEl) => void;
  onVote: (optionId: string) => void;
}

export const PollWidget: React.FC<PollWidgetProps> = ({
  element,
  userId,
  canEdit,
  canVote,
  onUpdate,
  onVote,
}) => {
  const [newOpt, setNewOpt] = useState('');
  const totalVotes = Object.values(element.votes).reduce((acc, arr) => acc + arr.length, 0);

  return (
    <div
      className="w-full h-full bg-white rounded-2xl border border-slate-300 shadow-sm p-4 flex flex-col gap-3 overflow-hidden"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-indigo-600">
          <BarChart3 className="w-3.5 h-3.5" />
          Live Poll • {totalVotes} votes
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => onUpdate({ ...element, closed: !element.closed, updatedAt: Date.now() })}
            className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-[10px] font-bold text-slate-700 flex items-center gap-1"
          >
            {element.closed ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
            {element.closed ? 'Closed' : 'Open'}
          </button>
        )}
      </div>

      <input
        type="text"
        readOnly={!canEdit}
        value={element.question}
        onChange={(e) => onUpdate({ ...element, question: e.target.value, updatedAt: Date.now() })}
        className="font-bold text-sm text-slate-900 bg-transparent outline-none"
      />

      <div className="flex-1 space-y-2 overflow-y-auto">
        {element.options.map((opt) => {
          const voters = element.votes[opt.id] ?? [];
          const pct = totalVotes > 0 ? Math.round((voters.length / totalVotes) * 100) : 0;
          const votedByMe = voters.includes(userId);
          return (
            <button
              key={opt.id}
              type="button"
              disabled={!canVote || element.closed}
              onClick={() => onVote(opt.id)}
              className={`w-full text-left relative rounded-xl border p-2.5 overflow-hidden transition ${
                votedByMe
                  ? 'border-indigo-600 bg-indigo-50/40'
                  : 'border-slate-200 hover:border-indigo-300 bg-slate-50/50'
              }`}
            >
              {element.revealResults && (
                <div
                  className="absolute inset-y-0 left-0 bg-indigo-500/15 transition-all duration-300"
                  style={{ width: `${pct}%` }}
                />
              )}
              <div className="relative flex items-center justify-between gap-2 text-xs font-semibold text-slate-800">
                <span className="flex items-center gap-1.5">
                  {votedByMe && <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />}
                  {opt.text}
                </span>
                {element.revealResults && (
                  <span className="text-[11px] font-bold text-indigo-700">
                    {pct}% ({voters.length})
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {canEdit && (
        <div className="flex gap-1.5 pt-1">
          <input
            type="text"
            value={newOpt}
            onChange={(e) => setNewOpt(e.target.value)}
            placeholder="Add poll option..."
            className="flex-1 px-2.5 py-1 rounded-lg border border-slate-200 text-xs outline-none"
          />
          <button
            type="button"
            onClick={() => {
              if (!newOpt.trim()) return;
              onUpdate({
                ...element,
                options: [...element.options, { id: `opt_${Math.random().toString(36).slice(2, 7)}`, text: newOpt.trim() }],
                updatedAt: Date.now(),
              });
              setNewOpt('');
            }}
            className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-xs font-semibold"
          >
            +
          </button>
        </div>
      )}
    </div>
  );
};

interface QuizWidgetProps {
  element: QuizEl;
  userId: string;
  canEdit: boolean;
  canAnswer: boolean;
  onUpdate: (next: QuizEl) => void;
  onAnswer: (questionId: string, optionIndex: number) => void;
}

export const QuizWidget: React.FC<QuizWidgetProps> = ({
  element,
  userId,
  canEdit,
  canAnswer,
  onUpdate,
  onAnswer,
}) => {
  const [addingPrompt, setAddingPrompt] = useState('');
  const [addingCorrect, setAddingCorrect] = useState('');
  const q = element.questions[element.currentQuestionIndex] ?? element.questions[0];
  const myAnswer = q ? element.responses[userId]?.[q.id] : undefined;

  const leaderboard = Object.entries(element.responses)
    .map(([uid, ansMap]) => {
      const score = Object.values(ansMap).filter((a) => a.isCorrect).length;
      return { uid, score, total: Object.keys(ansMap).length };
    })
    .sort((a, b) => b.score - a.score);

  return (
    <div
      className="w-full h-full bg-white rounded-2xl border-2 border-indigo-200 shadow-sm p-4 flex flex-col gap-3 overflow-hidden"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-indigo-700">
          <Trophy className="w-3.5 h-3.5" />
          Live Study Quiz • {element.status.toUpperCase()}
        </div>
        {canEdit && (
          <div className="flex items-center gap-1">
            {element.status !== 'active' && (
              <button
                type="button"
                onClick={() => onUpdate({ ...element, status: 'active', currentQuestionIndex: 0, updatedAt: Date.now() })}
                className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold flex items-center gap-1"
              >
                <Play className="w-3 h-3" /> Start
              </button>
            )}
            {element.status === 'active' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const nextIdx = element.currentQuestionIndex + 1;
                    if (nextIdx >= element.questions.length) {
                      onUpdate({ ...element, status: 'finished', updatedAt: Date.now() });
                    } else {
                      onUpdate({ ...element, currentQuestionIndex: nextIdx, updatedAt: Date.now() });
                    }
                  }}
                  className="px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-bold"
                >
                  {element.currentQuestionIndex + 1 >= element.questions.length ? 'Finish' : 'Next Q →'}
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <div className="font-bold text-sm text-slate-900">{element.title}</div>

      {element.status === 'finished' ? (
        <div className="flex-1 overflow-y-auto space-y-2">
          <div className="text-xs font-bold text-slate-600 uppercase">Leaderboard</div>
          {leaderboard.map((row, idx) => (
            <div key={row.uid} className="flex items-center justify-between px-3 py-2 rounded-xl bg-indigo-50 text-xs">
              <span className="font-bold text-indigo-900">#{idx + 1} Participant ({row.uid.slice(0, 6)})</span>
              <span className="font-extrabold text-indigo-700">
                {row.score} / {element.questions.length}
              </span>
            </div>
          ))}
          {leaderboard.length === 0 && <div className="text-xs text-slate-400">No responses recorded yet.</div>}
        </div>
      ) : q ? (
        <div className="flex-1 flex flex-col gap-2 overflow-y-auto">
          <div className="text-xs font-semibold text-slate-500">
            Question {element.currentQuestionIndex + 1} of {element.questions.length}
          </div>
          <div className="text-sm font-bold text-slate-900 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
            {q.prompt}
          </div>
          <div className="space-y-1.5">
            {q.options.map((opt, idx) => {
              const selected = myAnswer?.optionIndex === idx;
              const showCorrect = myAnswer !== undefined && idx === q.correctIndex;
              const showWrong = selected && myAnswer && !myAnswer.isCorrect;
              return (
                <button
                  key={idx}
                  type="button"
                  disabled={!canAnswer || myAnswer !== undefined}
                  onClick={() => onAnswer(q.id, idx)}
                  className={`w-full text-left px-3 py-2 rounded-xl border text-xs font-semibold transition ${
                    showCorrect
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-900'
                      : showWrong
                        ? 'bg-rose-50 border-rose-500 text-rose-900'
                        : selected
                          ? 'bg-indigo-50 border-indigo-500 text-indigo-900'
                          : 'bg-white border-slate-200 hover:border-indigo-300 text-slate-800'
                  }`}
                >
                  {String.fromCharCode(65 + idx)}. {opt}
                </button>
              );
            })}
          </div>
          {myAnswer && q.explanation && (
            <div className="text-[11px] text-slate-600 bg-amber-50 border border-amber-200 rounded-lg p-2">
              <strong>Explanation:</strong> {q.explanation}
            </div>
          )}
        </div>
      ) : null}

      {canEdit && element.status === 'draft' && (
        <div className="flex gap-1 pt-1 border-t border-slate-100">
          <input
            type="text"
            value={addingPrompt}
            onChange={(e) => setAddingPrompt(e.target.value)}
            placeholder="New question..."
            className="flex-1 px-2 py-1 rounded-lg border border-slate-200 text-xs"
          />
          <input
            type="text"
            value={addingCorrect}
            onChange={(e) => setAddingCorrect(e.target.value)}
            placeholder="Correct answer"
            className="w-28 px-2 py-1 rounded-lg border border-slate-200 text-xs"
          />
          <button
            type="button"
            onClick={() => {
              if (!addingPrompt.trim() || !addingCorrect.trim()) return;
              onUpdate({
                ...element,
                questions: [
                  ...element.questions,
                  {
                    id: `qq_${Math.random().toString(36).slice(2, 7)}`,
                    prompt: addingPrompt.trim(),
                    options: [addingCorrect.trim(), 'Alternative A', 'Alternative B', 'None of the above'],
                    correctIndex: 0,
                    explanation: '',
                  },
                ],
                updatedAt: Date.now(),
              });
              setAddingPrompt('');
              setAddingCorrect('');
            }}
            className="px-2 py-1 rounded-lg bg-indigo-600 text-white text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};

interface TimelineWidgetProps {
  element: TimelineEl;
  canEdit: boolean;
  onUpdate: (next: TimelineEl) => void;
}

export const TimelineWidget: React.FC<TimelineWidgetProps> = ({ element, canEdit, onUpdate }) => {
  const [label, setLabel] = useState('');

  return (
    <div
      className="w-full h-full bg-white rounded-2xl border border-slate-300 shadow-sm p-4 flex flex-col gap-3 overflow-hidden"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between">
        <input
          type="text"
          readOnly={!canEdit}
          value={element.title}
          onChange={(e) => onUpdate({ ...element, title: e.target.value, updatedAt: Date.now() })}
          className="font-bold text-sm text-slate-900 bg-transparent outline-none"
        />
        <span className="text-[11px] font-semibold text-slate-400">Roadmap & Exam Timeline</span>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto">
        {element.items.map((item, idx) => (
          <div key={item.id} className="p-2 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-3 text-xs">
            <span className="w-2.5 h-8 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
            <div className="flex-1 min-w-0">
              <div className="font-bold text-slate-900 truncate">{item.label}</div>
              <div className="text-[11px] text-slate-500">
                {item.startDate} → {item.endDate}
              </div>
            </div>
            <div
              className="h-5 rounded-full px-2.5 flex items-center text-[10px] font-bold text-white shrink-0"
              style={{
                backgroundColor: item.color,
                marginLeft: `${(idx % 3) * 16}px`,
              }}
            >
              {item.status}
            </div>
          </div>
        ))}
      </div>

      {canEdit && (
        <div className="flex gap-1.5">
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Add milestone or exam date..."
            className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
          />
          <button
            type="button"
            onClick={() => {
              if (!label.trim()) return;
              const today = new Date().toISOString().slice(0, 10);
              onUpdate({
                ...element,
                items: [
                  ...element.items,
                  {
                    id: `tl_${Math.random().toString(36).slice(2, 7)}`,
                    label: label.trim(),
                    startDate: today,
                    endDate: today,
                    color: '#6366F1',
                    status: 'Planned',
                  },
                ],
                updatedAt: Date.now(),
              });
              setLabel('');
            }}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold"
          >
            Add
          </button>
        </div>
      )}
    </div>
  );
};
