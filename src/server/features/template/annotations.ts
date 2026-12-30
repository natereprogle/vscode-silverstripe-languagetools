/**
 * annotations.ts
 *
 * What a template says about itself in its comments, for anything that cannot
 * be worked out from the code:
 *
 *     <%--
 *       @used-by app/src/Card.php, app/src/Banner.php
 *       @var string $Heading  Shown above the image
 *       @var DataList<App\Model\Person> $Staff
 *     --%>
 *
 * `@used-by` links the template to the PHP that renders it.  `@var` declares a
 * variable.  Each goes on its own line, in any template comment.
 */

import * as fs from 'fs';
import * as path from 'path';

/** One `@var` line, and where it is. */
export interface VarAnnotation {
  /** The variable, without its `$`. */
  name: string;
  /** As written; empty when only the name is given. */
  type: string;
  /** The text after the name; empty when there is none. */
  doc: string;
  filePath: string;
  /** Position of the name, counted from 0. */
  line: number;
  character: number;
}

/** A complete template comment.  Group 1 is its text. */
const COMMENT_RE = /<%--([\s\S]*?)--%>/g;
/** The original spelling, which only counts at the very start of the file. */
const LEGACY_USED_BY_RE = /^<%--\s*used-by\s*:\s*([^\n]+?)\s*--%>/;
/**
 * An `@used-by` line, which may start with `*` as in a docblock.  Group 1 is the
 * comma-separated list of paths.
 */
const USED_BY_RE = /^[ \t*]*@used-by(?:[ \t]*:[ \t]*|[ \t]+)([^\n]+)/gm;
/** A `@var Type $Name description` line.  Groups: type, name, description. */
const VAR_RE = /^[ \t*]*@var[ \t]+([^$\n]*)\$(\w+)([^\n]*)/gm;

/**
 * Reads the PHP files that a template says it is used by.
 *
 * @param {string} source - Text of the template.
 * @returns {string[]} The paths as written, relative or not.  Empty when there are none.
 */
export function parseUsedBy(source: string): string[] {
  // Start with the original spelling, `<%-- used-by: a.php --%>` on line 1.
  const lists = [LEGACY_USED_BY_RE.exec(source)?.[1] ?? ''];
  // Then add every `@used-by` line in any comment.
  for (const comment of source.matchAll(COMMENT_RE)) {
    lists.push(...[...comment[1].matchAll(USED_BY_RE)].map((m) => m[1]));
  }
  // One line may name several files, separated by commas.
  return lists
    .flatMap((list) => list.split(','))
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Resolve relative to the template first, then to each workspace folder.
 *
 * Paths that do not exist are left out.
 *
 * @param {readonly string[]} paths - Paths as written in `@used-by`.
 * @param {string} templatePath - Absolute path of the template they are in.
 * @param {readonly string[]} folders - Absolute paths of the workspace folders.
 * @returns {string[]} Absolute paths of the files that exist.
 */
export function resolveUsedByPaths(
  paths: readonly string[],
  templatePath: string,
  folders: readonly string[]
): string[] {
  return paths.flatMap((p) => {
    // Every place the path could mean, in order of preference.
    const candidates = [path.dirname(templatePath), ...folders].map((dir) => path.resolve(dir, p));
    // `[]` disappears in the `flatMap`, so a missing file adds nothing.
    return candidates.find((c) => fs.existsSync(c)) ?? [];
  });
}

/**
 * Reads every `@var` declaration in a template's comments.
 *
 * @param {string} source - Text of the template.
 * @param {string} filePath - Absolute path of the template, stored with each result.
 * @returns {VarAnnotation[]} The declarations, in the order they appear.
 */
export function parseVarAnnotations(source: string, filePath: string): VarAnnotation[] {
  const out: VarAnnotation[] = [];
  for (const comment of source.matchAll(COMMENT_RE)) {
    // `VAR_RE` runs on the text inside the comment, so its offsets start here.
    const bodyStart = comment.index + '<%--'.length;
    for (const m of comment[1].matchAll(VAR_RE)) {
      // Offset of the name: from the end of the match, step back over the description and
      // then the name itself.
      const offset = bodyStart + m.index + m[0].length - m[3].length - m[2].length;
      out.push({
        name: m[2],
        type: m[1].trim(),
        doc: m[3].trim(),
        filePath,
        // Turn the offset into a line and a character on it.
        line: source.slice(0, offset).split('\n').length - 1,
        character: offset - (source.lastIndexOf('\n', offset) + 1),
      });
    }
  }
  return out;
}
