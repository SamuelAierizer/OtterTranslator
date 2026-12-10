# Functional IDML translation copies and Office translation

Updated: 2026-12-02. The active delivery plan is now **IDML upload → translate a separate copy → download IDML → user reopens/checks it in desktop InDesign**. The application does not need an Adobe Server license for this workflow. The user supplies an IDML export and uses their own legitimate desktop InDesign access for opening, layout checks and PDF/INDD saving. No native Adobe runtime runs on our server.

This delivery decision supersedes the earlier requirement to finish native Milestone 3 before delivering useful IDML support. Historical checkpoints below remain evidence of what was actually implemented; their old “next step” instructions are historical, not the current work order. Native integration remains incomplete and deferred, not silently marked complete.

## Start here

1. Read `CONTRIBUTING.md`, inspect `git status --short`, and preserve existing changes. Milestones 1 and 2 and the account/provider changes are committed separately. Preserve any subsequent working-tree changes and establish ownership before staging or committing.
2. Read the current format registry, IDML adapter/tests, queue, workspace correction flow, preview service, and retention code. Inspect implementation before treating an item below as complete.
3. **P1 is implemented; see its evidence checkpoint below. Stop here for this delivery.** P2 requires separately authorized user-exported IDML and desktop operator access. Do not begin private-document processing or deferred native/book/DOC work.
4. After each phase, update this file with implemented behavior, checks actually run, unresolved limitations, and the next step. Commit phase-owned changes separately. Keep IDML experimental/default-disabled until the explicit P3 rollout decision; native capabilities remain disabled independently.

## Live Microsoft Translator checkpoint — 2026-12-09

The first live provider calls ran with a Microsoft key in the gitignored `.env`. Plain-text mode lost formatting markers in 3 of 8 diagnostic sentences (F-23); paragraphs with markers now travel in HTML mode, and the diagnostic accepts 8 of 8. Pandoc-generated Romanian DOCX/PPTX files and a hand-built XLSX were translated ro → hu through the CLI. Headings, bold runs, the hyperlink, the footnote, tables, the speaker note, shared/rich/inline cell strings, the formula and the sheet names all came back translated, with structure intact. One cosmetic issue is open (F-24). About 3,900 of the 2,000,000 monthly F0 characters were used: 3,591 in the local ledger plus a 298-character direct API probe. Opening the outputs in Word, Excel and PowerPoint/Keynote is still a manual check. Headers/footers, text boxes and real customer documents were not part of this run.

## Active delivery plan — no Adobe runtime on our server

### P1. Deliver a safe, usable translated-IDML-copy workflow — implemented

- Reuse the existing paragraph IDML engine and revisioned lifecycle. With `EXPERIMENTAL_IDML=true`, a user can upload IDML, translate supported text, review/edit/undo it, and download a separately named IDML copy. Default-disabled behavior remains unchanged. INDD uploads remain unavailable with actionable guidance to export IDML in desktop InDesign first; do not promise INDD conversion or server-rendered InDesign PDFs.
- Preserve the uploaded source byte-for-byte until explicit deletion/expiry, including across translation, correction/undo, export retry and restart. Retain the immutable working source; rebuild every result from it plus accepted translations. Never overwrite source/artwork or follow external asset links to rewrite local files. Keep geometry, styles, object identities, unknown structures, embedded asset bytes and link references intact except supported text edits; report skipped text/unsafe reconstruction. Linked artwork still needs the user's original assets when reopening the copy. Deletion must still remove all job-owned copies and prevent late publication.
- Make the primary IDML download filename explicitly a copy: `<sanitized-stem>_translated_<target-language>.idml`. Keep Office naming behavior. Show “Download translated copy” for IDML and explain that the original stays unchanged. Artifact-revision downloads must also remain distinct from the original name. Preserve owner checks and actual MIME/format metadata.
- Close the CLI overwrite gap: IDML output must be a new file, never input or an existing destination, including symlink/hardlink aliases. Validate/reserve the output exclusively before provider construction or any charge; write through that reserved handle, and remove only the owned incomplete output on failure. Reject collisions without changing existing bytes. Apply this guard to IDML only in P1 to preserve existing Office CLI behavior. The caller still supplies the output path; help/errors explain the new-file requirement.
- Before submission and in the result workspace, explain the workflow in plain language: export IDML from InDesign, upload it, download the translated copy, reopen it with the original assets/fonts available, check layout, then save a new INDD/PDF locally. Translation can change wrapping/pagination. The server cannot verify overset, missing glyphs, fonts, links, plug-ins or generated references; these need desktop review. Do not use blanket “document complete” or fidelity-guarantee messaging for IDML.
- Use the existing text workspace when composition previews are unavailable. Show a specific IDML preview/reopening explanation; do not substitute thumbnails or invent rendered pages. Keep source/result text access, corrections and download usable. No renderer integration, asset/font upload, PDF upload or desktop automation is required for P1.
- Keep IDML results downloadable as `review_required` drafts pending external layout review. Record that requirement through the existing adapter/preflight lifecycle without constructing the native adapter. Checking translation findings must not clear the layout-review requirement; correction/undo retains it. Do not add a desktop-review acknowledgment API in P1. Office ready/review rules stay unchanged.
- Preserve provider authorization, quotas, charge-free post-checkpoint export retries, stale-write rejection, atomic complete-revision publication, restart recovery, owner access and deletion/expiry safety. Do not change the provider contract or silently retry interrupted pre-checkpoint translation.

**Acceptance:** synthetic end-to-end IDML translation produces actual changed story XML in a separate downloadable archive; source SHA-256 stays identical; styles/objects/non-text entries survive. Correction and undo regenerate the right copy and reject stale edits. Export retry/restart does not call a provider again after checkpoint. Copy names are safe/distinct; CLI same-path/existing-file/symlink/hardlink attempts fail before provider calls. Browser tests cover opt-in/off behavior, workflow notices, text fallback, draft status and translated-copy download. Run every CONTRIBUTING check plus opt-in IDML browser regression. Synthetic evidence establishes functional behavior only; desktop fidelity remains unverified. Stop after P1, update this plan and commit; do not process private documents or spend live credits.

### P1 implementation evidence — 2026-12-02

Implemented the opt-in translated-copy workflow without constructing a native adapter or running Adobe software. IDML remains default-disabled; native session capabilities remain unavailable/unqualified.

- Primary downloads use `<sanitized-stem>_translated_<target-language>.idml`; translated artifact downloads include `_r<revision>`. Actual MIME and owner checks remain intact. Office primary names remain unchanged.
- IDML identity-adapter preflight requires external layout review. Draft downloads remain usable; checking every translation finding cannot clear `review_required`. Correction and undo retain this requirement.
- The CLI exclusively reserves IDML output before database/provider initialization, writes through that handle, and removes only its owned incomplete output on failure. Same-path, existing-file, symlink, hardlink and dangling-link destinations are rejected without changing existing bytes. Office output behavior is unchanged.
- Upload/workspace/help/docs explain exporting IDML, preserving originals, downloading/reopening copies with original linked assets/fonts, desktop layout checks and saving new INDD/PDF files locally. INDD uploads explain exporting IDML first. IDML uses the text workspace, with corrections/undo and no invented composition previews or blanket completion claim.
- Synthetic lifecycle evidence proves actual changed story XML, stable source and immutable working-source SHA-256, preserved style/object identities, geometry, non-text bytes and external link references. It exercises checking findings, correction, undo, stale rejection, failed export and restart/retry without another translation call or usage change, revision downloads, owner isolation and deletion. Existing lifecycle/provider tests continue covering authorization, checkpoint recovery, atomic publication and deletion/account/expiry races.

Validation: Node 24.18.0; `npm ci`, `npm run check`, `npm run lint`, `npm test` (248 passed, one optional renderer test skipped), `npm run test:web` (four passed), and `npm run build` passed. Final focused CLI/IDML lifecycle checks passed all four tests, including malformed-input cleanup and translated artifact revision names. `git diff --check` passed.

Browser validation: `npm run test:browser` passed five tests with two expected skips (opt-in IDML translation and optional real Office renderer). `EXPERIMENTAL_IDML=true npm run test:browser -- e2e/idml.spec.ts` passed both tests. The opt-in case verifies workflow notices, text fallback, draft status, translated-copy naming and actual downloaded XML after translation, correction and undo; the default run verifies upload refusal. Tests used installed Chromium headless shell 1208 via `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`; localhost binding required sandbox escalation after an initial EPERM. The browser IDML translator is an injected deterministic offline provider; Office keeps its existing demo provider.

Limitations: synthetic evidence establishes functional behavior only. Desktop InDesign reopening, repair-free opening, layout/fidelity, fonts/assets/plug-ins, overset/glyphs, generated references and historical version compatibility remain unverified. Linked assets are not fetched or rewritten. No private documents were accessed and no live translation credits were spent. The inherited pre-checkpoint interruption limitation remains: an explicit translation retry can spend credits; checkpointed export retries do not.

Stopped after P1. P2 needs separately authorized user-exported IDML and legitimate desktop operator access with dependencies; no P2 or deferred milestone work began.

### P2. Validate the copy workflow with a user-supplied real IDML export

- Obtain explicit authorization before reading/processing JLTC_2017. Have the user or an authorized desktop operator export an IDML copy; no native service is required. Keep original INDD, source IDML, fonts/assets and all generated copies outside version control. Never save over originals. No IDML export or desktop access is assumed available now.
- Inventory producer/build when known, editable-text categories, fonts/assets/plug-ins and baseline layout problems. Run an offline identity round-trip first. Have the operator reopen that copy in desktop InDesign, check content/style/object preservation and export comparison PDFs locally. Missing dependencies leave fidelity unverified; they do not justify a clean result.
- After a separately approved provider/character or cost budget, translate representative chapters and inspect dense pages, tables, styling, captions, notes, artwork, hidden/locked and threaded text. Account for the complete manual's editable text, including unsupported/preserved categories. Separate baseline defects from introduced overflow, missing glyphs, substitutions, object loss and broken references. The operator updates/checks generated contents and references in the copy; the server does not claim to refresh them.
- Test one app correction and undo, download each revision as a copy, and have the operator reopen and export its PDF locally. Record actual desktop version/build, source/output hashes, revision IDs and content-free review outcomes. Use a simple manual-IDML evidence record; the existing native-worker comparator's INDD/PDF/server gates are optional reference tooling, not prerequisites for this workflow. Do not mislabel manual evidence as native-service qualification.

**Acceptance:** an authorized real manual's identity copy opens without repair; representative translated content and correction/undo copies survive reopening; every expected editable-text category is accounted for; layout findings and remaining limitations are actionable. Store approved metadata only. If export/operator access or budget is missing, record that exact P2 gate and stop; P1 remains independently usable as an experimental workflow.

### P2 prerequisite checkpoint — 2026-12-03

**Blocked at the authorized real-IDML-export gate.** The user confirmed that an export is not available yet and that a legitimate desktop InDesign operator is available. The operator's actual version/build and completeness of the required fonts/assets/plug-ins remain unrecorded and unverified.

- Resume only after the user supplies a real IDML export at an exact path outside version control and explicitly authorizes reading and offline processing that export. This does not authorize access to JLTC_2017 or any other private documents.
- Preserve originals byte-for-byte; keep private inputs and generated outputs outside version control. Start with an offline identity round-trip to a distinctly named copy, record actual source/output hashes, and obtain desktop reopening and layout/content findings before proceeding.
- Live translation requires separate explicit provider/character or cost-budget authorization; none has been supplied. Subsequent translated, correction and undo copies require desktop reopening, with actual revisions, hashes, desktop version/build, findings and limitations recorded without private content.

No private documents were accessed, no copies were generated, no desktop fidelity evidence was established, and no live provider credits were spent. P1 remains committed at `0d43453`. IDML remains experimental/default-disabled; native features remain disabled. No deferred native/book/DOC work began, and no application behavior changed.

Validation for this documentation-only checkpoint: `git diff --check` and staged-diff inspection. Application and browser checks were not rerun because no code changed. Stop at this gate pending the authorized export.

### P3. Release the verified IDML-copy workflow incrementally

- Publish the tested desktop/export versions and limitations. Broad 2016–2026 compatibility and CS6 remain qualification targets, not claims or prerequisites for a narrowly described experimental release. Mark untested versions unverified.
- Verify deployment migrations, persistence, retention, backup/restore, HTTPS/session access and owner isolation. Run CONTRIBUTING checks and Office regressions. Confirm downloaded copies and the manual review instructions in the deployed workflow.
- Make an explicit rollout decision based on P1/P2 evidence. IDML may remain opt-in for an experimental release; any later default-enabling change must keep layout review disclosures and must never enable native capabilities. Preserve the supported Office workflow.

**Acceptance:** a user can follow the documented IDML-copy workflow without our owning/running InDesign Server, and release claims match actual tests and desktop evidence. Automatic INDD import/export, composition previews, packaged books, server font installation and broad historical certification remain deferred.

## Historical implementation checkpoints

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
| IDML — active | Separate translated IDML copy; user saves new INDD/PDF locally | Functional copy safety/text review in P1; user-operated desktop fidelity checks in P2 |
| INDD — deferred | IDML, INDD saved by a future installed worker, and PDF previews | Licensed native import/composition worker available and tested; not a dependency of P1–P3 |
| Packaged document/book — deferred | Translated document/book package with assets, plus chapter previews | Preserve asset paths, chapter order, numbering, contents and cross-references |

- Long-term compatibility target: InDesign releases used between December 2016 and December 2026, plus the supplied CS6 case. Record exact producing application/build rather than deriving it from a document's name or date. P1–P3 release claims cover only actual tested export/reopening versions; this broad target does not block a limited release.
- Active outputs are IDML copies, not native INDD. Users reopen/check them and save separate INDD/PDF copies locally. Any future native INDD output targets its installed worker version; native save-back to every historical version is outside the contract. Qualify actual IDML reopening rather than assuming interchange preserves every feature.
- Preserve geometry, paragraph/character styles, and artwork by default. Translation may change wrapping and pagination. In the active IDML-copy workflow, report supported structural/text findings and leave overflow/layout assessment to desktop review; future native composition may report it automatically. Apply fitting remedies only through explicit user choice.
- Editable document text is in scope. Raster image text, outlined lettering, and text inside externally linked artwork remain preserved assets with specific coverage findings, unless a later feature explicitly translates them.
- Separate editions of a manual are independent jobs. Cross-edition translation memory, OCR, an InDesign layout editor, and translation of arbitrary plug-in objects are separate work.
- Retain current DOCX/PPTX/XLSX behavior throughout the migration.

## Verified starting point (before Milestone 1)

The existing Vue/Fastify application has Office translation, terminology, text review, corrections/undo, and LibreOffice PDF previews. Those components are reusable; actual Office application fidelity remains a release gate.

At that historical starting point, the then-uncommitted InDesign work added (later checkpoints supersede these implementation descriptions):

- `src/engine/formats/idml/`: package validation and individual `Content`-node replacement, with untouched identity output preserved byte-for-byte.
- IDML registration, optional Office rendering fields, upload/retention handling, and five synthetic IDML tests.
- A standalone preview evaluation script and `docs/indesign-preview-evaluation.md`.

Defects and gaps at that historical starting point (not a current open-issue list):

- **Translation context bug:** each `Content` node is translated independently. A word styled as `trans` + `lation` is sent as separate fragments. Replace this with paragraph-level canonical units before treating IDML as usable translation support.
- Content nodes with child elements are skipped without a specific inventory. Generic warnings do not account for actual omitted text or identify its location.
- IDML is currently advertised alongside ordinary formats despite its experimental status. There is no capability/qualification gate.
- No native INDD import/export, conversion worker, artifact model, packaged assets/books, DOC handling, generated-reference refresh, or composition-based preflight exists.
- IDML preview is disabled. Optional fields on the existing Office interface do not constitute a renderer-independent pipeline.
- No historical compatibility matrix or real translated InDesign opening checks exist.

Last review checkpoint (2026-12-02): TypeScript checks, lint, production build, and the engine/server suite passed (204 passed, one skipped). These are historical results to rerun after implementation changes, not fidelity certification. Independent review found no documented-standard violations and five specification gaps: missing inputs, missing conversion/artifact architecture, fragmented paragraph context, incomplete coverage findings, and unqualified historical compatibility.

### Private manual and preview evidence

The supplied local corpus is `/Users/shamu/Downloads/JLTC_2017/`. Reading/processing it still requires explicit authorization. Once authorized, inspect it in place and keep private documents/generated outputs outside version control. The following inventory is previously recorded evidence, not permission for new access.

It contains `JLTC_2017.indd`, a 76-page body PDF, a cover PDF, and 147 artwork links, approximately 506 MB total. No IDML or packaged fonts were found. The reference PDF identifies InDesign CS6 (Windows) as its creator.

Read `docs/indesign-preview-evaluation.md` when working on previews. The evaluated `@file-viewer/renderer-design@3.3.7` Worker extracted only a 181 × 256 saved thumbnail from this INDD. The library was evaluated separately, not integrated into the product. It supplies neither native story translation nor INDD export. A source thumbnail must never be shown as a rendered translation.

After authorization, use the supplied PDF as a visual reference. For P2 obtain a user-exported IDML copy and desktop operator access before claiming a real-manual round-trip. Native conversion access is optional and deferred. Check font availability/licensing and linked assets before evaluating layout.

## Original milestone requirements — completed foundations and deferred roadmap

Milestones 1–2 document the implemented foundation. Native Milestones 3–4 remain incomplete/deferred and are not dependencies of active P1–P3. Milestones 5–8 are future work, not the next implementation assignment. P2 above qualifies the manual IDML-copy workflow separately from native-service acceptance; neither evidence type substitutes for the other.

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

### 3. Implement native InDesign worker integration — deferred

- Use a licensed InDesign Server service deployed separately from the Node application. Check local deployment/version/API feasibility against official Adobe documentation before writing native scripts. Pin the tested engine version.
- Define authenticated operations `inspect`, `normalize`, and `compose`. Requests carry an idempotent operation ID, job/revision ID, input artifact references, target language and cancellation ID. Responses carry actual engine version, output artifact references, structured findings, and page/frame mappings. Never accept caller-supplied executable scripts or arbitrary filesystem paths.
- `inspect`: detect producer/version where available, missing fonts/links, plug-in dependencies, and baseline preflight findings.
- `normalize`: open a copy, export IDML, source PDF, and structural/dependency metadata.
- `compose`: import translated IDML, resolve approved packaged assets, apply target-language metadata, refresh generated contents/references, save native INDD, export PDF, and collect result preflight findings.
- Start with one active conversion per licensed worker. Bound time, memory, disk, page count and output size; support cancellation, worker crash cleanup, and health/capability discovery.
- Resolve assets only from approved job resources. Disable uploaded script execution and document-driven network access. Preserve originals. Use private artifact transfer, owner access controls and normal retention.
- Record engine version, operation duration, failures and finding counts without document text or credentials in logs.

**Done when:** a real manual completes inspect/normalize/compose, opens in InDesign without repair, produces useful page mappings/PDFs, and worker timeout/crash/cancellation/retry tests pass. Stubbed worker tests do not satisfy the real native acceptance gate.

### 4. Qualify one complete manual through the native service — deferred

- Use JLTC_2017 as the first private end-to-end case: inventory dependencies and baseline issues; obtain IDML/native normalization; run an identity round-trip; then perform an explicitly budgeted real translation of representative chapters.
- Compare content/style/object inventories and source/result PDFs. Inspect representative dense pages, tables, styled text, captions, artwork, and notes in InDesign itself.
- Compare result preflight with the source baseline: separate existing problems from new overset text, missing glyphs, substituted fonts, dropped objects, and broken references.
- Make findings navigable by chapter/page/frame/story where available. Unavailable fonts/assets or unsupported plug-ins make fidelity unverified; they cannot produce a clean qualification result.

**Done when:** every expected editable-text category is accounted for, representative translations survive reopening, layout findings are actionable, and a correction plus undo regenerates editable outputs and previews correctly. Store test metadata/results, not private content, in the repo.

### 5. Add packaged documents and INDB books — deferred

- Accept a ZIP with a document or book root and linked assets. Detect root candidates; require user selection when multiple independent roots exist. Validate paths, archive limits, references, and filenames including Unicode/case collisions relevant to the worker filesystem.
- Resolve links within the package and preserve relative asset paths. Handle shared assets without unsafe external resolution. List missing or unsupported dependencies before provider work.
- For INDB, inspect chapter order/numbering, normalize and translate each chapter, then recompose book-level numbering, contents and cross-references. Preserve per-chapter retries and translation results.
- Produce a translated package with document/book structure and asset links intact, plus ordered chapter previews. Translate each underlying story once even when reused by frames.
- Keep the ordinary upload limit; add explicit configurable package/expanded-byte limits appropriate to the corpus, with bounded streaming/staging rather than unbounded memory buffers. Document deployment storage needs before enabling large packages.
- Install/activate only approved licensed fonts through the worker's font workflow; uploading a font must not silently authorize installation.

**Done when:** multi-chapter and shared-asset fixtures retain order, numbering and links; failures are locatable/retryable; the private packaged manual opens successfully; all package artifacts obey access and retention rules.

### 6. Implement DOC and complete DOCX fidelity coverage — separate future work

- Reuse the isolated LibreOffice conversion infrastructure through the new adapter lifecycle. Validate genuine Word binary input; reject encrypted/macro-bearing files with specific actionable errors, consistent with current policy.
- DOC pipeline: inspect/render source → normalize a copy to DOCX → check untranslated normalization → translate → produce DOC and candidate DOCX → reopen/render both → report findings.
- Check normalization before provider charges: sections/page setup, styles, lists, tables, headers/footers, images, text boxes, notes, fields and object presence. Compare structural inventories and baseline rendering; semantic loss blocks translation.
- DOC remains the primary result. Offer DOCX only as a fidelity-reviewed alternative; ambiguous visual differences require explicit user review. Converting lossy working data back to DOC cannot restore formatting. If neither candidate preserves the document sufficiently, keep it as an unverified draft or fail with the specific limitation.
- Keep translation-driven reflow distinct from conversion damage. Define fixture-specific expected invariants and review evidence; a successful conversion command or equal page count is insufficient.
- Audit current DOCX coverage with real manuals. Support Strict Open XML through the same normalization/fidelity gate; preserve/report embedded content the engine cannot translate.

**Done when:** representative DOC/DOCX files open in Microsoft Word without repair, supported formatting/content survives, losses block or require review as specified, and correction/undo refresh the actual selected output format and previews.

### 7. Finish broader product review and native operational behavior — deferred

- Use one capability source for upload options, server validation, output selection, experimental status and unavailable-worker explanations. Show detected producer version and intended outputs before translation where inspection permits.
- Extend the existing source/result/text workspace to job artifacts and revisions. Use native composition PDFs for InDesign review; retain text/download access when preview fails.
- Record review state and acknowledgments for the exact artifact revision. New corrections invalidate affected review evidence. Draft downloads remain available and visibly marked; ready requires successful required checks and resolved/acknowledged review findings.
- Provide actionable conversion, font/link, unsupported-feature and worker errors. Preserve useful translation work on export failure; expose retry without another translation charge.
- Keep optional thumbnail/browser viewers distinct from composition previews. Integrate a browser IDML renderer only after real-file fidelity qualification and actual build/runtime-size measurement; it is not a prerequisite for native PDF review.

**Done when:** browser tests cover capabilities, upload, progress, artifact downloads, review findings, correction/undo, stale revisions, preview failure and worker unavailability. Owners alone can access source, working and result artifacts.

### 8. Certify broad compatibility and native release — deferred

- Build a manifest for every InDesign major release active in the fixed target window, plus the supplied CS6 case. Record producer/build, fixture features, required dependencies, worker version, native-open results, exported IDML and target-desktop reopening results.
- Cover minor builds where format/features differ or regressions appear. Distinguish tested, unverified and unsupported versions; publish the matrix and limitations. License or installer unavailability leaves a qualification task outstanding.
- Include mixed styling, RTL/Unicode, expansion, threading, tables, notes, parent pages, anchored objects, generated references, books, missing assets and plug-in-dependent content. Validate unknown structures remain preserved/reported.
- Run all checks required by `CONTRIBUTING.md`, meaningful worker/conversion integration tests, and native application inspections. CI uses synthetic fixtures and mocked/identity translation; live provider checks require an explicit small budget.
- Build/run the deployment container, test migrations and persistence across restart, and verify worker connectivity, fonts, limits, HTTPS/session access, storage, retention and backup/restore.
- Roll out IDML, native InDesign, packaged books, and DOC behind independent capability flags. Keep capability health separate from historical compatibility qualification. Review code and specification compliance again before enabling each production capability.

**Done when:** release claims match the published evidence matrix, all required checks pass, real editable outputs are inspected, and remaining limitations are explicit. A thumbnail, mock worker, synthetic round-trip, or green Office regression suite alone cannot complete this milestone.

## External prerequisites and blocked-work policy

Active P1 does not require an Adobe license/runtime on our server. P2 needs an authorized user-exported IDML and an operator with legitimate desktop InDesign access and the required fonts/assets. Missing desktop evidence limits fidelity claims, not implementation of the synthetic functional workflow. Live provider use still requires explicit budget authorization.

Deferred native acceptance requires a licensed InDesign Server host/service, supported runtime access, licensed fonts, the private manual's dependencies, and historical desktop environments. No native service or historical application access has been established in this checkout.

When a prerequisite is unavailable, record the exact missing dependency and affected gate. Continue active P1 without waiting for native infrastructure. Stop at the next external P2 gate when necessary; do not use that block to start deferred native/book/DOC scope. Keep native features disabled until real integration passes; never substitute a saved thumbnail or stub response as completion evidence.

## Other backlog retained from the old plan

- Remembered corrections are wired in (opt-in per save, listed and removable under Knowledge, forgotten on undo). Shared phrases across people are still not wired into the server.
- Word lists import from CSV/TSV, Excel (first sheet) and TMX (2026-12-10).
- Personal-provider-key and administrator company-access changes were committed separately after Milestone 2. Offline tests cover encrypted storage, account isolation, administrator authorization, revocation and per-user quota accounting. Deployment still requires trusted ADMIN_EMAILS and a stable CREDENTIAL_ENCRYPTION_KEY; these checks do not qualify live providers.
- The recovered `generated/` material is no longer in the working tree (the directory was empty; removed 2026-12-10). `docs/adr/0001-merge-base.md` keeps the history.
