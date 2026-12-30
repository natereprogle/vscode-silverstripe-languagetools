/**
 * completion.ts
 *
 * SilverStripe completions: variables after `$` and `.`, template names after
 * `<% include`, and keywords after `<%`.  Returns null when the cursor is
 * somewhere the embedded HTML / CSS / JS service should answer instead.
 */

import {
  CompletionItemKind,
  InsertTextFormat,
  type CompletionItem,
  type CompletionList,
  type Position,
  type Range,
} from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';

import { getLanguageModeAtOffset } from '../../util/embeddedRegions';
import { matchBlocks } from '../../util/ssTags';
import type { MemberKind } from '../indexer/phpParser';
import type { Project } from '../indexer/project';
import {
  GLOBAL_VARIABLES,
  LIST_ITEM_METHODS,
  LOOP_VARIABLES,
  SCOPE_VARIABLES,
  type BuiltinVariable,
} from '../template/builtins';
import { parseVarAnnotations } from '../template/annotations';
import { lookupAt, variablesUsed } from '../template/lookup';
import { needsArguments, shortName, templateName, typeLabel } from '../template/memberNames';
import { SILVERSTRIPE_TAG_DEFINITIONS } from './keywords';

const KIND_ICONS: Record<MemberKind, CompletionItemKind> = {
  db: CompletionItemKind.Field,
  relation: CompletionItemKind.Reference,
  property: CompletionItemKind.Property,
  casting: CompletionItemKind.Property,
  method: CompletionItemKind.Method,
};

export function provideSilverStripeCompletions(
  document: TextDocument,
  position: Position,
  filePath: string,
  project: Pick<Project, 'model' | 'templates' | 'translations'>,
  locale = 'en'
): CompletionList | null {
  const source = document.getText();
  const offset = document.offsetAt(position);

  const variables = completeVariable(document, source, offset, filePath, project);
  if (variables) {
    return { isIncomplete: false, items: variables };
  }

  if (getLanguageModeAtOffset(source, offset) !== 'silverstripe') {
    return null;
  }
  const inTag = source.slice(source.lastIndexOf('<%', offset - 1), offset);

  const include = /^<%\s*include\s+([\w\\/]*)$/.exec(inTag);
  if (include) {
    const range = rangeOf(document, offset - include[1].length, offset);
    const names = new Set(
      [...project.templates.all()].filter((t) => t.type !== 'Layout').map((t) => t.name)
    );
    return {
      isIncomplete: false,
      items: [...names].map((name) => ({
        label: name,
        kind: CompletionItemKind.File,
        textEdit: { range, newText: name },
      })),
    };
  }

  const argument = /^<%\s*include\s+([\w\\/]+)\s(?:[\s\S]*[\s,])?(\w*)$/.exec(inTag);
  if (argument) {
    return {
      isIncomplete: false,
      items: completeIncludeArgument(document, source, offset, argument[1], argument[2], project),
    };
  }

  const translation = /^<%t\s+([\w.\\]*)$/.exec(inTag);
  if (translation) {
    const range = rangeOf(document, offset - translation[1].length, offset);
    return {
      isIncomplete: false,
      items: project.translations.keys().map((key) => ({
        label: key,
        kind: CompletionItemKind.Text,
        detail: project.translations.find(key, locale)[0]?.text,
        textEdit: { range, newText: key },
      })),
    };
  }

  const keyword = /^<%(\s*)(\w*)$/.exec(inTag);
  return keyword
    ? { isIncomplete: false, items: completeKeyword(document, source, offset, keyword[2], keyword[1] === '') }
    : null;
}

/** Offer the variables the included template reads that are not passed yet. */
function completeIncludeArgument(
  document: TextDocument,
  source: string,
  offset: number,
  include: string,
  typed: string,
  { templates }: Pick<Project, 'templates'>
): CompletionItem[] {
  const tagStart = source.lastIndexOf('<%', offset - 1);
  const tagEnd = source.indexOf('%>', offset);
  const tag = source.slice(tagStart, tagEnd === -1 ? offset : tagEnd);
  const passed = new Set([...tag.matchAll(/(\w+)\s*=/g)].map((m) => m[1]));
  const range = rangeOf(document, offset - typed.length, offset);
  const [template] = templates.findIncludes(include);
  if (!template) {
    return [];
  }
  const declared = new Map(
    parseVarAnnotations(template.text, template.filePath).map((v) => [v.name, v])
  );
  return [...new Set([...declared.keys(), ...variablesUsed(template.text)])]
    .filter((name) => !passed.has(name))
    .map((name) => ({
      label: name,
      kind: CompletionItemKind.Property,
      detail: declared.get(name)?.type || `Used by ${template.name}`,
      documentation: declared.get(name)?.doc || undefined,
      insertTextFormat: InsertTextFormat.Snippet,
      textEdit: { range, newText: `${name}=\${1:\\$${name}}` },
    }));
}

/* ── variables ───────────────────────────────────────────────────────────── */

function completeVariable(
  document: TextDocument,
  source: string,
  offset: number,
  filePath: string,
  { model }: Pick<Project, 'model'>
): CompletionItem[] | null {
  const lookup = lookupAt(source, offset);
  if (!lookup || source[lookup.start - 1] !== '$') {
    return null;
  }
  const index = lookup.segments.findIndex((s) => offset >= s.start && offset <= s.end);
  const segment = lookup.segments[index];
  const mode = getLanguageModeAtOffset(source, offset);
  if (index === 0 && segment.name === '' && (mode === 'javascript' || mode === 'css')) {
    return null; // A lone `$` in a script is far more likely to be jQuery.
  }

  const range = rangeOf(document, segment.start, segment.end);
  const items = new Map<string, CompletionItem>();
  const addBuiltins = (
    variables: readonly (BuiltinVariable & { documentation?: string })[],
    order: number
  ): void => {
    for (const { name, detail, documentation } of variables) {
      if (!items.has(name)) {
        items.set(name, {
          label: name,
          kind: CompletionItemKind.Variable,
          detail,
          documentation,
          sortText: `${order}${name}`,
          textEdit: { range, newText: name },
        });
      }
    }
  };

  const scopes = model.scopesAt(filePath, source, offset);
  const before = lookup.segments.slice(0, index);
  const onlyNavigation = before.every((s) => s.name === 'Up' || s.name === 'Top');
  const target = model.resolve(scopes, before);
  if (!target) {
    return [];
  }

  const current = scopes[scopes.length - 1];
  addBuiltins(
    [...(target.scope?.args ?? [])].map(([name, { annotation, data, type }]) => ({
      name,
      detail: annotation
        ? annotation.type || 'Declared in a comment'
        : data
          ? [data.type?.label ?? typeLabel(type), data.source].filter(Boolean).join(' - ')
          : 'Passed to this include',
      documentation: annotation?.doc || undefined,
    })),
    0
  );
  if (target.type.list) {
    addBuiltins([...LIST_ITEM_METHODS].map((name) => ({ name, detail: `${name} item in the list` })), 0);
  }
  const owners = new Map<string, number>();
  for (const member of model.membersOf(target.type)) {
    const name = templateName(member);
    if (name && !items.has(name)) {
      if (!owners.has(member.owner)) {
        owners.set(member.owner, owners.size);
      }
      items.set(name, {
        label: name,
        kind: KIND_ICONS[member.kind],
        detail: [member.detail, shortName(member.owner)].filter(Boolean).join(' - '),
        documentation: member.doc,
        // The class's own members first, then each ancestor's in turn.
        sortText: `1${String(owners.get(member.owner)).padStart(3, '0')}${member.kind === 'method' ? 1 : 0}${name}`,
        insertTextFormat: InsertTextFormat.Snippet,
        ...(needsArguments(member) && source[segment.end] !== '('
          ? {
              textEdit: { range, newText: `${name}($1)` },
              command: { title: 'Show parameters', command: 'editor.action.triggerParameterHints' },
            }
          : { textEdit: { range, newText: name } }),
      });
    }
  }
  if (onlyNavigation) {
    addBuiltins(SCOPE_VARIABLES, 2);
    if (index === 0 && current.isLoop) {
      addBuiltins(LOOP_VARIABLES, 0);
    }
    addBuiltins(GLOBAL_VARIABLES, 3);
  }
  return [...items.values()];
}

/* ── keywords ────────────────────────────────────────────────────────────── */

function completeKeyword(
  document: TextDocument,
  source: string,
  offset: number,
  typed: string,
  needsSpace: boolean
): CompletionItem[] {
  // Snippets end with their own `%>`, so replace one that is already there.
  const existingClose = /^\s*%>/.exec(source.slice(offset).split('\n', 1)[0])?.[0].length ?? 0;
  const range = rangeOf(document, offset - typed.length, offset + existingClose);
  const tagStart = source.lastIndexOf('<%', offset - 1);
  const innermost = matchBlocks(source.slice(0, tagStart)).unclosed.pop()?.keyword;

  return SILVERSTRIPE_TAG_DEFINITIONS.map((def) => {
    const closesCurrent = innermost !== undefined && def.keyword === `end_${innermost}`;
    // `<% t %>` is not a translation, so its space has to go.
    const typedSpace = source.slice(tagStart + 2, offset - typed.length);
    const edit = def.noSpace
      ? { range: { ...range, start: document.positionAt(tagStart + 2) }, newText: def.snippet }
      : { range, newText: (needsSpace ? ' ' : '') + def.snippet };
    return {
      label: def.keyword,
      kind: CompletionItemKind.Snippet,
      detail: def.detail,
      documentation: { kind: 'markdown', value: def.documentation },
      insertTextFormat: InsertTextFormat.Snippet,
      textEdit: edit,
      sortText: closesCurrent ? '00' : def.sortText,
      filterText: (def.noSpace ? typedSpace : '') + def.keyword.replace(/\s+/g, '_'),
      preselect: closesCurrent || (innermost === undefined && def.keyword === 'if'),
    };
  });
}

function rangeOf(document: TextDocument, start: number, end: number): Range {
  return { start: document.positionAt(start), end: document.positionAt(end) };
}
