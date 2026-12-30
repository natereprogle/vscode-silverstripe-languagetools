/**
 * signatureHelp.ts — parameter hints inside `$Method(…)`.
 */

import type { SignatureHelp } from 'vscode-languageserver/node';

import type { PhpMember } from '../indexer/phpParser';
import type { Project } from '../indexer/project';
import { callAt, lookupAt } from '../template/lookup';

/** How many signatures to show when several classes have the method. */
const MAX_SIGNATURES = 5;

/**
 * Shows the parameters of the method whose arguments are being typed.
 *
 * @param {string} source - Text of the template.
 * @param {number} offset - Offset of the cursor.
 * @param {string} filePath - Absolute path of the template.
 * @param {Pick<Project, 'model' | 'php'>} project - The project's indexes.
 * @returns {SignatureHelp | null} The signatures, or null when the cursor is not in a
 *   call or the method takes no parameters.
 */
export function provideSignatureHelp(
  source: string,
  offset: number,
  filePath: string,
  { model, php }: Pick<Project, 'model' | 'php'>
): SignatureHelp | null {
  // Find the call around the cursor, then the variable that it is part of.
  const call = callAt(source, offset);
  const lookup = call && lookupAt(source, call.nameOffset);
  if (!call || !lookup) {
    return null;
  }
  // The method may come after other names, as in `$Image.Fill(`.
  const index = lookup.segments.findIndex((s) => s.start === call.nameOffset);
  if (index === -1) {
    return null;
  }

  // Work out which PHP method it is.
  const scopes = model.scopesAt(filePath, source, offset);
  const resolved = model.resolve(scopes, lookup.segments.slice(0, index + 1));
  // When the class is unknown, show each distinct signature with this name.
  const members = resolved
    ? [resolved.member]
    : php.findMembersAnywhere(lookup.segments[index].name);
  // Methods with the same parameters are shown once.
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
        // A variadic parameter takes every argument from its position on.
        activeParameter:
          params[last].variadic && call.argument > last ? last : call.argument,
      };
    }),
  };
}
