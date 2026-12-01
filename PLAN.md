# Release plan

The engine, Fastify server and Vue app are merged. DOCX/PPTX/XLSX, password accounts, text workspace, corrections/undo, CSV word lists and usage are implemented. Recovery decisions are in docs/adr/0001-merge-base.md; detailed merge history remains in .scratch/merge/handoff.md.

## Current maintenance pass

- Repair provider script loading and add a minimal, usage-recorded Microsoft smoke check.
- Apply DevOtter branding and self-hosted fonts; default light with explicit Dark/System choices.
- Fix Docker's frontend build/runtime files and update current setup/deployment documentation.
- Add Vue regression tests, browser correction/download/undo coverage and appearance coverage.
- Add linting, CI and an optional pre-commit check.
- Do not advertise unfinished page preview or personal keys as available.

## Release gates

- Run all offline checks after the final changes.
- Build/run the container and confirm persistence across restart on a Docker-enabled host.
- Inspect real translated files in Word, PowerPoint and Excel: no repair prompts, intact formatting/formulas/links, acceptable overflow/pagination. Use small files and explicitly budget provider calls.
- Check the target deployment's HTTPS, sessions, proxy configuration, storage, retention and backups.
- Complete code and module-design reviews.

## Features still unfinished

- Personal provider keys and associated security/accounting UI.
- Shared phrases and cross-document remembered corrections. Current corrections rewrite the current document; memory is not wired into the server.
- Excel/TMX word-list import (CSV works).
- Recovery-directory cleanup after its files are accounted for and tagged.

These features must be completed or explicitly deferred for a scoped release; this maintenance pass does not claim they are implemented.

## Validation — 2026-11-27

193 engine/server tests, four Vue tests and three Chromium browser tests pass; lint, all TypeScript checks and production build pass. Browser checks cover corrections and downloaded XML after save/undo, populated document lists, mobile width and theme selection. Desktop/mobile screenshots were inspected. Compose configuration validates, but image build/runtime verification is blocked by the stopped Docker daemon. CI is configured and has not run remotely. Microsoft verification used one successful eleven-character sentence; all other tests were offline.

## Preview implementation — 2026-11-27

Server-side preview conversion is implemented for all three Office formats. The document workspace offers original, translation, side-by-side and text modes, with zoom/linked scrolling and automatic result regeneration after corrections. LibreOffice is installed locally and included in Docker. Preview access, caching, correction invalidation, failures and deletion races have dedicated server tests; actual conversion and browser rendering use synthetic files without API credits. Real-world Office fidelity and Docker runtime validation remain external checks.
