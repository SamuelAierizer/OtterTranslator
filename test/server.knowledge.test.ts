import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTable } from '../src/server/knowledge.js';
import { json, signUp, startServer } from './support/server.js';

const call = (server: any, method: string, url: string, cookie: string, payload?: unknown) => server.app.inject({ method, url, payload, headers: { cookie } });

test('a table is read with commas, semicolons or tabs, with or without a header', () => {
  assert.deepEqual(parseTable('grant;subvenție\nboard;consiliu;tablă|masă;the group'), [
    { source: 'grant', target: 'subvenție', wrong: [], note: '' },
    { source: 'board', target: 'consiliu', wrong: ['tablă', 'masă'], note: 'the group' },
  ]);
  assert.equal(parseTable('source,target\n"a, b",c\n,\nx\ty').length, 1);
  assert.deepEqual(parseTable('﻿source\ttarget\nfund\tfond'), [{ source: 'fund', target: 'fond', wrong: [], note: '' }]);
  assert.deepEqual(parseTable(''), []);
});

test('word lists hold terms, can be imported and exported, and belong to one person', async () => {
  const server = await startServer();
  try {
    const ana = await signUp(server, 'ana@example.com');
    const bob = await signUp(server, 'bob@example.com');
    const made = await call(server, 'POST', '/api/glossaries', ana, { name: 'Charity', from: 'hu', to: 'ro' });
    assert.equal(made.statusCode, 201);
    const id = json(made).id;
    assert.equal((await call(server, 'POST', '/api/glossaries', ana, { name: '', from: 'hu', to: 'ro' })).statusCode, 400);
    assert.equal((await call(server, 'POST', '/api/glossaries', ana, { name: 'Same', from: 'hu', to: 'hu' })).statusCode, 400);
    assert.equal((await call(server, 'POST', `/api/glossaries/${id}/terms`, ana, { source: 'alapítvány', target: 'fundație', wrong: ['fundatie'] })).statusCode, 201);
    // The same word again replaces the earlier one.
    await call(server, 'POST', `/api/glossaries/${id}/terms`, ana, { source: 'Alapítvány', target: 'fundație sau asociație' });
    const imported = json(await call(server, 'POST', `/api/glossaries/${id}/import`, ana, { table: 'source;target\nadomány;donație\nelnök;președinte\n;\n' }));
    assert.deepEqual(imported, { added: 2, skipped: 0 });
    const terms = json(await call(server, 'GET', `/api/glossaries/${id}/terms`, ana));
    assert.deepEqual(terms.map((term: any) => term.source), ['adomány', 'Alapítvány', 'elnök']);
    assert.equal(json(await call(server, 'GET', '/api/glossaries', ana))[0].terms, 3);
    const exported = await call(server, 'GET', `/api/glossaries/${id}/export`, ana);
    assert.match(exported.body, /^source,target,wrong,note\n/);
    assert.match(exported.body, /adomány,donație/);
    for (const [method, url] of [['GET', `/api/glossaries/${id}/terms`], ['DELETE', `/api/glossaries/${id}`], ['DELETE', `/api/terms/${terms[0].id}`], ['GET', `/api/glossaries/${id}/export`]]) {
      assert.equal((await call(server, method, url, bob)).statusCode, 404, `${method} ${url}`);
    }
    assert.deepEqual(json(await call(server, 'GET', '/api/glossaries', bob)), []);
    assert.equal((await call(server, 'DELETE', `/api/terms/${terms[0].id}`, ana)).statusCode, 200);
    assert.equal((await call(server, 'DELETE', `/api/glossaries/${id}`, ana)).statusCode, 200);
    assert.deepEqual(json(await call(server, 'GET', '/api/glossaries', ana)), []);
  } finally { await server.close(); }
});
