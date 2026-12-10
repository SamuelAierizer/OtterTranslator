# OtterTranslator

A self-hosted translator for Word (`.docx`), PowerPoint (`.pptx`) and Excel (`.xlsx`). A Vue web app and Fastify server provide password accounts, uploads, translation progress, side-by-side text, corrections with undo, word lists, usage and downloads. The engine preserves Office package structure and formatting; translated text can change pagination or overflow. Review output before distributing it.

## Run locally

Use Node 24 and npm (Node 22.13+ is supported).

```sh
npm ci
cp .env.example .env
# Set MS_TRANSLATOR_KEY and MS_TRANSLATOR_REGION for actual translation.
npm run build
npm run server
```

Open http://localhost:3000 and create an account. Without provider keys the server uses demo mode and leaves text unchanged. Set `DEMO=true` for an explicit offline demo. Set `DEMO=false` to require actual translation. Server commands load `.env`; `npm run dev:web` starts Vite with an API proxy to the server.

Registration defaults to open. Before exposing the server, choose `REGISTRATION=closed` or `REGISTRATION=allowlist` with `EMAIL_ALLOWLIST`, or set `SIGNUP_CODE`. SMTP is optional and enables email sign-in links. Password accounts work without SMTP.

## Personal keys and company usage

Set `DEMO=false` for public translation, `REGISTRATION=open`, and `ADMIN_EMAILS` to the trusted administrator email addresses. Secure those accounts before opening registration. Generate a 32-byte base64 secret for `CREDENTIAL_ENCRYPTION_KEY` (see `.env.example`); retain it across restarts and back it up separately. Losing it makes stored provider keys unreadable.

Account → Translation keys lets users save or remove a Microsoft Translator or Google Cloud Translation key. Keys are encrypted with AES-256-GCM in SQLite and are never returned by the API. Each account stores one selected provider, region and free/paid plan. Personal keys always take priority and never fall back to company keys after failure. Free-plan counters are per user/provider; sharing the same provider key across accounts does not share these counters. Provider billing limits remain authoritative.

Administrators see platform key settings and can grant or revoke company usage for registered users from Account. One saved platform provider takes priority over environment defaults; removing it restores the existing Microsoft/Google environment configuration. Environment key values are never displayed. Administrators always have company access. New accounts have none, including when environment keys exist. Access is checked before submission and again when a queued job starts. Active jobs finish after revocation. Demo mode is offline and bypasses key requirements. LLM review using platform credentials is limited to company-authorized accounts.

## Original and translated page previews

Document pages offer **Side by side**, **Original**, **Translation** and **Text**. Finished documents default to side by side on wide screens; narrow screens show one document at a time. Zoom and linked scrolling are available. Corrections refresh the translated preview automatically; neither preview changes the original download.

Previews use local LibreOffice conversion, not translation credits. Docker includes LibreOffice. For local use, install it (`brew install --cask libreoffice` on macOS), then restart the server. The server discovers `soffice` on PATH or the standard macOS application path; `LIBREOFFICE_PATH` can specify an executable. `PREVIEW=false` disables previews. Missing or failed rendering leaves text comparison and downloads available.

These are PDF renderings, so fonts and pagination can differ from Microsoft Office. Excel follows printable sheet layout rather than an interactive spreadsheet. Previews are capped at the first 300 pages, one conversion at a time, 60 seconds per conversion and 32 MiB per PDF. Preview files share document access controls and retention.

## Verify Microsoft credentials sparingly

```sh
npm run check:provider
# Also works: node scripts/check-provider.ts
```

The default check sends one 11-character Hungarian sentence to Romanian, uses only Microsoft, and records characters in the application's SQLite quota ledger. Rate limits can cause up to three attempts (33 characters). Failed network attempts retain their reservation. It loads `.env` without printing credentials. `--from` and `--to` change language codes; the source sentence remains Hungarian. `npm run check:provider -- --full` explicitly runs the larger marker, sentence and terminology diagnostics and consumes more quota.

## Limits and storage

- Default compressed upload limit: 100 MiB; DOCX, PPTX and XLSX only. Additional ZIP/XML safety limits apply, so large or complex packages may be refused below that size.
- Corrections saved with "Remember for future documents" are kept per person and language pair until removed under Knowledge or with the account. They are used before anything is sent to a translator.
- Documents expire seven days after upload by default (`RETENTION_DAYS`). Deletion and account removal also remove stored document artifacts. Backups and provider-side retention are separate.
- Defaults: two active jobs per user, ten submissions per rolling day, fifty queued jobs globally, two concurrent translations. These are configurable in `.env.example`.
- Run one server replica with persistent SQLite and document storage. The shared provider ledger reserves character usage before requests. Do not run separate deployments against the same provider account and expect their local ledgers to coordinate.

## Deployment

See [deployment](docs/deployment.md) for Docker/Coolify, HTTPS and persistence. The Docker build includes both the server and Vue assets. Use the example configuration as a starting point; do not put secrets into the image.

## Checks

```sh
npm run check
npm run lint
npm test
npm run test:web
npm run build
npx playwright install chromium
npm run test:browser
# With LibreOffice installed, also exercise real PDF rendering:
TEST_PREVIEW_RENDERER=true npm run test:browser
TEST_PREVIEW_RENDERER=true node --test --import tsx test/preview.renderer.test.ts
```

Browser tests use an isolated demo server and spend no provider credits. An existing Chromium executable can be selected using `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. Optional screenshots go to `SHOTS_DIR`. CI runs the offline checks. Enable the optional local hook with `npm run hooks:install`.

## Current scope

Shared phrases across people are unfinished. Word lists import from CSV/TSV, Excel (first sheet) and TMX (entries in the list's two languages), and export as CSV. The `generated/` directory is recovery material, excluded from deployment. [PLAN.md](PLAN.md) tracks remaining release work.

Realistic files still need to be opened and inspected in Word, PowerPoint and Excel. Automated synthetic round-trips do not establish Office compatibility for every document. A tiny Microsoft smoke check verifies credentials and basic translation, not document fidelity.

MIT licensed.

## Experimental IDML

IDML submission is disabled by default. Set `EXPERIMENTAL_IDML=true` to enable it for the web app and CLI. The upload screen labels this capability experimental. Ordinary Office formats remain available.

The adapter translates paragraph text across character styles and preserves inline objects and package assets. It includes story paragraphs regardless of visibility or locking, including threaded/parent-page/anchored-frame stories and nested table cells and notes. Story text beyond frame capacity is included; determining actual overset text requires InDesign. Unsupported text-bearing XML is preserved and reported with a location and bounded excerpt. Raster, outlined and externally linked artwork text is not translated. Source identity output remains byte-identical; translated archives use IDML packaging conventions.

IDML has no composition preview or native preflight. Open results in InDesign to review wrapping, overflow, fonts, links and generated references. Synthetic tests do not establish native compatibility. Existing correction/undo rebuilds use immutable uploaded input; no native INDD support is enabled.

### Translated IDML copies

Export IDML from desktop InDesign, upload it, and choose **Download translated copy** after translation. The download is named `<stem>_translated_<language>.idml`; the uploaded original stays unchanged. Native INDD uploads/conversion and server-rendered InDesign previews are unavailable. The text workspace supports review, corrections and undo.

Every IDML result is a downloadable draft requiring desktop layout review. Reopen the copy in your legitimate desktop InDesign installation with the original linked assets and fonts available. Check wrapping, pagination, overset text, missing glyphs, fonts, links, plug-ins and generated references, then save a new INDD or PDF locally. Checking translation findings does not certify layout. Synthetic tests establish functional behavior only; desktop fidelity remains unverified.

For CLI IDML translation, supply a new output path ending in `.idml`. Existing files and links are rejected before translation providers are constructed. Office CLI output behavior is unchanged.
