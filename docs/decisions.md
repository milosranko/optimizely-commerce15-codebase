# Architecture Decision Records

## ADR-001: Layered Architecture with Strict Dependency Flow
Date: [RETROACTIVE - Inferred from codebase]
Status: Accepted

### Context
Need a maintainable, testable architecture for an enterprise e-commerce platform built on Optimizely CMS/Commerce.

### Decision
Adopt a layered architecture with strict top-down dependency flow:
- Web → Business → ContentTypes → Core
- Business → Integrations (side branch, no Optimizely deps)

### Options Considered
1. **Layered architecture (chosen):** Clear boundaries, testable layers, strict dependency graph
2. **Monolithic single project:** Simpler setup but harder to maintain, test, and enforce boundaries
3. **Clean Architecture / Onion:** More abstractions layers — overkill for current project size

### Rationale
Layered architecture provides the right balance of separation and simplicity for an Optimizely-based solution. Isolating all Optimizely NuGet packages in Core prevents leaking platform dependencies.

### Consequences
- All Optimizely packages must be referenced only in Core
- Business logic cannot directly reference Optimizely APIs without going through ContentTypes/Core
- Adding a new Optimizely feature requires changes in Core first

---

## ADR-002: Isolate All Optimizely NuGet Packages in Core Project
Date: [RETROACTIVE - Inferred from codebase]
Status: Accepted

### Context
Optimizely CMS and Commerce have many NuGet package dependencies. Spreading them across projects creates tight coupling.

### Decision
All EPiServer/Optimizely NuGet packages are referenced exclusively in `Commerce.Demo.Optimizely.Core`. Other projects access Optimizely APIs transitively.

### Options Considered
1. **Centralized in Core (chosen):** Single source of truth for platform dependencies
2. **Per-project references:** Each project references what it needs — leads to version conflicts and scattered dependencies

### Rationale
Centralizing packages prevents version mismatches, simplifies upgrades, and makes the platform dependency boundary explicit.

### Consequences
- Core project is the "gravity well" — everything eventually depends on it
- Core may accumulate too many responsibilities over time (see ADR-005)

---

## ADR-003: Decorator Pattern for Cross-Cutting Concerns
Date: [RETROACTIVE - Inferred from codebase]
Status: Accepted

### Context
Need to add caching to services without polluting business logic.

### Decision
Use the decorator pattern via Scrutor's `Decorate<TInterface, TDecorator>()`. Example: `SiteSettingsManagerCacheDecorator` wraps `ISiteSettingsManager`.

### Options Considered
1. **Decorator pattern (chosen):** Clean separation, testable, follows OCP
2. **Inline caching in services:** Simpler but mixes concerns
3. **AOP / interceptors:** More powerful but adds complexity and magic

### Rationale
Decorator pattern with Scrutor is idiomatic for .NET DI, keeps services focused on business logic, and is easy to test in isolation.

### Consequences
- Each cached service needs a decorator class
- Registration order matters in Startup.cs (Decorate must follow initial registration)

---

## ADR-004: Mapster for Object Mapping
Date: [RETROACTIVE - Inferred from codebase]
Status: Accepted

### Context
Need to map between content types, view models, and API response DTOs.

### Decision
Use Mapster (configured in `MapsterConfig.cs`) instead of AutoMapper.

### Options Considered
1. **Mapster (chosen):** Faster performance, less configuration, code generation support
2. **AutoMapper:** More mature but slower, heavier configuration
3. **Manual mapping:** No dependency but repetitive and error-prone

### Rationale
Mapster offers better performance than AutoMapper with less boilerplate. Centralized configuration in MapsterConfig.cs.

### Consequences
- All mapping config in one file
- Team must be familiar with Mapster conventions

---

## ADR-005: Integrations Project Without Optimizely Dependencies
Date: [RETROACTIVE - Inferred from codebase]
Status: Accepted

### Context
PayPal integration and future external service integrations should be portable and testable without the Optimizely platform.

### Decision
`Commerce.Demo.Integrations` has zero Optimizely NuGet references. It depends only on standard .NET libraries and the PayPalServerSDK.

### Options Considered
1. **Separate project, no Optimizely deps (chosen):** Portable, independently testable, clean boundary
2. **Integration code in Business:** Simpler but couples external integrations to platform
3. **Integration code in Core:** Wrong layer — Core is infrastructure, not business integrations

### Rationale
Keeping integrations free of Optimizely dependencies means the PayPal gateway code can be reused, unit tested without Optimizely, and replaced independently.

### Consequences
- Business project acts as the bridge between Integrations and Optimizely
- Integrations cannot directly access Optimizely content

---

## ADR-006: Minimal API for Custom Endpoints
Date: [RETROACTIVE - Inferred from codebase]
Status: Accepted

### Context
Need custom API endpoints alongside Optimizely's built-in content routing.

### Decision
Use ASP.NET Core Minimal API pattern with `MapGroup("/api")` in `Endpoints.cs`.

### Options Considered
1. **Minimal API (chosen):** Lightweight, modern, co-exists with MapContent()
2. **API Controllers:** More ceremony, separate controller classes per resource
3. **Optimizely Content Delivery API:** Platform-native but less flexible for custom logic

### Rationale
Minimal API keeps custom endpoints simple and colocated. Optimizely's `MapContent()` handles CMS/Commerce routing. Commented-out Content Delivery API sections suggest this was evaluated and deferred.

### Consequences
- All custom endpoints in a single file (may need splitting as API grows)
- No built-in model validation or API versioning without additional setup

---

## ADR-007: Cookie Consent Capture Hardening
Date: 2026-05-30
Status: Accepted

### Context
The cookie-consent audit endpoint (`POST /api/consent/audit`) is anonymous and writes to an EPiServer DynamicDataStore. As built it accepted arbitrary unbounded input, was unthrottled, stored the raw client IP for the full 3-year retention, and the audit CSV export was vulnerable to spreadsheet formula injection. The admin statistics also materialized the entire store on every dashboard load.

### Decision
Harden the capture path in the Web layer without changing the storage model (yet):
- Validate `action` against the `ConsentAction` enum and `categoriesSelected` against `SnippetUsage`; cap all field lengths.
- Apply a per-IP fixed-window rate limit (`consent-audit`, 10/min) via ASP.NET Core's built-in rate limiter.
- Anonymize the client IP before storage (drop last IPv4 octet / last 80 bits of IPv6).
- Neutralize CSV formula injection in the export; cap export row count.
- Cache dashboard statistics (`ICacheService`) and count via store-side predicates instead of in-memory materialization.

### Options Considered
1. **In-place Web-layer hardening (chosen):** Low risk, no schema/data change, ships immediately.
2. **CORS / origin allowlist:** Rejected — browser-only, bypassed by non-browser clients (the real abuse vector); default is already deny-cross-origin.
3. **Migrate audit store to dedicated SQL now:** Higher value long-term but ADR-worthy on its own and requires a migration — deferred.

### Rationale
The actual threats (flooding, injection, PII retention) are addressed at the boundary with built-in framework features and no data migration. CORS would add config without closing a real gap. The SQL-store migration is the proper scalability fix but is sequenced separately.

### Consequences
- DynamicDataStore remains the store; high-volume aggregation is mitigated (caching + predicate counts) but not eliminated — SQL migration still recommended (see todo.md).
- `ForwardedHeaders` is not yet configured, so the source IP is still derived from a spoofable header before anonymization (infra-dependent follow-up).
- Statistics can be stale up to `StatisticsCacheSeconds` (cache invalidated on purge).

---

## ADR-008: Platform Upgrade to .NET 10 / CMS 13 / Commerce 15 and Add-on Replacements
Date: 2026-11-11
Status: Accepted

### Context
Optimizely CMS 12 / Commerce 14 on .NET 8 is being upgraded to CMS 13 (13.6.0) / Commerce 15 (15.5.0) on .NET 10. Several add-ons have no CMS 13 build: EPiServer.Find.Cms / Find.Commerce / Commerce.FindSearchProvider, DoubleJay.Epi.ConfigurableColorPicker, DoubleJay.Epi.EnhancedPropertyList, Geta.Optimizely.DdsAdmin and EPiServer.Labs.ContentManager. Keeping a CMS 12 build would restore and then fail at runtime (`MissingMethodException`).

### Decision
- **Search & Navigation (Find):** remove all three packages, `FindCommerceOptions` and the unused `SearchService`/`ISearchService` (registered in DI, called nowhere). Optimizely Content Graph becomes the search/index path; Commerce uses its default search provider.
- **ConfigurableColorPicker:** `EventTuitionVariant.ColorPicker` becomes a `string` holding a `#RRGGBB` hex value with regex validation and the native HTML colour input as editor.
- **EnhancedPropertyList, DdsAdmin:** remove. Property lists use the standard CMS collection editor; the DDS admin screen is dropped.
- **Labs.ContentManager:** replaced by the supported `EPiServer.Cms.UI.ContentManager`.
- **JSON:** MVC/API serialisation moves to System.Text.Json (no Newtonsoft usage in code).
- **Dictionary properties:** `PropertyDictionaryMultiple` (obsolete) → `PropertyStringDictionaryMultiple` on FashionProduct.AvailableSizes/AvailableColors and EventQuestionProperty.PurchaseClaims, so Content Graph indexes them as string lists. No data migration (storage changes from LongString to Json).
- **Site definitions:** `ISiteSettingsManager.SpecificSiteSettings` now takes `IRoutableApplication` (CMS 13 Applications model).
- **Packages added because CMS 13 split them out:** `EPiServer.CMS.UI.AspNetIdentity`, `EPiServer.Cms.UI.VisitorGroups`, and `EPiServer.OptimizelyIdentity` (Commerce 15 loads it at startup even with Opti ID off).
- Optional CMS 13 features enabled: Opti ID, Content Graph, Content Manager/Opal.

### Options Considered
1. **Replace/remove add-ons without CMS 13 builds (chosen).**
2. **Port SearchService to Content Graph:** deferred; the service has no callers, and Find autocomplete statistics / best bets have no 1:1 Graph equivalent.
3. **Vendor add-on source (DoubleJay):** rejected; more code to own for one property.
4. **Wait for vendor CMS 13 builds:** rejected; blocks the upgrade indefinitely.

### Rationale
Each removed add-on has either no caller, a single trivial usage, or a supported first-party replacement, so the upgrade carries no runtime risk from CMS 12 binaries.

### Consequences
- Existing environments: stored values of AvailableSizes, AvailableColors and PurchaseClaims are not carried over and must be re-entered; stored `IColor` values on EventTuitionVariant need migrating to hex strings (new `DisplayColor` property); the Find index stops being updated; editors lose the DDS admin screen and the enhanced property-list editor.
- Geta.NotFoundHandler 8 upgrades its own schema (v2 → v3) at startup; the DB user needs ALTER on `NotFoundHandler.*`. 8.x also changes redirect behaviour (exact match, 410 for deleted URLs, no self-appending redirects).
- Tab names with spaces are no longer allowed; tab access rights set in Admin mode must be re-applied after deployment.
- DXP/hosting must run the .NET 10 runtime (≥ 10.0.13).
- **Forms 6.0.2 workaround:** `FormsAclJobRegistrationInitialization` registers Forms' `UpdateUploadFolderACLJob` row before Forms initializes (Forms NREs on databases where the row is missing — every fresh CMS 13 DB). Remove when Forms fixes it.
- `CookieConsentAuditPurgeJob` GUID changed (placeholder collided with Commerce 15's webhooks job and blocked all scheduled-job sync); its execution history does not carry over in existing environments.
- `EventTuitionVariant` hex colour property is `DisplayColor` (Commerce catalog properties are shared metafields by name; `FashionVariant.Color` already exists).

---

## ADR-009: External Financial Products as a Custom Optimizely Graph Source
Date: 2026-11-18
Status: Accepted

### Context
Savings/term-deposit products from an external JSON API must be typed and queryable in Optimizely Graph. They are not CMS content (no content type, no tree, no editors) and not the CMS connected-content-sources feature. Local development runs against **LDA Local Graph 1.2.3** (third-party emulator, `http://127.0.0.1:8082`), not the real service.

A spike on 2026-11-18 (devlog Session 4) established:
- Schema: `PUT /api/content/v3/types?id=fin` works on the emulator; arrays of objects must be declared `"type": "[FinancialRate]"`.
- Documents: typed field names (`Name$$String___searchable`, `Min$$Float`, …), `_rbac` must be an **array** (`["r:Everyone:Read"]`) — as a string the document is stored but invisible to SingleKey queries.
- Emulator protocol differs from the documented cloud API: no `POST /api/content/v2/data` (404); ingestion is `POST /_stream`; **`DELETE /api/content/v2/data` ignores `id` and wipes all documents including CMS content**; scoped cleanup is `DELETE /api/content/v3/sources?id=fin&mode=reset` (also removes the source's types).
- `Optimizely.Graph.Source.Sdk` 2.0.1: no nullable value types, `long`, `decimal` or `DateTimeOffset` (`NotImplementedException`); nulls must become `0` / `0001-01-01`; `List<T>` of objects is emitted as `"type": "List\`1"` → untyped `JSON` field; data route hardcoded to `/api/content/v2/data` (404 on emulator); `DeleteContentAsync()` = `DELETE /api/content/v2/data?id=…` (wipes all documents on the emulator); `_rbac` sent as string; no `CancellationToken`; a null nested object fails serialization (`TargetException`); type/language configuration is **process-wide static** (`SourceConfigurationModel`), so a second configuration throws unless `SourceConfigurationModel.Reset()` is called first.

### Decision
- Dedicated Graph source **`fin`** (≤ 4 chars, `a-z0-9`; never `default`, because a type save replaces every type in its source). Type `FinancialProduct`, language `en`.
- **Full refresh** per run: purge the `fin` source, push the schema, index in batches.
- Trigger: CMS scheduled job (`FinancialProductsImportJob`).
- Two writers behind `IFinancialProductsGraphWriter`, chosen by `FinancialProducts:GraphClient`:
  - **Rest** (default): own typed HttpClient (`GraphContentSourceClient`, Integrations) with protocol profile `FinancialProducts:GraphProtocol` = `Cloud` (`POST/DELETE /api/content/v2/data?id=fin`) or `LocalEmulator` (`POST /_stream`, purge via `DELETE /api/content/v3/sources?id=fin&mode=reset` then re-PUT types). Correct nulls and typed `RateDetails`.
  - **Sdk**: `Optimizely.Graph.Source.Sdk` 2.0.1 (in Core, per ADR-002), kept at the user's request for comparison. **Cloud only** — refuses to run with `LocalEmulator`. Known lossy behaviour documented above.

### Options Considered
1. **REST + SDK behind one interface (chosen).**
2. **REST only:** recommended by the spike (correct data, works locally); not chosen — the SDK path is wanted for comparison against the cloud service.
3. **SDK only:** rejected — cannot store nulls, breaks `RateDetails`, cannot write to the local emulator.
4. **CMS content type / connected content sources:** rejected — the data must not be CMS content.

### Rationale
A custom source keeps external data isolated from CMS content, schema-typed and queryable with the existing SingleKey. The protocol profile is required because the local emulator and the cloud service differ in data and purge routes, and the documented cloud purge route is destructive on the emulator.

### Consequences
- Results are briefly empty during a full-refresh run.
- The Cloud protocol and the document shape (array `_rbac` plus `Status`/`ContentType`/`Language` fields) were verified against a real Graph instance on 2026-11-19 (Rest/Cloud, 20 products, SingleKey queries incl. nested filters, fulltext and facets). On the first run the source does not exist yet: purge checks `GET /api/content/v3/types?id=` and skips the data DELETE on 404; the types PUT creates the source. External types expose no `_metadata` field.
- The SDK writer stores nulls as `0` / `0001-01-01T00:00:00Z` and `RateDetails` as JSON; consumers must not rely on it for null semantics.
- Adds `Optimizely.Graph.Source.Sdk` 2.0.1 → Newtonsoft.Json 13.0.3 dependency (runtime only; app code stays on System.Text.Json, ADR-008).
- Each DXP environment needs Graph keys and the feed API key in App Settings; the `fin` source is created by the first job run.

---

## ADR-010: Financial Products Cloud Import as a TypeScript Azure Function with JSON Rule Files
Date: 2026-11-20
Status: Accepted

### Context
The CMS scheduled job (ADR-009) maps the feed in C# code. Changing a mapping or validation rule therefore needs a code change and a full DXP deployment of the CMS. The job also runs inside the CMS host. Two things are now wanted:
- The cloud import should run on its own daily schedule.
- Its mapping and validation rules should live in reviewable JSON files.

Session 5 (2026-11-19) verified the following on the real Graph and the real feed:
- The Cloud REST protocol, the document shape and SingleKey visibility.
- The first run when the source doesn't exist yet.
- The feed envelope `{content, totalSize}`.

During Session 5, the local CMS job wrote to the cloud `fin` source.

### Decision
- A **TypeScript / Node 24 Azure Function** (`functions/financial-products-import/`, `@azure/functions` v4, timer trigger) runs the cloud import daily.
- **Rule files are deployed with the app** in `config/`:
  - `feed.schema.json` and `document.schema.json`: JSON Schema 2020-12, validated with Ajv.
  - `mapping.json`: JSONata expressions per output field.
  - `graph-types.json`: the `PUT /types` body.
- The only rules written in code are a small set of custom JSONata functions (`$utcDate`, `$httpUrl`, `$rate`, `$code`) and the engine's system fields (`_rbac`, `Status`, `ContentType`, `Language`, `_metadata`).
- The Function uses the **Graph REST API**, not the SDK (see ADR-009 for the SDK limitations). It uses the same routes and order as the C# Rest/Cloud writer:
  1. Check that the source exists.
  2. `DELETE data?id=fin` (only if the source exists).
  3. `PUT types`.
  4. `POST` NDJSON batches.
- **The Function is the only writer to the cloud `fin` source.** The CMS job stays in the solution as the local and emulator implementation. `appsettings.Development.json` goes back to `Protocol = LocalEmulator`, and the job is not enabled in DXP.

### Options Considered
1. **TS Function + JSONata + Ajv (chosen):**
   - mature, declarative transformation language
   - JSON Schema is native to the platform
   - language-neutral REST calls
2. **C# isolated-worker Function that reuses the existing Business/Integrations code:** rejected. The mapping would stay in code, and the Function would take a dependency on Optimizely-referencing projects.
3. **Keep the CMS job and move only its rules to JSON:** rejected. The import would still be tied to CMS deployments and the CMS host.
4. **Rule files in Blob Storage, editable at runtime:** rejected for now. Rule changes would go unreviewed, and a bad rule could reach production without CI catching it.

### Rationale
JSON rule files with CI guards (every expression compiles, every output key exists in `graph-types.json`, a parity test on the sample feed) make mapping changes reviewable and safe without touching the code. A single cloud writer avoids two full-refresh imports overwriting each other.

### Consequences
- There are now two implementations of the same mapping (C# for local, JSONata for cloud). The shared fixture `docs/samples/financial-products.sample.json` and a parity test keep them aligned, and a mapping change must be made in both or the local job will drift.
- A new deployment unit: a Function App (Flex Consumption, Node 24) with Key Vault references and a managed identity. This is separate from the DXP pipeline.
- Rule changes go live only after a redeploy (this is intended).
- DELETE isolation was verified on 2026-11-20 with CMS content indexed: `DELETE data?id=fin&languages=en` left all 6 CMS `default` documents unchanged, including the `en` ones (devlog Session 6).

### Amendment (2026-11-23): Node 24
The Function App runs on **Node 24** instead of Node 22. No code or dependency change was needed: the dependencies are pure JavaScript, `engines` stays `>=22.12`, and `@types/node` stays on 22 (the code uses only APIs that Node 24 also has). The full test suite and a load test of the deployment package ran on Node 24 (devlog Session 7).

---

## ADR-011: Local Opti ID Mock as a Standalone Fake Identity Provider
Date: 2026-12-09
Status: Accepted

### Context
Opti ID credentials are not provisioned yet, so back-office login, role mapping and user sync can't be tested locally. Decompiling `EPiServer.OptimizelyIdentity` 13.6.0 showed that everything the package does goes over HTTP:

- **Sign-in** is OIDC against `OptimizelyIdentityOptions.Authority`: discovery, authorize, token, userinfo and JWKS.
- **Roles.** After the token is validated, the package reads the `instance_permissions` claim from the access token. The claim holds an absolute URL of the form `https://{host}/api/users/{userId}/instancepermissions`. The package GETs that URL and adds the roles of the item whose `InstanceId` matches as `role` claims. A `Super Admin` role on an `Admin Center` item in the same organization adds `epi:usersync_admin`.
- **User sync** calls `{host}/api/usergroups` and `{host}/api/users`.

`Authority` is a public option. Two smaller findings:
- The package binds `EPiServer:Cms:OptimizelyIdentity`, **not** `EPiServer:OptimizelyIdentity`. Session 2 had worked around this with an explicit bind of the wrong section; since 2026-12-09 the settings live in the package's own section and Startup no longer binds anything.
- `BindDxpConfig` overrides InstanceId, ClientId and ClientSecret from the DXP keys `TurnstileEnvironmentInstanceId`, `TurnstileOktaClientId` and `TurnstileOktaClientSecret`.

### Decision
A standalone ASP.NET Core minimal API, `Commerce.Demo.OptiIdMock` (`https://localhost:5100`), serves those endpoints from one JSON data file with a JSON Schema. Login is a user-picker page. The web project points `Authority`, `InstanceId`, `ClientId` and `ClientSecret` at it from a separate launch profile, and the Opti ID package runs unchanged. Startup refuses a `localhost` authority outside Development.

### Options Considered
1. **Standalone .NET fake IdP (chosen):**
   - One data file with a schema.
   - Same toolchain, and it can be tested with `WebApplicationFactory`.
   - No Docker needed.
2. **In-process endpoints in Commerce.Demo.Web:** rejected. The mock code would ship in the deployed assembly.
3. **Docker: `oidc-server-mock` + WireMock:** rejected. Users and groups/permissions would be split across two configs, and HTTP metadata would need a Development-only `RequireHttpsMetadata = false` in the web project.
4. **Keycloak:** rejected. Too heavy, and it still needs a separate fake User Management API.
5. **Replace the `oid` scheme with a fake authentication handler:** rejected. It would skip the package's own permission, refresh and sync logic, which is exactly what needs testing.

### Consequences
- One more project. It is not deployed and has no Optimizely dependency.
  - **2026-12-11:** moved out of `Commerce.Demo.slnx` into its own repository, [optimizely-optiid-mock](https://github.com/milosranko/optimizely-optiid-mock) (solution `src/OptiIdMock.slnx`, with its own test project `Commerce.Demo.OptiIdMock.Tests`). The site's build and tests no longer depend on it. Its contract tests reference `EPiServer.OptimizelyIdentity` directly (it used to arrive through Business → Core), so keep that version in step with Core. Tests of the site's own Opti ID wiring stay in `Commerce.Demo.Tests/OptiId`.
- The mock follows the API shapes in the 13.6.0 package. A package upgrade that changes the endpoints or the JSON shapes needs the mock updated, so check the decompiled package again on upgrade.
- The mock's RSA signing key is kept in the gitignored `App_Data/signing-key.pem` and reused across restarts. A new key per start broke sign-in for up to 5 minutes, because the site caches the JWKS (found in C4).
  - Codes and refresh tokens are kept in memory. After a mock restart, the next refresh fails and the package signs the user out cleanly.
- **Header (2026-12-09, C5):** Opti ID turns on Optimizely's common header (`GlobalHeaderOptions.UseCommonComponent`, `<opti-common-header>` from `common.optimizely.com`).
  - That component calls Optimizely's own login and identity services with the access token, and trusts only Optimizely issuers, so it can't work against the mock.
  - In `navigation-optiid.tsx`, the CMS ⇄ Commerce `ProductDropdown` renders only after the component's `@opti-common-header:ready` event, so under the mock the dropdown never appeared.
  - With a loopback authority (Development only), Startup now `PostConfigure`s `UseCommonComponent = false`, and the standard CMS header draws the dropdown straight away.
  - Locally we lose Optimizely's own top bar (product switcher and profile). Real Opti ID environments are unchanged.
- The CMS UI needs Graph: with Graph disabled, `Optimizely.Graph.Cms.MenuProvider` can't be resolved and every `/ui` page returns 500. This affects every sign-in method, and is a separate issue from the mock.

---

## Quick Reference

| ADR | Title | Status | Date |
|-----|-------|--------|------|
| 001 | Layered Architecture with Strict Dependency Flow | Accepted | [Retroactive] |
| 002 | Isolate All Optimizely NuGet Packages in Core Project | Accepted | [Retroactive] |
| 003 | Decorator Pattern for Cross-Cutting Concerns | Accepted | [Retroactive] |
| 004 | Mapster for Object Mapping | Accepted | [Retroactive] |
| 005 | Integrations Project Without Optimizely Dependencies | Accepted | [Retroactive] |
| 006 | Minimal API for Custom Endpoints | Accepted | [Retroactive] |
| 007 | Cookie Consent Capture Hardening | Accepted | 2026-05-30 |
| 008 | Platform Upgrade to .NET 10 / CMS 13 / Commerce 15 | Accepted | 2026-11-11 |
| 009 | External Financial Products as a Custom Optimizely Graph Source | Accepted | 2026-11-18 |
| 010 | Financial Products Cloud Import as a TypeScript Azure Function | Accepted | 2026-11-20 |
| 011 | Local Opti ID Mock as a Standalone Fake Identity Provider | Accepted | 2026-12-09 |
