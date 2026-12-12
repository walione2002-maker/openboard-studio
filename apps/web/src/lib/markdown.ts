import { marked } from 'marked';
import DOMPurify from 'dompurify';
import katex from 'katex';

marked.setOptions({ breaks: true, gfm: true });

export function renderRichMarkdown(source: string): string {
  if (!source) return '';

  // Protect display math $$...$$ and inline math $...$ before Markdown parsing
  const mathTokens: string[] = [];
  let tokenized = source.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => {
    const idx = mathTokens.length;
    try {
      mathTokens.push(katex.renderToString(expr.trim(), { displayMode: true, throwOnError: false }));
    } catch {
      mathTokens.push(expr);
    }
    return `@@MATH_TOKEN_${idx}@@`;
  });

  tokenized = tokenized.replace(/(?<!\\)\$([^\n$]+?)\$/g, (_m, expr: string) => {
    const idx = mathTokens.length;
    try {
      mathTokens.push(katex.renderToString(expr.trim(), { displayMode: false, throwOnError: false }));
    } catch {
      mathTokens.push(expr);
    }
    return `@@MATH_TOKEN_${idx}@@`;
  });

  const rawHtml = marked.parse(tokenized, { async: false }) as string;
  let restored = rawHtml;
  mathTokens.forEach((html, idx) => {
    restored = restored.replace(`@@MATH_TOKEN_${idx}@@`, html);
  });

  return DOMPurify.sanitize(restored, {
    ADD_TAGS: ['math', 'semantics', 'mrow', 'mi', 'mo', 'mn', 'msup', 'msub', 'mfrac', 'msqrt', 'mtext', 'annotation', 'span', 'svg', 'path'],
    ADD_ATTR: ['class', 'style', 'aria-hidden', 'xmlns', 'viewBox', 'd'],
  });
}
