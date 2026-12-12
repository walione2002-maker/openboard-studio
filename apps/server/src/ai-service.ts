import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  boardRoleAtLeast,
  parseMermaidToElements,
  type BoardElement,
} from '@openboard/shared';
import type { AppConfig } from './config.js';
import type { DbClient } from './db.js';
import { randomId } from './crypto.js';
import { getRequestUser } from './auth.js';
import { resolveBoardAccess } from './rbac-service.js';
import { getWorkspaceAiConfig, type WorkspaceAiConfig } from './workspaces.js';
import type { BoardRoomManager } from './yjs-rooms.js';

export interface LlmResult {
  text: string;
  providerUsed: string;
  fallbackUsed: boolean;
}

export async function callWorkspaceLlm(
  aiConfig: WorkspaceAiConfig,
  systemPrompt: string,
  userPrompt: string,
): Promise<LlmResult> {
  try {
    if (aiConfig.provider === 'ollama') {
      const base = (aiConfig.baseUrl || 'http://127.0.0.1:11434').replace(/\/$/, '');
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: aiConfig.model || 'llama3.2',
          stream: false,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (!res.ok) throw new Error(`Ollama returned ${res.status}`);
      const json = (await res.json()) as { message?: { content?: string } };
      if (!json.message?.content) throw new Error('Empty Ollama response');
      return { text: json.message.content, providerUsed: `ollama/${aiConfig.model}`, fallbackUsed: false };
    }

    if ((aiConfig.provider === 'openai' || aiConfig.provider === 'openai_compatible') && aiConfig.apiKey) {
      const base = (aiConfig.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${aiConfig.apiKey}`,
        },
        body: JSON.stringify({
          model: aiConfig.model || 'gpt-4o-mini',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.4,
        }),
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error(`OpenAI API returned ${res.status}`);
      const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const text = json.choices?.[0]?.message?.content;
      if (!text) throw new Error('Empty OpenAI response');
      return { text, providerUsed: `${aiConfig.provider}/${aiConfig.model}`, fallbackUsed: false };
    }

    if (aiConfig.provider === 'anthropic' && aiConfig.apiKey) {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': aiConfig.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: aiConfig.model || 'claude-3-5-sonnet-latest',
          max_tokens: 2048,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        }),
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error(`Anthropic API returned ${res.status}`);
      const json = (await res.json()) as { content?: Array<{ text?: string }> };
      const text = json.content?.map((c) => c.text ?? '').join('\n');
      if (!text) throw new Error('Empty Anthropic response');
      return { text, providerUsed: `anthropic/${aiConfig.model}`, fallbackUsed: false };
    }

    if (aiConfig.provider === 'gemini' && aiConfig.apiKey) {
      const model = aiConfig.model || 'gemini-2.5-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(aiConfig.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        }),
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error(`Gemini API returned ${res.status}`);
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('\n');
      if (!text) throw new Error('Empty Gemini response');
      return { text, providerUsed: `gemini/${model}`, fallbackUsed: false };
    }
  } catch {
    // Graceful local offline deterministic fallback below
  }

  return {
    text: buildDeterministicFallback(systemPrompt, userPrompt),
    providerUsed: 'local-offline-assistant',
    fallbackUsed: true,
  };
}

function buildDeterministicFallback(systemPrompt: string, userPrompt: string): string {
  const lowerSys = systemPrompt.toLowerCase();
  const lines = userPrompt
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter((l) => l.length > 2)
    .slice(0, 12);

  if (lowerSys.includes('mermaid')) {
    const nodes = lines.length >= 2 ? lines.slice(0, 5) : ['Input Topic', 'Core Concept', 'Key Mechanism', 'Summary'];
    const flowLines = ['flowchart LR'];
    for (let i = 0; i < nodes.length - 1; i += 1) {
      const a = `N${i}[${nodes[i]!.slice(0, 32).replace(/[\[\]]/g, '')}]`;
      const b = `N${i + 1}[${nodes[i + 1]!.slice(0, 32).replace(/[\[\]]/g, '')}]`;
      flowLines.push(`  ${a} --> ${b}`);
    }
    return flowLines.join('\n');
  }

  if (lowerSys.includes('flashcard')) {
    const cards = (lines.length > 0 ? lines : ['Key Concept: Core idea from board notes']).map((line) => {
      const colonIdx = line.indexOf(':');
      if (colonIdx > 2 && colonIdx < 60) {
        return {
          front: `Explain: ${line.slice(0, colonIdx).trim()}`,
          back: line.slice(colonIdx + 1).trim(),
        };
      }
      return {
        front: `What is the key takeaway regarding "${line.slice(0, 48)}"?`,
        back: line,
      };
    });
    return JSON.stringify({ title: 'Study Flashcards', cards: cards.slice(0, 8) });
  }

  if (lowerSys.includes('quiz')) {
    const items = (lines.length > 0 ? lines : ['CRDTs enable conflict-free real-time collaboration']).slice(0, 4);
    const questions = items.map((item, idx) => ({
      prompt: `Which statement best matches point #${idx + 1}?`,
      options: [item.slice(0, 90), 'Unrelated baseline assumption', 'Deprecated manual sync step', 'None of the above'],
      correctIndex: 0,
      explanation: `Derived from board content: ${item}`,
    }));
    return JSON.stringify({ title: 'Quick Concept Check Quiz', questions });
  }

  if (lowerSys.includes('table')) {
    const rows = (lines.length > 0 ? lines : ['Review Core Notes', 'Practice Active Recall']).slice(0, 6).map((line) => ({
      item: line.slice(0, 80),
      status: 'To Do',
      priority: 'Medium',
      notes: 'Generated locally from selection',
    }));
    return JSON.stringify({ title: 'Structured Study & Action Table', rows });
  }

  if (lowerSys.includes('mindmap') || lowerSys.includes('mind map')) {
    const topic = lines[0]?.slice(0, 36) || 'Study Topic';
    const branches = lines.slice(1, 7);
    const body = ['mindmap', `  root((${topic}))`];
    for (const b of branches.length > 0 ? branches : ['Key Concepts', 'Examples', 'Questions']) {
      body.push(`    ${b.slice(0, 42)}`);
    }
    return body.join('\n');
  }

  const summaryBullets = lines.slice(0, 6).map((l) => `- ${l}`);
  return `### Board Synthesis (Local Offline Mode)\n${summaryBullets.join('\n') || '- Add an Ollama instance or API key in Workspace AI Settings for deeper LLM synthesis.'}`;
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw.replace(/```json\s*/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function extractTextFromElements(elements: BoardElement[]): string {
  const chunks: string[] = [];
  for (const el of elements) {
    if (el.type === 'sticky' || el.type === 'text' || el.type === 'shape' || el.type === 'mindmap_node') {
      if (el.text.trim()) chunks.push(`[${el.type}] ${el.text.trim()}`);
    } else if (el.type === 'frame') {
      chunks.push(`[frame] ${el.title}`);
    } else if (el.type === 'data_table') {
      const rowsTxt = el.rows.map((r) => Object.values(r.cells).join(' | ')).join('; ');
      chunks.push(`[table: ${el.title}] ${rowsTxt}`);
    } else if (el.type === 'flashcard_deck') {
      chunks.push(`[flashcards: ${el.title}] ${el.cards.map((c) => `${c.front} -> ${c.back}`).join('; ')}`);
    }
  }
  return chunks.join('\n');
}

function materializeOutputElements(
  outputType: 'mindmap' | 'flashcards' | 'quiz' | 'data_table' | 'diagram' | 'sticky_cluster' | 'markdown_note',
  rawOutput: string,
  origin: { x: number; y: number },
  author: { id: string; name: string },
): BoardElement[] {
  const now = Date.now();

  if (outputType === 'diagram') {
    const cleaned = rawOutput.replace(/```mermaid\s*/gi, '').replace(/```/g, '').trim();
    const els = parseMermaidToElements(cleaned.startsWith('flowchart') || cleaned.startsWith('graph') ? cleaned : `flowchart LR\n${cleaned}`, origin, author);
    if (els.length > 0) return els;
  }

  if (outputType === 'mindmap') {
    const cleaned = rawOutput.replace(/```mermaid\s*/gi, '').replace(/```/g, '').trim();
    const source = cleaned.startsWith('mindmap') ? cleaned : `mindmap\n  root((Synthesized Map))\n${cleaned.split(/\r?\n/).filter(Boolean).slice(0, 8).map((l) => `    ${l.replace(/^[-*•\s]+/, '').slice(0, 42)}`).join('\n')}`;
    const els = parseMermaidToElements(source, origin, author);
    if (els.length > 0) return els;
  }

  if (outputType === 'flashcards') {
    const parsed = extractJsonObject(rawOutput);
    const rawCards = Array.isArray(parsed?.cards) ? parsed.cards : [];
    const cards = rawCards
      .filter((c): c is { front: string; back: string } => Boolean(c && typeof c === 'object' && 'front' in c && 'back' in c))
      .map((c) => ({
        id: randomId('fc'),
        front: String(c.front),
        back: String(c.back),
        tags: ['ai-generated'],
      }));
    if (cards.length > 0) {
      return [
        {
          id: randomId('deck'),
          type: 'flashcard_deck',
          x: origin.x,
          y: origin.y,
          width: 440,
          height: 300,
          rotation: 0,
          zIndex: 3,
          locked: false,
          title: typeof parsed?.title === 'string' ? parsed.title : 'AI Study Flashcards',
          cards,
          studyProgress: {},
          createdBy: author.id,
          createdByName: author.name,
          createdAt: now,
          updatedAt: now,
        },
      ];
    }
  }

  if (outputType === 'quiz') {
    const parsed = extractJsonObject(rawOutput);
    const rawQs = Array.isArray(parsed?.questions) ? parsed.questions : [];
    const questions = rawQs
      .filter((q): q is { prompt: string; options: string[]; correctIndex?: number; explanation?: string } =>
        Boolean(q && typeof q === 'object' && 'prompt' in q && Array.isArray((q as { options?: unknown }).options)),
      )
      .map((q) => ({
        id: randomId('qq'),
        prompt: String(q.prompt),
        options: q.options.map(String).slice(0, 4),
        correctIndex: typeof q.correctIndex === 'number' ? q.correctIndex : 0,
        explanation: typeof q.explanation === 'string' ? q.explanation : '',
      }));
    if (questions.length > 0) {
      return [
        {
          id: randomId('quiz'),
          type: 'quiz',
          x: origin.x,
          y: origin.y,
          width: 420,
          height: 340,
          rotation: 0,
          zIndex: 3,
          locked: false,
          title: typeof parsed?.title === 'string' ? parsed.title : 'AI Knowledge Quiz',
          timeLimitSec: 30,
          status: 'draft',
          currentQuestionIndex: 0,
          questions,
          responses: {},
          createdBy: author.id,
          createdByName: author.name,
          createdAt: now,
          updatedAt: now,
        },
      ];
    }
  }

  if (outputType === 'data_table') {
    const parsed = extractJsonObject(rawOutput);
    const rawRows = Array.isArray(parsed?.rows) ? parsed.rows : [];
    const rows = rawRows.slice(0, 12).map((r) => {
      const obj = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
      return {
        id: randomId('row'),
        cells: {
          col_item: String(obj.item ?? obj.title ?? obj.name ?? 'Action Item'),
          col_status: String(obj.status ?? 'To Do'),
          col_priority: String(obj.priority ?? 'Medium'),
          col_notes: String(obj.notes ?? obj.description ?? ''),
        },
      };
    });
    if (rows.length > 0) {
      return [
        {
          id: randomId('tbl'),
          type: 'data_table',
          x: origin.x,
          y: origin.y,
          width: 720,
          height: 280,
          rotation: 0,
          zIndex: 3,
          locked: false,
          title: typeof parsed?.title === 'string' ? parsed.title : 'AI Extracted Table',
          columns: [
            { id: 'col_item', name: 'Item', kind: 'text', width: 220 },
            { id: 'col_status', name: 'Status', kind: 'status', width: 130, options: ['To Do', 'In Progress', 'Done'] },
            { id: 'col_priority', name: 'Priority', kind: 'priority', width: 110, options: ['Low', 'Medium', 'High'] },
            { id: 'col_notes', name: 'Notes', kind: 'text', width: 240 },
          ],
          rows,
          createdBy: author.id,
          createdByName: author.name,
          createdAt: now,
          updatedAt: now,
        },
      ];
    }
  }

  if (outputType === 'sticky_cluster') {
    const lines = rawOutput
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
      .filter(Boolean)
      .slice(0, 9);
    const colors = ['#FEF08A', '#BFDBFE', '#BBF7D0', '#FDE68A', '#E9D5FF', '#FECDD3'];
    return lines.map((line, i) => ({
      id: randomId('stk'),
      type: 'sticky' as const,
      x: origin.x + (i % 3) * 220,
      y: origin.y + Math.floor(i / 3) * 190,
      width: 200,
      height: 170,
      rotation: 0,
      zIndex: 3,
      locked: false,
      text: line,
      color: colors[i % colors.length]!,
      textColor: '#1E293B',
      fontSize: 15,
      tags: ['ai-cluster'],
      reactions: {},
      dotVotes: [],
      createdBy: author.id,
      createdByName: author.name,
      createdAt: now,
      updatedAt: now,
    }));
  }

  return [
    {
      id: randomId('txt'),
      type: 'text',
      x: origin.x,
      y: origin.y,
      width: 440,
      height: 280,
      rotation: 0,
      zIndex: 3,
      locked: false,
      text: rawOutput,
      fontSize: 15,
      fontFamily: 'sans',
      textColor: '#0F172A',
      backgroundColor: '#F8FAFC',
      align: 'left',
      markdown: true,
      createdBy: author.id,
      createdByName: author.name,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export function registerAiRoutes(
  app: FastifyInstance,
  db: DbClient,
  config: AppConfig,
  roomManager: BoardRoomManager,
): void {
  // List local Ollama models if available
  app.get('/api/workspaces/:workspaceId/ai/models', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { workspaceId } = req.params as { workspaceId: string };
    const aiCfg = await getWorkspaceAiConfig(db, workspaceId, config);
    const base = (aiCfg.baseUrl || config.ollamaBaseUrl || 'http://127.0.0.1:11434').replace(/\/$/, '');
    try {
      const res = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return { models: [], ollamaReachable: false };
      const data = (await res.json()) as { models?: Array<{ name: string }> };
      return { models: (data.models ?? []).map((m) => m.name), ollamaReachable: true };
    } catch {
      return { models: [], ollamaReachable: false };
    }
  });

  // Quick AI Canvas Action
  app.post('/api/boards/:boardId/ai/action', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { boardId } = req.params as { boardId: string };
    const access = await resolveBoardAccess(db, { boardId, userId: user.id });
    if (!access || !boardRoleAtLeast(access.effectiveRole, 'editor')) {
      return reply.code(403).send({ error: 'Editor access required' });
    }

    const body = z
      .object({
        action: z.enum([
          'summarize',
          'cluster_stickies',
          'generate_flashcards',
          'generate_quiz',
          'generate_mindmap',
          'generate_diagram',
          'generate_table',
        ]),
        prompt: z.string().default(''),
        selectedIds: z.array(z.string()).default([]),
        origin: z.object({ x: z.number(), y: z.number() }).default({ x: 180, y: 180 }),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid AI action request' });

    const { elements } = await roomManager.getBoardSnapshotData(boardId);
    const targetEls =
      body.data.selectedIds.length > 0
        ? elements.filter((e) => body.data.selectedIds.includes(e.id))
        : elements;
    const contextText = extractTextFromElements(targetEls);
    const combinedInput = [body.data.prompt.trim(), contextText].filter(Boolean).join('\n\nBoard Context:\n');

    const aiCfg = await getWorkspaceAiConfig(db, access.board.workspace_id, config);

    const promptMap: Record<string, { sys: string; out: 'mindmap' | 'flashcards' | 'quiz' | 'data_table' | 'diagram' | 'sticky_cluster' | 'markdown_note' }> = {
      summarize: {
        sys: 'Summarize the study/work board content concisely into crisp Markdown bullet takeaways.',
        out: 'markdown_note',
      },
      cluster_stickies: {
        sys: 'Distill and group the ideas into 4-8 concise themed sticky note lines (one item per line).',
        out: 'sticky_cluster',
      },
      generate_flashcards: {
        sys: 'Return ONLY valid JSON {"title": string, "cards": [{"front": string, "back": string}]} containing 4-8 high-yield study flashcards.',
        out: 'flashcards',
      },
      generate_quiz: {
        sys: 'Return ONLY valid JSON {"title": string, "questions": [{"prompt": string, "options": [string, string, string, string], "correctIndex": number, "explanation": string}]} with 3-5 multiple choice questions.',
        out: 'quiz',
      },
      generate_mindmap: {
        sys: 'Return ONLY valid Mermaid mindmap syntax starting with "mindmap" and 2-space indented branches.',
        out: 'mindmap',
      },
      generate_diagram: {
        sys: 'Return ONLY valid Mermaid flowchart LR syntax with clean node labels and arrows.',
        out: 'diagram',
      },
      generate_table: {
        sys: 'Return ONLY valid JSON {"title": string, "rows": [{"item": string, "status": "To Do"|"In Progress"|"Done", "priority": "Low"|"Medium"|"High", "notes": string}]}.',
        out: 'data_table',
      },
    };

    const spec = promptMap[body.data.action]!;
    const llmRes = await callWorkspaceLlm(aiCfg, spec.sys, combinedInput || 'Explain distributed collaborative boards and study workflows.');
    const spawned = materializeOutputElements(spec.out, llmRes.text, body.data.origin, {
      id: user.id,
      name: user.name,
    });

    await roomManager.mutateBoard(boardId, (liveMap) => {
      for (const el of spawned) {
        liveMap.set(el.id, el);
      }
    });

    return {
      createdCount: spawned.length,
      elements: spawned,
      providerUsed: llmRes.providerUsed,
      fallbackUsed: llmRes.fallbackUsed,
    };
  });

  // Execute On-Canvas Multi-Step AI Workflow Node
  app.post('/api/boards/:boardId/ai/workflow', async (req, reply) => {
    const user = await getRequestUser(db, req);
    if (!user) return reply.code(401).send({ error: 'Authentication required' });
    const { boardId } = req.params as { boardId: string };
    const access = await resolveBoardAccess(db, { boardId, userId: user.id });
    if (!access || !boardRoleAtLeast(access.effectiveRole, 'editor')) {
      return reply.code(403).send({ error: 'Editor access required' });
    }

    const body = z
      .object({
        workflowElementId: z.string(),
        selectedIds: z.array(z.string()).default([]),
      })
      .safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'workflowElementId required' });

    const { elements } = await roomManager.getBoardSnapshotData(boardId);
    const wf = elements.find((e) => e.id === body.data.workflowElementId);
    if (!wf || wf.type !== 'ai_workflow') {
      return reply.code(404).send({ error: 'AI Workflow node not found' });
    }

    await roomManager.mutateBoard(boardId, (liveMap) => {
      const curr = liveMap.get(wf.id) as BoardElement | undefined;
      if (curr && curr.type === 'ai_workflow') {
        liveMap.set(wf.id, { ...curr, status: 'running', errorMessage: undefined, updatedAt: Date.now() });
      }
    });

    const aiCfg = await getWorkspaceAiConfig(db, access.board.workspace_id, config);
    let sourceElements: BoardElement[] = [];
    if (wf.sourceMode === 'selection' && body.data.selectedIds.length > 0) {
      sourceElements = elements.filter((e) => body.data.selectedIds.includes(e.id) && e.id !== wf.id);
    } else if (wf.sourceMode === 'frame' && wf.sourceRefId) {
      const frame = elements.find((e) => e.id === wf.sourceRefId && e.type === 'frame');
      if (frame) {
        sourceElements = elements.filter(
          (e) =>
            e.id !== frame.id &&
            e.id !== wf.id &&
            e.x >= frame.x &&
            e.y >= frame.y &&
            e.x <= frame.x + frame.width &&
            e.y <= frame.y + frame.height,
        );
      }
    } else {
      sourceElements = elements.filter((e) => e.id !== wf.id).slice(0, 20);
    }

    let rollingContext = [wf.customPrompt, extractTextFromElements(sourceElements)].filter(Boolean).join('\n\n');
    const updatedSteps = [...wf.steps];
    let providerUsed = '';

    try {
      for (let i = 0; i < updatedSteps.length; i += 1) {
        const step = updatedSteps[i]!;
        const isLast = i === updatedSteps.length - 1;
        let formatHint = 'Produce clear structured output for the next workflow stage.';
        if (isLast) {
          if (wf.outputType === 'mindmap') formatHint = 'Return ONLY valid Mermaid mindmap syntax starting with "mindmap".';
          else if (wf.outputType === 'diagram') formatHint = 'Return ONLY valid Mermaid flowchart LR syntax.';
          else if (wf.outputType === 'flashcards') formatHint = 'Return ONLY JSON {"title": string, "cards": [{"front": string, "back": string}]}.';
          else if (wf.outputType === 'quiz') formatHint = 'Return ONLY JSON {"title": string, "questions": [{"prompt": string, "options": [string, string, string, string], "correctIndex": number, "explanation": string}]}.';
          else if (wf.outputType === 'data_table') formatHint = 'Return ONLY JSON {"title": string, "rows": [{"item": string, "status": string, "priority": string, "notes": string}]}.';
        }

        const res = await callWorkspaceLlm(
          aiCfg,
          `You are executing step "${step.name}" of a visual collaborative board AI pipeline. ${formatHint}`,
          `Instruction: ${step.instruction}\n\nInput Data:\n${rollingContext}`,
        );
        providerUsed = res.providerUsed;
        updatedSteps[i] = { ...step, lastOutput: res.text };
        rollingContext = res.text;

        await roomManager.mutateBoard(boardId, (liveMap) => {
          const curr = liveMap.get(wf.id) as BoardElement | undefined;
          if (curr && curr.type === 'ai_workflow') {
            liveMap.set(wf.id, { ...curr, steps: [...updatedSteps], updatedAt: Date.now() });
          }
        });
      }

      const spawned = materializeOutputElements(
        wf.outputType,
        rollingContext,
        { x: wf.x + wf.width + 80, y: wf.y },
        { id: user.id, name: user.name },
      );

      await roomManager.mutateBoard(boardId, (liveMap) => {
        const curr = liveMap.get(wf.id) as BoardElement | undefined;
        if (curr && curr.type === 'ai_workflow') {
          liveMap.set(wf.id, {
            ...curr,
            steps: updatedSteps,
            status: 'completed',
            lastRunAt: Date.now(),
            updatedAt: Date.now(),
          });
        }
        for (const el of spawned) {
          liveMap.set(el.id, el);
        }
      });

      return { ok: true, spawnedCount: spawned.length, providerUsed };
    } catch (err) {
      await roomManager.mutateBoard(boardId, (liveMap) => {
        const curr = liveMap.get(wf.id) as BoardElement | undefined;
        if (curr && curr.type === 'ai_workflow') {
          liveMap.set(wf.id, {
            ...curr,
            status: 'error',
            errorMessage: (err as Error).message,
            updatedAt: Date.now(),
          });
        }
      });
      return reply.code(500).send({ error: (err as Error).message });
    }
  });
}
