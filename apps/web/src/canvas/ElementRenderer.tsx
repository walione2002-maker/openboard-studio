import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Link2, Play, Plus, ThumbsUp } from 'lucide-react';
import type { AnchorSide, BoardElement } from '@openboard/shared';
import { renderRichMarkdown } from '../lib/markdown.js';
import { ShapeSvg } from './ShapeSvg.js';
import { DataTableWidget } from './widgets/DataTableWidget.js';
import { KanbanWidget } from './widgets/KanbanWidget.js';
import { PollWidget, QuizWidget, TimelineWidget } from './widgets/LiveActivityWidgets.js';
import { AiWorkflowWidget, FlashcardDeckWidget } from './widgets/StudyAndAiWidgets.js';

interface ElementRendererProps {
  element: BoardElement;
  selected: boolean;
  remoteSelector?: { name: string; color: string } | null;
  userId: string;
  canEdit: boolean;
  canComment: boolean;
  dotVotingActive: boolean;
  prototypeEditMode: boolean;
  onSelect: (e: React.PointerEvent, el: BoardElement) => void;
  onStartConnector: (e: React.PointerEvent, el: BoardElement, side: AnchorSide) => void;
  onUpdate: (next: BoardElement) => void;
  onAddMindmapChild: (parent: Extract<BoardElement, { type: 'mindmap_node' }>) => void;
  onAddMindmapSibling: (node: Extract<BoardElement, { type: 'mindmap_node' }>) => void;
  onVotePoll: (elementId: string, optionId: string) => void;
  onAnswerQuiz: (elementId: string, questionId: string, optionIndex: number) => void;
  onDotVote: (elementId: string) => void;
  onRunAiWorkflow: (workflowId: string) => void;
  onPushExternal: (payload: {
    elementId: string;
    subItemId?: string | null;
    title: string;
    description: string;
    status: string;
    priority: string;
  }) => void;
  onTriggerPrototype: (targetFrameId: string, transition: 'instant' | 'fade' | 'slide_left' | 'slide_right' | 'overlay') => void;
  onStartPrototypeLink?: (el: BoardElement) => void;
}

const REACTION_EMOJIS = ['👍', '❤️', '💡', '🔥'];

export const ElementRenderer: React.FC<ElementRendererProps> = ({
  element,
  selected,
  remoteSelector,
  userId,
  canEdit,
  canComment,
  dotVotingActive,
  prototypeEditMode,
  onSelect,
  onStartConnector,
  onUpdate,
  onAddMindmapChild,
  onAddMindmapSibling,
  onVotePoll,
  onAnswerQuiz,
  onDotVote,
  onRunAiWorkflow,
  onPushExternal,
  onTriggerPrototype,
  onStartPrototypeLink,
}) => {
  const [editing, setEditing] = useState(false);

  if (element.type === 'connector' || element.type === 'freehand') {
    return null;
  }

  const outlineStyle = selected
    ? 'ring-2 ring-indigo-600 shadow-lg'
    : remoteSelector
      ? 'ring-2 ring-offset-1'
      : '';

  return (
    <div
      style={{
        position: 'absolute',
        left: element.x,
        top: element.y,
        width: element.width,
        height: element.height,
        zIndex: element.zIndex,
        transform: element.rotation ? `rotate(${element.rotation}deg)` : undefined,
        ...(remoteSelector && !selected ? { boxShadow: `0 0 0 2px ${remoteSelector.color}` } : {}),
      }}
      onPointerDown={(e) => onSelect(e, element)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (canEdit && ['sticky', 'shape', 'text', 'mindmap_node', 'frame'].includes(element.type)) {
          setEditing(true);
        }
      }}
      className={`group select-none ${outlineStyle} ${element.type === 'frame' ? 'rounded-xl' : ''}`}
    >
      {remoteSelector && (
        <div
          className="absolute -top-5 left-0 px-1.5 py-0.5 rounded text-[10px] font-bold text-white whitespace-nowrap pointer-events-none"
          style={{ backgroundColor: remoteSelector.color }}
        >
          {remoteSelector.name}
        </div>
      )}

      {/* FRAME */}
      {element.type === 'frame' && (
        <div
          className="w-full h-full rounded-xl relative"
          style={{
            backgroundColor: element.backgroundColor,
            border: element.hideBorder ? 'none' : '2px solid #CBD5E1',
          }}
        >
          <div className="absolute -top-7 left-0 flex items-center gap-2">
            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-white text-[10px] font-bold">
              {element.orderIndex + 1}
            </span>
            {editing ? (
              <input
                autoFocus
                value={element.title}
                onChange={(e) => onUpdate({ ...element, title: e.target.value, updatedAt: Date.now() })}
                onBlur={() => setEditing(false)}
                onKeyDown={(e) => e.key === 'Enter' && setEditing(false)}
                onPointerDown={(e) => e.stopPropagation()}
                className="px-2 py-0.5 rounded border border-indigo-400 bg-white text-xs font-bold text-slate-800 outline-none"
              />
            ) : (
              <span className="text-xs font-bold text-slate-600">{element.title}</span>
            )}
          </div>
        </div>
      )}

      {/* STICKY NOTE */}
      {element.type === 'sticky' && (
        <div
          className="w-full h-full rounded-xl p-3.5 shadow-md border border-black/10 flex flex-col justify-between relative"
          style={{ backgroundColor: element.color, color: element.textColor }}
        >
          {editing ? (
            <textarea
              autoFocus
              value={element.text}
              onChange={(e) => onUpdate({ ...element, text: e.target.value, updatedAt: Date.now() })}
              onBlur={() => setEditing(false)}
              onPointerDown={(e) => e.stopPropagation()}
              className="w-full flex-1 bg-transparent outline-none resize-none leading-snug"
              style={{ fontSize: element.fontSize }}
            />
          ) : (
            <div
              className="w-full flex-1 overflow-y-auto whitespace-pre-wrap leading-snug break-words"
              style={{ fontSize: element.fontSize }}
            >
              {element.text || 'Double-click to write...'}
            </div>
          )}

          <div className="flex items-center justify-between gap-1 pt-2 text-[10px]" onPointerDown={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-1 flex-wrap">
              {element.externalLink ? (
                <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-mono font-bold">
                  {element.externalLink.externalKey}
                </span>
              ) : (
                canEdit && (
                  <button
                    type="button"
                    onClick={() =>
                      onPushExternal({
                        elementId: element.id,
                        title: element.text.slice(0, 100) || 'Sticky Task',
                        description: element.text,
                        status: 'To Do',
                        priority: 'Medium',
                      })
                    }
                    className="opacity-0 group-hover:opacity-100 px-1.5 py-0.5 rounded bg-black/10 hover:bg-black/20 font-semibold flex items-center gap-0.5 transition"
                    title="Sync sticky to Jira / Azure DevOps / Sandbox"
                  >
                    <Link2 className="w-2.5 h-2.5" /> Sync
                  </button>
                )
              )}

              {dotVotingActive && (
                <button
                  type="button"
                  onClick={() => onDotVote(element.id)}
                  className={`px-1.5 py-0.5 rounded-full font-bold flex items-center gap-1 ${
                    element.dotVotes.includes(userId)
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white/80 text-slate-700 hover:bg-white'
                  }`}
                >
                  <ThumbsUp className="w-2.5 h-2.5" />
                  {element.dotVotes.length}
                </button>
              )}

              {Object.entries(element.reactions)
                .filter(([, users]) => users.length > 0)
                .map(([emoji, users]) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      if (!canComment) return;
                      const curr = new Set(users);
                      if (curr.has(userId)) curr.delete(userId);
                      else curr.add(userId);
                      onUpdate({
                        ...element,
                        reactions: { ...element.reactions, [emoji]: Array.from(curr) },
                        updatedAt: Date.now(),
                      });
                    }}
                    className="px-1.5 py-0.5 rounded-full bg-white/70 text-[10px] font-semibold"
                  >
                    {emoji} {users.length}
                  </button>
                ))}
            </div>

            {canComment && (
              <div className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 bg-white/85 rounded-full px-1 py-0.5 transition">
                {REACTION_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => {
                      const curr = new Set(element.reactions[em] ?? []);
                      if (curr.has(userId)) curr.delete(userId);
                      else curr.add(userId);
                      onUpdate({
                        ...element,
                        reactions: { ...element.reactions, [em]: Array.from(curr) },
                        updatedAt: Date.now(),
                      });
                    }}
                    className="hover:scale-125 transition px-0.5"
                  >
                    {em}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SHAPE & WIREFRAME */}
      {element.type === 'shape' && (
        <div className="w-full h-full relative flex items-center justify-center p-3">
          <ShapeSvg
            kind={element.shapeKind}
            width={element.width}
            height={element.height}
            fill={element.fill}
            stroke={element.stroke}
            strokeWidth={element.strokeWidth}
            strokeStyle={element.strokeStyle}
          />
          {editing ? (
            <textarea
              autoFocus
              value={element.text}
              onChange={(e) => onUpdate({ ...element, text: e.target.value, updatedAt: Date.now() })}
              onBlur={() => setEditing(false)}
              onPointerDown={(e) => e.stopPropagation()}
              className="relative z-10 w-full bg-transparent text-center outline-none resize-none"
              style={{ color: element.textColor, fontSize: element.fontSize }}
            />
          ) : (
            <div
              className="relative z-10 text-center whitespace-pre-wrap font-medium break-words"
              style={{ color: element.textColor, fontSize: element.fontSize }}
            >
              {element.text}
            </div>
          )}

          {element.prototypeLink?.targetFrameId && !prototypeEditMode && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onTriggerPrototype(
                  element.prototypeLink!.targetFrameId!,
                  element.prototypeLink!.transition,
                );
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="absolute -bottom-3 right-2 z-20 px-2 py-0.5 rounded-full bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-bold shadow flex items-center gap-1"
              title="Run interactive prototype link"
            >
              <Play className="w-2.5 h-2.5" /> Prototype
            </button>
          )}

          {prototypeEditMode && canEdit && (
            <button
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                onStartPrototypeLink?.(element);
              }}
              className="absolute -right-2 top-1/2 -translate-y-1/2 z-20 w-5 h-5 rounded-full bg-violet-600 text-white text-[10px] font-bold shadow flex items-center justify-center"
              title="Link to target screen frame"
            >
              →
            </button>
          )}
        </div>
      )}

      {/* RICH TEXT / MATH / MARKDOWN */}
      {element.type === 'text' && (
        <div
          className="w-full h-full rounded-xl p-3 overflow-auto"
          style={{
            backgroundColor: element.backgroundColor === 'transparent' ? 'transparent' : element.backgroundColor,
            color: element.textColor,
            fontSize: element.fontSize,
            textAlign: element.align,
            border: element.backgroundColor !== 'transparent' ? '1px solid #E2E8F0' : undefined,
          }}
        >
          {editing ? (
            <textarea
              autoFocus
              value={element.text}
              onChange={(e) => onUpdate({ ...element, text: e.target.value, updatedAt: Date.now() })}
              onBlur={() => setEditing(false)}
              onPointerDown={(e) => e.stopPropagation()}
              className="w-full h-full bg-transparent outline-none resize-none font-mono text-xs"
            />
          ) : (
            <div
              className="markdown-body"
              dangerouslySetInnerHTML={{ __html: renderRichMarkdown(element.text || 'Double-click to write Markdown or $LaTeX$...') }}
            />
          )}
        </div>
      )}

      {/* MIND MAP NODE */}
      {element.type === 'mindmap_node' && (
        <div
          className="w-full h-full rounded-xl px-3.5 py-2 text-white shadow-md flex items-center justify-between gap-2 relative"
          style={{ backgroundColor: element.color }}
        >
          {editing ? (
            <input
              autoFocus
              value={element.text}
              onChange={(e) => onUpdate({ ...element, text: e.target.value, updatedAt: Date.now() })}
              onBlur={() => setEditing(false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setEditing(false);
                }
                if (e.key === 'Tab') {
                  e.preventDefault();
                  setEditing(false);
                  onAddMindmapChild(element);
                }
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="w-full bg-transparent outline-none font-semibold text-sm text-white"
            />
          ) : (
            <span className="font-semibold text-sm truncate">{element.text}</span>
          )}

          <div className="flex items-center gap-1 shrink-0" onPointerDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => onUpdate({ ...element, collapsed: !element.collapsed, updatedAt: Date.now() })}
              className="p-0.5 rounded hover:bg-white/20"
              title="Collapse/Expand branch"
            >
              {element.collapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={() => onAddMindmapChild(element)}
                className="p-0.5 rounded bg-white/20 hover:bg-white/30"
                title="Add child branch (Tab)"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {canEdit && element.parentNodeId && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onAddMindmapSibling(element)}
              className="opacity-0 group-hover:opacity-100 absolute -bottom-5 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-slate-800 text-white text-[10px] font-semibold transition"
            >
              + Sibling
            </button>
          )}
        </div>
      )}

      {/* IMAGE / PDF SLIDE */}
      {element.type === 'image' && (
        <div className="w-full h-full rounded-xl overflow-hidden bg-white border border-slate-200 shadow-sm flex flex-col">
          <img src={element.src} alt={element.alt} draggable={false} className="w-full h-full object-contain flex-1" />
        </div>
      )}

      {/* DATA TABLE */}
      {element.type === 'data_table' && (
        <DataTableWidget
          element={element}
          canEdit={canEdit}
          onUpdate={(next) => onUpdate(next)}
          onPushExternal={(subItemId, title, status, priority) =>
            onPushExternal({ elementId: element.id, subItemId, title, description: title, status, priority })
          }
        />
      )}

      {/* KANBAN */}
      {element.type === 'kanban' && (
        <KanbanWidget
          element={element}
          canEdit={canEdit}
          onUpdate={(next) => onUpdate(next)}
          onPushExternal={(subItemId, title, description, status, priority) =>
            onPushExternal({ elementId: element.id, subItemId, title, description, status, priority })
          }
        />
      )}

      {/* LIVE POLL */}
      {element.type === 'poll' && (
        <PollWidget
          element={element}
          userId={userId}
          canEdit={canEdit}
          canVote={canComment}
          onUpdate={(next) => onUpdate(next)}
          onVote={(optId) => onVotePoll(element.id, optId)}
        />
      )}

      {/* LIVE QUIZ */}
      {element.type === 'quiz' && (
        <QuizWidget
          element={element}
          userId={userId}
          canEdit={canEdit}
          canAnswer={canComment}
          onUpdate={(next) => onUpdate(next)}
          onAnswer={(qId, optIdx) => onAnswerQuiz(element.id, qId, optIdx)}
        />
      )}

      {/* STUDY FLASHCARDS */}
      {element.type === 'flashcard_deck' && (
        <FlashcardDeckWidget element={element} userId={userId} canEdit={canEdit} onUpdate={(next) => onUpdate(next)} />
      )}

      {/* MULTI-STEP AI WORKFLOW */}
      {element.type === 'ai_workflow' && (
        <AiWorkflowWidget
          element={element}
          canEdit={canEdit}
          onUpdate={(next) => onUpdate(next)}
          onRun={() => onRunAiWorkflow(element.id)}
        />
      )}

      {/* TIMELINE */}
      {element.type === 'timeline' && (
        <TimelineWidget element={element} canEdit={canEdit} onUpdate={(next) => onUpdate(next)} />
      )}

      {/* Magnetic Connector Ports on hover for editable diagram nodes */}
      {canEdit &&
        ['sticky', 'shape', 'frame', 'mindmap_node', 'text'].includes(element.type) &&
        (['top', 'right', 'bottom', 'left'] as const).map((side) => {
          const posCls =
            side === 'top'
              ? '-top-2 left-1/2 -translate-x-1/2'
              : side === 'right'
                ? '-right-2 top-1/2 -translate-y-1/2'
                : side === 'bottom'
                  ? '-bottom-2 left-1/2 -translate-x-1/2'
                  : '-left-2 top-1/2 -translate-y-1/2';
          return (
            <button
              key={side}
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                onStartConnector(e, element, side);
              }}
              className={`opacity-0 group-hover:opacity-100 absolute ${posCls} w-3.5 h-3.5 rounded-full bg-indigo-600 border-2 border-white shadow hover:scale-125 transition z-30 cursor-crosshair`}
              title="Drag to connect"
            />
          );
        })}
    </div>
  );
};
