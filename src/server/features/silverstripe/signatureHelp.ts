/**
 * signatureHelp.ts — parameter hints inside `$Method(…)`.
 */

import type { SignatureHelp } from 'vscode-languageserver/node';

import type { PhpMember } from '../indexer/phpParser';
import type { Project } from '../indexer/project';
import { callAt, lookupAt } from '../template/lookup';

const MAX_SIGNATURES = 5;

export function provideSignatureHelp(
  source: string,
  offset: number,
  filePath: string,
  { model, php }: Pick<Project, 'model' | 'php'>
): SignatureHelp | null {
  const call = callAt(source, offset);
  const lookup = call && lookupAt(source, call.nameOffset);
  if (!call || !lookup) {
    return null;
  }
  const index = lookup.segments.findIndex((s) => s.start === call.nameOffset);
  if (index === -1) {
    return null;
  }

  const scopes = model.scopesAt(filePath, source, offset);
  const resolved = model.resolve(scopes, lookup.segments.slice(0, index + 1));
  // When the class is unknown, show each distinct signature with this name.
  const members = resolved
    ? [resolved.member]
    : php.findMembersAnywhere(lookup.segments[index].name);
  const signatures = new Map<string, PhpMember>();
  for (const member of members) {
    if (member?.params?.length) {
      signatures.set(member.params.map((p) => p.label).join(), member);
    }
  }
  if (signatures.size === 0) {
    return null;
  }

  return {
    activeSignature: 0,
    activeParameter: call.argument,
    signatures: [...signatures.values()].slice(0, MAX_SIGNATURES).map((member) => {
      const params = member.params!;
      const last = params.length - 1;
      return {
        label: `${member.name}(${params.map((p) => p.label).join(', ')})`,
        documentation: member.doc && { kind: 'markdown', value: member.doc },
        parameters: params.map((p) => ({ label: p.label, documentation: p.doc })),
        activeParameter:
          params[last].variadic && call.argument > last ? last : call.argument,
      };
    }),
  };
}
