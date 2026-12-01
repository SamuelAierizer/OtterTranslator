# Deploy OtterTranslator

Build one Fastify server serving the compiled Vue app. Run one replica: SQLite, the queue and the usage ledger are local. The runtime includes LibreOffice Writer, Impress and Calc for DOCX/PPTX/XLSX page previews. The same server serves owner-protected PDFs.

## Docker and Coolify

1. Copy `.env.example` to `.env`; configure provider credentials, `ORIGIN` and registration policy. Password sign-in needs no SMTP.
2. Set `ORIGIN` to the exact public HTTPS origin. Terminate TLS at the reverse proxy. Configure `TRUST_PROXY` only for trusted proxy addresses/topology.
3. Run `docker compose up --build -d`. Compose binds port 3000 to loopback. In Coolify, expose container port 3000 through its proxy and supply environment settings through Coolify.
4. Persist `/data` as a named volume. Both `/data/app.db` and `/data/outputs` are required. Preserve the quota ledger when recreating containers.
5. Check `/healthz`, create an account, upload a small file, download it, and restart the container to verify persistence.

The build stage installs build dependencies and compiles TypeScript and Vue. The runtime contains production dependencies, server output and `web/dist`, runs as the unprivileged Node user and drops Linux capabilities through Compose. `.env`, local documents, recovery files and local runtime data are excluded from the build context.

Compose currently allows 1 CPU and 2 GiB RAM; Node's heap is capped at 512 MiB. These limits need measurement with representative documents. Lower upload limits or concurrency if necessary; archive expansion and LibreOffice conversion consume more memory than compressed file size suggests.

## Access and retention

Use `REGISTRATION=closed` after provisioning accounts, or `REGISTRATION=allowlist` with `EMAIL_ALLOWLIST`. A `SIGNUP_CODE` can additionally gate registration. Configure SMTP only when email sign-in links are wanted.

Document retention defaults to seven days, configurable with `RETENTION_DAYS`. Application cleanup does not delete backups or data retained by translation providers. Back up the database and artifact directory consistently, protect backups as document data, and test restoration. Do not expose SQLite or the artifact directory through an external file server.

## Operational checks

Monitor disk space, process memory, failed jobs, provider quota and cleanup errors. Confirm that HTTP routes cannot retrieve another account's files. Running jobs interrupted by restart need an explicit retry; do not automatically repeat real translations when investigating an outage.

`npm run check:provider` sends only eleven characters by default. It is a manual diagnostic, never a health check. CI and the Docker health check do not call providers.

## Verification still required

The Docker daemon was unavailable during the current local maintenance pass. A successful image build and container smoke test remain release requirements, as do HTTPS/session validation on the target deployment and representative Office-opened output checks.

## Preview rendering

`PREVIEW` defaults to enabled when a LibreOffice executable is found. Set `PREVIEW=false` to disable it, or `LIBREOFFICE_PATH` to override executable discovery. Restart the server after installing the renderer or changing these settings. No provider API is called to generate a preview.

Conversions use temporary copies, isolated disposable Office profiles, prepared Office packages with foreign content removed, no inherited provider credentials, a single conversion queue, a 60-second timeout and 32 MiB PDF cap. Exports show the first 300 pages. Temporary conversion files are removed when the process completes, fails or is cancelled during graceful shutdown. A host crash can leave OS temporary files; normal host temporary-directory cleanup should cover them. The renderer runs as the app's unprivileged user, not in a separate OS sandbox.

PDFs and cache stamps live alongside each document and are removed on deletion/account removal/expiry. Correcting a translation invalidates only its translated preview. Rendering failures never invalidate the translated Office download. Fonts and pagination may differ from Microsoft Office; use Office for final fidelity checks. Excel uses printable sheet layout.

The export switches follow the [LibreOffice PDF export documentation](https://help.libreoffice.org/latest/en-US/text/shared/guide/pdf_params.html).
