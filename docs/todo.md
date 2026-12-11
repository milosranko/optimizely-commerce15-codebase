# Task Tracker

> Last Updated: 2026-11-19

## Current Phase
Phase: Active Development
Goal: Establish F3 documentation, address architectural concerns, continue feature development
Target: [TODO: Define target date]

## In Progress
- [ ] **Local Opti ID mock** (SPEC §15, PLAN Phase 11, ADR-011)
  - C0 ✅ (2026-12-09): findings and docs
  - C1 ✅ (2026-12-09): project, data model, schema, loader, sample data; 18 tests
  - C2 ✅ (2026-12-09): OIDC endpoints, user picker, tokens; 17 tests
  - C3 ✅ (2026-12-09): User Management API; 13 contract tests against the package's own DTOs
  - C4 ✅ (2026-12-09): launch profile, Startup guard and log, signing key kept across restarts (bug found in the E2E run), docs; 133 tests; E2E sign-in, roles, refresh and logout verified
  - C5 ✅ (2026-12-09): standard CMS header under the mock, so the CMS ⇄ Commerce dropdown shows; 2 tests. **Needs a site restart and a browser check.**
  - C6 ✅ (2026-12-09): Opti ID settings moved to `EPiServer:Cms:OptimizelyIdentity`; Startup and launch profile aligned; 3 binding tests
  - [ ] Browser check with Graph up: Admin → User Synchronization as the super admin, then confirm the users and roles in Set Access Rights (`/ui` returns 500 while Graph is disabled)
- [ ] **Deploy the financial products Azure Function** `priority: high`
  - Provision a Function App (Flex Consumption, Linux, Node 24) + Key Vault + managed identity; App Settings per `functions/financial-products-import/README.md`
  - Publish with the prebuilt `--no-build` steps; run it manually once and check App Insights; add an alert on failed invocations
  - Watch the first scheduled run (02:00 UTC); then tick the remaining SPEC §14 criterion
- [x] **Financial products import as an Azure Function** (SPEC §14, PLAN Phase 10, ADR-010), 2026-11-20
  - C0 ✅ (2026-11-20): docs; DELETE isolation verified (CMS `_Content` 6 → 6, identical); Development back on `LocalEmulator`, emulator keys in user-secrets
  - C1 ✅ (2026-11-20): scaffold, `readSettings`, `fetchFeed`; 41 tests; live fetch of the real feed (82)
  - C2 ✅ (2026-11-20): `config/feed.schema.json` (types + required only; value rules move to the mapping) + Ajv validator; 90 tests; real feed 82/82 valid
  - C3 ✅ (2026-11-20): JSONata mapping engine, custom functions, `mapping.json` / `document.schema.json` / `graph-types.json` / meta schema, CI guards; 205 tests; 82/82 real products identical to the C# output
  - C4 ✅ (2026-11-20): Graph REST client + NDJSON/types payloads + shared retry; 236 tests; real-feed NDJSON byte-identical to C#; read-only live check on the real Graph
  - C5 ✅ (2026-11-20): import service (all checks before purge, dedupe, MAX_PRODUCTS, batches, cancellation) + timer function; 260 tests; verified in the real Functions host (skipped / failed paths, no cloud writes)
  - C6 ✅ (2026-11-20): README, architecture/api/changelog; real-Graph E2E runs `67747b000384` and `d17e305b46c4` succeeded, all 9 SingleKey checks against the live feed pass, CMS content unchanged; run-id logging gap found and fixed

## Completed
- [x] **External financial products in Optimizely Graph** (2026-11-18; SPEC §13, PLAN Phase 9, ADR-009) — C0–C6 done, 73 tests, live E2E against the local Graph

## Up Next
- [ ] **Run "Financial Products Import" from Admin → Scheduled Jobs (local)** `priority: high`
  - Serve the sample feed (`npx http-server docs/samples -p 8090`), start the job; expect "Imported 3 financial products … skipped: 1, invalid fields cleared: 1"
- [x] **Verify the financial products Cloud protocol against a real Graph instance** (2026-11-19: 20 products imported via Rest/Cloud, verified with SingleKey queries)
  - Needs cloud Graph keys; check `POST/DELETE /api/content/v2/data`, document shape (`_rbac` array + `Status`/`ContentType`/`Language`), SingleKey visibility; then compare `Client = Sdk`
  - 2026-11-19: keys provisioned; routes match the docs; writer resolves to Rest/Cloud; first-run purge fixed (source `fin` not created yet). Done: run 6a6be3a24e62 (20, capped), then full run 1d64c3a959d8 — 82/82 indexed, purge verified, `MaxProducts` removed from Development. Optional: compare `Client = Sdk`
- [ ] **Configure the real financial products feed per environment** `priority: medium`
  - `FinancialProducts:Feed:BaseUrl`/`Path`/`ApiKey` in DXP App Settings; enable and schedule the job
  - 2026-11-19: real feed verified locally (no auth, `{content:[…], totalSize}` envelope, 82 items, rates are fractions; client fixed, all 82 map with 0 skipped / 0 dropped)
- [ ] **Move Graph keys out of appsettings.Development.json** `priority: high`
  - Real cloud Graph keys are now inline (2026-11-19); move them to user-secrets before any commit of that file
  - ✅ 2026-11-20: the file is gitignored. The emulator keys are in user-secrets; the cloud keys moved to the Function's gitignored `local.settings.json` (C1)
- [ ] **Provision Optimizely Graph and Opti ID credentials** `priority: high`
  - Graph: `Optimizely:ContentGraph:AppKey`/`Secret`/`SingleKey`; Opti ID: `EPiServer:Cms:OptimizelyIdentity:*` (or the DXP `Turnstile*` App Settings); Opal: `EPiServer:OpalChat:InstanceId`
  - user-secrets locally, DXP App Settings per environment; then run the Graph sync job and verify Opti ID role mapping (`MappedRoles`)
  - Invalid Graph keys stop the site from starting once Graph is enabled
- [ ] **Run the CMS 13 schema upgrade on a production DB copy** `priority: high`
  - Follow /docs/plans/cms13-database-upgrade.md (discovery query, ISchemaValidator cleanup, verification)
- [ ] **Rotate the EPiServer Find private key** `priority: high`
  - It was committed in appsettings.Development.json (removed 2026-11-11)
- [ ] **Build a Graph-based search service** `priority: medium`
  - Replaces the removed Find SearchService; reuse Features/Search models
- [ ] **Fix CI pipeline project paths** `priority: medium`
  - `pipelines/build-deploy-github.yml` points at `src/Optimizely.Web` / `src/Frontend.React` (do not exist; pre-existing)
- [ ] **Post-deploy admin tasks per environment** `priority: medium`
  - Re-apply tab access rights for "Aside content", "Site Settings", "Cookies Consent"; re-enter AvailableSizes/AvailableColors/PurchaseClaims; DB user needs ALTER on NotFoundHandler.* tables

- [ ] **Expand test coverage beyond Business project** `priority: medium`
  - Context: Tests project only references Business — no coverage for Web, Core, or Integrations
  - Add project references or create per-layer test projects

- [ ] **Implement actual API endpoint logic** `priority: medium`
  - Context: Current endpoints are stubs/demos (GET returns first page regardless of ID, POST echoes request)
  - See /docs/api.md for current endpoint documentation

- [ ] **Enable API authentication** `priority: medium`
  - Context: `.RequireAuthorization()` is commented out on endpoints
  - Define auth strategy and enable

## Backlog
- [ ] **Migrate cookie consent audit storage to a dedicated SQL table** `priority: medium`
  - Context: audit entries live in EPiServer DynamicDataStore; not built for high-volume querying/aggregation
  - Enables single-`DELETE` purge and indexed statistics; ADR-worthy + needs migration
  - See ADR-007 consequences and /docs/devlog.md Session 2

- [ ] **Verify DynamicDataStore predicate-count translation (consent stats)** `priority: medium`
  - Context: `GetStatistics` now counts via store queries; confirm they translate to SQL (not in-memory) at runtime

- [ ] **Configure ForwardedHeaders with known proxies** `priority: low`
  - Context: consent endpoint anonymizes IP but still reads spoofable `X-Forwarded-For`; needs DXP/Cloudflare topology

- [ ] **Consent capture: sendBeacon + drop jQuery dependency** `priority: low`
  - Context: consent POST is fire-and-forget before `location.reload()` (race); banner depends on global `$`
  - `navigator.sendBeacon` + vanilla-JS/React rewrite of `_CookiesConsentDialog.cshtml`

- [ ] **Consider splitting Optimizely.Core project** `priority: low`
  - Context: Core contains infrastructure AND feature code (search, shipping, gadgets, jobs)
  - Could split into Core (infrastructure) + features moved to Business
  - See ADR-002 consequences

- [ ] **Evaluate enabling Optimizely Content Delivery APIs** `priority: low`
  - Context: Content Delivery, Forms, Commerce, Definitions, and Management APIs are configured but commented out in Startup.cs
  - Decide which to enable for headless/hybrid scenarios

- [ ] **Wire PayPal integration into checkout flow** `priority: low`
  - Context: PayPal gateway code exists in Integrations but isn't connected to commerce checkout
  - Implement checkout page integration

- [ ] **Expand React frontend** `priority: low`
  - Context: Frontend is minimal (App.jsx, main.jsx only)
  - Define component architecture and implement key pages

- [ ] **Make API culture configurable** `priority: low`
  - Context: GET /api/subpage is hardcoded to Serbian culture (`sr`)
  - Accept culture as query parameter or from Accept-Language header

## Blocked
- None currently

## Completed (Recent)
- [x] Opti ID mock moved out to its own repository, `optimizely-optiid-mock`, with its own test project (ADR-011 note; see devlog Session 10) - 2026-12-11
- [x] Upgrade to .NET 10 / Optimizely CMS 13.6 / Commerce 15.5 (Phases 0–8, ADR-008; see devlog Session 3) - 2026-11-11
- [x] Cookies consent P0 — last-category enforcement bug + Secure/SameSite cookie - 2026-05-30
- [x] Cookies consent P1 — GDPR correctness (symmetric expiry, configured expiry, policy-version re-prompt, withdraw trigger, essential integrity) - 2026-05-30
- [x] Cookies consent P2 — security hardening (validation, rate limiting, IP anonymization, CSV injection) - 2026-05-30
- [x] Cookies consent P3 — performance (cached predicate statistics, bounded export) - 2026-05-30
- [x] Cookies consent P4 — accessibility (dialog semantics, focus, aria-expanded, describedby) - 2026-05-30
- [x] SPEC.md created (retroactive, 12 feature areas) - 2026-02-09
- [x] PLAN.md created (retroactive, 8 phases + forward plan) - 2026-02-09
- [x] F3 documentation system setup - 2026-02-09
- [x] Architecture analysis and documentation - 2026-02-09
- [x] Retroactive ADRs documented (6 decisions) - 2026-02-09
