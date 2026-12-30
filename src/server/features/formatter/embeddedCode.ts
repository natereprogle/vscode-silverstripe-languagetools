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

/** The languages that js-beautify can format here. */
type Language = 'css' | 'javascript';

/** The contents of one `<script>` or `<style>`. */
interface Body {
  text: string;
  language: Language;
}

/**
 * Values of `type` that js-beautify can format.  Others, such as `text/template`, are left
 * alone.
 */
const JS_TYPE_RE = /module|importmap|(?:text|application)\/(?:x-)?(?:javascript|ecmascript|(?:ld\+)?json)/i;
/** What stands in for a body while the HTML is formatted. */
const BODY_RE = /\s*__SS_CODE_(\d+)__\s*/g;

/**
 * Take script and style bodies out, so that HTML formatting never sees them.
 *
 * @param {string} source - The template.
 * @returns {{ html: string; bodies: Body[] }} The template with a placeholder for each
 *   body, and the bodies.
 */
export function extractCode(source: string): { html: string; bodies: Body[] } {
  const bodies: Body[] = [];
  // The template already has text like our placeholders, which could not be told apart.
  // Leave the code unformatted.
  if (source.includes('__SS_CODE_')) {
    return { html: source, bodies };
  }
  const tokens = scanHtml(source);
  let html = '';
  let last = 0;
  tokens.forEach((token, i) => {
    const text = source.slice(token.start, token.end);
    // The token before a body is its opening tag, which says what it holds.
    const language = token.kind === 'raw' && languageOf(token.name, source.slice(tokens[i - 1].start, token.start));
    if (language && text.trim() !== '') {
      html += `${source.slice(last, token.start)}__SS_CODE_${bodies.length}__`;
      bodies.push({ text, language });
      last = token.end;
    }
  });
  return { html: html + source.slice(last), bodies };
}

/**
 * Put the bodies back, formatted, one level deeper than their tags.
 *
 * @param {string} html - The formatted HTML, with the placeholders.
 * @param {readonly Body[]} bodies - The bodies that `extractCode` took out.
 * @param {FormatterOptions} options - How to format them.
 * @returns {string} The complete template.
 */
export function restoreCode(html: string, bodies: readonly Body[], options: FormatterOptions): string {
  const unit = options.useTabs ? '\t' : ' '.repeat(options.indentSize);
  return html.replace(BODY_RE, (_match, index: string, offset: number) => {
    const { text, language } = bodies[Number(index)];
    // The code goes one level deeper than the line its tag is on.
    const tagStart = html.lastIndexOf(language === 'css' ? '<style' : '<script', offset);
    const lineStart = html.lastIndexOf('\n', tagStart) + 1;
    const indent = /^[ \t]*/.exec(html.slice(lineStart))![0];
    const code = formatCode(text, language, indent + unit, unit, options);
    return code === null ? text : `\n${code}\n${indent}`;
  });
}

/**
 * What a `<script>` or `<style>` holds, or null when it should not be formatted.
 *
 * @param {string} name - Lower-case name of the element.
 * @param {string} openTag - Its opening tag, for the `type` attribute.
 * @returns {Language | null} The language, or null.
 */
function languageOf(name: string, openTag: string): Language | null {
  // Group 1 is the value of `type`, with or without quotes.
  const type = /\stype\s*=\s*["']?([^"'\s>]*)/i.exec(openTag)?.[1];
  if (name === 'style') {
    return !type || /text\/css/i.test(type) ? 'css' : null;
  }
  return name === 'script' && (!type || JS_TYPE_RE.test(type)) ? 'javascript' : null;
}

/** Something in the code that is swapped for a placeholder while it is beautified. */
interface Piece extends Range {
  /** Set for directives; `none` for variables and comments. */
  role: BlockRole;
  /** Stands on a line of its own, so it becomes a comment. */
  standalone: boolean;
  text: string;
}

/**
 * Formats one body.  Null when it can't be done safely, so that the original is kept.
 *
 * 1. Swap each piece for a placeholder: a comment when it is on its own line, a name
 *    such as `__ss0__` within code.
 * 2. Run the beautifier.
 * 3. Indent each line by the SilverStripe blocks open around it.
 * 4. Put the pieces back, and check that only whitespace changed.
 *
 * @param {string} source - The body.
 * @param {Language} language - What it is written in.
 * @param {string} base - Indentation of its outermost lines.
 * @param {string} unit - One level of indentation.
 * @param {FormatterOptions} options - The formatting options.
 * @returns {string | null} The formatted body, or null to keep the original.
 */
function formatCode(
  source: string,
  language: Language,
  base: string,
  unit: string,
  options: FormatterOptions
): string | null {
  // The code already has text like our placeholders.
  if (source.includes('__ss')) {
    return null;
  }
  // 1. Swap the pieces.  The number in each placeholder is its index in `pieces`.
  const pieces = findPieces(source, language, options.controlBlocksOnOwnLine);
  let input = '';
  let last = 0;
  pieces.forEach((piece, i) => {
    input += source.slice(last, piece.start) + (piece.standalone ? `/*__ss${i}__*/` : `__ss${i}__`);
    last = piece.end;
  });
  input += source.slice(last);

  // 2. Run the beautifier on code it can fully understand.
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

  // 3. Indent the result.  Template literals have to be found first, because their lines
  // can't be moved without changing the string.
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
    // The line starts within a literal when the line break before it does too.
    const isLiteral = findRange(templates, offset - 1) !== undefined && findRange(templates, offset) !== undefined;
    offset += line.length + 1;
    if (isLiteral) {
      lines.push(line); // Whitespace in a template literal is part of the program.
      continue;
    }
    // A line that is only a placeholder comment stands for a directive.  Without a match
    // this looks up `NaN`, which gives undefined.
    const piece = pieces[Number(/^\s*\/\*__ss(\d+)__\*\/$/.exec(line)?.[1] ?? NaN)] as Piece | undefined;
    // The beautifier put code on the same line, so the directive can't be placed.
    if (!piece && /\/\*__ss\d+__\*\//.test(line)) {
      return null;
    }
    // One more level for each SilverStripe block around the line.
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
    // Remember where the block started, or forget it when it ends.
    if (piece?.role === 'open') {
      openIndents.push(indent);
    } else if (piece?.role === 'close') {
      openIndents.pop();
    }
  }

  // 4. Put the pieces back.  Those on their own line are already there.
  const result = lines.join('\n').replace(/__ss(\d+)__/g, (_m, i: string) => pieces[Number(i)].text);
  /**
   * Removes all whitespace, to compare two texts without it.
   *
   * @param {string} text - Any text.
   * @returns {string} The text without spaces, tabs and line breaks.
   */
  const squash = (text: string): string => text.replace(/\s+/g, '');
  return squash(result) === squash(source) ? result : null;
}

/**
 * Everything the beautifiers must not see, in order.
 *
 * @param {string} source - The body.
 * @param {Language} language - What it is written in.
 * @param {boolean} splitLines - Whether CSS directives may move to lines of their own.
 * @returns {Piece[]} The pieces, which never overlap.
 */
function findPieces(source: string, language: Language, splitLines: boolean): Piece[] {
  const isCss = language === 'css';
  const masked = maskSilverStripe(source);
  // Strings and comments decide how a directive inside them can be replaced.
  const { literals, comments } = scanCode(masked, { start: 0, end: source.length }, !isCss);
  const tags = scanTags(source);
  const names = blockNames(tags);
  const roles = new Map(tags.map((t) => [t.start, blockRole(t.keyword, names)]));

  // 1. Collect everything that has to be swapped: tags, variables and long comments.
  const found: Range[] = [...source.matchAll(/<%--[\s\S]*?--%>|<%[\s\S]*?%>/g)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
  }));
  // A beautifier would pull `{$Name}` apart, and SilverStripe needs the `{$`.
  const variables = findLookups(masked).filter((v) => isCss || masked[v.start] === '{');
  // Their later lines move together with the first.
  const blockComments = comments.filter((c) => source.slice(c.start, c.end).includes('\n'));
  const all = [...found, ...variables, ...blockComments]
    // Put them in order, the longest first when two start together, and drop any that lie
    // inside another.
    .sort((a, b) => a.start - b.start || b.end - a.end)
    .filter((piece, i, sorted) => !sorted.slice(0, i).some((p) => piece.start < p.end));

  /** Source with everything but CSS itself blanked, to see what precedes. */
  let css = masked;
  /**
   * Blanks part of `css`, keeping its length.
   *
   * @param {Range} range - What to blank.
   * @returns {void} Nothing; `css` is updated.
   */
  const blank = ({ start, end }: Range): void => {
    css = css.slice(0, start) + ' '.repeat(end - start) + css.slice(end);
  };
  comments.forEach(blank);

  // 2. Decide for each piece whether it can stand on a line of its own.
  const pieces = all.map((range): Piece => {
    const { start, end } = range;
    const text = source.slice(start, end);
    const isComment = blockComments.includes(range);
    // Not in a string, and not in a comment unless it is the comment.
    const inCode = !findRange(literals, start) && (isComment || !findRange(comments, start));
    // Nothing but space before it and after it on its lines.
    const ownLine =
      source.slice(source.lastIndexOf('\n', start - 1) + 1, start).trim() === '' &&
      /^[ \t]*(?:\r?\n|$)/.test(source.slice(end));
    let standalone = inCode && ownLine;
    if (isCss && inCode && !isComment) {
      const isVariable = variables.includes(range);
      // In CSS a comment can only replace a directive between statements: at the start,
      // or after a brace or semicolon.
      const startsStatement = /(?:^|[{};])\s*$/.test(css.slice(0, start));
      standalone = startsStatement && (ownLine || (splitLines && !isVariable));
      // Such a variable is a statement by itself, so what follows starts another.
      if (standalone && isVariable) {
        blank(range);
      }
    }
    return { start, end, text, role: roles.get(start) ?? 'none', standalone };
  });

  // 3. Check the blocks as a whole: a block is only laid out as one when all of its tags
  // can be.  Each entry of `open` holds the tags of one open block.
  const open: Piece[][] = [];
  /**
   * Falls back to inline placeholders for a block that can't be laid out.
   *
   * @param {Piece[]} block - The tags of the block, in order.
   * @returns {void} Nothing; the pieces are updated.
   */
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
      // A closer or `else` without an opener has no indentation to line up with.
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
  // Whatever is left was never closed.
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

/**
 * Indentation of the line that an offset is on.
 *
 * @param {string} source - The text.
 * @param {number} offset - Any offset.
 * @returns {string} The spaces and tabs at the start of the line.
 */
function lineIndent(source: string, offset: number): string {
  return /^[ \t]*/.exec(source.slice(source.lastIndexOf('\n', offset - 1) + 1))![0];
}

/**
 * Move a piece to a new indentation, taking its later lines along.
 *
 * Lines that don't have the old indentation stay as they are.
 *
 * @param {string} text - The piece.
 * @param {string} from - Indentation of its first line in the original.
 * @param {string} to - The new indentation.
 * @returns {string} The piece, with its first line indented as well.
 */
function realign(text: string, from: string, to: string): string {
  return text
    .split('\n')
    .map((line, i) => (i === 0 ? to + line : line.startsWith(from) ? to + line.slice(from.length) : line))
    .join('\n');
}
