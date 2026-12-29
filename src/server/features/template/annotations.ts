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

export interface VarAnnotation {
  name: string;
  /** As written; empty when only the name is given. */
  type: string;
  doc: string;
  filePath: string;
  line: number;
  character: number;
}

const COMMENT_RE = /<%--([\s\S]*?)--%>/g;
/** The original spelling, which only counts at the very start of the file. */
const LEGACY_USED_BY_RE = /^<%--\s*used-by\s*:\s*([^\n]+?)\s*--%>/;
const USED_BY_RE = /^[ \t*]*@used-by(?:[ \t]*:[ \t]*|[ \t]+)([^\n]+)/gm;
const VAR_RE = /^[ \t*]*@var[ \t]+([^$\n]*)\$(\w+)([^\n]*)/gm;

export function parseUsedBy(source: string): string[] {
  const lists = [LEGACY_USED_BY_RE.exec(source)?.[1] ?? ''];
  for (const comment of source.matchAll(COMMENT_RE)) {
    lists.push(...[...comment[1].matchAll(USED_BY_RE)].map((m) => m[1]));
  }
  return lists
    .flatMap((list) => list.split(','))
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Resolve relative to the template first, then to each workspace folder. */
export function resolveUsedByPaths(
  paths: readonly string[],
  templatePath: string,
  folders: readonly string[]
): string[] {
  return paths.flatMap((p) => {
    const candidates = [path.dirname(templatePath), ...folders].map((dir) => path.resolve(dir, p));
    return candidates.find((c) => fs.existsSync(c)) ?? [];
  });
}

export function parseVarAnnotations(source: string, filePath: string): VarAnnotation[] {
  const out: VarAnnotation[] = [];
  for (const comment of source.matchAll(COMMENT_RE)) {
    const bodyStart = comment.index + '<%--'.length;
    for (const m of comment[1].matchAll(VAR_RE)) {
      const offset = bodyStart + m.index + m[0].length - m[3].length - m[2].length;
      out.push({
        name: m[2],
        type: m[1].trim(),
        doc: m[3].trim(),
        filePath,
        line: source.slice(0, offset).split('\n').length - 1,
        character: offset - (source.lastIndexOf('\n', offset) + 1),
      });
    }
  }
  return out;
}
