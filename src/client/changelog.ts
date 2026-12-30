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

/**
 * Packaging turns the path into a full URL, so only its end is certain.
 *
 * Groups: the alternative text, and the file name below `docs/images/`.
 */
const PICTURE = /\n*^ *!\[([^\]]*)\]\([^)\s]*docs\/images\/([\w.-]+)[^)]*\)/m;
/** A fenced code block, indented by two spaces because it belongs to a bullet. */
const CODE_BLOCK = /\n*^ {2}```[\s\S]*?^ {2}```/m;

/** One version in the changelog. */
export interface Release {
  version: string;
  /** As written after the version, or empty. */
  date: string;
  /** Everything below the version's heading. */
  markdown: string;
}

/** An addition with an illustration, as shown on the page. */
export interface Highlight {
  title: string;
  /** Markdown, including the code block if there is one. */
  text: string;
  image?: { file: string; alt: string };
  /** The code block as written in the changelog. */
  code?: string;
}

/**
 * Splits the changelog into its versions.
 *
 * @param {string} changelog - The contents of CHANGELOG.md.
 * @returns {Release[]} The versions in the order they are written. Text before the first
 *   is left out.
 */
export function readReleases(changelog: string): Release[] {
  return changelog
    // The lookahead keeps each `## [1.2.3]` heading with the text below it.
    .split(/^(?=## \[)/m)
    .flatMap((markdown) => {
      // Groups: the version between brackets, and the date after a dash if there is one.
      const heading = /^## \[([^\]]+)\](?:[ \t]*-[ \t]*(.*))?/.exec(markdown);
      return heading
        ? { version: heading[1], date: heading[2]?.trim() ?? '', markdown: markdown.slice(heading[0].length).trim() }
        : [];
    });
}

/**
 * A version's changes, split by heading so that each part can be labelled.  The
 * highlights stand in for the full list when a version has them.
 *
 * @param {string} markdown - The changes of one version, without its heading.
 * @returns {{ kind: string; markdown: string }[]} The parts in order. `kind` is a CSS
 *   class from `KINDS`, or empty for no label.
 */
export function labelChanges(markdown: string): { kind: string; markdown: string }[] {
  // Everything below `### Highlights`, up to the next `###` heading or the end.
  const highlights = /^### Highlights\n([\s\S]*?)(?=^### |(?![\s\S]))/m.exec(markdown);
  // The headings that the current part is below, outermost first, with their labels.
  let above: { depth: number; kind: string }[] = [];
  return (highlights?.[1] ?? markdown).split(/^(?=#{3,} )/m).flatMap((part) => {
    // Groups: the `#` signs, whose number is the depth, and the title.
    const heading = /^(#+) +(.*)\n?/.exec(part);
    if (!heading) {
      return part.trim() ? [{ kind: '', markdown: part.trim() }] : [];
    }
    // A heading ends every earlier one that is as deep or deeper.
    const depth = heading[1].length;
    above = above.filter((h) => h.depth < depth);
    // A heading without a label of its own takes the one it is below.
    const own = KINDS[heading[2].trim().toLowerCase()];
    const kind = own ?? above[above.length - 1]?.kind ?? '';
    above.push({ depth, kind });
    // The label says the same as the heading would.
    const body = (own ? part.slice(heading[0].length) : part).trim();
    return body ? [{ kind, markdown: body }] : [];
  });
}

/**
 * Whether something was added after `seen`, up to and including `current`.
 *
 * @param {string | undefined} seen - The last version shown to the user, or undefined for
 *   a new user.
 * @param {string} current - The version that is running.
 * @param {Release[]} releases - The versions in the changelog.
 * @returns {boolean} True for a new user, or when a version in between has additions.
 */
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
 *
 * @param {Release[]} releases - The versions in the changelog, newest first.
 * @param {string} current - The version that is running.
 * @returns {Highlight[]} The additions with both a bold name and an illustration.
 */
export function readHighlights(releases: Release[], current: string): Highlight[] {
  // `3.1.2` belongs to `3.1`.
  const minor = current.split('.', 2).join('.');
  return releases
    // Keep the versions that count, then only what was added in them.
    .filter(({ version }) => version.startsWith(`${minor}.`) && compareVersions(version, current) <= 0)
    .flatMap(({ markdown }) => labelChanges(markdown))
    .filter(({ kind }) => kind === 'new')
    // One entry for each top-level bullet.
    .flatMap(({ markdown }) => markdown.split(/^(?=- )/m))
    .flatMap((bullet) => {
      // The bold text at the start of the bullet.
      const name = /^- \*\*([\s\S]+?)\*\*[ \t]*/.exec(bullet);
      const picture = PICTURE.exec(bullet);
      const code = CODE_BLOCK.exec(bullet)?.[0];
      if (!name || !(picture || code)) {
        return [];
      }
      // Joins a title broken over lines, and undoes the indentation of a bullet's text.
      return {
        title: name[1].replace(/\s+/g, ' ').replace(/\.$/, ''),
        text: bullet.slice(name[0].length).replace(PICTURE, '').replace(/^ {2}/gm, '').trim(),
        image: picture ? { alt: picture[1], file: picture[2] } : undefined,
        code,
      };
    });
}

/**
 * `markdown` without its pictures, and without the code shown in `highlights`.
 *
 * @param {string} markdown - The changes of one version.
 * @param {Highlight[]} highlights - The highlights, whose code blocks are removed.
 * @returns {string} The Markdown that is left.
 */
export function withoutIllustrations(markdown: string, highlights: Highlight[]): string {
  return highlights
    // A function as the replacement, so that `$` in the code has no special meaning.
    .reduce((text, { code }) => (code ? text.replace(code, () => '') : text), markdown)
    .replace(new RegExp(PICTURE, 'gm'), '');
}

/**
 * Not a number, so never newer or older, for a heading such as "Unreleased".
 *
 * @param {string} a - A version such as `3.1.0`.
 * @param {string} b - The version to compare it with.
 * @returns {number} Negative when `a` is older, positive when newer, 0 when equal, and
 *   NaN when either is not a number.
 */
function compareVersions(a: string, b: string): number {
  const [left, right] = [a, b].map((v) => v.split('.').map(Number));
  // The first part that differs decides.
  const at = left.findIndex((n, i) => n !== right[i]);
  return at === -1 ? 0 : left[at] - right[at];
}
