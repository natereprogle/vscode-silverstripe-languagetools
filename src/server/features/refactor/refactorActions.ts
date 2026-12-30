/**
 * refactorActions.ts — the lightbulb entries and edits that create includes.
 */

import * as fs from 'fs';
import {
  CodeAction,
  CodeActionKind,
  type CodeActionParams,
  type Diagnostic,
  type WorkspaceEdit,
} from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import * as path from 'path';
import { URI } from 'vscode-uri';

import {
  EXTRACT_INCLUDE_COMMAND,
  OPEN_INCLUDE_COMMAND,
  type ExtractIncludeParams,
  type ExtractIncludeResult,
  type ExtractOptionsResult,
} from '../../../shared/protocol';
import type { ExtractIncludeSettings } from '../../settings';
import { scanTags } from '../../util/ssTags';
import type { Project } from '../indexer/project';
import { includedAs } from '../silverstripe/references';
import { extractableRange, extractInclude } from './extractInclude';
import {
  configuredDirectories,
  existingDirectories,
  fileHeader,
  filesForInclude,
  formatName,
  IncludeError,
  includeNameOf,
} from './includeFile';

type Indexes = Pick<Project, 'folders' | 'model' | 'templates'>;

/** The client asks for a name and a folder, then sends `ExtractIncludeRequest`. */
export function getExtractAction(
  document: TextDocument,
  { range }: CodeActionParams,
  settings: ExtractIncludeSettings
): CodeAction[] {
  const isPossible =
    settings.enabled &&
    extractableRange(document.getText(), document.offsetAt(range.start), document.offsetAt(range.end));
  return isPossible
    ? [
        {
          title: 'Extract to include...',
          kind: CodeActionKind.RefactorExtract,
          command: { title: 'Extract to include', command: EXTRACT_INCLUDE_COMMAND, arguments: [document.uri, range] },
        },
      ]
    : [];
}

export function getExtractOptions(
  filePath: string,
  { folders, templates }: Indexes,
  settings: ExtractIncludeSettings
): ExtractOptionsResult {
  const configured = configuredDirectories(filePath, settings, folders);
  const { askForDirectory } = settings;
  const offered =
    askForDirectory === 'always'
      ? [...new Set([...configured, ...existingDirectories(templates)])]
      : askForDirectory === 'never'
        ? configured.slice(0, 1)
        : configured;
  return {
    directories: offered.map((d) => ({ path: d, label: relativeTo(folders, d) })),
    ask: askForDirectory === 'always' || offered.length > 1,
  };
}

export function runExtractInclude(
  document: TextDocument,
  filePath: string,
  { range, name, directory }: Omit<ExtractIncludeParams, 'textDocument'>,
  { model, folders, templates }: Indexes,
  settings: ExtractIncludeSettings
): ExtractIncludeResult {
  try {
    const source = document.getText();
    const selection = extractableRange(source, document.offsetAt(range.start), document.offsetAt(range.end));
    if (!selection) {
      throw new IncludeError('Select whole tags and blocks: every <% if %> or <% loop %> with its closing tag.');
    }
    const newPath = path.join(directory, `${formatName(name, settings)}.ss`);
    const includeName = includeNameOf(newPath, settings.nameSeparator);
    if (fs.existsSync(newPath)) {
      throw new IncludeError(`${relativeTo(folders, newPath)} already exists.`);
    }
    const { start, end, replacement, content } = extractInclude(
      source,
      filePath,
      selection,
      includeName,
      model,
      settings,
      argumentsGivenTo(filePath, templates)
    );
    const uri = URI.file(newPath).toString();
    return {
      uri,
      openAfter: settings.openAfter,
      edit: {
        documentChanges: [
          ...createFile(uri, content),
          {
            textDocument: { uri: document.uri, version: document.version },
            edits: [
              { range: { start: document.positionAt(start), end: document.positionAt(end) }, newText: replacement },
            ],
          },
        ],
      },
    };
  } catch (error) {
    if (error instanceof IncludeError) {
      return { error: error.message };
    }
    throw error;
  }
}

/** Quick fixes for SS_W002: one for each configured `templates` folder. */
export function getCreateIncludeActions(
  document: TextDocument,
  filePath: string,
  diagnostic: Diagnostic,
  { folders }: Indexes,
  settings: ExtractIncludeSettings
): CodeAction[] {
  const name = document.getText(diagnostic.range);
  const offset = document.offsetAt(diagnostic.range.start);
  const tag = scanTags(document.getText()).find((t) => t.start < offset && t.end > offset);
  const args = [...(tag?.args ?? '').matchAll(/(\w+)\s*=/g)].map((m) => ({ name: m[1], type: '' }));
  const eol = document.getText().includes('\r\n') ? '\r\n' : '\n';

  const files = filesForInclude(name, configuredDirectories(filePath, settings, folders)).filter((f) => !fs.existsSync(f));
  return files.map((file, i) => {
    const uri = URI.file(file).toString();
    return {
      title: `Create ${relativeTo(folders, file)}`,
      kind: CodeActionKind.QuickFix,
      diagnostics: [diagnostic],
      isPreferred: i === 0,
      edit: { documentChanges: createFile(uri, fileHeader(args, settings, eol)) },
      command: { title: 'Open the include', command: OPEN_INCLUDE_COMMAND, arguments: [uri, settings.openAfter] },
    };
  });
}

function argumentsGivenTo(filePath: string, templates: Project['templates']): Set<string> {
  const name = includedAs(filePath);
  const sites = name === null ? [] : templates.includeSites(name);
  return new Set(
    sites.flatMap(({ template: { text }, offset }) => {
      const tag = scanTags(text).find((t) => t.start === offset);
      return [...(tag?.args ?? '').matchAll(/(\w+)\s*=/g)].map((m) => m[1]);
    })
  );
}

function createFile(uri: string, content: string): NonNullable<WorkspaceEdit['documentChanges']> {
  const start = { line: 0, character: 0 };
  return [
    { kind: 'create', uri, options: { overwrite: false } },
    ...(content
      ? [{ textDocument: { uri, version: null }, edits: [{ range: { start, end: start }, newText: content }] }]
      : []),
  ];
}

function relativeTo(folders: readonly string[], target: string): string {
  const folder = folders.find((f) => target.startsWith(f + path.sep));
  return folder ? path.relative(folder, target).split(path.sep).join('/') : target;
}
