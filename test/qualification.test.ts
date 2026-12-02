import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { compareManifest, parseManifest, type QualificationManifest } from '../src/qualification/compare.js';

const h = 'a'.repeat(64);
function fixture(): QualificationManifest {
  return parseManifest(JSON.parse(readFileSync(new URL('./fixtures/qualification.synthetic.json', import.meta.url), 'utf8')));
}
const codes = (m: QualificationManifest) => compareManifest(m).issues.map(i => i.code);

test('complete synthetic comparison is deterministic and never native qualification', () => {
  const m = fixture();
  assert.equal(compareManifest(m).comparison, 'clear');
  assert.equal(compareManifest(m).nativeQualification, 'unverified');
  assert.deepEqual(compareManifest(m), compareManifest(JSON.parse(JSON.stringify(m))));
  m.provenance = 'native';
  assert.equal(compareManifest(m).nativeQualification, 'unverified');
});

test('missing categories, unsupported content, dropped objects and dependencies remain actionable', () => {
  const m = fixture();
  m.result.inventory = m.result.inventory.filter(i => i.category !== 'notes');
  m.baseline.inventory.find(i => i.category === 'tables')!.ids = ['table'];
  m.result.inventory.find(i => i.category === 'styles')!.coverage = 'unsupported';
  m.result.inventory.find(i => i.category === 'paragraphs')!.coverage = 'preserved-untranslated';
  m.result.inventory.find(i => i.category === 'artwork')!.coverage = 'preserved-untranslated';
  m.baseline.dependencies.push({ id: 'asset-1', kind: 'asset', status: 'available' });
  m.result.dependencies.push({ id: 'font-1', kind: 'font', status: 'substituted' }, { id: 'plugin-1', kind: 'plugin', status: 'unsupported' });
  assert.ok(codes(m).includes('coverage-unverified'));
  assert.ok(codes(m).includes('object-dropped'));
  assert.ok(codes(m).includes('dependency-substituted'));
  assert.ok(codes(m).includes('dependency-unsupported'));
  assert.ok(codes(m).includes('dependency-unaccounted'));
  assert.deepEqual(compareManifest(m).issues.filter(i => i.code === 'editable-text-untranslated').map(i => i.subject), ['result:paragraphs']);
});

test('preflight matching retains locations and separates reflow, new defects and ambiguity', () => {
  const m = fixture();
  m.baseline.findings.push({ code: 'overset', severity: 'warning', story: 'story', frame: 'frame', page: '1', chapter: 'chapter' }, { code: 'broken-reference', severity: 'error', frame: 'old-frame' });
  m.result.findings.push({ code: 'overset', severity: 'warning', story: 'story', frame: 'frame', page: '2', chapter: 'chapter' }, { code: 'missing-glyph', severity: 'error', frame: 'frame' }, { code: 'font-warning', severity: 'warning', page: '2' });
  const report = compareManifest(m);
  assert.deepEqual(report.findings.map(f => f.classification), ['existing', 'resolved', 'existing', 'introduced', 'unmatched']);
  assert.equal(report.findings[2].page, '2');
  m.result.findings.push({ ...m.result.findings[0] });
  assert.ok(compareManifest(m).findings.filter(f => f.code === 'overset').every(f => f.classification === 'unmatched'));
});

test('severity changes, missing or ambiguous mappings and missing artifacts require review', () => {
  const m = fixture();
  m.baseline.findings.push({ code: 'overset', severity: 'info', frame: 'frame' });
  m.result.findings.push({ code: 'overset', severity: 'error', frame: 'frame' });
  m.result.mappings.push({ story: 'story', frame: 'frame', page: '2' });
  m.result.artifacts = [];
  assert.ok(codes(m).includes('finding-severity-changed'));
  assert.ok(codes(m).includes('mapping-ambiguous'));
  assert.ok(codes(m).includes('artifact-unavailable'));
  m.result.mappings = [];
  assert.ok(codes(m).includes('frame-unmapped'));
});

test('gates require evidence, correct revisions and complete editable outputs/previews', () => {
  const m = fixture();
  m.gates.find(g => g.name === 'correction')!.revision = 1;
  m.gates.find(g => g.name === 'undo')!.artifacts = [{ kind: 'indd', sha256: h }];
  m.gates = m.gates.filter(g => g.name !== 'desktopReopening');
  assert.deepEqual(compareManifest(m).gates.filter(g => g.status === 'unverified').map(g => g.name), ['desktopReopening', 'correction', 'undo']);
  m.gates.find(g => g.name === 'compositionPdfs')!.artifacts = [{ kind: 'sourcePdf', sha256: 'b'.repeat(64) }, { kind: 'resultPdf', sha256: h }];
  assert.ok(codes(m).includes('artifact-evidence-mismatch'));
  assert.equal(compareManifest(m).gates.find(g => g.name === 'compositionPdfs')!.status, 'unverified');
});

test('strict manifests reject unknown fields, private strings, duplicates and inconsistent identity', () => {
  const changes = [
    (m: any) => { m.text = 'private text'; },
    (m: any) => { m.corpus = '/private/document.indd'; },
    (m: any) => { m.result.engineBuild = 'other'; },
    (m: any) => { m.baseline.sourceHash = 'b'.repeat(64); },
    (m: any) => { m.result.operationId = m.baseline.operationId; },
    (m: any) => { m.result.revision = -1; },
    (m: any) => { m.result.inventory.push(m.result.inventory[0]); },
    (m: any) => { m.result.inventory[0].ids = ['duplicate', 'duplicate']; },
    (m: any) => { delete m.result.inventory[1].evidence; },
    (m: any) => { delete m.gates[0].evidence; },
    (m: any) => { m.result.findings.push({ code: 'warning', severity: 'warning', text: 'secret' }); },
  ];
  for (const change of changes) { const m = fixture(); change(m); assert.throws(() => parseManifest(m), /^Error: Invalid qualification manifest$/); }
});

test('CLI has bounded input, deterministic JSON and redacted errors with distinct exit codes', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'qualification-'));
  const file = path.join(dir, 'metadata.json');
  const run = () => spawnSync(process.execPath, ['--import', 'tsx', 'scripts/compare-indesign-evidence.ts', file], { encoding: 'utf8' });
  try {
    await writeFile(file, JSON.stringify(fixture()));
    const clear = run(); assert.equal(clear.status, 0); assert.equal(clear.stderr, '');
    assert.deepEqual(JSON.parse(clear.stdout), compareManifest(fixture()));
    assert.equal(run().stdout, clear.stdout);
    const m = fixture(); m.gates = [];
    await writeFile(file, JSON.stringify(m)); assert.equal(run().status, 1);
    await writeFile(file, '{"private":"SENSITIVE-DOCUMENT-TEXT"}');
    const bad = run(); assert.equal(bad.status, 2); assert.equal(bad.stdout, ''); assert.ok(!bad.stderr.includes('SENSITIVE')); assert.ok(!bad.stderr.includes(dir));
    await writeFile(file, 'x'.repeat(1024 * 1024 + 1)); assert.equal(run().status, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
