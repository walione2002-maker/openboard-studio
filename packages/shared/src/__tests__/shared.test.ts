import { describe, expect, it } from 'vitest';
import {
  boardRoleAtLeast,
  exportElementsToMarkdown,
  highestBoardRole,
  parseMermaidToElements,
} from '../index.js';

describe('Shared RBAC & Mermaid Engine', () => {
  it('evaluates board role hierarchy accurately', () => {
    expect(boardRoleAtLeast('admin', 'editor')).toBe(true);
    expect(boardRoleAtLeast('editor', 'commenter')).toBe(true);
    expect(boardRoleAtLeast('commenter', 'editor')).toBe(false);
    expect(boardRoleAtLeast('viewer', 'commenter')).toBe(false);
    expect(highestBoardRole(['viewer', 'editor', 'commenter'])).toBe('editor');
  });

  it('parses Mermaid flowcharts and mindmaps into editable elements and exports Markdown', () => {
    const flowEls = parseMermaidToElements('flowchart LR\n  A[Client] --> B[(Database)]');
    expect(flowEls.some((e) => e.type === 'shape' && e.shapeKind === 'cylinder')).toBe(true);
    expect(flowEls.some((e) => e.type === 'connector')).toBe(true);

    const mmEls = parseMermaidToElements('mindmap\n  root((Study Topic))\n    Branch A\n    Branch B');
    expect(mmEls.filter((e) => e.type === 'mindmap_node').length).toBe(3);

    const md = exportElementsToMarkdown('Test Board', [...flowEls, ...mmEls]);
    expect(md).toContain('# Test Board');
    expect(md).toContain('Study Topic');
  });
});
