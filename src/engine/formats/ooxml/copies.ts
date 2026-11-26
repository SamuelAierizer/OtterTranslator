/** Word and PowerPoint store some content twice: for programs that know the newer markup, and for those that do not. */
import type { Unit } from '../../units.js';
import { ancestor } from '../xml.js';

/** Tells each copy which unit it copies, as far as that is certain. `nodes` says where a unit is in its tree. */
export function linkCopies(units: Unit[], nodes: Map<Unit, any>): void {
  const bySegments = new Map<string, Unit[]>();
  for (const unit of units) {
    if (unit.copy) continue;
    const key = unit.segments.join('\0');
    bySegments.set(key, [...(bySegments.get(key) ?? []), unit]);
  }
  for (const unit of units) {
    if (!unit.copy || unit.original) continue;
    const same = bySegments.get(unit.segments.join('\0')) ?? [];
    const alternative = nodes.has(unit) ? ancestor(nodes.get(unit), (item) => item.localName === 'AlternateContent') : null;
    // The other half of the same alternative is the original; without one, the same text elsewhere is only a guess.
    const original = alternative ? same.find((other) => nodes.has(other) && ancestor(nodes.get(other), (item) => item === alternative)) : undefined;
    if (original) unit.original = original;
  }
}
