/** Metadata comparison only. Recorded evidence is an operator assertion, never native certification. */
export const categories = ['stories', 'paragraphs', 'styles', 'frames', 'tables', 'cells', 'notes', 'anchoredObjects', 'artwork'] as const;
export const gateNames = ['identityRoundTrip', 'compositionPdfs', 'desktopReopening', 'representativePages', 'representativeTranslation', 'correction', 'undo'] as const;
type Category = typeof categories[number];
type GateName = typeof gateNames[number];
type Coverage = 'supported' | 'preserved-untranslated' | 'unsupported' | 'unverified';
interface Location { chapter?: string; page?: string; story?: string; frame?: string }
interface Inventory { category: Category; coverage: Coverage; ids: string[]; evidence: string }
interface Dependency { id: string; kind: 'font' | 'asset' | 'plugin'; status: 'available' | 'missing' | 'substituted' | 'unsupported' | 'unverified' }
interface Finding extends Location { code: string; severity: 'info' | 'warning' | 'error' }
interface Artifact { kind: 'indd' | 'idml' | 'sourcePdf' | 'resultPdf'; sha256: string }
interface Snapshot {
  operationId: string; revision: number; sourceHash: string; engineVersion: string; engineBuild: string;
  inventory: Inventory[]; dependencies: Dependency[]; dependencyEvidence: string;
  findings: Finding[]; mappings: Array<Location & { story: string; frame: string; page: string }>;
  artifacts: Artifact[];
}
interface Gate { name: GateName; status: 'recorded' | 'unverified'; revision: number; evidence?: string; artifacts: Artifact[] }
export interface QualificationManifest {
  version: 1; corpus: string; provenance: 'synthetic' | 'native'; sourceHash: string;
  engineVersion: string; engineBuild: string; baseline: Snapshot; result: Snapshot; gates: Gate[];
}
export interface ComparisonIssue { code: string; subject: string }
export interface ComparisonReport {
  version: 1; corpus: string; provenance: 'synthetic' | 'native'; nativeQualification: 'unverified';
  comparison: 'clear' | 'discrepancies'; issues: ComparisonIssue[];
  findings: Array<Finding & { classification: 'existing' | 'introduced' | 'resolved' | 'unmatched'; side: 'baseline' | 'result' }>;
  coverage: Array<{ side: 'baseline' | 'result'; category: Category; coverage: Coverage; count: number }>;
  gates: Array<{ name: GateName; status: 'recorded' | 'unverified' }>;
}
const token = /^[A-Za-z0-9_-]{1,160}$/;
const hash = /^[a-f0-9]{64}$/;
function invalid(): never { throw new Error('Invalid qualification manifest'); }
function record(v: unknown, keys: string[]): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) invalid();
  const r = v as Record<string, unknown>;
  if (Object.keys(r).some(k => !keys.includes(k))) invalid();
  return r;
}
function id(v: unknown): void { if (typeof v !== 'string' || !token.test(v)) invalid(); }
function sha(v: unknown): void { if (typeof v !== 'string' || !hash.test(v)) invalid(); }
function engine(v: unknown): void { if (typeof v !== 'string' || !/^[A-Za-z0-9_.-]{1,160}$/.test(v)) invalid(); }
function revision(v: unknown): void { if (!Number.isSafeInteger(v) || (v as number) < 0) invalid(); }
function choice(v: unknown, choices: readonly string[]): void { if (typeof v !== 'string' || !choices.includes(v)) invalid(); }
function list(v: unknown, check: (v: unknown) => void, key?: (v: any) => string): void {
  if (!Array.isArray(v) || v.length > 100000) invalid();
  v.forEach(check);
  if (key && new Set(v.map(key)).size !== v.length) invalid();
}
function location(v: Record<string, unknown>): void { for (const k of ['chapter', 'page', 'story', 'frame']) if (v[k] !== undefined) id(v[k]); }
function artifacts(v: unknown): void {
  list(v, a => { const r = record(a, ['kind', 'sha256']); choice(r.kind, ['indd', 'idml', 'sourcePdf', 'resultPdf']); sha(r.sha256); }, a => a.kind);
}
function snapshot(v: unknown): void {
  const r = record(v, ['operationId', 'revision', 'sourceHash', 'engineVersion', 'engineBuild', 'inventory', 'dependencies', 'dependencyEvidence', 'findings', 'mappings', 'artifacts']);
  id(r.operationId); revision(r.revision); sha(r.sourceHash); engine(r.engineVersion); engine(r.engineBuild); id(r.dependencyEvidence);
  list(r.inventory, v => {
    const i = record(v, ['category', 'coverage', 'ids', 'evidence']); choice(i.category, categories);
    choice(i.coverage, ['supported', 'preserved-untranslated', 'unsupported', 'unverified']); id(i.evidence);
    list(i.ids, id, v => v);
  }, i => i.category);
  list(r.dependencies, v => { const d = record(v, ['id', 'kind', 'status']); id(d.id); choice(d.kind, ['font', 'asset', 'plugin']); choice(d.status, ['available', 'missing', 'substituted', 'unsupported', 'unverified']); }, d => `${d.kind}:${d.id}`);
  list(r.findings, v => { const f = record(v, ['code', 'severity', 'chapter', 'page', 'story', 'frame']); id(f.code); choice(f.severity, ['info', 'warning', 'error']); location(f); });
  list(r.mappings, v => { const m = record(v, ['chapter', 'page', 'story', 'frame']); location(m); id(m.story); id(m.frame); id(m.page); }, m => `${m.story}:${m.frame}:${m.page}`);
  artifacts(r.artifacts);
}
export function parseManifest(value: unknown): QualificationManifest {
  const r = record(value, ['version', 'corpus', 'provenance', 'sourceHash', 'engineVersion', 'engineBuild', 'baseline', 'result', 'gates']);
  if (r.version !== 1) invalid();
  id(r.corpus); choice(r.provenance, ['synthetic', 'native']); sha(r.sourceHash); engine(r.engineVersion); engine(r.engineBuild);
  snapshot(r.baseline); snapshot(r.result);
  list(r.gates, v => {
    const g = record(v, ['name', 'status', 'revision', 'evidence', 'artifacts']); choice(g.name, gateNames); choice(g.status, ['recorded', 'unverified']); revision(g.revision);
    if (g.evidence !== undefined) id(g.evidence);
    if (g.status === 'recorded' && !g.evidence) invalid();
    artifacts(g.artifacts);
  }, g => g.name);
  const m = value as QualificationManifest;
  for (const s of [m.baseline, m.result]) if (s.sourceHash !== m.sourceHash || s.engineVersion !== m.engineVersion || s.engineBuild !== m.engineBuild) invalid();
  if (m.baseline.revision !== 0 || m.result.revision < 1 || m.baseline.operationId === m.result.operationId) invalid();
  return m;
}
export function compareManifest(value: unknown): ComparisonReport {
  const m = parseManifest(value);
  const issues: ComparisonIssue[] = [];
  const add = (code: string, subject: string) => issues.push({ code, subject });
  const coverage: ComparisonReport['coverage'] = [];
  for (const side of ['baseline', 'result'] as const) {
    const s = m[side];
    for (const category of categories) {
      const i = s.inventory.find(i => i.category === category);
      coverage.push({ side, category, coverage: i?.coverage ?? 'unverified', count: i?.ids.length ?? 0 });
      if (!i || i.coverage === 'unverified' || i.coverage === 'unsupported') add('coverage-unverified', `${side}:${category}`);
      if (i?.coverage === 'preserved-untranslated' && category !== 'artwork') add('editable-text-untranslated', `${side}:${category}`);
    }
    for (const d of s.dependencies) if (d.status !== 'available') add(`dependency-${d.status}`, `${side}:${d.kind}:${d.id}`);
    if (!s.mappings.length) add('mappings-unavailable', side);
    for (const i of s.inventory.filter(i => i.category === 'frames')) for (const frame of i.ids) {
      if (!s.mappings.some(mapping => mapping.frame === frame)) add('frame-unmapped', `${side}:${frame}`);
    }
    for (const mapping of s.mappings) {
      if (s.mappings.filter(v => v.frame === mapping.frame).length > 1) add('mapping-ambiguous', `${side}:${mapping.frame}`);
      if (!s.inventory.find(i => i.category === 'stories')?.ids.includes(mapping.story) || !s.inventory.find(i => i.category === 'frames')?.ids.includes(mapping.frame)) add('mapping-unaccounted', `${side}:${mapping.frame}`);
    }
  }
  for (const category of categories) {
    const before = m.baseline.inventory.find(i => i.category === category)?.ids ?? [];
    const after = m.result.inventory.find(i => i.category === category)?.ids ?? [];
    for (const id of before) if (!after.includes(id)) add('object-dropped', `${category}:${id}`);
    for (const id of after) if (!before.includes(id)) add('object-added', `${category}:${id}`);
  }
  for (const d of m.baseline.dependencies) if (!m.result.dependencies.some(r => r.kind === d.kind && r.id === d.id)) add('dependency-unaccounted', `${d.kind}:${d.id}`);
  const key = (f: Finding) => f.story || f.frame ? `${f.code}:${f.story ?? ''}:${f.frame ?? ''}` : undefined;
  const findings: ComparisonReport['findings'] = [];
  for (const side of ['baseline', 'result'] as const) {
    const other = side === 'baseline' ? 'result' : 'baseline';
    for (const f of m[side].findings) {
      const k = key(f);
      const same = k ? m[side].findings.filter(v => key(v) === k) : [];
      const matches = k ? m[other].findings.filter(v => key(v) === k) : [];
      const classification = !k || same.length !== 1 || matches.length > 1 ? 'unmatched' : matches.length ? 'existing' : side === 'result' ? 'introduced' : 'resolved';
      findings.push({ ...f, side, classification });
      if (classification === 'unmatched' || classification === 'introduced') add(`finding-${classification}`, `${side}:${f.code}`);
      if (side === 'result' && matches.length === 1 && f.severity !== matches[0].severity) add('finding-severity-changed', f.code);
    }
  }
  const gates = gateNames.map(name => {
    const g = m.gates.find(g => g.name === name);
    const expected = name === 'identityRoundTrip' ? 0 : m.result.revision + (name === 'correction' ? 1 : name === 'undo' ? 2 : 0);
    const required: Artifact['kind'][] = name === 'compositionPdfs' ? ['sourcePdf', 'resultPdf'] : ['indd', 'idml', 'resultPdf'];
    const recorded = g?.status === 'recorded' && g.revision === expected && required.every(kind => g.artifacts.some(a => a.kind === kind));
    if (!recorded) add('gate-unverified', name);
    // Recorded evidence is never independently verified by this tool.
    return { name, status: recorded ? 'recorded' as const : 'unverified' as const };
  });
  for (const [s, kinds] of [[m.baseline, ['idml', 'sourcePdf']], [m.result, ['indd', 'idml', 'resultPdf']]] as const) {
    for (const kind of kinds) if (!s.artifacts.some(a => a.kind === kind)) add('artifact-unavailable', `${s.operationId}:${kind}`);
  }
  for (const g of m.gates.filter(g => g.status === 'recorded' && g.revision === m.result.revision)) {
    for (const a of g.artifacts) {
      const expected = (a.kind === 'sourcePdf' ? m.baseline : m.result).artifacts.find(v => v.kind === a.kind);
      if (!expected || expected.sha256 !== a.sha256) {
        add('artifact-evidence-mismatch', `${g.name}:${a.kind}`);
        gates.find(gate => gate.name === g.name)!.status = 'unverified';
      }
    }
  }
  return { version: 1, corpus: m.corpus, provenance: m.provenance, nativeQualification: 'unverified', comparison: issues.length ? 'discrepancies' : 'clear', issues, findings, coverage, gates };
}
