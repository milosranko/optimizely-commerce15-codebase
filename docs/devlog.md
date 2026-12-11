# Development Log

## Session 1 - 2026-02-09
**Duration:** Initial session
**Focus Area:** F3 Framework Setup (Retroactive)

### Accomplished
- Analyzed existing codebase architecture and dependency graph
- Set up F3 documentation system retroactively for existing project
- Created CLAUDE.md (F3-compliant) with project context, standards, and session protocol
- Created /docs/architecture.md documenting system design from code analysis
- Created /docs/decisions.md with 6 retroactive ADRs inferred from codebase
- Created /docs/stack.md with complete technology inventory
- Created /docs/api.md documenting existing API endpoints
- Created /docs/todo.md with initial priorities
- Created /docs/changelog.md with release history
- Reviewed solution structure and provided improvement recommendations
- Created SPEC.md (retroactive) — 12 feature areas documented with acceptance criteria
- Created PLAN.md (retroactive) — 8 phases documented, forward plan with priorities

### Decisions Made
- Adopted F3 (Foundation-First Framework) v2.3.2 for project documentation and development methodology
- Documented 6 retroactive ADRs capturing existing architectural decisions

### Blockers/Issues

**Hard Stops (Session-Ending):**
- None

**Soft Issues (Worked Around):**
- None

### Next Session
- [ ] Define current development priorities in todo.md
- [ ] Address identified architectural concerns (dual SearchService, Core project scope)
- [ ] Begin Priority 1 work: Wire up e-commerce flow (PayPal → Checkout)
- [ ] Fill in [TODO] sections across documentation

### Notes
- This is a retroactive F3 setup for an existing project
- All ADRs marked as [RETROACTIVE - Inferred] since original decisions predate F3 adoption
- Several [TODO] items in documentation need owner input

---

## Session 2 - 2026-05-30
**Duration:** Single session
**Focus Area:** Cookies Consent — analysis and hardening (P0–P4)

### Accomplished
Analyzed the cookies consent feature end-to-end and implemented a prioritized improvement roadmap. Each item was built as a discrete component with a build verification.

- **P0 — Enforcement bug fix:** Removed a malformed `;secure` suffix from the consent cookie *value* that caused the last accepted category's scripts to silently never load; added real `Secure`/`SameSite=Lax` cookie attributes.
  - `Views/Shared/_CookiesConsentDialog.cshtml`
- **P1 — GDPR/consent correctness:** Symmetric expiry for accept/deny; the CMS `CookieExpirationDate` now drives the cookie lifetime (was dead config); policy-version changes re-prompt via a companion `{CookieName}-policy` cookie; persistent "Cookie settings" withdraw/re-open trigger; essential snippets always render server-side regardless of the client payload; fixed `getCookie` value parsing.
  - `_CookiesConsentDialog.cshtml`, `Resources/Translations/Views.xml`, `Helpers/HtmlHelpers.cs`
- **P2 — Security hardening:** Enum/length validation of the consent payload; per-IP rate limiting on `POST /api/consent/audit` (429); IP anonymization before storage (GDPR data minimization); CSV formula-injection mitigation in the audit export.
  - `Api/Endpoints.cs`, `Startup.cs`, `Controllers/CookieConsentAuditController.cs`
- **P3 — Performance:** `GetStatistics` no longer materializes the whole store (predicate counts + `ICacheService` caching, invalidated on purge); action normalized to canonical casing on write; CSV export bounded by `ExportMaxRows` with truncation logging.
  - `Features/CookieConsentAudit/Services/CookieConsentAuditService.cs`, `.../Options/CookieConsentAuditOptions.cs`, `Controllers/CookieConsentAuditController.cs`
- **P4 — Accessibility:** `role="dialog"`+`aria-modal`+`aria-label`+focus management for the banner; `aria-expanded`/`aria-controls` on the customize toggle; `aria-describedby` on category inputs; Deny visually distinguished from Accept.
  - `_CookiesConsentDialog.cshtml`, `Resources/Translations/Views.xml`

### Decisions Made
- Added ADR-007 (cookie consent capture hardening — validation, rate limiting, IP anonymization, statistics caching).
- Declined adding CORS to the consent endpoint (browser-only control, bypassed by non-browser clients, default is already deny-cross-origin); the P2 controls cover the real threat.

### Blockers/Issues
**Hard Stops:** None
**Soft Issues:**
- Single-project `dotnet build` fails on a `$(SolutionDir)`-based PostBuild target; build with `-p:SolutionDir=...\src\`. File-lock errors (`MSB3026/7`) appear only when the app is already running.

### Next Session / Deferred
- [ ] Migrate audit storage off DynamicDataStore to a dedicated SQL table (ADR-worthy; enables single-`DELETE` purge + indexed aggregation)
- [ ] Verify DynamicDataStore LINQ predicate counts translate to SQL at runtime (P3)
- [ ] Configure `ForwardedHeaders` with known proxies (infra-dependent) for trustworthy client IPs
- [ ] Consider `navigator.sendBeacon` for consent capture (fixes reload race) and a vanilla-JS/React rewrite to drop the jQuery dependency

### Notes
- All changes verified with `dotnet build` (0 errors); browser/runtime verification steps recorded per component.

---

## Session 3 - 2026-11-11 — Upgrade to .NET 10 / CMS 13 / Commerce 15
**Focus Area:** Platform upgrade (optimizely-cms13-upgrade, phased). No git repo: user handles backups, no per-phase commits.
**Decisions (user):** System.Text.Json instead of Newtonsoft; enable Opti ID, Content Graph, Content Manager/Opal; empty local DBs from appsettings.Development.json (fresh install, not a data upgrade).
**Baseline (before any change):** build 0 errors / 80 warnings; tests 1/1 passed (run via test exe: `dotnet test` on SDK 10 refuses VSTest mode).

### Phase 1 — .NET 10 ✅
- All 7 `.csproj` → `net10.0`; `Microsoft.Extensions.DependencyInjection.Abstractions` 8.0.2 → 10.0.15, `Microsoft.Extensions.Http.Resilience` 8.10.0 → 10.11.0.
- Pinned `System.Security.Cryptography.Pkcs` 10.0.15 in Optimizely.Core (transitive 10.0.0 has GHSA-2fmv-rv2c-59x7 / GHSA-846f-f764-76mx).
- Added `/global.json` (SDK 10.0.100, rollForward latestFeature, test runner = Microsoft.Testing.Platform). `dotnet test` now needs `--project <csproj>`.
- CI `pipelines/build-deploy-github.yml`: `DOTNET_VERSION` 8.0.x → 10.0.x.
- Proof: `dotnet build src/Commerce.Demo.slnx -c Release` → 0 errors; `dotnet test --project src/Commerce.Demo.Tests/Commerce.Demo.Tests.csproj -c Release` → 1/1 passed.

### Phase 2 — Latest CMS 12 / Commerce 14 (stepping stone) ✅
- No version bumps needed: every Optimizely and add-on package is already on the newest release of its CMS 12 line (EPiServer.CMS 12.35.0, Commerce 14.48.0, Forms 5.10.10, CloudPlatform.Cms 1.8.0, Find 17.1.0 …).
- Obsolete sweep (CS0618/CS0612, full rebuild, no suppressions present): only `InlineBlockEditSettingsAttribute` (TeaserBlock.cs, LabelXhtmlBlock.cs). The scanner's ~60 rule hits remain the Phase 4 to-do list.
- CMS 13 add-on availability check (nuspec dependency ranges):
  - Have CMS 13 builds: Geta.NotFoundHandler(.Commerce) 7.1.0/8.0.0, Geta.Optimizely.Sitemaps(.Commerce) 4.0.0/5.0.0, Geta.Optimizely.Categories 2.x, Stott.Security 7.1.1, Stott.RobotsHandler 7.0.1, EPiServer.Forms 6.0.2, Forms.Samples 5.0.0, Labs.LanguageManager 6.0.0, CmsContentScaffolding.Optimizely 2.0.0 (local D:\Packages only).
  - **No CMS 13 build:** EPiServer.Find.Cms 17.1.0, EPiServer.Find.Commerce 12.3.1, EPiServer.Commerce.FindSearchProvider 12.3.1, DoubleJay.Epi.ConfigurableColorPicker 3.0.0, DoubleJay.Epi.EnhancedPropertyList 2.0.0, Geta.Optimizely.DdsAdmin 1.0.2, EPiServer.Labs.ContentManager 1.2.0 (superseded by EPiServer.Cms.UI.ContentManager). User decisions (2026-11-11): remove Find (3 packages, FindCommerceOptions, unused SearchService/ISearchService), Content Graph becomes the search path; ColorPicker → string hex property with regex validation + native color input editor; remove EnhancedPropertyList and DdsAdmin; Labs.ContentManager → EPiServer.Cms.UI.ContentManager. (ADR to be added in Phase 3.)
- Proof: `dotnet build src/Commerce.Demo.slnx -c Release --no-incremental` → 0 errors, 140 warnings (4 CS0618 lines = 2 unique).

### Phase 3 — CMS 13 / Commerce 15 packages ✅ (restore clean; build expected red until Phase 4)
- `src/nuget.config`: feed → `https://nuget.optimizely.com/v3/index.json` (kept `<clear />` and local `D:\Packages`, needed for CmsContentScaffolding 2.0.0).
- Bumped: EPiServer.CMS 12.35.0 → 13.6.0, Commerce 14.48.0 → 15.5.0, CloudPlatform.Cms 1.8.0 → 13.6.0, CloudPlatform.Commerce 1.2.0 → 15.1.0, Forms 5.10.10 → 6.0.2, Forms.Samples 4.2.7 → 5.0.0, Labs.LanguageManager 5.5.4 → 6.0.0, Geta.NotFoundHandler(.Commerce) 6.1.0 → 8.0.0, Geta.Optimizely.Categories 1.1.3.105 → 2.2.0, Geta.Optimizely.Sitemaps(.Commerce) 3.2.1 → 5.0.0, Stott.Optimizely.RobotsHandler 6.0.2 → 7.0.1, Stott.Security.Optimizely 6.1.0 → 7.1.1, CmsContentScaffolding.Optimizely 1.13.1 → 2.0.0.
- Added: EPiServer.CMS.UI.AspNetIdentity, EPiServer.Cms.UI.VisitorGroups, EPiServer.Cms.UI.ContentManager, EPiServer.OptimizelyIdentity (all 13.6.0); pin EPiServer.Events.ChangeNotification 13.6.0 (NU1608 from Commerce 15.5.0).
- Removed: EPiServer.Find.Cms, EPiServer.Find.Commerce, EPiServer.Commerce.FindSearchProvider, EPiServer.Labs.ContentManager, DoubleJay.Epi.ConfigurableColorPicker, DoubleJay.Epi.EnhancedPropertyList, Geta.Optimizely.DdsAdmin; and the Phase 1 Pkcs pin (CMS 13 resolves patched 10.0.13).
- ImageSharp now 3.2.0 via CMS 13 → its NU190x advisories are gone. `.gitignore` `modules/` already matches at any depth.
- ADR-008 added to decisions.md.
- Proof: `dotnet restore src/Commerce.Demo.slnx --force` → 0 warnings/errors. `dotnet build` → 3 errors in Optimizely.Core (UriSupport, GeolocationProviderBase) — downstream projects not yet compiled.

### Phase 4a — Startup + removed add-on code ✅ (not yet compiler-verified downstream of Optimizely.Core)
- `Startup.cs`: added `AddCms()` (required before `AddCommerce()` in CMS 13), `AddVisitorGroupsCore/Mvc/UI()`, `AddForms()`; removed `AddFind`, `AddFindSearchProvider`, Labs `AddContentManager` (new Content Manager registered in Phase 7), `AddConfigurableColorPicker`, `AddEnhancedPropertyList`, `AddOptimizelyDdsAdmin`, `FindCommerceOptions`, `ISearchService` registration and their usings.
- Deleted Find-based `ISearchService` / `SearchService` (no callers). Kept Find-free search models/enum for a future Graph port.
- JSON: no Newtonsoft attributes/usage anywhere → MVC/minimal API already on System.Text.Json; no wire-format change.
- Colour: `EventTuitionVariant.ColorPicker` (IColor) → new `DisplayColor` string property with `[UIHint(HexColor)]`, `[RegularExpression(#RRGGBB)]`, `[StringLength(7)]`; new `HexColorEditorDescriptor` (Core) + `wwwroot/ClientResources/Scripts/editors/HexColorPicker.js` (native colour input + hex text box). `Globals.SiteUIHints.HexColor`, `Globals.Validation.HexColorPattern` added.
- Removed stale module folders of dropped add-ons from `Core/modules/_protected` and `Web/modules/_protected` (DoubleJay ×2, Find, Geta.DdsAdmin, episerver-labs-content-manager) — generated, git-ignored; would otherwise be loaded by the shell at startup.
- Pulled forward from 4e (blocked all verification): `UriSupport` → `IUriSupport.AbsoluteUrlBySettings`, `GeolocationProviderBase` → `IGeolocationProvider.Lookup` (signatures confirmed in 13.6.0 XML docs).
- Proof: `dotnet build` → Optimizely.Core compiles; next blocker 4 errors in ContentTypes (`InlineBlockEditSettings` removed in CMS 13 → step 4d). Web/ContentTypes 4a edits verified only once the build reaches them.

### Phase 4b — InlineBlockEditSettings + mechanical renames ✅ (Web project not yet compiled)
- `InlineBlockEditSettings` (removed in CMS 13; inline blocks have no Name): removed from TeaserBlock and LabelXhtmlBlock; `InlineBlockNamePropertiesOptions` in Startup labels them by `TeaserBlock.Heading` / `LabelXhtmlBlock.Label` (per Optimizely docs "Improve publishing with inline edit blocks").
- `EPiServer.Framework.Validator` (removed, CS0619) → `ArgumentNullException.ThrowIfNull` / `ArgumentException.ThrowIfNullOrEmpty` in 3 selection factories (pulled forward, blocked compile).
- `[ScheduledPlugIn]` → `[ScheduledJob]` (CookieConsentAuditPurgeJob; GUID kept, DisplayName 27 chars < 50). Commented-out SiteMapScheduledJob left alone.
- `[PropertyDefinitionTypePlugIn]` → `[PropertyDefinitionType]` in 7 property-list types; no `SaveData` overrides.
- `ContentArea.FilteredItems` → new `ContentAreaExtensions.GetFilteredItems()` (Core/Extensions) in PageViewContextFactory, MapsterConfig.
- `PageReference` extensions → `ContentReference`; removed the former PageReference `GetPage<T>` overload (duplicate signature with existing `GetPage<T>(ContentReference)`; no callers).
- `context.Locate.Advanced` / `context.Locate.ContentEvents()` → `context.Services` in CmsInitialization (scanner missed it), CommerceInitialization, OrderEventInitialization.
- `SiteDefinition.Current.StartPage` → `ContentReference.StartPage` (SiteSettingsManager, BlockPreviewController, _Header.cshtml); `GlobalAssetsRoot` → `SystemDefinition.Current`.
- Proof: `dotnet build` → Core, ContentTypes, Models clean; Business 9 errors, all pre-existing 4d/4e items (static CacheManager ×7, Sitemaps 5 generator ctor, Commerce `AddTaxValueRow`). New obsolete warnings to handle in 4d/5: `PropertyDictionaryMultiple` (FashionProduct ×2, EventQuestionProperty), `IPageRouteHelper`, remaining SiteDefinition APIs.

### Phase 4c — Tab (group) names ✅
- `Globals.Tabs`: "Aside content" → `Aside_content`, "Site Settings" → `Site_Settings`, "Cookies Consent" → `Cookies_Consent` (CMS 13 rejects spaces). Editor labels unchanged via existing `[Display(Name)]`; comment added in Globals.cs.
- Only consumer: `SiteSettingsPageBase` (via constant). No inline `GroupName` literals with spaces, no tab translations, no `SystemTabNames.PageHeader`.
- **Follow-up for deployment:** tab access rights / ordering set in Admin mode for the three old tab names must be re-applied (new tab identifiers).
- Proof: scanner → 0 `group-*` hits; `dotnet build` → same 9 Business errors as after 4b (no new errors).

### Phase 4d-1 — Remaining build errors ✅ — solution builds green
- `CacheService`: static `CacheManager` (removed) → constructor-injected `ISynchronizedObjectInstanceCache` (`Get`/`Insert`/`Remove`/`RemoveLocal`); absolute expiry kept.
- `DefaultSitemapXmlGenerator`: Sitemaps 5 base ctor (probed via reflection) — `ISiteDefinitionRepository` → `IApplicationRepository`, dropped `ISynchronizedObjectInstanceCache`/`IMemoryCache`; `AddFilteredContentElement` override unchanged.
- `Migration3TaxInitialization`: Commerce 15 `AddTaxValueRow` lost the trailing SiteId `Guid` (column removed; code passed `Guid.Empty` = all sites) → 5-arg overload (probed).
- Web, first time compiled: `using EPiServer.DependencyInjection` for `AddCms`/`AddAzureBlobProvider`/`AddCmsCloudPlatformSupport`/`AddAdminUserRegistration`; `UriSupport` → `IUriSupport` in PageViewContextFactory; `CustomContentAreaRenderer` merge rewritten for `RenderSettings` now `IDictionary<string,string>` (same precedence); `_ShellLayout.cshtml` → `<platform-navigation />` / `<platform-navigation-wrapper>` + `@addTagHelper *, EPiServer.Shell.UI` in `_ViewImports.cshtml`.
- This confirms the 4a/4b Web edits compile (Startup, init modules, FilteredItems, _Header, BlockPreviewController).
- Proof: `dotnet build src/Commerce.Demo.slnx -c Release` → **0 errors**, 41 warnings; `dotnet test --project src/Commerce.Demo.Tests/Commerce.Demo.Tests.csproj -c Release` → **1/1 passed** (= baseline).
- Left for 4d-2: SiteDefinition API (ISiteSettingsManager signature, cache key Id, SiteAssetsRoot), IPageRouteHelper ×3, PropertyDictionaryMultiple ×3, UploadOptions → MediaFileOptions ×3, Searchable (keep).

### Phase 4d-2 — Obsolete-API judgement calls ✅
- SiteDefinition → Applications (members confirmed in 13.6.0 XML docs):
  - `ISiteSettingsManager.SpecificSiteSettings(SiteDefinition, …)` → `(IRoutableApplication, …)` — **interface signature change** (no callers); `site.StartPage` → `application.EntryPoint`.
  - `SiteSettingsManagerCacheDecorator`: cache key `SiteDefinition.Current.Id` → `IApplicationResolver.GetByContext().Name`. Fixed latent bug: `SpecificSiteSettings` was cached under the *current* site's key; now keyed by the requested application.
  - `FilesImportService.ResolveAssetsRoot`: `SiteAssetsRoot` → `(GetByContext() as IResourceableApplication)?.AssetsRoot`; `IApplicationResolver` injected.
- `IPageRouteHelper.Page` → `IContentRouteHelper.Content as PageData` in BlockBase, BlockComponentBase, AsyncBlockComponentBase (`Lazy<PageData?>`; null on non-page routes, e.g. catalog).
- `UploadOptions` → `MediaFileOptions` (`FileSizeLimit`, 60 MB) in Startup and FilesImportController. `appsettings.json` `EPiServer:CmsUI:Upload` section now only feeds the obsolete options (code sets the limit).
- `[Searchable]` ×17 kept as-is (still `IndexingType.Searchable` in CMS 13; used by Content Graph).
- `PropertyDictionaryMultiple` → `PropertyStringDictionaryMultiple` (FashionProduct.AvailableSizes/AvailableColors, EventQuestionProperty.PurchaseClaims) — user decision: switch **without** data migration. Probed: old = `PropertyLongString` ("S, M, L"), new = `PropertyJson`; existing values in populated DBs must be re-entered. Enables Content Graph string-list indexing.
- Proof: `dotnet build --no-incremental` → 0 errors, **0 CS0618/CS0612**; tests 1/1 passed.

### Phase 5 — Obsolete sweep ✅
- Scanner after: only `searchable-attribute` ×17 left (kept by decision); OptimizelyIdentity runtime check now passes. Build: 0 errors, 0 CS0618/CS0612.
- Razor views / code / config: no remaining CMS 12 helpers (AddOns.Helpers, IPageRouteHelper, platform navigation HTML helpers, FilteredItems, SiteDefinition — comments only).
- Back-office paths: no IP allow-list / path-based access middleware exists. Hangfire dashboard at `/episerver/hangfire` is protected by role checks (WebAdmins/CmsAdmins outside Development) + `[Authorize]` on HangfireCms — not path-dependent; path left unchanged (moving under `/optimizely` could collide with CMS 13 module routing). Pre-existing: `Views/HangfireCms/Index.cshtml` hard-codes the path instead of `HangfireOptions.DashboardPath`.
- JSON: no Newtonsoft attributes/usages anywhere → no silent wire-format change.
- Config: removed dead `EPiServer:Find` and `EPiServer:FindCommerce` sections from `appsettings.Development.json`. **Security:** the Find ServiceUrl contained an index private key (32-char path segment) — revoke/rotate it in the Find portal (value not copied anywhere).
- Proof: `dotnet build --no-incremental` → 0 errors; tests 1/1 passed.

### Phase 6 — Database (fresh install) + first site start ✅ (blocker resolved 2026-11-11)
- DBs: local `Optimizely.Cms13.Demo` / `Optimizely.Commerce15.Demo` (SQL Server 2022), empty → **fresh install**, not an upgrade over data. Schema created on first start: CMS `sp_DatabaseVersion` = **21007** (CMS 13.6). Upgrade-over-existing-data path (custom index cleanup via `ISchemaValidator`, references/database.md) **not verified** — needs a production copy.
- Startup bugs found and fixed (build + tests were green for all of them):
  1. `EPiServer.Cms.UI.ContentManager` referenced but not registered → DI crash (`ContentManagerConfigurationResolver`). Added `AddContentManager()`.
  2. Commerce metafield clash: new hex `Color` property vs `FashionVariant.Color` (catalog properties are shared metafields by name) → renamed to `EventTuitionVariant.DisplayColor`.
  3. **Forms 6.0.2 bug** (decompiled): `InitializationModule` runs `UpdateUploadFolderACLJob` when its job row is missing and `DisableJob()` dereferences that missing row → NRE. In CMS 13 jobs are registered later by the `SchedulerService` hosted service, so every fresh DB crashes. Added `Infrastructure/FormsAclJobRegistrationInitialization` (registers the row first; same module dependencies as Forms' module so the engine's dependency-count/full-name ordering runs it first — verified in log).
  4. `EPiServer.Labs.LanguageManager` 6 needs explicit `AddLanguageManager()` (`ILanguageManagerConfig` not registered).
  5. `CookieConsentAuditPurgeJob` used placeholder GUID `A1B2C3D4-…-EF1234567890`, which Commerce 15's webhooks job also uses → whole scheduled-job sync failed. New GUID `DDA1D3ED-5B6D-45E2-98BF-F058DF430AAA` (`CookieConsentAuditPurgeJob.JobId`, also used by StartPageController). Existing environments lose this job's history.
  6. Removed 4 stale CMS 12 module folders from `modules/_protected` (Core + Web): EPiServer.Cms.TinyMce 4.8.3, EPiServer.Cms.UI.Admin/Settings/VisitorGroups 12.35.0 (CMS 13 renamed modules; old folders were never overwritten).
- Tried and reverted (not the cause): scheduler `Paused` instead of `Enabled=false`; removing duplicate `MapRazorPages()`.
- Site now **starts**: initialization completes, scheduled-job sync OK, `/` → 302 `/Util/Register` (fresh install, no users), `/api/subpage` 200, `/robots.txt` 200, `/episerver/hangfire` 200, MVC auth challenge works. Expected warnings: Content Graph content-source provisioning 401 (no Graph keys until Phase 7).

**BLOCKER — CMS back-office routes return 404 on the fresh install**
- **Issue:** `/Util/Register`, `/Util/Login`, `/Optimizely/CMS/`, `/Optimizely/Shell/` → 404 (site NotFound page), on both `http://localhost:5987` and the configured app host `https://localhost:5000`.
- **Impact:** cannot create the first admin user or open the CMS/Commerce UI → full smoke test (page/block/catalog/cart, Phase 8) and Opti ID/Graph/Content Manager configuration (Phase 7) cannot be verified.
- **Evidence:** routing debug log — the shell endpoint *is* a candidate (`DefaultShellModuleController.Index`, pattern `Optimizely/CMS`) but the request ends "did not match any endpoints", i.e. an endpoint selector policy rejects it after matching. All 21 shell modules load (13.6 names); only CMS's own matcher policies exist (`ContentMatcherPolicy`, `MethodOverrideMatcherPolicy`) plus `ControllerActionEndpointSelectorPolicy` / `PageActionEndpointSelectorPolicy`. Application row exists (`Wisbar_Marketplace_Development`, host `localhost:5000`, type Primary).
- **Not yet ruled out:** `ControllerActionEndpointSelectorPolicy` rejecting on unexpected route values; ASP.NET built-in Host/HttpMethod policies; middleware order (`UseNotFoundHandler` + `UseStatusCodePagesWithReExecute` before `UseRouting`); whether the same occurs on a vanilla CMS 13.6 site.
- **Proposed resolution:** temporary Development-only diagnostic endpoint that dumps the shell endpoints' metadata and runs the candidate through each policy, or compare with a minimal CMS 13.6 + Commerce 15.5 site against a scratch DB. Awaiting user decision.
- Proof: `dotnet build` 0 errors; tests 1/1 passed; start logs in scratchpad (run1–run15).
- **Resolution:** user verified manually (Debug build from the launch profile, `https://localhost:5000`): site runs, first admin registered via `/Util/Register`, CMS login and UI work. The 404s were specific to the headless harness (`dotnet run -c Release --no-build --no-launch-profile`); exact cause not determined — treat headless back-office probes as unreliable for this solution.
- Production DB upgrade guide: `docs/plans/cms13-database-upgrade.md` (discovery query + `ISchemaValidator` cleanup template; target `sp_DatabaseVersion` 21007).

### Phase 7 — Optional CMS 13 features ✅ (code + wiring verified; real credentials pending)
- Local URL already `https://localhost:5000` (launchSettings, scaffolding SiteHost) = Opti ID's registered local redirect URI → no port changes.
- **Content Manager:** registered since Phase 6 (`AddContentManager()`); needs Graph keys to be useful.
- **Content Graph:** added `Optimizely.Graph.Cms` 13.6.0 + `Optimizely.Graph.Commerce` 15.5.0 (Core). `services.AddCommerceGraph()` (calls `AddContentGraph()` itself; indexes CMS + catalog → replaces Find) — registered **only when** `Optimizely:ContentGraph:AppKey` + `Secret` are set. Verified: with keys set (env vars) the site reaches Graph ("Invalid credentials" with dummies). Not always-registered because Graph's `EnsureSchemaInitializationModule` contacts Graph at startup and the site fails to start without valid keys (tested). Without keys: 4 Graph scheduled jobs log "Failed to create an instance" at startup (expected), plus the existing content-source 401 warnings from Content Manager.
- **Opti ID:** `AddOptimizelyIdentity(useAsDefault: false, bind EPiServer:OptimizelyIdentity)` — back office only, ASP.NET Identity kept for the site; registered **only when** InstanceId + ClientId + ClientSecret are set. Options bound explicitly (convention binding verified not to work: ClientId stayed empty → every request 500). Verified with dummy credentials: site starts, `/api` 200.
- **Opal:** `AddOpalChat` is inside `AddCms()`; `OpalChatOptions` bound explicitly from `EPiServer:OpalChat` (InstanceId). Needs the Opal entitlement.
- `appsettings.json`: empty placeholders for `Optimizely:ContentGraph` (GatewayAddress `https://cg.optimizely.com`), `EPiServer:OptimizelyIdentity`, `EPiServer:OpalChat`. Web project got a `UserSecretsId` for local secrets. Startup logs feature status (never values).
- Found (pre-existing): `StartPageController` posted a notification from user `"admin"` on every visit → 500 for all visitors when no user named "admin" exists (seen with Opti ID enabled). **Fixed by the user** (demo notification, price-type and job-log lines commented out).
- Proof: build 0 errors; tests 1/1; starts verified: nothing configured (OK, /api 200), Graph dummy keys (reaches Graph), Opti ID dummy credentials (OK, /api 200).

### Phase 8 — Verify and report ✅
- Clean build (`--no-incremental`): 0 errors, 0 CS0618/CS0612, 0 NuGet warnings; 78 warnings, all pre-existing nullable (CS86xx). Tests 1/1 (only an empty `TestMethod1` exists — no behavioural coverage).
- Final start (https://localhost:5000, Development, nothing configured): `/` 200, `/api/subpage` 200, `/robots.txt` 200, no errors logged. CMS UI verified manually by the user (Phase 6).
- Scanner before → after: scheduled-plugin 1→0, property-definition-plugin 7→0, filtered-items 5→0, page-reference 2→0, site-definition-current 3→0, site-definition-api 1→0, page-route-helper 3→0, platform-navigation-html 2→0, init-locate-advanced 8→0, static-cache-manager 6→0, group-definition-const-with-space 3→0, site-definition-any 9→0, searchable-attribute 17→17 (kept by decision). OptimizelyIdentity runtime check: failing → passing.
- Hygiene: no production secrets committed; local SQL passwords inline in appsettings.Development.json / appsettings.unittests.json (recommend user-secrets); Find private key removed in Phase 5 (must be rotated); no upgrade-tool leftovers; CI paths wrong (pre-existing).
- Docs updated: CLAUDE.md (stack, commands, feeds, session), stack.md, architecture.md, todo.md, changelog.md, decisions.md (ADR-008), plans/cms13-database-upgrade.md.
- `--filter` verified with `dotnet test --project …`; a filter matching zero tests exits with an error (MTP).

### Session 3 Summary
- **Accomplished:** .NET 10 / CMS 13.6 / Commerce 15.5 upgrade, Phases 0–8.
- **Decisions:** ADR-008.
- **Next:** see todo.md "Up Next" (credentials, prod-copy DB upgrade, Find key rotation, Graph search service, CI paths).

---

## Session 4 - 2026-11-18 — External financial products in Optimizely Graph

### Graph connection check ✅
- Local Graph = **LDA Local Graph 1.2.3** emulator (`http://127.0.0.1:8082`, from `appsettings.Development.json`); keys in user-secrets are identical and valid for it (they are rejected by `cg.optimizely.com`, expected).
- After the CMS Graph sync: 6 CMS items indexed (`_Content`); catalog empty (no catalog items created yet).

### C0 — Foundation + spike ✅
- Docs: SPEC §13, PLAN Phase 9, ADR-009. Plan: `~/.claude/plans/let-s-plan-a-new-functional-pudding.md`.
- Spike (scratch console app + logging forward proxy; nothing in the repo):
  - `Optimizely.Graph.Source.Sdk` 2.0.1 (Optimizely feed, net8.0, Newtonsoft 13.0.3). Supported field types: `string`, `int`, `double`, `bool`, `DateTime`, `List<string>`/`string[]`; **not** `int?`, `double?`, `DateTime?`, `long`, `float`, `decimal`, `DateTimeOffset` (`NotImplementedException`).
  - SDK schema for `List<FinancialRate>` = `"type": "List\`1"` → Graph exposes `RateDetails` as `JSON`. Corrected `"[FinancialRate]"` → typed.
  - SDK data `POST /api/content/v2/data?id=fin` → **404** on the emulator. Emulator ingests via `POST /_stream` (`application/x-ndjson`).
  - SDK sends `_rbac` as a string → stored but invisible to SingleKey queries; `["r:Everyone:Read"]` (array) → visible.
  - With REST (`/_stream`, typed names, array `_rbac`, `_metadata`): typed query incl. `RateDetails{…}`, real nulls, fulltext (`castle`) and nested filter (`PeriodFeature.TermPeriod gte 12`) all return the product.
  - **Emulator `DELETE /api/content/v2/data` ignores `id` and clears all documents (CMS too)** — never call it locally. `DELETE /api/content/v3/sources?id=fin&mode=reset` removed only `fin` (CMS `_Content` stayed 6), also drops `fin` types.
  - Left behind on the emulator: source `fin` with the `FinancialProduct` types, 0 documents.
- Decision (user): keep **both** writers — REST (Cloud/LocalEmulator profiles) and SDK (Cloud only, lossy, documented).

### C1 — Feed client ✅
- `Integrations/Clients/FinancialProducts/`: `IFinancialProductsFeedClient` (+ `FinancialProductsFeedResult`, `FinancialProductsFeedException`), internal `FinancialProductsFeedClient`, `FinancialProductsFeedOptions` (section `FinancialProducts:Feed`), `Models/FinancialProductDto.cs` (imported fields only; dates kept as strings for per-item validation in C2).
- `StartupExtensions.AddFinancialProductsFeedClient(section)`: typed HttpClient + standard resilience (attempt = `TimeoutSeconds`, total ×3), options validated on first resolve (https unless `AllowInsecureHttp`, relative path, bounds), API key header only when set, `MaxResponseContentBufferSize` cap. **Not yet called from Startup** (C5; `AddHttpClients()` is also not called there — pre-existing).
- Accepts an array root or `{items|products|data:[…]}`; unreadable items are skipped and counted (logged by index/productId); HTTP/transport/JSON failures → `FinancialProductsFeedException` with a status-safe message, details logged at ERROR. Feed key and body never logged.
- Gotcha: Polly 7 (PayPal SDK) and Polly 8 (resilience) both load in Integrations → don't reference Polly exception types (CS0433).
- `InternalsVisibleTo Commerce.Demo.Tests` on Integrations.
- Proof: `dotnet build src\Commerce.Demo.slnx` 0 errors; `dotnet test --project …Tests.csproj` 18/18 (17 new in `Tests/FinancialProducts/FinancialProductsFeedClientTests.cs`).

### C2 — Document model + mapper ✅
- `Business/Features/FinancialProducts/Models/FinancialProduct.cs`: Graph documents `FinancialProduct`, `FinancialBank`, `FinancialDepositRequirement`, `FinancialPeriodFeature`, `FinancialAvailability`, `FinancialRate` (names = GraphQL names; nullable values) + `FinancialProductMappingResult(Products, Skipped, FieldsDropped)`.
- `Interfaces/IFinancialProductMapper.cs`, `Services/FinancialProductMapper.cs` (not yet registered in DI — C5).
- Rules: productId must be a GUID → normalized lowercase "D" (= Graph `_id`); name required (trimmed, ≤ 200); duplicate ids → first wins; codes trimmed + upper-cased (≤ 50); currency must be 3 letters; logo URL only absolute http(s) (≤ 2048, XSS guard); amounts/periods ≥ 0; rates within [-1, 1] (feed uses fractions, 0.05 = 5 %); dates `yyyy-MM-dd` or ISO 8601 → UTC; ≤ 100 rates per product. Invalid optional values → null and counted, not item-fatal.
- Logging: WARN per skipped item (index or productId only) and per item with dropped fields (field names, never values).
- Proof: build 0 errors; tests 36/36 (18 new in `Tests/FinancialProducts/FinancialProductMapperTests.cs`).

### C3 — Graph writer abstraction + SDK writer ✅
- `Interfaces/IFinancialProductsGraphWriter.cs` (`Name`, `PurgeAsync` → `EnsureSchemaAsync` → `IndexAsync(batch)`; purge may drop the schema) + `FinancialProductsGraphException(message, statusCode)`.
- `Options/FinancialProductsGraphOptions.cs`: section `FinancialProducts:Graph` (`SourceId` = fin, validated 1–4 a-z0-9 and not `default`; `Language`; `Client` Rest|Sdk; `Protocol` Cloud|LocalEmulator; `BatchSize` 1–1000) + `GraphConnectionOptions` bound to the existing `Optimizely:ContentGraph`.
- `Sdk/SdkDocuments.cs` (SDK-only shapes, same class names = same GraphQL types) + `Sdk/SdkFinancialProductsGraphWriter.cs`; package `Optimizely.Graph.Source.Sdk` 2.0.1 in Core (ADR-002).
- Guards: refuses unless Graph configured, `Protocol = Cloud`, and gateway not loopback/localhost (internal test-only `allowLoopback`). Reason, verified against a non-forwarding fake server: SDK purge = `DELETE /api/content/v2/data?id=fin`.
- New SDK findings (added to ADR-009): configuration is process-wide **static** → `SourceConfigurationModel.Reset()` under a lock, writer must be a singleton, SDK tests `[DoNotParallelize]`; a **null nested object** throws `TargetException` → SDK documents always create nested objects (zeros/MinValue inside).
- Errors: SDK exceptions → `FinancialProductsGraphException` with friendly text (401/403 → credentials, 404 → route, 400 → data); ERROR log with status code. Cancellation checked before each SDK call (SDK has no token).
- `InternalsVisibleTo Commerce.Demo.Tests` on Business.
- Proof: build 0 errors; tests 45/45, 3 consecutive runs (9 new in `Tests/FinancialProducts/SdkFinancialProductsGraphWriterTests.cs`, incl. an in-process fake Graph asserting routes, Basic auth, type names without namespace, typed field names).

### C4 — REST writer + Graph transport client ✅
- `Integrations/Clients/Graph/`: `IGraphContentSourceClient` (+ `GraphContentSourceException` with status + correlationId), internal `GraphContentSourceClient`, `GraphConnectionOptions` (**moved from Business**, adds `WriteTimeoutSeconds` = 60). `StartupExtensions.AddGraphContentSourceClient(section)`: Basic auth, standard resilience (attempt 60 s, total ×3). Not yet called from Startup (C5).
- Routes: `PUT /api/content/v3/types`, Cloud `POST /api/content/v2/data` (text/plain) + `DELETE /api/content/v2/data?id&languages`, emulator `POST /_stream` (application/x-ndjson) + `GET /journal/stream/{id}` + `DELETE /api/content/v3/sources?id&mode=reset`. `og-job-id` = run id. Error bodies logged truncated (500 chars) with correlationId; keys never logged.
- `Business/.../Services/FinancialProductsGraphSchema.cs`: types JSON and NDJSON from one field table (typed names, `[FinancialRate]`, `_rbac` array, `_metadata`, SDK-style `Status`/`ContentType`/`Language`, explicit nulls, UTC `yyyy-MM-ddTHH:mm:ss[.f]Z`).
- `Business/.../Services/RestFinancialProductsGraphWriter.cs` (`Rest/Cloud` | `Rest/LocalEmulator`): emulator purge = scoped source reset (never the data DELETE); emulator batches verified via the stream journal (failed ops → exception). Transport errors → friendly `FinancialProductsGraphException`.
- C3 change: `IFinancialProductsGraphWriter.IndexAsync(batch, runId, ct)`.
- Proof: build 0 errors; tests 59/59 (14 new in `Tests/FinancialProducts/RestFinancialProductsGraphWriterTests.cs`). **Live E2E** (scratch harness, real writer + client, LocalEmulator): 2 products indexed → typed query incl. nulls/`RateDetails`, fulltext `castle` = 1, `NoticePeriod gte 90` = 1; refresh with 1 product → total 1; CMS `_Content` = 6 before, during and after. Emulator now holds `fin` with 1 product (the sample term deposit).

### C5 — Import service, scheduled job, DI ✅
- `Interfaces/IFinancialProductsImportService.cs` (+ `FinancialProductsImportResult.Summary`), `Services/FinancialProductsImportService.cs`: validate Graph options → fetch → map → **abort without purging when 0 valid products** (a feed outage must not empty Graph) → purge → schema → batches (`BatchSize`), cancellation between batches, progress messages, run id in a log scope.
- `FinancialProductsServiceCollectionExtensions.AddFinancialProductsImport(configuration)`: feed client, Graph client, options, mapper, Rest writer (transient), SDK writer (singleton), writer selected by `FinancialProducts:Graph:Client`. One line in `Startup.cs` after `CookieConsentAuditOptions`.
- `ScheduledJobs/FinancialProductsImportJob.cs`: `[ScheduledJob]` GUID `6F3B2E1A-9C4D-4B7E-8A21-5D0C7E93F4B6`, **DefaultEnabled = false**, stoppable (CancellationTokenSource). Not configured → "Skipped: …" (success, no throw); invalid settings → every failing setting named; feed/Graph failures → friendly message in job history; unexpected → generic message + ERROR log. Resolves the import in a scope only after the config checks. Synchronous progress reporter (Progress<T> posts to the thread pool).
- Feed options now validated by `IValidateOptions` (`FinancialProductsFeedOptionsValidator`) so failures list each setting.
- Config: `appsettings.json` `FinancialProducts:Feed` (empty BaseUrl = disabled) + `FinancialProducts:Graph` (fin/en/Rest/Cloud/100); `appsettings.Development.json` feed `http://127.0.0.1:8090/financial-products.sample.json` (`AllowInsecureHttp`) + `Protocol = LocalEmulator`.
- Sample feed: `docs/samples/financial-products.sample.json` (term deposit, notice account with 2 rates, withdrawn product with a `javascript:` logo, invalid id).
- Proof: build 0 errors; tests 72/72 (13 new: `FinancialProductsImportServiceTests`, `FinancialProductsImportJobTests`). **Live E2E** (real `AddFinancialProductsImport`, base + Development config, sample feed served on 8090): feed 4 → skipped 1, cleared 1 (logo) → 3 indexed in 0.5 s via `Rest/LocalEmulator`; `ProductStatus = ACTIVE` = 2; fulltext "example savings" = 2; CMS `_Content` = 6 before/after. **Site start** (Development, built DLL): no errors in `App_Data/logs`; CMS registered the job (`tblScheduledItem`: `FinancialProductsImportJob`, Enabled = 0). Running it from Admin → Scheduled Jobs is the remaining manual check (headless back-office is unreliable here, Session 3).
- Local run: `node <any static server> docs/samples 8090` (e.g. `npx http-server docs/samples -p 8090`), then Admin → Scheduled Jobs → Financial Products Import → Start.

### C6 — Tests + docs ✅
- Contract guard test: every property of the 6 Graph model classes must be declared in the types JSON (`TypesJson_DeclaresEveryModelProperty`).
- Docs: `architecture.md` (Business/Integrations responsibilities, import data flow, integration points), `api.md` (GraphQL contract for `FinancialProduct`, 8 example queries **run against the local Graph** — variables, single item, nested/array filters (array = any element), fulltext, facets), `changelog.md`, SPEC §13 criteria, PLAN Phase 9.
- Proof: tests 73/73; `dotnet build src\Commerce.Demo.slnx -c Release` 0 errors, 0 warnings in new code (80 total: pre-existing CS86xx/CS876x + npm-audit advisories from the frontend build; package-lock unchanged).

### Session 4 Summary
- **Accomplished:** external financial products → own Optimizely Graph source (`fin`), C0–C6. Feed client, mapper, REST writer (Cloud/LocalEmulator) + SDK writer (Cloud only), import service, scheduled job, config, sample feed; 72 new tests (73 total); live E2E against the LDA Local Graph.
- **Decisions:** ADR-009 (custom source, full refresh, both writers, protocol profiles; SDK and emulator limitations).
- **Key gotchas:** emulator `DELETE /api/content/v2/data` wipes all documents; `_rbac` must be an array; SDK 2.0.1 has static configuration, no nullables, breaks lists of objects, fails on null nested objects.
- **Next:** run the job from Admin; verify Cloud protocol with real Graph keys; configure the real feed (todo.md).

---

## Session 5 — 2026-11-19: real Graph keys + real financial products feed

### Graph connection fix
- `Optimizely:ContentGraph:GatewayAddress` (Development) was the portal URL `https://cg.optimizely.com/portal/<id>`, so every Graph call hit `/portal/...` and got HTML (`'<' is an invalid start of a value` in "Failed to query the sync status"). Fixed by the user to `https://cg.optimizely.com`; `FinancialProducts:Graph:Protocol` set to `Cloud`.
- Proof: SingleKey query `_Content(limit:3)` → HTTP 200, `total: 0` (index empty until the Graph content sync job runs).

### Real feed support (C1 fix) ✅
- The live feed (no auth) returns `{ "content": [...], "totalSize": 82 }`, not an array, so the client threw "unexpected format". Paging query parameters are ignored (always the full list).
- `FinancialProductsFeedClient`: `content` added to the wrapper names; if `totalSize` > items received → `FinancialProductsFeedException` + ERROR log, so the full-refresh import never purges Graph for a partial list.
- Item schema matches the DTO and mapper: 82/82 valid GUIDs, no duplicates, rates are fractions (0.0177–0.05), dates `yyyy-MM-dd`, all logo URLs https. Unmapped feed fields (`exoticType`, `accountHolderTypes`, `taxWrappers`, `guaranteeScheme`, `interestFeature`, `productLiterature`, `allowsDeposits`, `coolOffPeriod`, `colorHexCode`, `recordVersion`) stay out of scope (SPEC §13).
- Tests: 2 new (`GetProducts_LiveFeedEnvelope_ReadsContent`, `GetProducts_TotalSizeAboveItemCount_RefusesPartialFeed`); FinancialProducts suite 74/74.
- Live check (scratch harness, real `AddFinancialProductsFeedClient` + mapper + NDJSON builder): feed 82, unreadable 0, mapped 82, skipped 0, dropped 0; product with 15 rates mapped intact; NDJSON 164 lines.
- Note: building the test project on its own needs `-p:SolutionDir=<src>\` (Core's PostBuild uses `$(SolutionDir)`).

### Cloud REST pre-flight (before the first real import) ✅
- Effective config (base + Development) resolves `RestFinancialProductsGraphWriter (Rest/Cloud)`, i.e. the Content Graph REST API, not the SDK.
- Routes checked against the Graph docs ("Sync content data", "Sync content types for external data"): `PUT /api/content/v3/types?id=`, `POST /api/content/v2/data?id=` (NDJSON, `text/plain`, `og-job-id`, Basic auth), `DELETE /api/content/v2/data?id=&languages=` — all match. Source id `fin` meets the ≤4 chars a-z0-9 rule.
- Read-only probes with Basic auth: `GET /api/content/v3/types` → 200 (`default` source, 131 types, no `FinancialProduct` name clash); `GET /api/content/v3/sources` → only `default`; `GET /api/content/v3/types?id=fin` → 404 "Source 'fin' not found".
- Bug fixed: the Cloud purge sent the data DELETE for a source that does not exist yet (404 → misleading "check Protocol" error, import aborted). New `IGraphContentSourceClient.SourceExistsAsync` (GET types, 404 → false); Cloud purge skips the DELETE when the source is missing, and the types PUT creates it. No DELETE was ever sent to the real instance.
- Tests: 4 new (first-run purge, SourceExists 200/404, other errors throw), Cloud routing test updated; FinancialProducts suite 78/78.
- `FinancialProducts:Graph:MaxProducts` (new, `int?`, null = all, must be ≥ 1): the import indexes only the first N valid products in feed order and logs a WARNING when it caps. `appsettings.json` → `null`; `appsettings.Development.json` → `20` for the first real-Graph run. Verified binding: Development = 20, base only = null, 0 validation errors. Tests: 3 new (cap 82 → 20, first 20 ids in order, MaxProducts ≤ 0 invalid); suite 81/81.
- Risks for the first run: the account may allow only one content source (docs: "contact Optimizely to request additional sources") → the types PUT would fail with a clear error; the docs say a full types PUT deletes the source's data (harmless here: it runs before indexing). Verify the result count is 20 (MaxProducts) after the run.

### First import into the real Graph ✅
- Run `6a6be3a24e62` (scratch harness → real `AddFinancialProductsImport` + `IFinancialProductsImportService`, base + Development config; same path as the scheduled job): feed 82 → valid 82 → capped to 20 → "source fin does not exist yet; nothing to purge" → types PUT created `fin` → 20 indexed via `Rest/Cloud` in 19.3 s.
- Verified with SingleKey queries: `FinancialProduct` total 20, the same 20 ids as the first 20 in the feed; nested objects, nulls, `RateDetails` arrays and dates intact; fulltext "santander" = 5, `ProductType = TERM` + `RateDetails.AerRate >= 0.045` = 6, facets TERM 18 / INSTANT 2 — all equal the counts computed from the feed. `GET /api/content/v3/sources` → `default` + `fin`; CMS `_Content` total unchanged (0, CMS sync not run yet).
- Finding: external types expose no `_metadata` field (query error), unlike CMS types.
- ADR-009 updated: Cloud protocol and document shape verified.

### Full import into the real Graph ✅
- `MaxProducts` removed from `appsettings.Development.json` (no cap). Run `1d64c3a959d8`: feed 82 → valid 82 → purge (`DELETE /api/content/v2/data?id=fin&languages=en`, first real DELETE) → types PUT → 82 indexed via `Rest/Cloud` in 17.7 s.
- Scope of the DELETE checked: `default` source still 131 types before/after; CMS `_Content` 0 before/after (CMS sync not run yet, so document-level isolation from `default` is not yet proven by data).
- SingleKey verification, all equal to counts computed from the feed: total 82, same id set, 170 rate entries, fulltext "santander" 10, TERM + AER ≥ 0.045 = 14, NoticePeriod ≥ 90 = 4, ProductType facet INSTANT 12 / NOTICE 9 / TERM 61, 16 banks with equal per-bank counts.
- Gotcha: Graph facets return 10 values by default; use `BankName(limit: 50)` for the full list.

---

## Session 6 — 2026-11-20: Azure Function import (Phase 10, ADR-010)

### C0 — Foundation ✅
- Plan refreshed after Session 5: `~/.claude/plans/i-want-to-continue-polymorphic-codd.md`. Changes from rev. 1:
  - the `{content, totalSize}` envelope, with a partial-feed abort
  - the first-run source-exists check
  - the C# order: DELETE → PUT types → POST
  - `MAX_PRODUCTS`
  - unknown feed fields are allowed
  - C0 no longer has a spike
- Decisions (user): the Function is the only cloud writer; the Development config goes back to the emulator; C0 includes a DELETE isolation check with CMS content indexed.
- Docs: SPEC §14, PLAN Phase 10, ADR-010.
- Finding: `appsettings.Development.json` is gitignored (`.gitignore:25`), so the cloud keys there cannot be committed by accident. Web user-secrets are **empty**. The emulator keys exist only in the commented-out block of that file.
- **DELETE isolation verified on the cloud Graph** ✅
  - The user ran the CMS Graph content sync first.
  - Before the import: `_Content` 6 (5 with locale `en`, 1 with no locale), `FinancialProduct` 82.
  - The import ran through the Session 5 harness (real `AddFinancialProductsImport`, base + Development config, the same path as the job). Run `b5e7c4f4e2d0`: feed 82 → the source existed, so the real `DELETE /api/content/v2/data?id=fin&languages=en` was sent → types PUT → 82 indexed via `Rest/Cloud` in 17.8 s.
  - After the import: `_Content` 6, with the **same key, version, locale and lastModified for all 6 documents**. `FinancialProduct` 82.
  - Conclusion: the DELETE is scoped to the source, even though it includes `languages=en` and most CMS documents are `en`.
- Gotcha: `cg.optimizely.com` sits behind Cloudflare, which rejects Python's urllib User-Agent (`403`, `error code: 1010`). Use curl or set a User-Agent.
- **Development switched back to the emulator** ✅
  - The emulator `AppKey`/`Secret`/`SingleKey` are now in the Web project's user-secrets.
  - In `appsettings.Development.json` (gitignored), the active `Optimizely:ContentGraph` block holds only `GatewayAddress` = `http://127.0.0.1:8082`, and `FinancialProducts:Graph:Protocol` = `LocalEmulator`.
  - The cloud keys stay in a commented-out block labelled "do not enable here" until C1 moves them to the Function's `local.settings.json`.
  - The feed is still the real feed.
  - Proof (base + Development + user-secrets, the same order as the app): gateway is the emulator, the key fingerprints match the emulator keys and not the cloud keys, and the resolved writer is `Rest/LocalEmulator`.
  - Not run live: the emulator was not running.

### C1 — Scaffold, settings, feed client ✅
- `functions/financial-products-import/`:
  - Config files: `package.json` (ESM, pinned versions, see stack.md), `tsconfig.json` (strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, typecheck only) + `tsconfig.build.json` (src → dist), `host.json` (10 min timeout, extension bundle 4.x), `eslint.config.js` (`strictTypeChecked`), `vitest.config.ts`.
  - Deployment and git: `.gitignore`, `.funcignore`, `local.settings.example.json`.
- `src/settings.ts`, `readSettings(env)`:
  - Returns `ok`, `notConfigured` (lists the missing names) or `invalid` (lists every problem at once).
  - Graph gateway: https and host only, which rejects the `/portal/…` URL from Session 5.
  - Source id and language: same rules as the C# options.
  - Feed URL: https unless `FEED_ALLOW_HTTP`, and no credentials in the URL.
  - Numeric ranges are checked.
  - An unresolved `@Microsoft.KeyVault(...)` reference is reported by setting name; its value is never echoed.
- `src/logging.ts`: a `Logger` interface (structured props) and an adapter that writes through the `InvocationContext`, so logs reach Application Insights.
- `src/feed/feedClient.ts`, `fetchFeed(settings, deps, signal?)`:
  - Request: per-attempt `AbortSignal.timeout`, combined with the caller's signal. Sends `User-Agent` (lesson from the Cloudflare 1010 block) and the API key header only when a key is set.
  - Size: checks `Content-Length` first, then caps the streamed body.
  - Redirects: a redirect to a non-https URL is refused.
  - Retries: up to 3 attempts on 408/429/5xx, network errors and timeouts. Backoff is 1 s then 2 s, or `Retry-After` (seconds or an HTTP date, capped at 30 s). Other 4xx are not retried.
  - Envelopes: the same as C# (array root, or `content|items|products|data`, case-insensitive). A **partial feed (`totalSize` > items) is refused**.
  - Logging: the feed host is logged; the path, key and body never are.
  - Errors: a `FeedError` carries a message that is safe to show, plus the status.
- Cloud keys moved: Graph gateway, AppKey and Secret, plus the feed URL, now live in the gitignored `functions/financial-products-import/local.settings.json`. The commented-out cloud block is removed from `appsettings.Development.json`, which no longer mentions `cg.optimizely.com`.
- Proof:
  - `npm run typecheck`, `npm run lint` and `npm test`: 0 errors, 41/41 (settings 13, feed 28).
  - Mutation check: disabling the partial-feed guard or 5xx retries fails 3 tests.
  - **Live:** the compiled `readSettings` + `fetchFeed` with `local.settings.json` against the real feed gave 82 items, `totalSize` 82, 82 distinct ids, 119,485 bytes, 1 attempt, 1.6 s. Only the host was logged.
- Not yet: `func` Core Tools is not installed (`npm i -g azure-functions-core-tools@4` before C5's local run). There is no timer function yet (C5).

### C2 — Feed schema + validator ✅
- **Decision (a change from plan rev. 2): the feed schema checks types and required fields only.** C# skips an item only when its *type* is wrong (System.Text.Json fails) or when the id/name is invalid. A bad *value* (currency, logo URL, negative amount, rate outside [-1, 1], an unparseable date) is set to null and the item is kept. So the currency, amount and date rules listed in the plan for `feed.schema.json` move to the mapping (C3). Otherwise items that C# keeps would be skipped, and the sample would no longer give 3 indexed / 1 skipped / logo cleared.
- `config/feed.schema.json` (2020-12):
  - The root is an array or `{content|items|products|data: [...], totalSize?: int ≥ 0}`.
  - `$defs/product` requires `productId` (hyphenated GUID, any case) and `name` (string with a non-blank character).
  - All other used fields are typed and nullable: strings, numbers, `noticePeriod`/`termPeriod` integers, `rateDetails` an array of objects or nulls.
  - Unknown fields are allowed.
- `src/config.ts`: `loadConfigJson(file)` reads `config/` relative to the module, so the same path works from `src/` and `dist/`. A missing file or broken JSON is reported with the file name.
- `src/validation/validator.ts`:
  - `createFeedValidator()` compiles the schema once with `Ajv2020` in strict mode with `allErrors`, so a typo in a rule file fails at startup and in tests.
  - `validateFeed` and `validateItem` return errors as path + keyword only.
  - `partitionItems` returns the valid items and logs one WARN per skipped item: the index, the productId only if it is a well-formed GUID, and up to 5 unique error paths.
- Fixture: `test/fixtures/feed-envelope.json`, an anonymised copy of the live shape (`{content, totalSize: 3}`, every unknown field, nullable nested values, 3 rates, an upper-case GUID).
- Remaining small differences from C#, all stricter, none present in the real feed:
  - numbers sent as strings (Web defaults let C# read `"0.05"`) → skipped
  - non-hyphenated or braced GUIDs → skipped
  - property names are case-sensitive
- Proof:
  - `npm test` 90/90 (49 new), typecheck and lint pass with 0 errors.
  - Mutation: removing the `productId` pattern fails 4 tests, including the sample parity test.
  - **Live:** the compiled `dist/` loads `config/feed.schema.json` itself; the real feed (82) passes the envelope check and gives 82 valid, 0 skipped.
- Note for C5: `fetchFeed` already extracts the list and enforces `totalSize`, so the import uses `partitionItems`. `validateFeed` documents and tests the envelope contract.

### C3 — Mapping engine + rule files + CI guards ✅
- **Corrections to the plan's mapping format.** C# is the reference, and its output was verified on the real Graph.
  - Nested objects and lists use the bare property name (`"Bank": {…}`, `"RateDetails": […]`), not `Bank$$FinancialBank`.
  - Every field is always written, with explicit `null`, and `RateDetails: []` when there are none.
  - Nested context uses `{"$object": "<expr>", "fields": {…}}` (null → null). Lists use `{"$each": "<expr>", "item": {…}}`.
  - System fields (`__typename`, `_rbac`, `_metadata`, `Status`, `ContentType`, `Language`) belong to the NDJSON writer (C4), not to the mapping.
- `config/mapping.json`:
  - JSONata per field. `$id = $lowercase(productId)`.
  - Rates come from `rateDetails[$ != null][[0..99]]` (null entries dropped, at most 100).
  - Custom functions: `$text(s, max)`, `$code`, `$currency`, `$httpUrl`, `$amount`, `$rate`, `$period`, `$utcDate`.
- `config/mapping.meta.schema.json`: the structure of `mapping.json`.
- `config/document.schema.json`: every field required, no extra fields, value ranges enforced. A failure means a rule bug, so the run aborts before purge.
- `config/graph-types.json`: identical to C# `BuildTypesJson("en")`. `languages` is replaced from settings in C4.
- `src/mapping/functions.ts`: the custom functions, ported from `FinancialProductMapper`.
  - A bad value → null, and reported through `cleared()` with the output path.
  - A wrong input type (a rule bug) → `MappingRuleError`.
  - `utcDate` copies .NET `ParseExact` + `FFFFFFF`:
    - formats: date only, or `T` time with up to 7 fraction digits and `Z`/±hh:mm (no zone = UTC)
    - calendar and offset limits (±14:00), years 1–9999
    - 7-digit fractions kept, trailing zeros trimmed
    - **`24:00:00` = next day**, which the C# parity fixture caught
  - Upper-casing works like `ToUpperInvariant` (`ß` stays).
- `src/mapping/mappingEngine.ts`:
  - `createMappingEngine()` checks the meta schema and compiles every expression once. A broken rule fails at startup, with the field path.
  - Custom functions are passed as per-item bindings, so clears are recorded per output path.
  - Results are normalised: null for missing values, a list for one-element results.
  - Errors report only the JSONata code, never the message, because JSONata messages can quote feed values.
  - `mapProducts()` checks each document against `document.schema.json`, throws `MappingRuleError` on the first failure, and logs one WARN per product with cleared fields (productId + field paths).
- `validator.ts`: added `compileSchema` and `describeErrors` (shared strict Ajv setup).
- **Parity fixtures generated by the real C# code** (scratch harness: `FinancialProductMapper` + `BuildNdjson` / `BuildTypesJson`):
  - `test/fixtures/sample.expected.ndjson`
  - `feed-envelope.expected.ndjson`
  - `edge-cases.json` + `edge-cases.expected.ndjson`: 5 products covering trim, case, `ß`, long text, currencies, URL normalisation and rejection, time zones, fractions, invalid dates, `24:00`, ranges, null and 120 rates, a 2060-character URL; 10 clears
  - `graph-types.expected.json`
  - If `mapping.json` changes on purpose, change the C# mapper too and regenerate these (ADR-010).
- CI guards (`test/configGuards.test.ts`):
  - the meta schema passes and every expression compiles
  - every mapped field is declared in `graph-types.json` with the same type and searchable flag, and every declared field is mapped
  - `document.schema.json` keys equal the mapping keys, all required
  - `graph-types.json` equals the C# output
- Proof:
  - `npm test` 205/205 (115 new), typecheck and lint pass with 0 errors.
  - The parity tests compare documents to C# with deep **and** string equality (same field order).
  - **Mutations of the rule files all fail `npm test`:** broken expression (7 tests), renamed output field (8), searchable flag changed in graph-types (2), upper-casing removed from a rule (2). Restored: 205/205.
  - **Live:**
    - The captured real feed (Session 5, 82 products) is identical to the C# output for 82/82 documents.
    - Today's live feed, through the full compiled pipeline (fetch → schema → mapping → document schema): 82 mapped, 0 skipped, 0 cleared, 82 distinct ids, 169 rates (170 on 2026-11-19, so the feed changed), mapped in 24 ms.
- Dedupe by `_id` (C# counts duplicates as skipped) is in C5's import service.

### C4 — Graph REST client + NDJSON writer ✅
- `src/http/retry.ts`: the retry loop shared by the feed and Graph clients.
  - Moved out of `feedClient.ts`, which shrank from 204 to 174 lines; its tests are unchanged and pass.
  - Contents: `withRetries` (3 attempts, 1 s/2 s backoff or `Retry-After` capped at 30 s, only `RetryableError` retried, caller abort stops at once), `attemptSignal`, `parseRetryAfter`, `USER_AGENT`, `RETRYABLE_STATUS`.
- `src/graph/graphClient.ts`, `createGraphClient(settings, deps)`, Cloud routes as in C#:
  - `sourceExists()`: GET `/api/content/v3/types?id=`; 404 → false (first run).
  - `deleteData()`: DELETE `/api/content/v2/data?id=&languages=`.
  - `putTypes(body)`: PUT types, JSON.
  - `postData(ndjson, jobId)`: POST `/api/content/v2/data?id=`, `text/plain; charset=utf-8`, `og-job-id`; returns `journalId`.
  - Requests: Basic auth, `User-Agent`, 60 s timeout per attempt, `redirect: "error"` (credentials never follow a redirect). All calls are idempotent, so 408/429/5xx/network/timeouts are retried.
  - Errors: a `GraphError` with a friendly message per status (401/403 credentials, 404 gateway URL, 400 data, other), plus the status and the correlation id (from `details.correlationId` or `correlationId`).
  - Logging: ERROR with operation, path (no query), status, correlation id and a body excerpt of up to 500 characters. Credentials are never logged.
- `src/graph/payloads.ts`:
  - `buildTypesBody(types, language)` sets `languages` from settings.
  - `contentTypeName(types)` returns the single content type.
  - `buildNdjson(products, typeName, language)` writes the action line and the document line with the system fields: `__typename`, `_rbac` array, `_metadata` (key = GUID "N"), `Status`, `ContentType`, `Language`.
- Finding: .NET `Utf8JsonWriter` escapes non-ASCII and HTML-sensitive characters (`ß` → `ß`, `&` → `&`) and `JSON.stringify` doesn't. It is the same JSON value, so I did not copy .NET's encoder.
- NDJSON parity:
  - **byte-identical** to C# for the sample and the envelope fixture
  - line-by-line equal after re-serialising for the edge cases (which contain `ß`)
- Proof:
  - `npm test` 236/236 (31 new), typecheck and lint pass with 0 errors.
  - Mutations, each fails tests: `_rbac` as a string (6), first-run 404 treated as an error (1), `og-job-id` dropped (1), purge without `languages` (2), redirects followed (1).
  - **Live, read-only:**
    - `sourceExists()` on the real Graph → true (1.3 s).
    - A wrong secret → 401 → "Optimizely Graph rejected the AppKey/Secret…" with the correlation id read from the body (`AUTHENTICATION_ERROR`).
    - NDJSON for the captured real feed (82 products, 164 lines) is **byte-identical** to the C# `BuildNdjson`.
  - No write calls were made; the write path runs end to end in C6.

### C5 — Import service + timer function ✅
- `src/importService.ts`, `runImport(settings, deps, signal?)`. The order matches the C# job, and **everything that can reject the data runs before Graph is touched**:
  1. fetch the feed
  2. `partitionItems` (feed schema)
  3. `mapProducts` (mapping + document schema)
  4. dedupe by `_id`: first wins, case-insensitive through `$lowercase`, WARN per duplicate
  5. abort if 0 valid
  6. `MAX_PRODUCTS` cap (WARN)
  7. **build all NDJSON batches and the types body**
  8. `sourceExists` → `deleteData` (only if the source exists)
  9. `putTypes`
  10. `postData` per batch, with the cancellation checked between batches
- Run id: 12 hex characters, put on every log line by a scoped logger and sent as `og-job-id`.
- Result: counts plus a summary line in the C# style.
- Failure:
  - One ERROR line with `stage`, `graphModified` and `cancelled`, plus a WARN when Graph may be empty or partially filled.
  - Errors with messages meant for users (`FeedError`, `GraphError`, `MappingRuleError`, `ImportError`) are rethrown as they are. Anything else becomes a generic `ImportError` that names the stage and run id, so a raw message never reaches run history.
- `src/timerHandler.ts`, `createTimerHandler(overrides)`, testable without the host:
  - past due → WARN, then run
  - `notConfigured` → WARN "skipped" and return, so a new Function App does not alert
  - `invalid` → ERROR and throw, so the invocation fails
  - The rule files are compiled once per host (`loadRulesOnce`); a broken file → ERROR and throw.
  - It wires the real feed and Graph clients and logs the summary.
- `src/functions/financialProductsImport.ts`: `app.timer("financialProductsImport")`. The schedule comes from `IMPORT_SCHEDULE` (empty → `0 0 2 * * *`), with `runOnStartup: false` and `useMonitor: true`.
- Proof:
  - `npm test` 260/260 (24 new), typecheck and lint pass with 0 errors.
  - The import tests use the real rule files and a recording fake Graph. On the sample feed, the posted NDJSON equals the C# fixture and the types body equals the C# `BuildTypesJson`.
  - Mutations, each fails tests: 0-valid guard removed (3), dedupe removed (1), purge on the first run (1), no cancellation check between batches (1), `MAX_PRODUCTS` ignored (1), not-configured no longer skipping (1).
  - **Real Functions host:**
    - Core Tools 4.16.1 and Azurite 3 were installed into the session scratchpad, because the global npm folder (nvm) gives EPERM. The built app ran from a scratch copy, with its own `local.settings.json` and no Graph keys, so nothing could reach the cloud Graph.
    - The host loaded `dist/functions/financialProductsImport.js` and indexed `financialProductsImport: timerTrigger` with schedule `0 0 2 * * *`.
    - `POST /admin/functions/financialProductsImport` → 202.
      - Unconfigured → "skipped: not configured | missing=FEED_URL, GRAPH_GATEWAY_URL, GRAPH_APP_KEY, GRAPH_SECRET", **Succeeded** in 118 ms.
      - Dummy keys + `GRAPH_SOURCE_ID=default` → **Failed** in 129 ms with "Invalid financial products import settings: GRAPH_SOURCE_ID must be …". The dummy key and secret are not in the log.
    - The host and Azurite were stopped afterwards (ports 7071/10000 free).
- For a local run on your machine: install Core Tools from an elevated shell (`npm i -g azure-functions-core-tools@4`) or with winget, and start Azurite (`npx azurite`) before `npm start`.

### C6 — Docs, ops, E2E against the real Graph ✅
- Docs:
  - `functions/financial-products-import/README.md`: the run flow, rule files, settings table, local development, deployment and operations.
    - Deployment: Flex Consumption, Node 22, managed identity → Key Vault references, and a **prebuilt `--no-build` publish**. `.funcignore` leaves out the TypeScript sources, so a remote build would have nothing to compile.
    - Operations: manual run, App Insights queries by run id, alerting.
  - `architecture.md`: a component section for the Function, an import flow with both implementations side by side (cloud Function / local CMS job), and integration points.
  - `api.md`: who writes `fin`.
  - `changelog.md`.
  - The CMS job is marked local-only in architecture, README, changelog and ADR-010. There is no code change; it stays `DefaultEnabled = false`.
- **Mistake from C1, fixed with your help:** when I moved the cloud keys I copied only the gateway, AppKey and Secret, so the cloud **SingleKey was lost** with the commented-out block. You added it to the gitignored `local.settings.json` as `VERIFY_GRAPH_SINGLE_KEY`. The Function never reads it; it is used only for verification.
  - Also found: Graph accepts Basic auth (AppKey:Secret) for queries, but sees non-public content (`_Content` 7 vs 6 with the SingleKey), so it cannot prove public visibility.
- **E2E run 1 (`67747b000384`):** your Core Tools 4.16.1, `func start` in the project folder with the real `local.settings.json`, Azurite from the scratchpad, triggered through `POST /admin/functions/financialProductsImport` (202).
  - feed 82 → valid 82 → source exists → DELETE (8.9 s) → PUT types → 1 POST of 82 (`journalId stream/…`) → **Succeeded** in 13.9 s
- **Verification with the SingleKey:** a scratch script compares a before/after Graph snapshot with expectations computed from **the live feed at run time** through the compiled pipeline. All 9 checks pass:
  - CMS `_Content` unchanged: 6 documents, same key, version, locale and lastModified
  - FinancialProduct 82 = feed, with the same id set
  - 169 rate entries
  - ProductType facet TERM 61 / INSTANT 12 / NOTICE 9
  - BankName facet: 16 banks with equal counts
  - fulltext "santander" 10
  - TERM + AER ≥ 0.045 = 14
  - NoticePeriod ≥ 90 = 4
  - All the `api.md` example queries return 200 with data (ActiveProducts 82 with the full nested shape, ProductById, nested and array filters, fulltext, facets).
- **Bug found in run 1, fixed:** the feed and Graph client log lines had no run id. The timer handler created the clients with its own logger, and the import tests used fake clients, so it went unnoticed.
  - Fix: `ImportDeps.graph` and `fetchFeed` are now factories that receive the run-scoped logger.
  - The new test fails if the unscoped logger comes back (mutation checked).
- **E2E run 2 (`d17e305b46c4`), confirmation:** every line, including the `Fetching` and `Graph request succeeded` lines, carries `runId`. Succeeded in 9.8 s, and the 9 checks pass again.
- Final: `npm test` 260/260, typecheck and lint 0 errors. The host and Azurite are stopped (ports 7071/10000 free); `dist/` and `local.settings.json` are gitignored.
- **Not done:** provisioning and deploying the Function App in Azure (needs a subscription and a Key Vault; steps in the README). The first scheduled 02:00 UTC run in Azure is still to be observed.

### Session 6 Summary
- **Accomplished:**
  - PLAN Phase 10 C0–C6: the Azure Function `financialProductsImport` (TypeScript, JSON Schema + JSONata rule files) is the cloud writer of Graph source `fin`.
  - DELETE isolation verified; the Development config is back on the emulator.
  - 260 tests, including C# parity: 82/82 real documents identical, and the NDJSON is byte-identical.
  - Two E2E runs against the real Graph succeeded.
- **Decisions:** ADR-010. In addition: the feed schema checks types only (value rules live in the mapping, for C# parity); nested objects use bare property names with explicit nulls; system fields are added by the NDJSON writer.
- **Gotchas:**
  - Cloudflare blocks Python's default User-Agent on `cg.optimizely.com` (1010).
  - .NET `ParseExact` accepts `24:00:00`.
  - .NET `Utf8JsonWriter` escapes non-ASCII and HTML-sensitive characters (same JSON value).
  - typescript-eslint 8.73 needs TypeScript < 6.1.
  - Global npm installs fail with EPERM in this sandbox (nvm folder).
- **Next:** provision the Function App + Key Vault and deploy (README). Watch the first scheduled run. Keep the C# mapper and `mapping.json` in step.

## Session 7 — 2026-11-23: Deployment package, Node 24

- **Deployment package for a manual upload:** `artifacts/financial-products-import-0.1.0.zip` (about 1.0 MB). It holds `host.json`, `package.json`, `package-lock.json`, `config/`, `dist/` and the production `node_modules` only (`@azure/functions`, `ajv`, `jsonata` and their sub-dependencies).
  - Checks: `npm run lint` 0 errors, `npm test` 260/260, clean `npm run build`. The package was unzipped and its modules loaded with only the packaged dependencies: `financialProductsImport` registers and all four rule files load from `config/`.
  - `artifacts/` is in `.gitignore`; `artifacts/` and `*.zip` are in `.funcignore`.
  - **Ready-to-run fix:** the packaged `package.json` is runtime-only (name, version, type, main, engines, dependencies; no `scripts`, no `devDependencies`) with a lockfile of the 9 runtime packages at the same versions. If a remote build (Oryx / `SCM_DO_BUILD_DURING_DEPLOYMENT`) runs on upload, it now only installs those 9 packages and has nothing to compile; before, `npm run build` (`tsc`) would fail.
  - **Run proof from the unzipped package alone:** `func start` (Azurite for storage) found `financialProductsImport: timerTrigger`; an admin invocation returned 202, logged `skipped: not configured | missing=FEED_URL, GRAPH_GATEWAY_URL, GRAPH_APP_KEY, GRAPH_SECRET` and ended `Succeeded`. SHA-256 `29ca4cc18dc7c415538fdc905776bc2beb6477eedd78c9ba2d68595cbb72026d`.
- **Gotchas (`func pack`, Core Tools 4.16.1):**
  - Run from the project folder, it ignores parts of `.funcignore` (it packed `src/*.ts`, `tsconfig.json`, the markdown files and the vite/vitest caches). Workaround: copy the runtime files to a staging folder, `npm ci --omit=dev` there, then `FUNCTIONS_WORKER_RUNTIME=node func pack --no-build -o <dir>`.
  - `-o <file>.zip` is treated as a folder, so the zip ends up nested inside it.
- **Decision:** the Function App runs on Node 24 instead of Node 22 (ADR-010 amendment). No code change; the docs are updated.
- **Deployed to Azure:** Function App `json-transformation-test` (resource group `Linux`, West Europe), App Service **Basic** plan (Linux, not Flex Consumption as the README says), `Node|24`, Functions `~4`, Always On.
  - Identity: system-assigned. `GRAPH_APP_KEY` / `GRAPH_SECRET` are Key Vault references to `graph-app-key` / `graph-secret` in `mdrsolutionskeyvault`; both **Resolved**.
  - Setup gotchas: Key Vault secret names allow only letters, digits and hyphens (the App Setting names keep underscores). A literal `<vault>` placeholder in the reference gives "invalid reference syntax". The references need the identity turned on **and** the Key Vault Secrets User role (RBAC vault) before they resolve.
  - `az login` against tenant `Default Directory` needs `--tenant <id>` so the MFA prompt appears (AADSTS50076 otherwise).
- **Run 1 (16:25 UTC, runId `c6fd0d728acb`, `MAX_PRODUCTS=20`): failed, no data change.**
  - Feed 82 → valid 82 → capped to 20 → source check OK (1.2 s) → **purge `DELETE /api/content/v2/data` got no response in 60 s, 3 attempts** → `GraphError: … timed out (purge)` after 190 s.
  - Graph checked afterwards: still 82 products, 6 CMS documents, so the delete was never applied. No correlation id (no response). Most likely a temporary slowdown on Graph's side (the same delete took 8.9 s in Session 5).
- **Run 2 (17:03 UTC, runId `91b23215a55c`, `MAX_PRODUCTS=20`): Succeeded in 32 s.**
  - Feed 82 (3.1 s) → valid 82 → 20 → check source 1.3 s → purge **15.6 s** → PUT types 0.6 s → 1 POST of 20 (0.5 s).
  - Graph: `FinancialProduct` 20 (TERM 17, INSTANT 3); CMS `_Content` 6, unchanged.
  - `MAX_PRODUCTS` then removed, so the 02:00 UTC timer imports the full feed.
- **Operations findings:**
  - **Admin endpoint with the master key returns 403** (host log: "Authorization failed … Handler assertion should evaluate to true"). Invoke through ARM instead: `az rest --method post --url https://management.azure.com/subscriptions/<sub>/resourceGroups/<rg>/providers/Microsoft.Web/sites/<app>/hostruntime/admin/functions/financialProductsImport?api-version=2022-03-01 --body "{}"`, or use the portal's Test/Run.
  - **Application Insights got the host metrics but none of the run's traces, requests or exceptions** (likely adaptive sampling in `host.json`). The full run log is in the app's file system: `LogFiles/Application/Functions/Function/financialProductsImport/<timestamp>.log` (Kudu / `api/vfs`). Container logging to the file system was turned on (`az webapp log config --docker-container-logging filesystem`).
  - From inside Azure (Kudu), the feed and `cg.optimizely.com` both answer in under 2 s; outbound IP `20.71.72.176`.
- **Open (need approval, not in PLAN):** a longer timeout for the Graph purge; stop sampling traces in `host.json`; README deployment section to match the Basic plan, the Key Vault naming and the ARM invocation.
- **Next:** check the 02:00 UTC run on 2026-11-24 (expect 82 products) in the function log file; set up an alert on failed invocations.

## Session 8 — 2026-11-24: First scheduled run, run logging

- **First scheduled run in Azure (02:00 UTC): Succeeded**, 32.9 s (Application Insights invocation metrics: Count 1, Successes 1). Graph afterwards: `FinancialProduct` 82 (TERM 61, INSTANT 12, NOTICE 9), CMS `_Content` 6 unchanged.
  - The app moved to a new worker (`lw1sdlwk000AQA`) at about 04:53 UTC; the host then logged one `409 LeaseIdMismatchWithLeaseOperation` (host lock handover, not the import). The timer rescheduled normally.
- **Bug: runs were not recorded in Application Insights.** In 3 days there were no `requests` rows and none of the runs' trace lines; only host metrics.
  - Cause: **ingestion sampling at 25%** on `mdrsolutions-application-insights` (every stored trace had `itemCount = 4`). Sampling keeps or drops an invocation's rows together, so whole runs went missing. `host.json` also had adaptive sampling on for traces.
  - The resource receives only this Function App and its availability tests (about 760 traces/week before sampling), so sampling off costs little.
  - Fix: ingestion sampling set to **100%** (Azure, done); `host.json` `samplingSettings.isEnabled: false`; README Operations gets a **run history** query (`requests` joined with the run's traces by `operation_Id` → timestamp, Succeeded/Failed/Skipped, duration, runId, summary, error; validated against the live resource) and the ARM way to trigger a run.
  - Checks: typecheck and lint 0 errors, `npm test` 260/260. New package `artifacts/financial-products-import-0.1.0-20261124.zip`, SHA-256 `a3587975e432fd322456c0835a47208fe0d8b40070cfc527fd227583174b72c2` (runtime-only `package.json`, `host.json` with sampling off).
- **Deployed and verified (08:33 UTC):** the running package (`data/SitePackages/20261124083351.zip`) has the same 700 files as the built zip; the platform re-stored it uncompressed and added Oryx markers (a remote build ran and was harmless with the runtime-only `package.json`). Running `host.json`: sampling off.
- **Verification run (08:36 UTC, runId `4b9160191fae`, ARM trigger): Succeeded**, 28.3 s, "Imported 82 financial products …". It appears in the run history query with timestamp and status. Telemetry is unsampled: 1 `requests` row + 13 traces, each `itemCount = 1`. Graph: 82 products (61/12/9), `_Content` 6.
- **Next:** the 02:00 UTC run on 2026-11-25 should appear in the run history query on its own; add an alert on failed invocations.

## Session 9 — 2026-12-09: Local Opti ID mock — C0 foundation

- **Investigated** `AddOptimizelyIdentity()` (decompiled `EPiServer.OptimizelyIdentity` 13.6.0) and wrote the findings into ADR-011:
  - The package binds options from `EPiServer:Cms:OptimizelyIdentity`. It never binds `EPiServer:OptimizelyIdentity`, which is why Session 2 needed an explicit bind.
  - The DXP keys `Turnstile*` override InstanceId, ClientId and ClientSecret.
  - `Authority` is the seam for pointing the package at another identity server.
  - Roles come from the `instance_permissions` URL in the access token. User sync uses `api/usergroups` and `api/users`.
  - The UI moves to `/ui`.
- **Decision:** a standalone .NET fake identity server (`src/Commerce.Demo.OptiIdMock`) with a single JSON data file and its schema, and a user-picker login. Rejected: Docker (oidc-server-mock + WireMock), Keycloak, in-process endpoints, and a fake auth handler.
- **Docs:** SPEC §15, PLAN Phase 11 (C0 done), ADR-011.
- **C1 done: project skeleton, data model, schema and loader**
  - New project `src/Commerce.Demo.OptiIdMock` (in `Commerce.Demo.slnx`, referenced by the tests):
    - `Data/MockDirectory.cs`: the data model, plus `GetInstanceAccess`, which unions a user's roles across their groups for each instance.
    - `Data/MockDirectoryLoader.cs`: validates against the schema first (only the most specific errors, as JSON paths), then checks unique ids and emails and that every group and instance reference exists.
    - `optiid-mock.schema.json` and the sample `optiid-mock.json`:
      - The sample has 5 users: editor, content admin, commerce admin, super admin, and one user without access.
      - It has 5 groups and 2 instances (`cms-local` and `admin-center`).
    - A `Program.cs` skeleton that logs the loaded counts and exits with code 1 on an invalid file.
  - Fixed during testing: JsonSchema.Net registers the schema's `$id` in a global registry, so loading a second time threw. Each load now gets its own `SchemaRegistry`.
  - Existing build issue, not fixed: the post-build step in `Commerce.Demo.Optimizely.Core` uses `$(SolutionDir)`, so building or testing a single project fails whenever Core has to rebuild. Build the solution first, then run `dotnet test --no-build`.
- Proof:
  - `dotnet build src\Commerce.Demo.slnx`: 0 errors. The mock project has 0 warnings.
  - `dotnet test --project …Tests.csproj --no-build`: **100/100** (82 existing and 18 new).
  - `dotnet run` on the mock with the sample: it logs "5 users, 5 groups, 2 instances" and `GET /` returns 200.
  - With a broken file it exits with code 1 and names the error path, e.g. `$.users[4].email: Value does not match format "email"`.
- **C2 done: OIDC endpoints, user picker and tokens**
  - Files in `Oidc/`:
    - `OidcEndpoints.cs`: under `/oauth2/default`, the Okta-style paths: discovery, `v1/keys`, `v1/authorize`, `v1/authorize/select`, `v1/token`, `v1/userinfo` and `v1/logout`.
    - `TokenService.cs`: an RSA key generated at startup; RS256 ID and access tokens.
    - `GrantStore.cs`: authorization codes are single-use and last 60 s; refresh tokens last 8 h and are replaced on every use.
    - `AuthorizeRequest.cs`: the authorize parameters, checked again when the picker form is posted.
    - `LoginPage.cs`: the picker, the form_post page and message pages. Every value is HTML-encoded and each page sets a Content-Security-Policy.
  - Token contents:
    - The issuer is built from the request (`{scheme}://{host}/oauth2/default`), so it equals the site's `Authority`.
    - ID token: `sub` = user id, `preferred_username`/`email`, names, `nonce`, `at_hash`.
    - Access token: audience `api://optiid-mock`, plus `uid`, `cid`, `scp` and `instance_permissions` = `{base}/api/users/{id}/instancepermissions`.
  - Security:
    - The redirect URI must match a registered one exactly. Errors that come before that check are shown as a 400 page instead of being redirected.
    - PKCE S256 is required. The picker form has antiforgery protection (cookie `optiid-mock-antiforgery`).
    - Client authentication accepts Basic (as RenewTokens sends it) or credentials in the form body. Secrets and PKCE values are compared in constant time.
    - Logout follows only a registered `post_logout_redirect_uri` and revokes the user's refresh tokens.
    - Logs contain user id, client and outcome only; never codes, tokens or secrets.
  - `response_mode=form_post` is supported because ASP.NET Core's OIDC handler uses it by default.
- Proof:
  - Solution build: 0 errors. Tests: **117/117** (17 new in `Tests/OptiIdMock/OidcEndpointsTests.cs`).
  - The tests validate the ID token the way the site's handler does: issuer, audience and signature from the JWKS.
  - The `instance_permissions` URL parses the way the package's `InstancePermissionsUrl.Parse` expects.
  - Running mock: discovery and keys over HTTPS on 5100; the picker returns 200 with the expected CSP.
- **C3 done: User Management API** (`Api/UserManagementEndpoints.cs`)
  - `GET api/users/{id}/instancepermissions`:
    - Returns PascalCase JSON with one item per instance and the user's roles on it combined. The package takes the first item whose instance matches, so one item per group would lose roles.
    - Each item carries the organization, product name and roles, which the package uses to detect a Super Admin.
    - A user may read only their own permissions; anything else gets 403.
  - `GET api/usergroups` (filters `users`, `organizationId`, `instanceIds`, paging) and `GET api/users` (`organizationId`, paging). Both return camelCase JSON.
  - Listing the organization requires a Super Admin in Admin Center, as user sync does. A user may read their own groups (`users={self}`), because the package does that to find the organization.
  - Every call needs a valid access token from the mock, so an ID token is rejected.
  - `size` must be 1–200 and `offset` 0 or more; anything else returns 400.
  - Responses from another organization are empty.
- Proof:
  - Build: 0 errors; the mock project has 0 warnings. Tests: **130/130** (13 new).
  - The contract tests deserialize the responses into the package's **own internal DTO types**, loaded by reflection: `HandleInstancePermissions+InstancePermissionsCollection`, `UserGroupsResponse` and `UsersResponse`. They read them the way the package does, with `ReadFromJsonAsync` and web defaults.
  - Mutation check: renaming `Roles` in the response made the contract test fail. The file was restored afterwards.
- **C4 done: web wiring, end-to-end run, docs**
  - `Startup.cs`:
    - The guard throws if the Opti ID `Authority` is a loopback address outside Development. Verified: in Staging the site refuses to start.
    - The log reads `Opti ID enabled (authority: local Opti ID mock)`.
    - The binding comment now gives the real reason (the package binds `EPiServer:Cms:OptimizelyIdentity`; the DXP `Turnstile*` keys override it).
  - `launchSettings.json`: new profile "Optimizely.Commerce.Demo (Opti ID mock)" (env vars; `launchUrl` `ui/cms`). The default profile is unchanged.
  - **End-to-end run with both processes:**
    - The real package was driven by curl with a shared cookie jar (`/ui/cms` → mock picker → form_post → `/signin-oid`).
    - Role mapping was probed with the package's `user-sync/permissions` API (policy `episerver:cmsadmin`). The editor and the commerce admin were denied. The content admin got 200 with `canSync:false`, and the super admin got 200 with **`canSync:true`**. The no-access user was sent to `/util/errors/error403`.
    - **Refresh:** with tokens of 90 s, the site refreshed through the mock at t=40 s (`via refresh_token`) and the session survived.
    - **Logout:** site → mock `v1/logout` (1 refresh token revoked) → `/signout-oid` → `/`. The cookie was removed, and the API redirected to login again.
  - **Bug found and fixed:** the mock generated a new signing key on each start. The site caches the JWKS (re-fetched at most every 5 minutes), so sign-in returned 500 (IDX10503) after every mock restart. The key is now kept in the gitignored `App_Data/signing-key.pem`, created atomically, with the thumbprint as the key id. Regression test added; sign-in right after a mock restart now works.
  - **Not verified, blocked by something else:** every `/ui` page returns 500 when Graph is disabled (`Optimizely.Graph.Cms.MenuProvider` needs `IGraphPortalAvailabilityChecker`), whatever the sign-in method.
    - The local Graph emulator was down because Docker Desktop wasn't running. Startup with emulator keys and no emulator fails too.
    - The E2E run therefore used `Optimizely__ContentGraph__AppKey=` (process env only), so the browser check of Admin → User Synchronization and Set Access Rights is still to do with Graph up. The sync API shapes are covered by the C3 contract tests.
  - The `optimizely-identity` health check is registered by the package, but the site maps no health endpoint, so it wasn't checked.
  - Existing issue: building a single project fails when Core must rebuild, because of `$(SolutionDir)` in Core's post-build step. Build the solution first.
  - Docs: the mock's README (run instructions, data file, endpoints, notes), a pointer in the root README, architecture (component, security, sign-in flow), stack, ADR-011 consequences, SPEC §15 (5 of 6 criteria ticked) and PLAN Phase 11.
- Proof:
  - `dotnet build src\Commerce.Demo.slnx`: 0 errors.
  - `dotnet test --project …Tests.csproj --no-build`: **133/133** (3 new in `TokenServiceTests`).
  - E2E log lines as listed above. The web and mock processes were stopped afterwards.
- **C5: CMS ⇄ Commerce dropdown missing under the mock (reported after C4)**
  - Cause, from the decompiled `EPiServer.Shell.UI` 13.6.0 and the Shell module's `navigation-optiid` source map:
    - The package's `ConfigureGlobalHeader` sets `GlobalHeaderOptions.UseCommonComponent = true`. `PlatformNavigationTagHelper` then renders `<opti-common-header>` from `common.optimizely.com` and loads `navigation-optiid.bundle.js` instead of the standard navigation bundle.
    - In that bundle, `<ProductDropdown>` (CMS/Commerce) renders only after `@opti-common-header:ready`.
  - What the CDN component does (read from `common.optimizely.com/components`):
    - It fires ready only after loading the user from Optimizely's login service (`.../v1/userinfo`) and the instance permissions from its identity service, using the access token.
    - Its `validateIssuer` trusts only Optimizely Okta hosts.
    - Mock tokens are rejected, the errors are caught quietly, ready never fires, and the dropdown never renders. The mock itself is never called by the component.
  - Ruled out: Stott CSP. There is no CSP settings row in `Optimizely.Cms13.Demo`, no sources and no recorded violations.
  - Fix in `Startup.cs`: for a loopback `Authority` (Development only, enforced by the C4 guard), `services.PostConfigure<GlobalHeaderOptions>(o => o.UseCommonComponent = false)`. The standard navigation bundle renders `ProductDropdown` without waiting. The startup log now says "standard CMS header".
  - Tests: `GlobalHeaderOptionsTests` (2), run against the real `AddOptimizelyIdentity()` registration. Opti ID turns the common header on, and a later `PostConfigure` turns it off while the package's `InstanceId` stays.
  - Docs: the mock's README (header differences), ADR-011 consequence, PLAN C5, todo.
- Proof:
  - Tests: **135/135**.
  - Web project compile: 0 `CS` errors, and the new DLL in `obj` (21:26) contains the change. The copy to `bin` failed because the user's running site (PID 51688, started 20:44) locks `Commerce.Demo.Web.exe`. It was left running on purpose.
  - Not checked in a browser here: `/ui` needs Graph, which is not running in this session.
- **C6: Opti ID settings in `EPiServer:Cms:OptimizelyIdentity`**
  - The user moved the placeholders in `appsettings.json` to `EPiServer:Cms:OptimizelyIdentity`, the section the package binds itself. Startup was aligned to match:
    - It reads `InstanceId`, `ClientId`, `ClientSecret` and `Authority` from that section, through the `OptimizelyIdentitySection` constant.
    - Each credential also counts as configured when its DXP App Setting is set (`TurnstileEnvironmentInstanceId`, `TurnstileOktaClientId`, `TurnstileOktaClientSecret`). Before, a DXP-only setup left Opti ID disabled.
    - The explicit `.Bind(...)` of the old section was removed: `AddOptimizelyIdentity(useAsDefault: false)`.
  - The launch profile's variables are now `EPiServer__Cms__OptimizelyIdentity__*`.
  - Checked first, listing key names only and never values: there are no Opti ID or `Turnstile` keys in user-secrets or the environment appsettings, so nothing is left on the old path.
  - Tests: `OptimizelyIdentityOptionsBindingTests` (3), against the real package:
    - It binds the `Cms` section without an explicit bind.
    - It ignores `EPiServer:OptimizelyIdentity`.
    - The `Turnstile*` keys override the section.
  - Docs: stack (config keys), todo, the mock's README table, the schema descriptions, SPEC §15 and ADR-011.
- Proof:
  - Tests: **138/138**.
  - Web project compile: 0 `CS` errors. The copy to `bin` is blocked again by the user's running site (PID 51688), which was left running.
  - Not run end to end after this change, because the user's site holds port 5000.
- **Next:** stop the running site, rebuild, then start it with the "Opti ID mock" profile. The startup log should read `Opti ID enabled (authority: local Opti ID mock; standard CMS header)`. As the super admin, check that the CMS ⇄ Commerce dropdown appears in the header.
- **Also next:**
  - With Graph up (start Docker Desktop and the emulator), sign in as `super.admin@commerce-demo.local` and run Admin → User Synchronization.
  - Check that the 5 users and their roles appear in Set Access Rights.
  - Then tick the last SPEC §15 criterion.

## Session 10 — 2026-12-11: Opti ID mock in its own solution, then its own repository

- **Why:** the user asked for the mock and its tests to be a separate solution, so the site's solution doesn't build or test a local-only tool. Not in PLAN.md; the user approved it directly and chose the `tools/optiid-mock` location.
- **Changes:**
  - `src/Commerce.Demo.OptiIdMock` → `tools/optiid-mock/src/Commerce.Demo.OptiIdMock` (content unchanged except README paths and a new "Solution" section).
  - New `tools/optiid-mock/OptiIdMock.slnx` and `tools/optiid-mock/nuget.config` (nuget.org + Optimizely feed).
  - New test project `tools/optiid-mock/tests/Commerce.Demo.OptiIdMock.Tests` with the 6 mock test files (namespace `Commerce.Demo.OptiIdMock.Tests`).
    - The contract tests in `UserManagementEndpointsTests` load `EPiServer.OptimizelyIdentity` DTOs by name. That assembly used to arrive through Business → Core, so the test project now references `EPiServer.OptimizelyIdentity` 13.6.0 directly. Without it, 6 tests failed with `Type.GetType` errors.
  - `GlobalHeaderOptionsTests` and `OptimizelyIdentityOptionsBindingTests` test the site's own Opti ID wiring against EPiServer, so they stay in `Commerce.Demo.Tests`, moved to `OptiId/` (namespace `Commerce.Demo.Tests.OptiId`).
  - Removed the mock from `Commerce.Demo.slnx` and its project reference from `Commerce.Demo.Tests.csproj`.
  - Docs: CLAUDE.md, README, SPEC §15, PLAN Phase 11, architecture, stack, ADR-011 (dated note), the Startup comment.
- **Then:** the user moved `tools/optiid-mock` into a separate repository, [optimizely-optiid-mock](https://github.com/milosranko/optimizely-optiid-mock) (solution `src/OptiIdMock.slnx`). Docs in this repository now point there; the `tools/` paths below are historical.
- **Proof:**
  - `dotnet build tools/optiid-mock/OptiIdMock.slnx`: 0 errors.
  - `dotnet test --project tools/optiid-mock/tests/Commerce.Demo.OptiIdMock.Tests`: **51/51**.
  - `dotnet test --project src/Commerce.Demo.Tests/Commerce.Demo.Tests.csproj -p:SolutionDir=...\src\`: **87/87**.
  - `dotnet build src/Commerce.Demo.slnx`: 0 errors (after the user fixed the `Helpers` namespace in the views). `dotnet test --project` on the main tests still needs `-p:SolutionDir=...`, because Core's post-build step uses `$(SolutionDir)`.

---

## Quick Status
Last Session: 2026-12-11
Current Phase: Active Development (v2.2.0)
Overall Progress: Platform upgraded to .NET 10 / CMS 13.6 / Commerce 15.5 (Session 3); cookies consent hardened (P0–P4); external financial products in Optimizely Graph (Session 4, ADR-009); real Graph + real feed (Session 5); cloud import as an Azure Function (Session 6, ADR-010; deployed to Azure on Node 24 and first cloud run succeeded, Session 7)
Active Blockers: None
