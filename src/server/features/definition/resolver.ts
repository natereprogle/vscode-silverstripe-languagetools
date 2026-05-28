/**
 * resolver.ts
 *
 * Pure definition-resolution logic.  Given a SilverStripe template document,
 * a position, and an open PHP index, return zero or more LSP locations that
 * the IDE should jump to.
 *
 * The resolver does not perform UI prompts — those belong to the handler in
 * `handlers/onDefinition.ts`.  It also does not touch the filesystem except
 * for parsing `used-by` paths that have already been resolved by the
 * ssClassResolver helpers.
 */

import * as fs from 'fs';
import * as path from 'path';

import { Location } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';

import {
  getMembersInHierarchy,
  findAllMemberMatches,
  parsePhpContent,
  type PhpIndex,
  type PhpMember,
} from '../indexer/phpIndexer';
import {
  parseUsedByDirective,
  resolveClassCandidates,
  resolveUsedByPaths,
} from '../indexer/ssClassResolver';

const SS_VARIABLE_RE =
  /\$(?:[A-Za-z_]\w*(?:\.(?:[A-Za-z_]\w*(?:\([^)]*\))?))*(?:\([^)]*\))?)/g;

const SS_BARE_BLOCK_VAR_RE =
  /<%-?\s*(?:if|loop|with|cached|else_if|uncached)\s+(?!\$)([A-Za-z_]\w*)/g;

const IDENTIFIER_RE = /[A-Za-z_]\w*/;

const INCLUDE_RE = /<%\s*include\s+([\w\\/]+)/g;

export interface ResolverInput {
  document: TextDocument;
  offset: number;
  index: PhpIndex;
  workspaceFolderPaths: string[];
  /** Workspace `templates/` directories — used for include resolution. */
  templateDirs: string[];
}

export type ResolverResult =
  | { kind: 'none' }
  | { kind: 'no-index' }
  | { kind: 'locations'; locations: Location[] };

export async function resolveDefinition(
  input: ResolverInput
): Promise<ResolverResult> {
  const { document, offset, index, workspaceFolderPaths } = input;
  const source = document.getText();
  const documentFsPath = uriFsPath(document.uri);

  // ── Special case: <% include TemplateName %>
  const includeName = getIncludeAtOffset(source, offset);
  if (includeName !== null) {
    const locations = resolveIncludeTemplate(includeName, input.templateDirs);
    return locations.length === 0
      ? { kind: 'none' }
      : { kind: 'locations', locations };
  }

  const variableInfo = getVariableAtOffset(source, offset);
  if (!variableInfo) {
    return { kind: 'none' };
  }

  // ── Special case: $Layout
  if (variableInfo.segmentName === 'Layout' && documentFsPath) {
    const locations = resolveLayoutVariable(documentFsPath);
    return locations.length === 0
      ? { kind: 'none' }
      : { kind: 'locations', locations };
  }

  const usedByPaths = parseUsedByDirective(source);

  // ── used-by directive scope
  if (usedByPaths.length > 0 && documentFsPath) {
    const resolvedPhpPaths = resolveUsedByPaths(
      usedByPaths,
      documentFsPath,
      workspaceFolderPaths
    );
    const locations = await findInFiles(
      resolvedPhpPaths,
      variableInfo.segmentName,
      index
    );
    return locations.length === 0
      ? { kind: 'none' }
      : { kind: 'locations', locations };
  }

  if (!documentFsPath) {
    return { kind: 'none' };
  }

  // ── Class hierarchy lookup
  const candidates = resolveClassCandidates(documentFsPath, workspaceFolderPaths);

  // Chained variable: walk type chain.
  if (variableInfo.segmentIndex > 0) {
    const chain = resolveChainedDefinition(
      variableInfo.segments,
      variableInfo.segmentIndex,
      variableInfo.segmentName,
      index,
      candidates
    );
    if (chain !== null) {
      return chain.length === 0
        ? { kind: 'none' }
        : { kind: 'locations', locations: chain };
    }
  }

  for (const fqcn of candidates) {
    const members = getMembersInHierarchy(index, fqcn);
    const match = findBestMember(members, variableInfo.segmentName);
    if (match) {
      return { kind: 'locations', locations: [memberToLocation(match)] };
    }
  }

  // ── Global fallback
  const allMatches = findAllMemberMatches(index, variableInfo.segmentName);
  if (allMatches.length > 0) {
    return { kind: 'locations', locations: allMatches.map(memberToLocation) };
  }

  return { kind: 'none' };
}

/* ── Variable extraction ─────────────────────────────────────────────────── */

export interface VariableInfo {
  fullExpression: string;
  segmentName: string;
  segmentIndex: number;
  segments: string[];
  startOffset: number;
  endOffset: number;
}

function getVariableAtOffset(source: string, offset: number): VariableInfo | null {
  SS_VARIABLE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SS_VARIABLE_RE.exec(source)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (offset < start || offset > end) {
      continue;
    }
    const seg = splitExpression(m[0], offset - start);
    if (!seg) {
      return null;
    }
    return {
      fullExpression: m[0],
      segmentName: seg.name,
      segmentIndex: seg.index,
      segments: seg.allSegments,
      startOffset: start,
      endOffset: end,
    };
  }

  SS_BARE_BLOCK_VAR_RE.lastIndex = 0;
  while ((m = SS_BARE_BLOCK_VAR_RE.exec(source)) !== null) {
    const nameStart = m.index + m[0].length - m[1].length;
    const nameEnd = nameStart + m[1].length;
    if (offset < nameStart || offset > nameEnd) {
      continue;
    }
    const name = m[1];
    return {
      fullExpression: name,
      segmentName: name,
      segmentIndex: 0,
      segments: [name],
      startOffset: nameStart,
      endOffset: nameEnd,
    };
  }
  return null;
}

export function splitExpression(
  expression: string,
  localOffset: number
): { name: string; index: number; allSegments: string[] } | null {
  const withoutDollar = expression.startsWith('$') ? expression.slice(1) : expression;
  const adjustedOffset = expression.startsWith('$') ? localOffset - 1 : localOffset;

  const rawSegments = withoutDollar.split('.');
  const allSegments: string[] = rawSegments.map((s) => {
    const m = IDENTIFIER_RE.exec(s);
    return m ? m[0] : s;
  });

  let pos = 0;
  for (let i = 0; i < rawSegments.length; i++) {
    const segment = rawSegments[i];
    const segEnd = pos + segment.length;
    if (adjustedOffset >= pos && adjustedOffset <= segEnd) {
      const ident = IDENTIFIER_RE.exec(segment);
      return ident ? { name: ident[0], index: i, allSegments } : null;
    }
    pos = segEnd + 1;
  }

  return null;
}

function getIncludeAtOffset(source: string, offset: number): string | null {
  INCLUDE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = INCLUDE_RE.exec(source)) !== null) {
    const nameStart = m.index + m[0].length - m[1].length;
    const nameEnd = nameStart + m[1].length;
    if (offset >= nameStart && offset <= nameEnd) {
      return m[1];
    }
  }
  return null;
}

function resolveIncludeTemplate(
  templateName: string,
  templateDirs: string[]
): Location[] {
  const normalised = templateName.replace(/\\/g, '/');
  const parts = normalised.split('/');
  const baseName = parts[parts.length - 1];
  const nsPrefix = parts.length > 1 ? parts.slice(0, -1).join('/') + '/' : '';

  const candidates = [
    `${nsPrefix}Includes/${baseName}.ss`,
    `${nsPrefix}${baseName}.ss`,
  ];

  const out: Location[] = [];
  for (const dir of templateDirs) {
    for (const candidate of candidates) {
      const abs = path.join(dir, candidate);
      try {
        if (fs.existsSync(abs)) {
          out.push({
            uri: URI.file(abs).toString(),
            range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
          });
        }
      } catch {
        // ignore
      }
    }
    if (out.length > 0) {
      break;
    }
  }
  return out;
}

/* ── Chained variable resolution ─────────────────────────────────────────── */

function resolveChainedDefinition(
  segments: string[],
  segmentIndex: number,
  segmentName: string,
  index: PhpIndex,
  rootCandidates: string[]
): Location[] | null {
  let currentCandidates = rootCandidates;

  for (let i = 0; i < segmentIndex; i++) {
    const seg = segments[i];
    let resolvedFqcn: string | undefined;

    for (const fqcn of currentCandidates) {
      const members = getMembersInHierarchy(index, fqcn);
      const match = findBestMember(members, seg);
      if (match?.returnType) {
        resolvedFqcn = resolveTypeFqcn(match.returnType, index);
        if (resolvedFqcn) {
          break;
        }
      }
    }

    if (!resolvedFqcn) {
      return null;
    }
    currentCandidates = [resolvedFqcn];
  }

  for (const fqcn of currentCandidates) {
    const members = getMembersInHierarchy(index, fqcn);
    const match = findBestMember(members, segmentName);
    if (match) {
      return [memberToLocation(match)];
    }
  }
  return [];
}

function resolveTypeFqcn(typeName: string, index: PhpIndex): string | undefined {
  if (index.byFqcn.has(typeName)) {
    return typeName;
  }
  const bare = typeName.replace(/^\\/, '');
  if (index.byFqcn.has(bare)) {
    return bare;
  }
  const byShort = index.byShortName.get(bare);
  if (byShort && byShort.length === 1) {
    return byShort[0].fqcn;
  }
  return undefined;
}

/* ── Member lookup ───────────────────────────────────────────────────────── */

export function findBestMember(
  members: PhpMember[],
  variableName: string
): PhpMember | null {
  const lower = variableName.toLowerCase();

  const property = members.find(
    (m) => m.kind === 'property' && m.name.toLowerCase() === lower
  );
  if (property) {
    return property;
  }

  const directMethod = members.find(
    (m) => m.kind === 'method' && m.name.toLowerCase() === lower
  );
  if (directMethod) {
    return directMethod;
  }

  const getter = members.find(
    (m) => m.kind === 'method' && m.name.toLowerCase() === `get${lower}`
  );
  if (getter) {
    return getter;
  }

  const boolMethod = members.find(
    (m) =>
      m.kind === 'method' &&
      (m.name.toLowerCase() === `is${lower}` || m.name.toLowerCase() === `has${lower}`)
  );
  return boolMethod ?? null;
}

function memberToLocation(member: PhpMember): Location {
  return {
    uri: URI.file(member.filePath).toString(),
    range: {
      start: { line: member.line, character: member.character },
      end: { line: member.line, character: member.character + member.name.length },
    },
  };
}

async function findInFiles(
  filePaths: string[],
  variableName: string,
  index: PhpIndex
): Promise<Location[]> {
  const lower = variableName.toLowerCase();
  const results: Location[] = [];

  for (const filePath of filePaths) {
    let matched = false;
    for (const classInfo of index.byFqcn.values()) {
      if (classInfo.filePath !== filePath) {
        continue;
      }
      const members = getMembersInHierarchy(index, classInfo.fqcn);
      const m = findBestMember(members, variableName);
      if (m) {
        results.push(memberToLocation(m));
        matched = true;
      }
    }
    if (matched) {
      continue;
    }

    try {
      const content = await fs.promises.readFile(filePath, 'utf-8');
      const classInfo = parsePhpContent(content, filePath);
      if (classInfo) {
        const m = findBestMember(classInfo.members, variableName);
        if (m) {
          results.push(memberToLocation(m));
        }
        for (const [relName] of classInfo.relations) {
          if (relName.toLowerCase() === lower) {
            results.push({
              uri: URI.file(filePath).toString(),
              range: {
                start: { line: classInfo.line, character: 0 },
                end: { line: classInfo.line, character: 0 },
              },
            });
          }
        }
      }
    } catch {
      // unreadable — skip
    }
  }

  return results;
}

function resolveLayoutVariable(templatePath: string): Location[] {
  const dir = path.dirname(templatePath);
  const filename = path.basename(templatePath);
  const layoutDir = path.join(dir, 'Layout');

  try {
    const entries = fs.readdirSync(layoutDir);
    return entries
      .filter(
        (e) =>
          e === filename || e.replace(/\.ss$/i, '') === filename.replace(/\.ss$/i, '')
      )
      .map((e) => path.join(layoutDir, e))
      .filter((p) => {
        try {
          return fs.statSync(p).isFile();
        } catch {
          return false;
        }
      })
      .map((p) => ({
        uri: URI.file(p).toString(),
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      }));
  } catch {
    return [];
  }
}

function uriFsPath(uri: string): string | null {
  try {
    return URI.parse(uri).fsPath;
  } catch {
    return null;
  }
}
