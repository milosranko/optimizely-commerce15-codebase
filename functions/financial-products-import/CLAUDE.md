# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Scope: `functions/financial-products-import/`, a standalone TypeScript Azure Function (Node 24, Functions v4 programming model, ESM) inside the .NET solution. It is not part of `Commerce.Demo.slnx` and is not built by `dotnet build`. The root CLAUDE.md (F3 process, production standards) still applies. Its frontend rules (Vite, `wwwroot/dist`) do not. Design: ADR-010, SPEC §14, PLAN Phase 10. Settings, deployment and operations: `README.md`.

## Commands

```bash
npm ci
npm run build       # tsc -p tsconfig.build.json → dist/ (src only)
npm run typecheck   # tsc --noEmit over src + test
npm run lint        # eslint, typescript-eslint strictTypeChecked
npm test            # vitest run: unit, rule-file guards, C# parity
npx vitest run test/settings.test.ts          # one file
npx vitest run -t "mapping parity"            # tests whose name matches
npm start           # build + func start (needs Core Tools 4 and Azurite: npx azurite)
```

Trigger a local run with `POST http://localhost:7071/admin/functions/financialProductsImport` and the body `{}`. With real Graph keys in `local.settings.json`, a local run **purges and re-indexes that Graph source**. For a dry run, leave `FEED_URL` empty: the run is skipped and nothing is touched.

## Architecture

The entry point is `src/functions/financialProductsImport.ts`, which registers one timer trigger. `timerHandler.ts` reads the settings and loads the rule files once per host (`loadRulesOnce`). It then calls `importService.runImport`, which does the actual run. Every dependency is injected (`TimerHandlerDeps`, `ImportDeps`, `fetch`/`delay` in the clients), and the tests replace them with fakes (`test/helpers.ts` → `fakeLogger`). Keep that seam and do not reach for `process.env` or the global `fetch` deeper in the code.

**Ordering invariant in `runImport`:** everything that can reject the data runs before Graph is touched: fetch, `feed.schema.json` validation, JSONata mapping, the `document.schema.json` check, dedupe, the zero-valid check and building the NDJSON batches. Only after that does the run call `sourceExists → deleteData → putTypes → postData` in batches. Do not move any validation or payload building after the purge. `graphModified` tracks whether a failure left the source empty or partly filled.

**Rule-driven mapping.** The data rules are not in TypeScript. They live in `config/*.json` (JSON Schema 2020-12 + JSONata), are resolved through `src/config.ts` (`../config/` works from both `src/` and `dist/`) and are deployed with the app. The custom JSONata functions (`$text`, `$code`, `$currency`, `$httpUrl`, `$amount`, `$rate`, `$period`, `$utcDate`) are in `src/mapping/functions.ts`. A field with an invalid value becomes `null` and its path is counted as "cleared". A mapped document that fails `document.schema.json` throws `MappingRuleError`, because it means the rule is broken, not the data. `test/configGuards.test.ts` cross-checks `mapping.json`, `graph-types.json` and `document.schema.json` against each other, so a change to one usually needs matching changes in the others.

**C# parity.** The CMS scheduled job (ADR-009, local Graph emulator only) maps the same feed in C#:
- `src/Commerce.Demo.Business/Features/FinancialProducts/Services/FinancialProductMapper.cs` and `FinancialProductsGraphSchema.cs`
- `src/Commerce.Demo.Integrations/Clients/Graph/GraphContentSourceClient.cs`

If you change the mapping on purpose, change both implementations and regenerate `test/fixtures/*.expected.*` **from the C# code** (devlog Session 6, C3). Otherwise `mappingParity.test.ts` fails. Never hand-edit the expected fixtures to make the test pass. The sample feed is shared with the solution: `docs/samples/financial-products.sample.json`.

**Errors and logging.** Only errors named `FeedError`, `GraphError`, `MappingRuleError` or `ImportError` reach run history with their own message. Any other error is wrapped in a generic `ImportError` (see `isSafeError`). So a new failure mode that operators should see needs one of these types and a message with no feed values and no secrets. Log through the `Logger` interface with flat `LogProps` (`key=value` in App Insights). Every line in a run is scoped with `runId`. Never log secrets, feed bodies or item values; log product ids and field paths only. Tests assert this through `fakeLogger().text()`.

**Settings** (`src/settings.ts`): `readSettings` returns `notConfigured` (a required setting is missing: WARN and a successful no-op, so a new Function App does not alert), `invalid` (it collects every error, then the invocation throws) or `ok`. To add a setting, add it there, in `local.settings.example.json` and in the README table.

## Conventions

- TypeScript is strict, with `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and `verbatimModuleSyntax`. Use `import type` for types and `.js` extensions in relative imports (NodeNext).
- Dependencies are pinned to exact versions. `.funcignore` keeps the TypeScript sources and tests out of the package, so deploy a prebuilt `dist/` with `func azure functionapp publish <app> --no-build` (README → Deployment).
- Graph calls are idempotent and retried (`src/http/retry.ts`). The feed fetch also retries, has a size cap, and aborts on a partial feed (`totalSize` > items).
