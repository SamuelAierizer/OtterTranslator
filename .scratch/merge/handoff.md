# Merge handoff (keep current after every stage)

## Goal
One product: **OtterTranslator** — translate DOCX/PPTX/XLSX without breaking formatting.
Delivery: Fastify server + Vue (shadcn-style) web app, Docker/Coolify. (No native shell: the
"Tauri" wording in the task template was an unfilled placeholder.)
Not two projects: `generated/` = recovered LATER state of the same project (9 turns of work,
history in generated/how-we-got-here.md). HEAD (`old-final` tag) = OLDER state.

## Sources
- A = git HEAD d540db5 (tag old-final): full server+engine(docx only)+170 passing tests, email-link login.
- B = generated/ (recovered, partial): engine formats docx/pptx/xlsx, reuse/, verify/, backends/providers,
  Vue web app (no package/vite config), NO server, NO tests, NO docs, NO package.json.
  9 files in src/engine already modified in tree (new types.ts etc.), snapshot tag pre-merge-snapshot.
- Missing modules B imports (must be rebuilt): terms.ts, sentences.ts(file is `sentances.ts`), rebuild.ts(file is
  `rebuld.ts`), fit.ts, text-metrics.ts, ooxml/{package,limits,slots,copies}.ts, drawingml/{paragraph,units}.ts,
  whole server (accounts/password auth, streaming upload, worker process, reports, preview, knowledge,
  usage, own keys, retention 7d), preview via LibreOffice, tests (~565 server/214 app/12 e2e), docs, tdd.

## Decision
Base = HEAD repo (it runs, tested, has server). Port B's engine+UI on top; rebuild lost modules from the
contract visible in B's imports and the history. See docs/adr/0001-merge-base.md.

## Check commands
- `npm test` (HEAD baseline 170 pass), `npx tsc --noEmit`, `npm run build`
- Baseline copies outside repo: /tmp/otter/head (HEAD), /tmp/otter/overlay (HEAD+generated) - may vanish.

## Rules (user)
Commit locally `[type] message`, NO Co-authored-by/Claude attribution. Never delete untracked files; `git rm` tracked
only after tagging. No big media in context. Don't read .env. Don't call real MS API unless critical.

## Done
- Stage 0: inventory, baseline, snapshot commit, tags old-final / pre-merge-snapshot.

## TODO (ordered)
1. ADR 0001 (written with this handoff; refine as ported).
2. Engine: rebuild missing modules so src/engine compiles; rename misnamed files; port formats docx/pptx/xlsx, reuse, verify.
3. Fixtures + engine tests per format.
4. Server: password accounts, signup, streaming upload, worker, reports; adapt to new engine API.
5. Web: package deps (vue, vite, ...), build, serve from Fastify; tests.
6. Knowledge, usage, own keys, preview, corrections (port only what's supportable; record gaps).
7. Docs, AGENTS.md, CI, pre-commit hook, Docker; code-review via subagents.

## Known gaps
No real MS key use; no Word/PowerPoint/Excel opening; no real user docs provided.
