/**
 * changelog.ts
 *
 * Reads CHANGELOG.md for the "What's New" page, which has no text of its own.
 *
 * To illustrate a change on that page, give its bullet under "Added" a bold name
 * and either a picture from `docs/images/` or a code block:
 *
 *     - **Surround with.**  Wraps the selected markup in a block.
 *
 *       ![A paragraph is wrapped in an if block](docs/images/surround-with.gif)
 *
 * List each picture in `.vscodeignore` as well, or it will not be in the package.
 */

/** The changelog's headings, and the CSS class that labels what is below them. */
const KINDS: Record<string, string> = {
  added: 'new',
  changed: 'changed',
  fixed: 'fixed',
  removed: 'removed',
};

/** Packaging turns the path into a full URL, so only its end is certain. */
const PICTURE = /\n*^ *!\[([^\]]*)\]\([^)\s]*docs\/images\/([\w.-]+)[^)]*\)/m;
const CODE_BLOCK = /\n*^ {2}```[\s\S]*?^ {2}```/m;

export interface Release {
  version: string;
  date: string;
  markdown: string;
}

export interface Highlight {
  title: string;
  /** Markdown, including the code block if there is one. */
  text: string;
  image?: { file: string; alt: string };
  /** The code block as written in the changelog. */
  code?: string;
}

export function readReleases(changelog: string): Release[] {
  return changelog
    .split(/^(?=## \[)/m)
    .flatMap((markdown) => {
      const heading = /^## \[([^\]]+)\](?:[ \t]*-[ \t]*(.*))?/.exec(markdown);
      return heading
        ? { version: heading[1], date: heading[2]?.trim() ?? '', markdown: markdown.slice(heading[0].length).trim() }
        : [];
    });
}

/**
 * A version's changes, split by heading so that each part can be labelled.  The
 * highlights stand in for the full list when a version has them.
 */
export function labelChanges(markdown: string): { kind: string; markdown: string }[] {
  const highlights = /^### Highlights\n([\s\S]*?)(?=^### |(?![\s\S]))/m.exec(markdown);
  let above: { depth: number; kind: string }[] = [];
  return (highlights?.[1] ?? markdown).split(/^(?=#{3,} )/m).flatMap((part) => {
    const heading = /^(#+) +(.*)\n?/.exec(part);
    if (!heading) {
      return part.trim() ? [{ kind: '', markdown: part.trim() }] : [];
    }
    const depth = heading[1].length;
    above = above.filter((h) => h.depth < depth);
    const own = KINDS[heading[2].trim().toLowerCase()];
    const kind = own ?? above[above.length - 1]?.kind ?? '';
    above.push({ depth, kind });
    // The label says the same as the heading would.
    const body = (own ? part.slice(heading[0].length) : part).trim();
    return body ? [{ kind, markdown: body }] : [];
  });
}

/** Whether something was added after `seen`, up to and including `current`. */
export function hasNews(seen: string | undefined, current: string, releases: Release[]): boolean {
  return (
    !seen ||
    releases.some(
      ({ version, markdown }) =>
        compareVersions(version, seen) > 0 &&
        compareVersions(version, current) <= 0 &&
        labelChanges(markdown).some(({ kind }) => kind === 'new')
    )
  );
}

/**
 * The illustrated additions of `current` and of the earlier patches of the same
 * minor version, for people who skipped one.  Newest first.
 */
export function readHighlights(releases: Release[], current: string): Highlight[] {
  const minor = current.split('.', 2).join('.');
  return releases
    .filter(({ version }) => version.startsWith(`${minor}.`) && compareVersions(version, current) <= 0)
    .flatMap(({ markdown }) => labelChanges(markdown))
    .filter(({ kind }) => kind === 'new')
    .flatMap(({ markdown }) => markdown.split(/^(?=- )/m))
    .flatMap((bullet) => {
      const name = /^- \*\*([\s\S]+?)\*\*[ \t]*/.exec(bullet);
      const picture = PICTURE.exec(bullet);
      const code = CODE_BLOCK.exec(bullet)?.[0];
      if (!name || !(picture || code)) {
        return [];
      }
      return {
        title: name[1].replace(/\s+/g, ' ').replace(/\.$/, ''),
        text: bullet.slice(name[0].length).replace(PICTURE, '').replace(/^ {2}/gm, '').trim(),
        image: picture ? { alt: picture[1], file: picture[2] } : undefined,
        code,
      };
    });
}

/** `markdown` without its pictures, and without the code shown in `highlights`. */
export function withoutIllustrations(markdown: string, highlights: Highlight[]): string {
  return highlights
    .reduce((text, { code }) => (code ? text.replace(code, () => '') : text), markdown)
    .replace(new RegExp(PICTURE, 'gm'), '');
}

/** Not a number, so never newer or older, for a heading such as "Unreleased". */
function compareVersions(a: string, b: string): number {
  const [left, right] = [a, b].map((v) => v.split('.').map(Number));
  const at = left.findIndex((n, i) => n !== right[i]);
  return at === -1 ? 0 : left[at] - right[at];
}
