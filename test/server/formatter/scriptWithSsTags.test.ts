/**
 * scriptWithSsTags.test.ts
 *
 * Full-file regression for the bug where a `<script>` block containing
 * SilverStripe `<% if … %>` tags was being formatted as uniformly-tabbed
 * JavaScript with `__SSBLK_N__` placeholder leakage like
 * `< ! --__SSBLK_2__-- >` surfacing in the output.
 *
 * The fixture at `test/fixtures/templates/script-with-ss-tags.ss` is a
 * synthetic but representative SilverStripe widget template.  It
 * exercises every trigger of the original failure mode:
 *
 *   • Outer `<% with %>` block.
 *   • `<script>` block that contains SilverStripe `<% if … %>` /
 *     `<% end_if %>` tags between JavaScript statements.
 *   • `<%-- … --%>` template comment inside the script.
 *   • Multi-line `var … = …,` continuation chain.
 *   • Nested `function () { if (…) { … } }` blocks.
 *   • Tab-indented input that js-beautify needs to re-indent.
 *   • `$SilverStripeVariable` expressions inside the SS tags.
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

import { format } from '../../../src/server/features/formatter';

const FIXTURE = path.join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  'test',
  'fixtures',
  'templates',
  'script-with-ss-tags.ss'
);

const FORMAT_OPTS = {
  indentSize: 4,
  useTabs: false,
  wrapAttributes: 'auto' as const,
  maxLineLength: 0,
  preserveNewlines: true,
  endWithNewline: true,
  controlBlocksOnOwnLine: true,
};

describe('format() — script-with-ss-tags fixture', function () {
  this.timeout(15_000);

  let input: string;
  let output: string;

  // Formatted once; every test looks at the same output.
  before(() => {
    input = fs.readFileSync(FIXTURE, 'utf-8');
    output = format(input, FORMAT_OPTS);
  });

  it('emits no SS placeholder sentinels of any shape', () => {
    assert.ok(
      !/__SS(?:BLK|CMT|VAR)_/.test(output),
      `placeholder leakage detected in output:\n${output}`
    );
  });

  it('emits no mangled `< ! --__SS…-- >` text', () => {
    assert.ok(
      !/<\s*!\s*--\s*__SS/.test(output),
      `mangled placeholder detected:\n${output}`
    );
  });

  it('preserves the SS block tags intact', () => {
    assert.ok(output.includes('<% with Widget %>'));
    assert.ok(output.includes('<% end_with %>'));
    assert.ok(output.includes('<% if $ShowAdvancedFields %>'));
    assert.ok(output.includes('<% end_if %>'));
  });

  it('preserves SS template comments intact', () => {
    assert.ok(
      output.includes(
        "<%-- Cache jQuery selectors at script init so we don't re-walk the DOM. --%>"
      ),
      `SS template comment missing from output:\n${output}`
    );
  });

  it('indents inner if/else bodies inside the script deeper than the if header', () => {
    const lines = output.split('\n');
    const ifLine = lines.find((l) => /if\s*\(\s*value\s*==\s*'Other'\s*\)/.test(l));
    const removeClassLine = lines.find((l) => /mode_other_holder\.removeClass/.test(l));
    assert.ok(ifLine, `expected "if (value == 'Other')" line; output:\n${output}`);
    assert.ok(removeClassLine, `expected "mode_other_holder.removeClass" line; output:\n${output}`);
    const ifIndent = (ifLine!.match(/^ */) ?? [''])[0].length;
    const removeIndent = (removeClassLine!.match(/^ */) ?? [''])[0].length;
    assert.ok(
      removeIndent > ifIndent,
      `expected body of if-block to be indented deeper than its header (header=${ifIndent}, body=${removeIndent}). output:\n${output}`
    );
  });

  it('does not collapse the `var form = …` continuation chain onto a single column', () => {
    const lines = output.split('\n');
    const formDeclIdx = lines.findIndex((l) => /var form = \$\('#widget-form'/.test(l));
    assert.ok(formDeclIdx >= 0, '"var form" declaration missing');
    // The next non-empty line is a continuation expression; it should
    // be indented deeper than the `var` keyword (js-beautify continuation
    // indent), not at column 0 or matching the `var`.
    let nextIdx = formDeclIdx + 1;
    while (nextIdx < lines.length && lines[nextIdx].trim() === '') {
      nextIdx += 1;
    }
    const formIndent = (lines[formDeclIdx].match(/^ */) ?? [''])[0].length;
    const contIndent = (lines[nextIdx].match(/^ */) ?? [''])[0].length;
    assert.ok(
      contIndent > formIndent,
      `expected continuation line indented past "var" (var=${formIndent}, cont=${contIndent})`
    );
  });

  // ─── Issue 1: blank lines preserved inside <script> ─────────────────────
  it('preserves at least one blank line between JS sections inside <script>', () => {
    // The fixture has `notes_field_holder = notes_field.closest('div.field');`
    // followed by a blank line and then `<% if $ShowAdvancedFields %>`.  The
    // blank line must survive formatting.
    const lines = output.split('\n');
    const notesIdx = lines.findIndex((l) => /notes_field_holder = notes_field\.closest/.test(l));
    assert.ok(notesIdx >= 0, '"notes_field_holder" declaration missing from output');
    const nextNonEmpty = lines.findIndex((l, idx) => idx > notesIdx && l.trim() !== '');
    assert.ok(
      nextNonEmpty > notesIdx + 1,
      `expected at least one blank line after "notes_field_holder" declaration; ` +
        `next non-empty line was immediately after.  output:\n${output}`
    );
  });

  it('preserves blank lines between separate `mode_select` and `colour_select` blocks', () => {
    const lines = output.split('\n');
    const triggerIdx = lines.findIndex((l) => /mode_select\.trigger\('change'\)/.test(l));
    assert.ok(triggerIdx >= 0, '"mode_select.trigger(\'change\')" missing');
    // Look for at least one blank line between the trigger call and the next
    // significant statement (`colour_select.off` or the `<% if %>` block).
    let blankCount = 0;
    for (let i = triggerIdx + 1; i < lines.length; i += 1) {
      if (lines[i].trim() === '') {
        blankCount += 1;
        continue;
      }
      break;
    }
    assert.ok(
      blankCount >= 1,
      `expected at least one blank line after "mode_select.trigger('change')"; ` +
        `got ${blankCount}.  output:\n${output}`
    );
  });

  // ─── Issue 3: <style> blocks with SS tags ───────────────────────────────
  it('does NOT glue the next CSS selector onto a `<% if %>` line (Issue 3)', () => {
    // The bug: `<% if $X %>` and `.p {` would end up on the same line as
    // `<% if $X %>.p {`.  Assert no such gluing happens.
    const lines = output.split('\n');
    for (const line of lines) {
      // Reject any line that contains an SS opener followed by a CSS selector
      // on the same line.  Whitespace before `<%` is fine; what we forbid is
      // any non-whitespace after `%>` on the same line ending with `{`.
      const glued = /<%\s*if\s[^%]*%>[^\n]*\{/.exec(line);
      if (glued) {
        assert.fail(
          `glued SS opener + CSS selector detected on line: ${JSON.stringify(line)}` +
            `\nfull output:\n${output}`
        );
      }
    }
  });

  it('preserves the CSS selector `.advanced {` on its own line inside <style>', () => {
    const lines = output.split('\n');
    const advLine = lines.find((l) => /^\s*\.advanced\s*\{\s*$/.test(l));
    assert.ok(
      advLine,
      `expected ".advanced {" alone on a line; output:\n${output}`
    );
  });

  it('preserves the SS tags inside <style>', () => {
    assert.ok(output.includes('<% if $ShowAdvancedFields %>'));
    assert.ok(output.includes('<% end_if %>'));
    // The .basic rule below the SS block is also preserved.
    assert.ok(/\.basic\s*\{/.test(output));
  });

  it('is idempotent (format(format(x)) === format(x))', () => {
    const once = format(input, FORMAT_OPTS);
    const twice = format(once, FORMAT_OPTS);
    assert.strictEqual(twice, once);
  });
});
