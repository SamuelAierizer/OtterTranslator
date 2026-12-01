# Contributing

Use Node 24, `npm ci`, and the setup in README.md. Keep credentials in `.env`; never log keys, commit runtime databases, or add private documents as fixtures. Automated tests must use mocks, dictionary translation or demo mode. Live provider checks require an explicit reason and a small character budget.

Run `npm run check`, `npm run lint`, `npm test`, `npm run test:web`, `npm run build`, and `npm run test:browser` before release. Install Chromium with `npx playwright install chromium`, or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. Enable the optional pre-commit check with `npm run hooks:install`.

Engine and server tests are in `test/`; Vue tests sit beside their components. Browser tests are in `e2e/`. Regression tests should assert behavior or inspect the resulting Office XML, rather than merely checking a successful response. A browser download alone does not establish file fidelity.

Follow the DevOtter tokens in `web/src/styles.css` and self-hosted fonts in `web/src/fonts.css`. Default to light; preserve explicit Dark and System choices. Use semantic theme tokens for components. The upstream brand reference is the sibling `devotter/DESIGN.md`.

`generated/` contains a recovered partial project, not a second application. Read `docs/adr/0001-merge-base.md` before recovery cleanup. Do not delete untracked files. Local commits use `[type] message` and no attribution trailers.
