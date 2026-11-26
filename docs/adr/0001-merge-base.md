# 0001 Merge base: keep the repository, port the recovered work onto it

Status: accepted

## Context
`generated/` holds a later, partial copy of this same project (engine formats for DOCX/PPTX/XLSX,
sentence reuse, Vue UI). The repository HEAD holds an earlier complete DOCX-only app.

## Evidence
- HEAD installs, builds and passes 170/170 tests, and has the Fastify server.
- `generated/` has no server, no tests, no package.json, and imports ~14 modules that are absent.
  Two files are misnamed (`sentances.ts`, `rebuld.ts`).
- The design history (generated/how-we-got-here.md) records the user's decisions: accounts with passwords,
  no subagents, leave unfit text in source, boxes grow, never shrink text automatically, 7-day retention,
  Vue + shadcn-style UI in separate areas, own API keys, Excel after PowerPoint.

## Decision
Base = repository HEAD. Port the recovered engine and web app onto it; rebuild lost modules from the
contracts visible in the recovered imports and the history, each with tests.

## Not ported (until evidence supports it)
Anything only described in the history with no code (DeepL, shared phrases) stays out of scope.
