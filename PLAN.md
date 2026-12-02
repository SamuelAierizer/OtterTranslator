# Stable InDesign and Word translation

Updated: 2026-12-02. This file supersedes the earlier maintenance plan and is the implementation handoff for a fresh session. Milestone checkpoints record implemented behavior and its qualification limits; remaining acceptance gates stay explicit.

## Start here

1. Read `CONTRIBUTING.md`, inspect `git status --short`, and preserve existing changes. Milestones 1 and 2 and the account/provider changes are committed separately. Preserve any subsequent working-tree changes and establish ownership before staging or committing.
2. Read the current format registry, IDML adapter/tests, queue, workspace correction flow, preview service, and retention code. Inspect implementation before treating an item below as complete.
3. Milestones 1 and 2 have implementation checkpoints below. The next milestone is **Milestone 3**, requiring licensed native InDesign prerequisites. Do not treat the shared lifecycle or offline adapters as native qualification.
4. After each milestone, update this file with implemented behavior, checks actually run, unresolved limitations, and the next step. Keep features experimental until their acceptance gates pass.

## Milestone 1 implementation checkpoint — 2026-12-02

Implemented the experimental engine milestone; native fidelity remains unqualified.

- `EXPERIMENTAL_IDML=false` is the default. One capability filter drives session advertising, upload validation and CLI eligibility; retry/new-translation submissions also check it. The upload notice stays visible after choosing a file. Detection and existing document correction/download access remain independent of the flag.
- IDML now uses paragraph canonical units through the shared marker pipeline, including character styles, hyperlink containers, breaks, tabs, literal markers and control characters. Unknown inline structures and artwork remain preserved. Unsafe reconstruction retains the source unit and reports its paragraph identity and bounded excerpt.
- IDs include story path, structural paragraph index and immutable uploaded-source SHA-256 revision. Translation, rebuild, and server correction/undo tests exercise actual archive output.
- All referenced and orphan story parts are included once, regardless of visibility or locking. Nested table/cell, note and anchored-frame paragraphs are translated before their enclosing objects are copied. Parent-page/threaded text and captions are covered through their underlying stories. Story text beyond frame capacity is included, but actual overset classification requires native composition. Unsupported content and text outside supported story paragraphs receive location-specific findings; imported artwork receives explicit coverage findings. Unsupported attributed/structured `Content` stays preserved and is reported.
- Archive tests cover raw duplicate/traversal names, missing references, entities, malformed XML, expanded-size, XML-part and compression limits. Changed archives place the uncompressed `mimetype` first; unchanged identity output remains byte-identical.

Validation of the combined working tree: `npm run check`, `npm run lint`, `npm test` (213 passed, one optional renderer test skipped), `npm run test:web` (four passed), and `npm run build`. Browser regression: four passed, two skipped (optional real renderer and default-disabled IDML); a separate `EXPERIMENTAL_IDML=true` IDML browser run passed. Browser runs used installed Chromium headless shell 1208 via `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` and permission to bind the local test server. No live provider calls or private fixtures were used.

Commit preparation also verified an isolated staged snapshot without the unrelated account/provider changes: type checks, lint, build, engine/server tests (212 passed, one skipped), Vue tests (four passed), and the same standard and opt-in IDML browser checks.

Limitations: no native reopening, composition previews, font/link preflight, historical compatibility certification or real-manual IDML export is available. Hidden/locked/frame state is preserved; layout classifications remain unverified. Keep IDML experimental and disabled by default. Existing stored leaf-unit IDML correction logs predate this segmentation and need a fresh translation; lifecycle migration is separate.

Next step: Milestone 2, the source/working-document/artifact lifecycle. Arrange native InDesign prerequisites independently.

## Milestone 2 implementation checkpoint — 2026-12-02

Implemented the shared source, working-document and artifact lifecycle. Stopped after Milestone 2; no native InDesign integration was added.

- Source identification remains separate from synchronous engine parsing. Asynchronous adapters inspect, normalize, export and preflight around the engine. Office rendering preparation/filter settings now belong to an Office adapter, rather than the generic format interface. Built-in import/export is identity conversion; an injected offline fixture proves differing source, working and output formats.
- Additive, repeatable SQLite migration registers historical source/download files in place without rewriting bytes. Startup reconciles MIME/size/hash and legacy auxiliary artifacts. Jobs persist source format/version (unknown when unavailable), working format, converter/version, source SHA-256, translation count, desired correction revision, published revision and review state. Legacy routes and session format fields remain; session capabilities are additive.
- Job-owned artifact rows record actual format/MIME, revision, relative path, size and publication state. Owner-only listing/download routes are `/api/jobs/:id/artifacts` and `/api/jobs/:id/artifacts/:artifact`; primary downloads use the actual published output format. Immutable working sources, translated checkpoints, exports, reports, paragraph snapshots and PDFs are retained until deletion/expiry.
- Processing follows validate, inspect, normalize, translate, rebuild, export and preflight, ending in ready or review_required. A successful draft requiring review remains downloadable. Required preflight review cannot be cleared merely by checking translation findings.
- Translation results and usage are committed before export. Stable operation IDs survive retries. Export retry/recovery never constructs a provider backend or repeats translation charges. Failed exports expose retry and keep the previous successful revision downloadable; partial export sets are not exposed.
- Corrections/undo/remedies use durable snapshots and immutable working source. Revision-aware writes reject stale updates with HTTP 409; legacy requests are serialized and compare their server-read revision. The web editor sends revisions. New changes reset review evidence, and paragraph polling revisions survive persistence. Publication switches the complete artifact set and primary pointer in a guarded SQLite transaction after files exist. A superseded slow export, including a failed one, cannot prevent the newest accepted correction from rebuilding.
- Restart resumes checkpointed exports and accepted corrections; incomplete translation is explicitly interrupted and requires a manual retry. Deletion/account removal/expiry cancel active work and prevent publication. Cleanup includes all artifact revisions and job-owned worker directories; abandoned operation files are recovered or aged out while active work and unrelated files are preserved. Deployment guidance documents consistent closed-database/artifact backups, and restoration is tested.

Validation with Node 24.18.0, offline providers and synthetic fixtures: `npm run check`, `npm run lint`, `npm test` (227 passed, one optional renderer test skipped), `npm run test:web` (four passed), and `npm run build`. The 14 new lifecycle scenarios cover migration/idempotence, actual format/MIME, owner access, charge-free export retry, partial publication failure, review-required drafts, stale writes, superseded exports, interrupted-stage recovery, correction/deletion/account/expiry races, temporary-file retention and backup restoration.

Browser checks: four passed, two expected skips (optional real renderer and default-disabled IDML); a separate `EXPERIMENTAL_IDML=true` IDML browser check passed. Runs used installed Chromium headless shell 1208 and permission to bind the local test server after the sandbox rejected localhost binding. An isolated milestone-only snapshot, excluding all account/provider changes, also passed checks, lint, build, engine/server tests (226 passed, one skipped), Vue tests (four passed), and both standard and opt-in IDML browser checks.

Remaining limitations: one application replica remains required; coordination uses the single SQLite writer and process-local job locks. Translation interrupted before its complete durable checkpoint may spend credits again on explicit retry; conversion/export retry after that checkpoint does not. Historical producer/converter versions cannot be recovered when absent. Existing IDML leaf-unit correction logs retain the Milestone 1 fresh-translation limitation. Native InDesign access, real application reopening/fidelity certification, native preflight and native composition previews remain unqualified and belong to later milestones. IDML stays experimental and disabled by default. Offline adapters and mocked PDF tests are lifecycle evidence, not native fidelity evidence.

Next step: Milestone 3 only when licensed InDesign Server prerequisites are available; no further milestone was started here.

## Milestone 3 partial implementation checkpoint — 2026-12-02

**Native acceptance is blocked and incomplete.** Implemented the independent client/lifecycle work and stopped at Milestone 3. No licensed service, Adobe scripts, real native execution or desktop opening is implemented or qualified. Milestone 4 was not started.

- Verified deployment/API feasibility against official Adobe Server requirements, release overview, SDK/SOAP overview and Server scripting references, linked in `docs/native-indesign-worker.md`. Adobe lists supported Windows Server/macOS hosts; the existing Linux application image cannot supply that runtime. No tested engine build can be pinned without access. Client configuration requires exact engine version AND build and rejects mismatches.
- Authenticated HTTPS protocol v1 provides inspect/normalize/compose, health, operation status, cancellation and private job/operation-scoped artifact transfer. Requests contain stable operation/job/revision/cancellation IDs, target language, expiry and opaque input references. Strict response checks reject paths, executable fields, ownership/revision/version mismatches, invalid MIME/format/size/hash, excessive pages and oversized responses; redirects are disabled. HTTP/body/operation waiting is bounded. Remote memory/disk/process/page enforcement remains a service prerequisite, not something the client can guarantee.
- An injectable native adapter connects those operations to inspect/normalize/export/preflight. It retains inspection findings, immutable working IDML, source PDF/dependency metadata, composed INDD/IDML/PDF and native finding/page/frame reports. Missing required outputs/mappings fail publication; warning/error result findings require review. Target-language context reaches composition. Native source MIME metadata does not require a synchronous INDD engine parser; actual INDD submission stays disabled.
- Additive SQLite journal records immutable request fingerprints, remote operation identity bound to its service origin, exact engine/build, duration, fixed failure codes, finding counts and cancellation/cleanup intent. Response-loss/restart retries reconcile the same operation and use the translated checkpoint without another provider call or usage charge. Corrections/undo generate distinct revision operations; stale writes and complete-set publication retain the shared lifecycle guards.
- Native composition PDF routes use owner-protected revision artifacts independently of LibreOffice; Office preview behavior remains unchanged. Deletion/account removal/expiry cancel watched work, prevent late publication and leave remote cleanup records after local job deletion. Maintenance retries remote cancellation/deletion at startup, every minute and shutdown when the adapter is installed. Disconnected deletion safety additionally requires worker tombstones and enforced expiry; no actual service has been tested.
- Production does not construct the native adapter or offer an enabling environment flag. Session native availability/qualification remain false; health alone cannot enable them. IDML remains experimental with `EXPERIMENTAL_IDML=false` by default. Existing Office routes, provider authorization and company/personal credentials remain intact.

Validation on Node 24.18.0 using offline providers and synthetic fixtures: `npm run check`, `npm run lint`, `npm test` (237 passed, one optional renderer test skipped), `npm run test:web` (four passed), and `npm run build`. Ten new native tests cover protocol authentication/redaction, script/path/identity/version rejection, artifact integrity/bounds, health, deadline/cancellation, response-loss/restart recovery, charge-free retry, actual output MIME, revision PDFs/owner access, correction/undo/stale writes, deletion during composition, retained cleanup intent and incomplete output sets. Final format-descriptor and service-origin cleanup guards were verified by all ten focused native tests; the full server suite, checks/lint/build passed afterward.

Browser validation: standard suite four passed/two expected skips (optional real renderer and default-disabled IDML); separate `EXPERIMENTAL_IDML=true` IDML browser regression one passed. Chromium headless shell 1208 was used. The sandbox initially rejected localhost binding; browser runs passed after granting the test process access. No paid provider calls, private-document processing or saved-thumbnail qualification occurred.

Exact missing prerequisites and blocked gates:

- Operator confirmed no licensed native access. No Adobe installation candidates or native-worker environment/.env configuration names were found in the checked local locations; secret values were not printed. Need a separately deployed supported host, licensed/activated InDesign Server, HTTPS service credentials and the exact installed version/build with matching official SDK/API references before writing native scripts.
- Need licensed fonts, approved manual assets/plug-ins and desktop InDesign reopening access. The service must actually implement producer/dependency/preflight inspection, IDML/source-PDF normalization, language metadata, generated-reference refresh and native INDD/IDML/PDF composition with useful mappings.
- Real-manual inspect/normalize/compose, opening without repair, actual PDFs/mappings, engine version pin, real timeout/crash/cancellation/retry, host resource enforcement, disabled uploaded automation/network access, remote expiry/tombstones and worker backup/restore remain unqualified. Synthetic worker state and synthetic INDD/PDF bytes are contract evidence only. No native script or separate service implementation is claimed complete.

Next step: supply licensed prerequisites and explicit authorization for private-manual execution, then implement/verify the fixed native operations and finish Milestone 3 acceptance. Keep native features disabled and do not begin Milestone 4.

## Offline qualification preparation checkpoint — 2026-12-02

**Milestone 3 remains blocked/incomplete. Milestone 4 has not started.** The operator reconfirmed that native prerequisites are unavailable. This phase implements independent synthetic tooling only; neither milestone is claimed complete and no Milestone 5 work was performed.

- Initial git status was clean at `ce65e49`; the three existing Milestone 3 commits were preserved. Inspected the native client/adapter, lifecycle publication/checkpoints, queue recovery, native preview selection and deletion/remote cleanup contracts. Ten existing native tests passed before changes. Production still does not construct the native adapter; native availability/qualification remain false and IDML remains experimental/default-disabled.
- Tooling commit `186931a` adds a standalone offline, strictly validated metadata comparator and bounded CLI. [Usage and manifest contract](docs/indesign-qualification.md) include a runnable synthetic example. Comparison accounts for story/paragraph/style/frame/table/cell/note/anchored-object/artwork identities, coverage, dependencies, baseline/result findings, mappings and revision-bound evidence gates. Page reflow alone does not create a new finding. Missing/ambiguous evidence and changed dependencies/objects require review. Correction and undo evidence use successive revisions and require editable artifacts plus previews.
- The tool makes no network/provider calls, opens no document bytes, and never enables capabilities. `nativeQualification` is always `unverified`; a clear metadata comparison is not certification. Inventories, hashes, dependency declarations and recorded review evidence are operator assertions; the tool cannot prove content/style/geometry preservation, licensing, native file validity or actual repair-free reopening. Actual native review remains mandatory.
- Seven new synthetic tests cover deterministic output, missing/unsupported coverage and dependencies, object loss, finding matching/reflow/ambiguity/severity, mappings/artifacts, stale correction/undo evidence, artifact-evidence mismatch, strict identity validation, redacted CLI errors, input bounds and exit codes. The example contains only fabricated metadata; no private documents or generated private outputs were read or committed.

Validation on Node 24.18.0: `npm run check`, `npm run lint`, `npm test` (244 passed, one optional renderer test skipped), `npm run test:web` (four passed), and `npm run build` passed. The final artifact-evidence gate refinement additionally passed all seven focused tests, checks/lint/build. Standard `npm run test:browser`: four passed/two expected skips (optional real renderer and default-disabled IDML); separate `EXPERIMENTAL_IDML=true` IDML regression: one passed. Chromium headless shell 1208 was used. The initial browser attempt hit sandbox localhost `EPERM`; the rerun passed with local-server access. All tests used synthetic fixtures/offline or mocked providers; no translation credits were spent.

Precise outstanding gates: no licensed/activated supported InDesign Server host/service, authenticated service access, exact installed engine/build with matching official SDK, licensed fonts/approved assets and plug-ins, or desktop reopening environment has been supplied. Local checks again found no native configuration or Adobe application installation. General official Adobe Server/SDK/SOAP and scripting references were rechecked during planning; exact-build API verification remains blocked, so no Adobe scripts were written and no engine was pinned as tested. Real inspect/normalize/compose, producer/dependency/preflight inventory, generated-reference refresh, actual composition PDFs/page mappings, repair-free opening, host isolation/resource limits, timeout/crash/cancellation/retry, disconnected expiry/tombstones and worker backup/restore remain unqualified.

Next step: obtain those native prerequisites, verify installed-build SDK APIs, implement fixed native operations and pass every Milestone 3 acceptance gate first. Explicit private-processing authorization is still required before accessing JLTC_2017, and a separate explicit translation budget is required before paid representative-chapter translation. Then follow every Milestone 4 identity, content/layout review, reopening and correction/undo gate. Stop here while prerequisites remain absent; do not begin Milestone 5.

## Product outcome and boundaries

Translate editable scouting manuals while preserving their document structure, styling, artwork, and editing workflow. Users must be able to review the source and result, correct translations, and download usable editable files.

| Input | Intended outputs | Completion requirement |
| --- | --- | --- |
| DOCX | DOCX and PDF previews | Preserve supported Word content and report unsupported features; qualify real files in Word |
| DOC | DOC primary download; DOCX alternative after fidelity review; PDF previews | Validate normalization before translation; assess both final formats; preserve DOC when DOCX is unsuitable |
| IDML | IDML; INDD and PDF through native composition | Paragraph-context translation, asset/dependency checks, native reopening and preflight |
| INDD | IDML, INDD saved by the installed worker version, and PDF previews | Licensed native import/composition worker available and tested |
| Packaged document/book | Translated document/book package with assets, plus chapter previews | Preserve asset paths, chapter order, numbering, contents and cross-references |

- Fixed compatibility target: InDesign releases used between December 2016 and December 2026. Record exact producing application/build rather than deriving it from a document's name or date. Include CS6 as an additional real-corpus case because the supplied JLTC manual was produced with it.
- Native INDD output targets the installed worker version. Older applications use the IDML output; native save-back to every historical INDD version is outside the contract. Qualify actual IDML reopening instead of assuming interchange guarantees every newer feature survives.
- Preserve geometry, paragraph/character styles, and artwork by default. Translation may change wrapping and pagination. Report overflow and layout changes; apply fitting remedies only through explicit user choice.
- Editable document text is in scope. Raster image text, outlined lettering, and text inside externally linked artwork remain preserved assets with specific coverage findings, unless a later feature explicitly translates them.
- Separate editions of a manual are independent jobs. Cross-edition translation memory, OCR, an InDesign layout editor, and translation of arbitrary plug-in objects are separate work.
- Retain current DOCX/PPTX/XLSX behavior throughout the migration.

## Verified starting point (before Milestone 1)

The existing Vue/Fastify application has Office translation, terminology, text review, corrections/undo, and LibreOffice PDF previews. Those components are reusable; actual Office application fidelity remains a release gate.

The current uncommitted InDesign work adds:

- `src/engine/formats/idml/`: package validation and individual `Content`-node replacement, with untouched identity output preserved byte-for-byte.
- IDML registration, optional Office rendering fields, upload/retention handling, and five synthetic IDML tests.
- A standalone preview evaluation script and `docs/indesign-preview-evaluation.md`.

Known defects and gaps:

- **Translation context bug:** each `Content` node is translated independently. A word styled as `trans` + `lation` is sent as separate fragments. Replace this with paragraph-level canonical units before treating IDML as usable translation support.
- Content nodes with child elements are skipped without a specific inventory. Generic warnings do not account for actual omitted text or identify its location.
- IDML is currently advertised alongside ordinary formats despite its experimental status. There is no capability/qualification gate.
- No native INDD import/export, conversion worker, artifact model, packaged assets/books, DOC handling, generated-reference refresh, or composition-based preflight exists.
- IDML preview is disabled. Optional fields on the existing Office interface do not constitute a renderer-independent pipeline.
- No historical compatibility matrix or real translated InDesign opening checks exist.

Last review checkpoint (2026-12-02): TypeScript checks, lint, production build, and the engine/server suite passed (204 passed, one skipped). These are historical results to rerun after implementation changes, not fidelity certification. Independent review found no documented-standard violations and five specification gaps: missing inputs, missing conversion/artifact architecture, fragmented paragraph context, incomplete coverage findings, and unqualified historical compatibility.

### Private manual and preview evidence

The supplied local corpus is `/Users/shamu/Downloads/JLTC_2017/`. Inspect it in place; keep private documents and generated private outputs outside version control.

It contains `JLTC_2017.indd`, a 76-page body PDF, a cover PDF, and 147 artwork links, approximately 506 MB total. No IDML or packaged fonts were found. The reference PDF identifies InDesign CS6 (Windows) as its creator.

Read `docs/indesign-preview-evaluation.md` when working on previews. The evaluated `@file-viewer/renderer-design@3.3.7` Worker extracted only a 181 × 256 saved thumbnail from this INDD. The library was evaluated separately, not integrated into the product. It supplies neither native story translation nor INDD export. A source thumbnail must never be shown as a rendered translation.

Use the supplied PDF as a visual reference. Obtain an IDML export or native conversion access before claiming a real-manual translation round-trip. Check font availability/licensing and linked assets before evaluating layout.

## Implementation milestones

### 1. Make experimental IDML translation correct and explicitly gated

- Add an experimental capability flag, disabled by default. Advertise IDML as experimental when enabled and validate that capability on submission. Keep ordinary Office formats available.
- Build paragraph-level canonical text using the engine's existing formatting/object marker system. Treat character-style boundaries as formatting, not sentence/word boundaries. Preserve whitespace, literal marker-like text, breaks, tabs, hyperlinks, control characters, and inline objects.
- Reconstruct safely from translated markers, preserving surrounding document XML and unknown structures. Unsafe reconstruction retains the source unit and emits a specific finding.
- Give units deterministic identities tied to story/paragraph location and source revision so corrections/undo rebuild reproducibly.
- Inventory text-bearing structures: threaded stories, tables/cells, notes, parent-page text, anchored frames, captions, hidden/locked stories, and overset text. Include editable hidden/locked text while preserving its state. Identify every supported or skipped category; findings include story/paragraph identity and a bounded source excerpt where available.
- Preserve package safety checks and test duplicate names, traversal, missing references, entity declarations, malformed XML, expanded-size and compression limits. Ensure emitted archives retain required IDML packaging conventions.

**Done when:** mixed-style words/sentences reach the provider intact, reconstruction preserves styles/objects, unsupported content is specifically accounted for, corrections and undo work on IDML, and experimental status is clear before translation. Tests must exercise translation/rebuild behavior, not only direct leaf mutation.

### 2. Introduce source, working document, and artifact lifecycle

- Keep synchronous text parsing inside the engine; add asynchronous import/export orchestration around it. Distinguish source-format identification from working-format parsing and artifact export.
- Define format capabilities for import, translation, render, export, experimental status, and runtime availability. Replace Office-specific requirements in the generic interface with renderer/adapter contracts; retain Office-specific preparation in the Office adapter.
- Persist source format/version, working format, converter/version, source revision, translation/correction revision, and review state. Add a job-owned artifact table containing kind, actual format/MIME, revision, path, size, and publication state.
- Migrate existing jobs without rewriting their files. Retain existing primary-download behavior; add artifact listing and owner-authorized downloads. Extend session capabilities without breaking current clients.
- Use stages `validate → inspect → normalize → translate → rebuild → export → preflight → ready/review required`. Keep processing failure separate from a successful draft that requires review.
- Rebuild corrections from immutable working source plus stored translations. Publish a complete new artifact revision atomically; retain the previous successful revision if export fails. Reject stale concurrent updates.
- Persist translated working results before native export so export retries do not spend translation credits again. Recover interrupted stages explicitly and make retryable conversion/export operations idempotent.
- Make deletion, account removal, expiry, orphan cleanup and backups account for every job artifact and worker temporary file. Prevent publication after deletion/expiry.

**Done when:** existing Office routes/jobs still work after migration, source/working/output formats may differ, failed export can be retried without translation calls, and correction/deletion/restart races have tests.

### 3. Implement native InDesign worker integration

- Use a licensed InDesign Server service deployed separately from the Node application. Check local deployment/version/API feasibility against official Adobe documentation before writing native scripts. Pin the tested engine version.
- Define authenticated operations `inspect`, `normalize`, and `compose`. Requests carry an idempotent operation ID, job/revision ID, input artifact references, target language and cancellation ID. Responses carry actual engine version, output artifact references, structured findings, and page/frame mappings. Never accept caller-supplied executable scripts or arbitrary filesystem paths.
- `inspect`: detect producer/version where available, missing fonts/links, plug-in dependencies, and baseline preflight findings.
- `normalize`: open a copy, export IDML, source PDF, and structural/dependency metadata.
- `compose`: import translated IDML, resolve approved packaged assets, apply target-language metadata, refresh generated contents/references, save native INDD, export PDF, and collect result preflight findings.
- Start with one active conversion per licensed worker. Bound time, memory, disk, page count and output size; support cancellation, worker crash cleanup, and health/capability discovery.
- Resolve assets only from approved job resources. Disable uploaded script execution and document-driven network access. Preserve originals. Use private artifact transfer, owner access controls and normal retention.
- Record engine version, operation duration, failures and finding counts without document text or credentials in logs.

**Done when:** a real manual completes inspect/normalize/compose, opens in InDesign without repair, produces useful page mappings/PDFs, and worker timeout/crash/cancellation/retry tests pass. Stubbed worker tests do not satisfy the real native acceptance gate.

### 4. Qualify one complete manual before broadening support

- Use JLTC_2017 as the first private end-to-end case: inventory dependencies and baseline issues; obtain IDML/native normalization; run an identity round-trip; then perform an explicitly budgeted real translation of representative chapters.
- Compare content/style/object inventories and source/result PDFs. Inspect representative dense pages, tables, styled text, captions, artwork, and notes in InDesign itself.
- Compare result preflight with the source baseline: separate existing problems from new overset text, missing glyphs, substituted fonts, dropped objects, and broken references.
- Make findings navigable by chapter/page/frame/story where available. Unavailable fonts/assets or unsupported plug-ins make fidelity unverified; they cannot produce a clean qualification result.

**Done when:** every expected editable-text category is accounted for, representative translations survive reopening, layout findings are actionable, and a correction plus undo regenerates editable outputs and previews correctly. Store test metadata/results, not private content, in the repo.

### 5. Add packaged documents and INDB books

- Accept a ZIP with a document or book root and linked assets. Detect root candidates; require user selection when multiple independent roots exist. Validate paths, archive limits, references, and filenames including Unicode/case collisions relevant to the worker filesystem.
- Resolve links within the package and preserve relative asset paths. Handle shared assets without unsafe external resolution. List missing or unsupported dependencies before provider work.
- For INDB, inspect chapter order/numbering, normalize and translate each chapter, then recompose book-level numbering, contents and cross-references. Preserve per-chapter retries and translation results.
- Produce a translated package with document/book structure and asset links intact, plus ordered chapter previews. Translate each underlying story once even when reused by frames.
- Keep the ordinary upload limit; add explicit configurable package/expanded-byte limits appropriate to the corpus, with bounded streaming/staging rather than unbounded memory buffers. Document deployment storage needs before enabling large packages.
- Install/activate only approved licensed fonts through the worker's font workflow; uploading a font must not silently authorize installation.

**Done when:** multi-chapter and shared-asset fixtures retain order, numbering and links; failures are locatable/retryable; the private packaged manual opens successfully; all package artifacts obey access and retention rules.

### 6. Implement DOC and complete DOCX fidelity coverage

- Reuse the isolated LibreOffice conversion infrastructure through the new adapter lifecycle. Validate genuine Word binary input; reject encrypted/macro-bearing files with specific actionable errors, consistent with current policy.
- DOC pipeline: inspect/render source → normalize a copy to DOCX → check untranslated normalization → translate → produce DOC and candidate DOCX → reopen/render both → report findings.
- Check normalization before provider charges: sections/page setup, styles, lists, tables, headers/footers, images, text boxes, notes, fields and object presence. Compare structural inventories and baseline rendering; semantic loss blocks translation.
- DOC remains the primary result. Offer DOCX only as a fidelity-reviewed alternative; ambiguous visual differences require explicit user review. Converting lossy working data back to DOC cannot restore formatting. If neither candidate preserves the document sufficiently, keep it as an unverified draft or fail with the specific limitation.
- Keep translation-driven reflow distinct from conversion damage. Define fixture-specific expected invariants and review evidence; a successful conversion command or equal page count is insufficient.
- Audit current DOCX coverage with real manuals. Support Strict Open XML through the same normalization/fidelity gate; preserve/report embedded content the engine cannot translate.

**Done when:** representative DOC/DOCX files open in Microsoft Word without repair, supported formatting/content survives, losses block or require review as specified, and correction/undo refresh the actual selected output format and previews.

### 7. Finish product review and operational behavior

- Use one capability source for upload options, server validation, output selection, experimental status and unavailable-worker explanations. Show detected producer version and intended outputs before translation where inspection permits.
- Extend the existing source/result/text workspace to job artifacts and revisions. Use native composition PDFs for InDesign review; retain text/download access when preview fails.
- Record review state and acknowledgments for the exact artifact revision. New corrections invalidate affected review evidence. Draft downloads remain available and visibly marked; ready requires successful required checks and resolved/acknowledged review findings.
- Provide actionable conversion, font/link, unsupported-feature and worker errors. Preserve useful translation work on export failure; expose retry without another translation charge.
- Keep optional thumbnail/browser viewers distinct from composition previews. Integrate a browser IDML renderer only after real-file fidelity qualification and actual build/runtime-size measurement; it is not a prerequisite for native PDF review.

**Done when:** browser tests cover capabilities, upload, progress, artifact downloads, review findings, correction/undo, stale revisions, preview failure and worker unavailability. Owners alone can access source, working and result artifacts.

### 8. Certify compatibility and release incrementally

- Build a manifest for every InDesign major release active in the fixed target window, plus the supplied CS6 case. Record producer/build, fixture features, required dependencies, worker version, native-open results, exported IDML and target-desktop reopening results.
- Cover minor builds where format/features differ or regressions appear. Distinguish tested, unverified and unsupported versions; publish the matrix and limitations. License or installer unavailability leaves a qualification task outstanding.
- Include mixed styling, RTL/Unicode, expansion, threading, tables, notes, parent pages, anchored objects, generated references, books, missing assets and plug-in-dependent content. Validate unknown structures remain preserved/reported.
- Run all checks required by `CONTRIBUTING.md`, meaningful worker/conversion integration tests, and native application inspections. CI uses synthetic fixtures and mocked/identity translation; live provider checks require an explicit small budget.
- Build/run the deployment container, test migrations and persistence across restart, and verify worker connectivity, fonts, limits, HTTPS/session access, storage, retention and backup/restore.
- Roll out IDML, native InDesign, packaged books, and DOC behind independent capability flags. Keep capability health separate from historical compatibility qualification. Review code and specification compliance again before enabling each production capability.

**Done when:** release claims match the published evidence matrix, all required checks pass, real editable outputs are inspected, and remaining limitations are explicit. A thumbnail, mock worker, synthetic round-trip, or green Office regression suite alone cannot complete this milestone.

## External prerequisites and blocked-work policy

Native acceptance requires a licensed InDesign Server host/service, supported runtime access, licensed fonts, the private manual's dependencies, and historical desktop environments. No native service or historical application access has been established in this checkout.

When a prerequisite is unavailable, record the exact missing dependency and affected gate. Continue the IDML engine, shared lifecycle, DOC work, mocked contracts and offline tests that do not depend on it. Keep native features disabled until real integration passes; never substitute a saved thumbnail or stub response as completion evidence.

## Other backlog retained from the old plan

- Shared phrases and cross-document remembered corrections are not wired into the server.
- Excel/TMX word-list import remains separate; CSV exists.
- Personal-provider-key and administrator company-access changes were committed separately after Milestone 2. Offline tests cover encrypted storage, account isolation, administrator authorization, revocation and per-user quota accounting. Deployment still requires trusted ADMIN_EMAILS and a stable CREDENTIAL_ENCRYPTION_KEY; these checks do not qualify live providers.
- Recovery-directory cleanup remains deferred. `generated/` is recovery material; consult `docs/adr/0001-merge-base.md` before cleanup.
