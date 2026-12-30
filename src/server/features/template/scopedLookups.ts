/**
 * scopedLookups.ts — every variable in a template with the scopes it is read in.
 */

import { allLookups, type PlacedLookup } from './lookup';
import type { Scope, TemplateModel } from './templateModel';

export interface ScopedLookup extends PlacedLookup {
  /** Outermost first. */
  scopes: Scope[];
}

export function scopedLookups(source: string, filePath: string, model: TemplateModel): ScopedLookup[] {
  const scopesAt = model.scopeFinder(filePath, source);
  return allLookups(source).map((lookup) => ({ ...lookup, scopes: scopesAt(lookup.start) }));
}
