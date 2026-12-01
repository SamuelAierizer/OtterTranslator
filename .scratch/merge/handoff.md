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
- Stage 1 (engine): recovered engine now in src/engine and compiles. 3 misnamed files fixed (sentances, rebuld, test-metrics->text-metrics; fits->fit).
  Rebuilt: formats/ooxml/{package,limits,slots,copies}.ts, formats/drawingml/{paragraph,units}.ts, terms.ts; google-cloud.ts options/remaining.
  Convention found: plain text has NO marker in canonical text ([f0] exists only in sent segments).
  Legacy removed (git rm; tag old-final): docx-handler, guards, xml-parser, reconstructor, google-translator, ollama-translator.
  CLI uses translateDocument. Tests: test/formats.engine.test.ts (3 formats e2e), test/ooxml.package.test.ts, old fidelity tests ported.
  Old tag tests changed: markers are now repaired, not rejected (tag-mismatch + tag-structure tests updated).

- Stage 2 (server, done, tested): password accounts/signup (REGISTRATION open|closed|allowlist, SIGNUP_CODE), optional email links,
  streaming upload up to MAX_UPLOAD_MB (100), docx/pptx/xlsx, queue with concurrency, paragraph log + corrections/undo/rebuild,
  checks/remedies, 7-day retention, word lists (CSV import/export), usage (numbers only). Preview endpoints return available:false.
- Stage 3 (web, builds, vue-tsc clean): recovered Vue app + rebuilt ui components, signin, account, usage, knowledge. `npm run build` = tsc + vite.
- Tests: `npm test` (server+engine, all passing at last full run), `npm run check`.

## TODO (ordered)
1. DONE: browser e2e passes (2 tests, headless Chromium, demo server on :3011). It found DocumentList.vue was a copy of the
   layout (infinite render); rewritten. Run: PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=<~/Library/Caches/ms-playwright/chromium_headless_shell-1234/*/chrome-headless-shell>
   SHOTS_DIR=/tmp/shots npx playwright test --reporter=line (run `npm run build:web` first). Demo mode does not translate; real translation unchecked.
2. Web unit tests (vitest, none written), lint (no eslint yet), pre-commit hook, CI.
3. Docs: README, AGENTS.md, CONTRIBUTING, PLAN.md, docs/*.md, Dockerfile/compose are STILL OLD (describe docx-only/magic-link). Update Docker (web build stage).
4. Gaps: PDF preview (LibreOffice) not built; own API keys (BudgetChoice) not ported; shared phrases/memory/remembered sentences not wired in server;
   Excel/TMX import; `generated/` still in repo (tag recovered-final then git rm when no longer needed).
5. Run code-review + codebase-design via fresh subagents.
6. Real-data checks: none done (no user files given). Real MS translation never run.


## Maintenance — 2026-11-27

- Fixed `node scripts/check-provider.ts` via a small tsx registration wrapper; added `npm run check:provider`. Default is one 11-character Hungarian sentence. Larger diagnostics require `--full`.
- Live Microsoft check passed: Jó reggelt! → Bună dimineața! (11 reserved characters); first sandbox-blocked attempt reserved another 11. No other live translation requests made.
- Applied DevOtter icon, ocean #006994, paper/navy palette and self-hosted Inter/Bricolage fonts (Latin + Latin Extended). Light is the initial theme; explicit Dark/System persist. Updated radii and primary action styles.
- Added Vue regression tests, expanded browser corrections/download/undo and theme tests, lint, CI and optional `.githooks/pre-commit` (`npm run hooks:install`).
- Updated README, CONTRIBUTING, PLAN, .env.example, deployment docs and provider evidence; fixed Docker frontend build/runtime copies and build-context exclusions. Docker daemon is stopped, so image build/run remains unverified.
- Preview capability is now false until implemented. Removed personal-key suggestion and the unsupported “Use this next time” control from the current correction flow.
- PDF preview, personal API keys, server-side translation memory/shared phrases, Excel/TMX import, recovery cleanup and broader design/code review remain open. No Office-opened real-file validation was performed.

Validation for this maintenance pass: 193 engine/server tests, 4 Vue tests and 3 Chromium browser tests pass. `npm run lint`, `npm run check`, `npm run build`, `git diff --check` and `docker compose config --quiet` pass. Browser coverage includes all three formats, correction/download-content/undo, populated document list, mobile overflow and light/dark/system. Desktop and mobile screenshots inspected in /tmp/otter-brand-shots. CI is configured but has not run remotely; Docker image/runtime remain unverified without the daemon. Changes remain local and uncommitted.


## Page previews completed — 2026-11-27

- Implemented original/result PDF preview routes, persistent cache fingerprints, serial conversion queue, correction invalidation and retry after concurrent edits. Access uses the same owner/expiry checks as downloads; PDFs are private/no-store.
- LibreOffice installed on this Mac through Homebrew, auto-detected at startup. `PREVIEW=false` disables it; `LIBREOFFICE_PATH` overrides executable discovery. Docker runtime includes Writer/Impress/Calc and fallback fonts; Compose memory increased to 2 GiB.
- Uses existing `preparePreview` to render temporary copies with anchors and foreign content removed. Profiles are isolated and disposable, converter environment omits provider secrets; timeout 60s, 300-page export limit, 32 MiB output cap. Graceful shutdown kills conversion; expiry/deletion includes PDF/cache artifacts.
- Document page now offers Side by side, Translation, Original and Text; wide completed documents default to both PDFs, mobile to one side. Zoom, linked scrolling, paragraph highlighting and correction refresh verified. Existing documents can render without translating again.
- Tests: 199 engine/server tests pass, including actual conversion for DOCX/PPTX/XLSX and timeout/cancellation tests. Four Vue tests, lint/type checks and production build pass. Browser tests cover actual panes, zoom, mobile switching and corrected PDF version replacement. PDF pages rendered with Poppler and screenshots visually inspected; artifacts in /tmp/otter-preview-artifacts and /tmp/otter-preview-shots.
- No live translation APIs used during preview work. Real-world Office fidelity and Docker image/runtime remain unverified. Restart the running local server to detect LibreOffice and load the rebuilt code. All changes remain local/uncommitted.


## Knowledge UX redesign — 2026-11-27

- Replaced the tiny empty-state sidebar form with a full-width introduction, clearly marked translation example and primary first-list action.
- Added focused create-list, add/edit-term and CSV-import dialogs. Advanced term options are disclosed on demand; import explains columns, replacement behavior and includes a downloadable CSV template.
- Populated workspace has list navigation, language/count headers, accent-insensitive search, readable paired term rows, edit actions, explicit loading/error/empty/search-empty states and deletion confirmations. Mobile uses a compact list picker instead of stacked sidebar navigation.
- Added an optional PageFrame header actions slot. Guarded term loads against stale responses when switching lists.
- Validation: lint, TypeScript/Vue checks, four Vue tests and production build pass; Knowledge workflow plus existing product/theme coverage pass (four browser tests). Desktop empty/populated, import-dialog and mobile screenshots inspected in /tmp/otter-knowledge-shots. No backend changes or translation-provider calls. Engine/server tests were not rerun for this frontend-only pass.
- Changes remain local/uncommitted. Restart server and reload to pick up the rebuilt frontend.
