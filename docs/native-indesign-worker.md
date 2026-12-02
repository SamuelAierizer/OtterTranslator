# Native InDesign worker boundary (unqualified)

Status, 2026-12-02: client/adapter and offline protocol tests only. No native service, Adobe scripts, licensed execution or real application reopening is implemented or qualified. Production does not construct `NativeAdapter`, accept INDD uploads or enable native exports. The session reports `nativeInDesign.available=false` and `qualified=false`. `EXPERIMENTAL_IDML=false` remains the default. Tests inject the adapter and a stateful synthetic HTTP transport; their PDF/INDD bytes are not usable native output.

## Adobe feasibility and deployment

Official references checked before implementing the boundary:

- [InDesign Server technical requirements](https://helpx.adobe.com/indesign/desktop/get-started/system-and-product-info/adobe-indesign-server-technical-requirements.html): versions 21.3+ list Windows Server 2022/2025 and supported macOS releases, at least 8 GB RAM, and Feature Restricted Licensing online/offline activation. Linux is not listed. Do not put the Adobe runtime into the existing Linux application image.
- [Server overview](https://helpx.adobe.com/indesign/desktop/whats-new/indesign-server-overview.html): identifies 21.6 as the September 2026 release. This is a feasibility reference, not a tested version pin.
- [Adobe developer overview](https://developer.adobe.com/indesign/): documents the Server SDK and SOAP engine. [Adobe's Server example](https://github.com/AdobeDocs/experience-manager-64.en/blob/main/help/assets/indesign.md) describes the private SOAP port. Neither a public SOAP endpoint nor caller-supplied scripts are this application's protocol.
- [Adobe scripting migration guide](https://developer.adobe.com/indesign/uxp/resources/migration-guides/extendscript/) discusses Server script arguments. Desktop UXP DOM examples alone do not establish compatibility with a particular installed Server build.

Missing prerequisites: a separately deployed licensed Server host, confirmed entitlement/activation, service HTTPS endpoint and authentication secret, exact installed engine version/build with matching official Server SDK/API documentation, licensed fonts and approved asset dependencies, and a desktop InDesign environment for repair-free opening checks. No matching local environment/.env configuration names or Adobe installation candidates were found in /Applications, /opt or /usr/local/bin; no secret values were printed. The operator confirmed native access is unavailable.

When supplied, verify those exact SDK APIs before writing fixed, deployed native scripts; record tested engine version AND build and reject any mismatch. Never label the synthetic engine identifiers in tests as a production pin. The service must invoke only its own audited operation implementations over loopback/private SOAP. Adobe's hosted Firefly custom-script API is not the separately licensed service required here.

## Protocol v1

All routes below are on one configured HTTPS origin. Authenticate every request with a deployment secret (`Authorization: Bearer …`), or terminate mutually authenticated TLS in a private gateway. Provision secrets outside source control. The client refuses credential-bearing URLs, paths, query strings, fragments and redirects. Adobe SOAP is inaccessible to application users.

| Route | Contract |
| --- | --- |
| `GET /v1/health` | `protocol:1`, exact `engineVersion`/`engineBuild`, `operations:[inspect,normalize,compose]`, `maxConcurrency:1` |
| `PUT /v1/jobs/:job/artifacts/:sha256?format=:format` | Bounded binary upload; return an opaque artifact descriptor. Idempotent for job/hash/format. Scope objects to the authenticated tenant/job. |
| `POST /v1/operations` | Submit or reconcile the same immutable logical operation. Return its current result envelope. |
| `GET /v1/operations/:operation` | Return the result envelope; never execute on GET. |
| `GET /v1/operations/:operation/artifacts/:artifact` | Private binary transfer, bound to that operation's job and authenticated tenant. |
| `PUT /v1/cancellations/:cancellation` | Idempotent cancellation; acknowledge only after execution is stopped or cancellation is durably recorded. |
| `DELETE /v1/jobs/:job` | Cancel operations, remove all revisions/resources and retain a tombstone rejecting late work/uploads. Idempotent; durable acknowledgment. |

Request fields are exactly `protocol`, `operationId`, `operation`, `jobId`, `revision`, `cancellationId`, `targetLanguage`, `expiresAt`, `inputs`. V1 supports one INDD/IDML input and no arbitrary asset manifest; approved assets must already be bound to the job through the service's resource controls. Packaged upload/book provisioning remains Milestone 5. There are no script, command, path or URL fields. IDs are bounded opaque ASCII tokens. Operation IDs hash the durable lifecycle ID plus operation; normalization uses source revision zero. The server persists input hash/format/language fingerprints and rejects conflicting reuse.

Artifact descriptors contain `id`, `kind`, `format`, `mime`, `size`, `sha256`. Allowed formats are INDD, IDML, PDF and JSON. Result envelopes contain `protocol`, `operationId`, `jobId`, `revision`, `state`, `engineVersion`, `engineBuild`, `durationMs`, `pageCount`, `sourceVersion` (nullable), `artifacts`, `findings`, `mappings`. States: queued/running/complete/failed/cancelled. Findings contain a stable `code`, severity info/warning/error and optional story/page/frame IDs; mappings contain story/frame/page and optional paragraph IDs. Do not return document text in findings or diagnostics. Unknown fields, invalid identities, engine mismatches and invalid artifact hashes/sizes fail closed.

Persist request identity/results before acknowledgment. A lost response must retrieve the same completed output. For failed/cancelled attempts, an explicit identical POST may resume the same logical operation with a fresh bounded internal attempt; it cannot change the fingerprint or rerun a completed operation. Job deletion tombstones always win. Do not automatically retry pre-checkpoint translation; the existing queue explicitly marks it interrupted. Export checkpoint recovery never creates a provider backend.

## Required native operation behavior (not yet implemented)

- Inspect a disposable copy: actual producer/version when available, missing fonts/links, plug-in dependencies, baseline preflight and structural locations. Unknown producer is null, never inferred from filenames.
- Normalize a copy: IDML working document (`kind:idml`), source composition PDF (`preview-source`) and dependency/structure JSON (`metadata`). Return findings/mappings from actual native composition.
- Compose translated IDML: resolve only approved job assets, apply target-language metadata, refresh generated contents/references, save installed-version native INDD (`primary`), IDML (`idml`) and composition PDF (`preview-result`); return preflight findings and useful mappings. Never silently apply fitting remedies.

The adapter preserves inspection metadata, adds native-report JSON with engine/build/duration/findings/mappings, and makes warning/error result findings require review. Downloads stay available as drafts. These are contract expectations, not evidence that native operations have run.

## Isolation, limits and recovery requirements

The service needs a durable queue with exactly one active conversion per licensed worker, an unprivileged service identity, private disk, an isolated disposable engine process/profile and a supervisor capable of killing a stalled/crashed engine. Deny document-driven network access using host controls; disable uploaded scripts and document automation hooks. Resolve links only from approved job resources. Do not install uploaded fonts or follow arbitrary absolute paths. Preserve originals.

Initial ceilings requiring native measurement: inspect 120 seconds; normalize/compose 300 seconds including transfers; 300 pages; 100 MiB per artifact; 1 GiB total operation storage; 4 GiB engine memory. Host supervision must enforce memory/disk/page/output limits independently of scripts, reap process trees, clean abandoned work and restart unhealthy engines. The Node client bounds HTTP calls to 15 seconds, metadata responses to 1 MiB, artifact reads to 100 MiB, result counts and aggregate declared outputs to 1 GiB. Adapter deadlines and AbortSignal cancellation bound waiting; these cannot enforce a remote engine's memory or execution behavior.

Use automatic remote expiry no later than the transmitted `expiresAt` job retention deadline (default seven days), and remove abandoned unattached uploads within one hour. Reject expired operations and enforce expiry independently while the application is disconnected. App-side journal rows deliberately have no cascading job foreign key: deletion leaves durable cleanup intent after local job/artifact removal. Adapter maintenance at startup, every minute and shutdown retries remote cancellation/deletion; disconnected cleanup relies on worker expiry. Journal records are bound to a hash of the configured service origin. A different endpoint cannot acknowledge their cleanup. Keep maintenance for the original service configured while tombstones remain, even if conversion is disabled; preserve the service operation store when replacing its host.

Log only operation/job IDs, exact engine/build, duration, fixed failure codes and finding counts; never credentials, raw worker exceptions or document text. The local journal stores these metrics plus opaque artifact descriptors/request fingerprints, not document bytes. Back up it with the existing closed database/artifact backup, and include the worker's durable operation store and private artifacts in a coordinated restore. Do not restore deleted documents from backup into a public service.

## Acceptance still blocked

Offline preparation now includes a [metadata comparator and synthetic evidence example](indesign-qualification.md). It checks inventory/dependency differences, findings and revision-bound evidence records without executing native operations. Its qualification output is always unverified. It cannot supply any of the native acceptance evidence below. The operator reconfirmed unavailable prerequisites on 2026-12-02; no exact installed build/SDK, authenticated service, licensed dependencies or desktop reopening environment has been supplied.

Real manual inspect/normalize/compose, repair-free desktop opening, useful actual page/frame mappings and composition PDFs, native script/API correctness, font/link/plugin inventory, generated-reference refresh, host resource enforcement, disabled automation/network access and real engine timeout/crash/cancellation/retry remain untested. No native capability can be enabled based on synthetic tests, saved thumbnails or health alone. Use synthetic documents/offline providers first. Private-manual execution needs explicit authorization; paid translation and Milestone 4 work are not authorized by this milestone's offline implementation.
