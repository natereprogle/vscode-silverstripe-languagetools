/**
 * highlights.ts
 *
 * The illustrated part of the "What's New" page.  Rewrite it for each major or
 * minor version.  If it is for another version, the page shows only the
 * changelog, so old highlights are never presented as new.
 *
 * Images come from `docs/images/`.  List each one in `.vscodeignore` as well, or
 * it will not be in the package.
 */

export interface Highlight {
  title: string;
  /** Plain text; `code` is the only formatting. */
  text: string;
  image: string;
  alt: string;
}

export const HIGHLIGHTS: { version: string; items: Highlight[] } = {
  version: '3.1',
  items: [
    {
      title: 'Turn markup into an include',
      text: 'Select some markup and choose `Extract to include`. Anything the include could not reach by itself, such as `$Up.Title`, is passed for you. You decide where files go and how they are named.',
      image: 'extract-include.gif',
      alt: 'Part of a loop moves to a new file, and an include tag takes its place',
    },
    {
      title: 'Catch typos SilverStripe hides',
      text: 'A misspelled variable prints nothing, so it is easy to miss. Now it is pointed out, with a fix when there is a close match.',
      image: 'quick-fix.gif',
      alt: '$Titel is reported as unknown, and a quick fix changes it to $Title',
    },
    {
      title: 'See what you are looping over',
      text: 'Types appear inside `<% loop %>`, `<% with %>` and `<% if %>`. Cmd or Ctrl+click one to open its class.',
      image: 'inline-types.png',
      alt: 'A template with the type shown after each loop, with and if',
    },
    {
      title: 'Jump between PHP and templates',
      text: 'PHP classes and fields show which templates use them, and templates show what renders them. `Find All References` works in both.',
      image: 'php-links.png',
      alt: 'A PHP class with "Used in 2 templates" above its fields',
    },
    {
      title: 'One shortcut, there and back',
      text: 'Press `Alt+O` (`Ctrl+Option+O` on a Mac) to go from a template to the PHP that renders it. Press it again to go back to where you were.',
      image: 'go-to-template.gif',
      alt: 'A template switches to the renderWith() call that names it, and back again',
    },
    {
      title: 'Wrap markup in a block',
      text: 'Select some markup and choose `Surround with <% if %>`, `loop`, `with` or `cached` from the lightbulb. Then just type the condition.',
      image: 'surround-with.gif',
      alt: 'A paragraph is wrapped in an if block, and $Summary is typed as its condition',
    },
    {
      title: 'Get the whole picture',
      text: '`SilverStripe Templates` in the Explorer maps every class to its templates and includes, and lists the ones that nothing seems to use.',
      image: 'template-map.png',
      alt: 'The template map, with classes, includes and a template that may be unused',
    },
  ],
};
