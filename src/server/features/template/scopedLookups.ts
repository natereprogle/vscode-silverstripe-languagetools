/**
 * scopedLookups.ts — every variable in a template with the scopes it is read in.
 */

import { allLookups, type PlacedLookup } from './lookup';
import type { Scope, TemplateModel } from './templateModel';

/** A lookup and what its first name can refer to. */
export interface ScopedLookup extends PlacedLookup {
  /** Outermost first. */
  scopes: Scope[];
}

/**
 * Lists the variables of a template with their scopes.
 *
 * @param {string} source - Text of the template.
 * @param {string} filePath - Absolute path of the template.
 * @param {TemplateModel} model - Works out the scopes.
 * @returns {ScopedLookup[]} The variables, in order.
 */
export function scopedLookups(source: string, filePath: string, model: TemplateModel): ScopedLookup[] {
  // One finder for all lookups, so that the template is analysed only once.
  const scopesAt = model.scopeFinder(filePath, source);
  return allLookups(source).map((lookup) => ({ ...lookup, scopes: scopesAt(lookup.start) }));
}
