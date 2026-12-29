/**
 * embeddedCode.ts
 *
 * Formats the contents of `<script>` and `<style>`, directives included.
 *
 * Neither beautifier understands SilverStripe, so each directive is swapped for
 * something it does: a comment when the directive stands on its own line, and a
 * plain name when it is part of the code (`width: {$Width}px`).  Afterwards they
 * are put back, and lines inside a block get one more level of indentation.
 *
 * If the result differs from the original in anything but whitespace, the
 * original is kept.
 */

import { css_beautify, js_beautify, type CSSBeautifyOptions } from 'js-beautify';

import { findRange, scanCode, type Range } from '../../util/codeTokens';
import { maskSilverStripe } from '../../util/embeddedRegions';
import { blockNames, blockRole, scanTags, type BlockRole } from '../../util/ssTags';
import { findLookups } from '../template/lookup';
import type { FormatterOptions } from './index';
import { scanHtml } from './htmlTokens';

type Language = 'css' | 'javascript';

interface Body {
  text: string;
  language: Language;
}

const JS_TYPE_RE = /module|importmap|(?:text|application)\/(?:x-)?(?:javascript|ecmascript|(?:ld\+)?json)/i;
const BODY_RE = /\s*__SS_CODE_(\d+)__\s*/g;

/** Take script and style bodies out, so that HTML formatting never sees them. */
export function extractCode(source: string): { html: string; bodies: Body[] } {
  const bodies: Body[] = [];
  if (source.includes('__SS_CODE_')) {
    return { html: source, bodies };
  }
  const tokens = scanHtml(source);
  let html = '';
  let last = 0;
  tokens.forEach((token, i) => {
    const text = source.slice(token.start, token.end);
    const language = token.kind === 'raw' && languageOf(token.name, source.slice(tokens[i - 1].start, token.start));
    if (language && text.trim() !== '') {
      html += `${source.slice(last, token.start)}__SS_CODE_${bodies.length}__`;
      bodies.push({ text, language });
      last = token.end;
    }
  });
  return { html: html + source.slice(last), bodies };
}

/** Put the bodies back, formatted, one level deeper than their tags. */
export function restoreCode(html: string, bodies: readonly Body[], options: FormatterOptions): string {
  const unit = options.useTabs ? '\t' : ' '.repeat(options.indentSize);
  return html.replace(BODY_RE, (_match, index: string, offset: number) => {
    const { text, language } = bodies[Number(index)];
    const tagStart = html.lastIndexOf(language === 'css' ? '<style' : '<script', offset);
    const lineStart = html.lastIndexOf('\n', tagStart) + 1;
    const indent = /^[ \t]*/.exec(html.slice(lineStart))![0];
    const code = formatCode(text, language, indent + unit, unit, options);
    return code === null ? text : `\n${code}\n${indent}`;
  });
}

function languageOf(name: string, openTag: string): Language | null {
  const type = /\stype\s*=\s*["']?([^"'\s>]*)/i.exec(openTag)?.[1];
  if (name === 'style') {
    return !type || /text\/css/i.test(type) ? 'css' : null;
  }
  return name === 'script' && (!type || JS_TYPE_RE.test(type)) ? 'javascript' : null;
}

interface Piece extends Range {
  /** Set for directives; `none` for variables and comments. */
  role: BlockRole;
  /** Stands on a line of its own, so it becomes a comment. */
  standalone: boolean;
  text: string;
}

function formatCode(
  source: string,
  language: Language,
  base: string,
  unit: string,
  options: FormatterOptions
): string | null {
  if (source.includes('__ss')) {
    return null;
  }
  const pieces = findPieces(source, language, options.controlBlocksOnOwnLine);
  let input = '';
  let last = 0;
  pieces.forEach((piece, i) => {
    input += source.slice(last, piece.start) + (piece.standalone ? `/*__ss${i}__*/` : `__ss${i}__`);
    last = piece.end;
  });
  input += source.slice(last);

  const beautifierOptions = {
    indent_size: options.useTabs ? 1 : options.indentSize,
    indent_char: options.useTabs ? '\t' : ' ',
    preserve_newlines: options.preserveNewlines,
    end_with_newline: false,
  };
  const output =
    language === 'css'
      ? css_beautify(input, {
          ...beautifierOptions,
          max_preserve_newlines: options.preserveNewlines ? 2 : 0,
          newline_between_rules: false,
        } as CSSBeautifyOptions)
      : js_beautify(input, {
          ...beautifierOptions,
          max_preserve_newlines: options.preserveNewlines ? 10 : 0,
          templating: ['erb'],
        });

  const templates =
    language === 'javascript'
      ? scanCode(maskSilverStripe(output), { start: 0, end: output.length }, true).literals.filter(
          (l) => output[l.start] === '`'
        )
      : [];
  const lines: string[] = [];
  /** Indentation of each open block's first tag. */
  const openIndents: string[] = [];
  let offset = 0;
  for (const line of output.split('\n')) {
    const isLiteral = findRange(templates, offset - 1) !== undefined && findRange(templates, offset) !== undefined;
    offset += line.length + 1;
    if (isLiteral) {
      lines.push(line); // Whitespace in a template literal is part of the program.
      continue;
    }
    const piece = pieces[Number(/^\s*\/\*__ss(\d+)__\*\/$/.exec(line)?.[1] ?? NaN)] as Piece | undefined;
    if (!piece && /\/\*__ss\d+__\*\//.test(line)) {
      return null;
    }
    let indent = base + unit.repeat(openIndents.length);
    if (piece) {
      indent += /^\s*/.exec(line)![0];
      // `else` and `end_if` line up with their `if`, even when the code between
      // them leaves a brace open.
      if (piece.role === 'middle' || piece.role === 'close') {
        indent = openIndents[openIndents.length - 1];
      }
      lines.push(realign(piece.text, lineIndent(source, piece.start), indent));
    } else {
      lines.push(line.trim() === '' ? '' : indent + line);
    }
    if (piece?.role === 'open') {
      openIndents.push(indent);
    } else if (piece?.role === 'close') {
      openIndents.pop();
    }
  }

  const result = lines.join('\n').replace(/__ss(\d+)__/g, (_m, i: string) => pieces[Number(i)].text);
  const squash = (text: string): string => text.replace(/\s+/g, '');
  return squash(result) === squash(source) ? result : null;
}

/** Everything the beautifiers must not see, in order. */
function findPieces(source: string, language: Language, splitLines: boolean): Piece[] {
  const isCss = language === 'css';
  const masked = maskSilverStripe(source);
  const { literals, comments } = scanCode(masked, { start: 0, end: source.length }, !isCss);
  const tags = scanTags(source);
  const names = blockNames(tags);
  const roles = new Map(tags.map((t) => [t.start, blockRole(t.keyword, names)]));

  const found: Range[] = [...source.matchAll(/<%--[\s\S]*?--%>|<%[\s\S]*?%>/g)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
  }));
  // A beautifier would pull `{$Name}` apart, and SilverStripe needs the `{$`.
  const variables = findLookups(masked).filter((v) => isCss || masked[v.start] === '{');
  // Their later lines move together with the first.
  const blockComments = comments.filter((c) => source.slice(c.start, c.end).includes('\n'));
  const all = [...found, ...variables, ...blockComments]
    .sort((a, b) => a.start - b.start || b.end - a.end)
    .filter((piece, i, sorted) => !sorted.slice(0, i).some((p) => piece.start < p.end));

  /** Source with everything but CSS itself blanked, to see what precedes. */
  let css = masked;
  const blank = ({ start, end }: Range): void => {
    css = css.slice(0, start) + ' '.repeat(end - start) + css.slice(end);
  };
  comments.forEach(blank);

  const pieces = all.map((range): Piece => {
    const { start, end } = range;
    const text = source.slice(start, end);
    const isComment = blockComments.includes(range);
    const inCode = !findRange(literals, start) && (isComment || !findRange(comments, start));
    const ownLine =
      source.slice(source.lastIndexOf('\n', start - 1) + 1, start).trim() === '' &&
      /^[ \t]*(?:\r?\n|$)/.test(source.slice(end));
    let standalone = inCode && ownLine;
    if (isCss && inCode && !isComment) {
      const isVariable = variables.includes(range);
      const startsStatement = /(?:^|[{};])\s*$/.test(css.slice(0, start));
      standalone = startsStatement && (ownLine || (splitLines && !isVariable));
      if (standalone && isVariable) {
        blank(range);
      }
    }
    return { start, end, text, role: roles.get(start) ?? 'none', standalone };
  });

  // A block is only laid out as one when all of its tags can be.
  const open: Piece[][] = [];
  const settle = (block: Piece[]): void => {
    if (!block.every((p) => p.standalone) || block[block.length - 1].role !== 'close') {
      block.forEach((p) => (p.standalone = false));
    }
  };
  for (const piece of pieces) {
    if (piece.role === 'open') {
      open.push([piece]);
    } else if (piece.role !== 'none') {
      const block = open[open.length - 1];
      if (!block) {
        piece.standalone = false;
        continue;
      }
      block.push(piece);
      if (piece.role === 'close') {
        settle(open.pop()!);
      }
    }
  }
  open.forEach(settle);

  // JavaScript directives within a line can stay: js-beautify's `erb` mode
  // handles them, except where they contain quotes or line breaks.
  return pieces.filter(
    (p) =>
      isCss ||
      p.standalone ||
      !p.text.startsWith('<%') ||
      p.text.includes('\n') ||
      findRange(literals, p.start) !== undefined ||
      findRange(comments, p.start) !== undefined
  );
}

function lineIndent(source: string, offset: number): string {
  return /^[ \t]*/.exec(source.slice(source.lastIndexOf('\n', offset - 1) + 1))![0];
}

function realign(text: string, from: string, to: string): string {
  return text
    .split('\n')
    .map((line, i) => (i === 0 ? to + line : line.startsWith(from) ? to + line.slice(from.length) : line))
    .join('\n');
}
