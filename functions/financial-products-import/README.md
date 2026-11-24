# Financial Products Import (Azure Function)

Daily full refresh of the external financial products feed into the Optimizely Graph content source `fin`
(SPEC §14, ADR-010). TypeScript on Node 24, Azure Functions v4 programming model, one timer trigger.

**This Function is the only writer to the cloud `fin` source.** The CMS scheduled job "Financial Products Import"
(ADR-009) stays in the solution for local development against the Graph emulator. Do not enable it in DXP.

## How one run works

```
timer (IMPORT_SCHEDULE, default 0 0 2 * * * UTC)  or  POST /admin/functions/financialProductsImport
 → settings check            not configured → WARN "skipped"; invalid → invocation fails
 → fetch feed                https, timeout, size cap, 3 attempts; partial feed (totalSize > items) → abort
 → feed.schema.json          per product; invalid → skipped (WARN: productId + error paths, never values)
 → mapping.json (JSONata)    bad values → null (WARN: field paths)
 → document.schema.json      any failure → abort (a broken rule)
 → dedupe by id, 0 valid → abort, MAX_PRODUCTS cap, build all NDJSON batches
   ── nothing in Graph has changed up to here ──
 → GET types?id=fin          404 = first run: skip the purge
 → DELETE data?id=fin&languages=en
 → PUT types?id=fin          (creates the source on the first run)
 → POST data?id=fin          NDJSON batches of BATCH_SIZE, og-job-id = run id
 → INFO summary              "Imported N financial products to Graph source 'fin' … Run <runId>."
```

Results are briefly empty in Graph between the purge and the last batch. If a run fails after the purge, the
source stays empty or partly filled until the next successful run (the error log says `graphModified=true`).

## Rule files (`config/`)

Changing a rule needs no code change, but it is deployed with the app (redeploy to apply). `npm test` guards every file.

| File | Purpose |
|------|---------|
| `feed.schema.json` | JSON Schema 2020-12 for the feed. Types and required fields only (`productId` GUID, non-blank `name`); unknown fields allowed. A product that fails is skipped. |
| `mapping.json` | Feed product → Graph document. One JSONata expression per field; `$object` for nested objects, `$each` for lists. Custom functions: `$text`, `$code`, `$currency`, `$httpUrl`, `$amount`, `$rate`, `$period`, `$utcDate` (`src/mapping/functions.ts`). |
| `mapping.meta.schema.json` | Structure of `mapping.json`. |
| `document.schema.json` | The mapped document: every field required, no extra fields, value ranges. A failure aborts the run before the purge. |
| `graph-types.json` | Body of `PUT /api/content/v3/types`; `languages` is replaced by `GRAPH_LANGUAGE`. |

**Two implementations.** The CMS job (C#) maps the same feed for local use. A deliberate mapping change must be made
in both `mapping.json` and `FinancialProductMapper`, and the parity fixtures regenerated from the C# code
(`test/fixtures/*.expected.*`; see docs/devlog.md Session 6, C3), or the parity tests fail.

## Settings

| Setting | Required | Default | Notes |
|---------|----------|---------|-------|
| `GRAPH_GATEWAY_URL` | yes | | API host only, e.g. `https://cg.optimizely.com` (not the `/portal/…` URL) |
| `GRAPH_APP_KEY`, `GRAPH_SECRET` | yes | | **Secrets**: Key Vault references |
| `GRAPH_SOURCE_ID` | | `fin` | 1–4 chars a-z/0-9, never `default` |
| `GRAPH_LANGUAGE` | | `en` | |
| `FEED_URL` | yes | | Full product list URL; https |
| `FEED_API_KEY` | | | **Secret** if used; sent in `FEED_API_KEY_HEADER` (default `X-Api-Key`) |
| `FEED_TIMEOUT_MS` / `FEED_MAX_BYTES` | | 30000 / 10485760 | Per attempt / response cap |
| `FEED_ALLOW_HTTP` | | `false` | Local development only |
| `BATCH_SIZE` | | 100 | 1–1000 products per POST |
| `MAX_PRODUCTS` | | (all) | Cap for a first run on a new environment |
| `IMPORT_SCHEDULE` | | `0 0 2 * * *` | NCRONTAB with seconds, UTC (`WEBSITE_TIME_ZONE` only on Windows or Linux Premium/Dedicated) |

If any required setting is missing the run is **skipped** (WARN, succeeded invocation), so a new Function App
does not alert. Invalid values fail the invocation and list every problem. An unresolved Key Vault reference is
reported by setting name.

## Local development

Prerequisites: Node 24 (any version ≥ 22.12 works), Azure Functions Core Tools 4, Azurite (`npx azurite`).

```bash
npm ci
cp local.settings.example.json local.settings.json   # fill in; gitignored
npm run lint && npm test
npx azurite --silent --location .azurite &            # storage for the timer
npm start                                             # build + func start
curl -X POST http://localhost:7071/admin/functions/financialProductsImport -H "Content-Type: application/json" -d "{}"
```

A local run with real Graph keys **writes to that Graph** (purge + re-index). For a dry check, leave `FEED_URL`
empty: the run logs "skipped" and touches nothing.

## Deployment (Azure)

1. **Function App**: Flex Consumption plan, Linux, Node 24, Functions v4. Application Insights enabled.
2. **Identity**: system-assigned managed identity; grant it *Key Vault Secrets User* on the vault.
3. **Secrets** in Key Vault (`graph-app-key`, `graph-secret`, optionally `feed-api-key`); App Settings reference them:
   `GRAPH_APP_KEY=@Microsoft.KeyVault(SecretUri=https://<vault>.vault.azure.net/secrets/graph-app-key/)`.
4. **App Settings**: the table above; `FUNCTIONS_WORKER_RUNTIME=node`.
5. **Deploy** a prebuilt package (`.funcignore` leaves out the TypeScript sources, tests and local settings, so a
   remote build would have nothing to compile):
   ```bash
   npm ci && npm run lint && npm test && npm run build
   npm prune --omit=dev                                  # production node_modules only
   func azure functionapp publish <app-name> --no-build  # uploads dist/, config/, host.json, node_modules
   npm ci                                                # restore dev dependencies locally
   ```
6. **First run on a new environment**: optionally set `MAX_PRODUCTS`, trigger manually, check the log and Graph,
   then clear `MAX_PRODUCTS`.

## Operations

- **Run now**: portal → Function → *Test/Run*, or through Azure Resource Manager (uses your Azure sign-in):
  `az rest --method post --url "https://management.azure.com/subscriptions/<sub>/resourceGroups/<rg>/providers/Microsoft.Web/sites/<app>/hostruntime/admin/functions/financialProductsImport?api-version=2022-03-01" --body "{}"`.
  The direct admin endpoint with `x-functions-key: <master key>` can return 403 on App Service plans.
- **Run history**: every invocation is one `requests` row (timestamp, success, duration), and its log lines share
  that row's `operation_Id`. This lists each run with its status (Succeeded / Failed / Skipped):
  ```kusto
  let lines = traces
    | where operation_Name == "financialProductsImport"
    | summarize runId   = take_anyif(extract(@"runId=(\w+)", 1, message), message has "runId="),
                summary = take_anyif(message, message startswith "Imported "),
                skipped = countif(message has "skipped: not configured"),
                error   = take_anyif(message, severityLevel >= 3)
      by operation_Id;
  requests
  | where name == "financialProductsImport"
  | join kind=leftouter lines on operation_Id
  | extend status = case(success == false, "Failed", skipped > 0, "Skipped", "Succeeded")
  | project timestamp, status, durationS = round(duration / 1000, 1), runId, summary, error
  | order by timestamp desc
  ```
  **Sampling must stay off**, or whole runs go missing (sampling keeps or drops an invocation's rows together):
  `host.json` has `samplingSettings.isEnabled: false`, and the Application Insights resource's ingestion sampling
  (*Usage and estimated costs → Data sampling*) must be 100%.
- **Logs**: Application Insights `traces`, filtered by the run id in the summary
  (`traces | where message has "runId=<id>"`). Failed invocations appear in `exceptions` / `requests` (success = false).
- **Alert**: on failed invocations of `financialProductsImport`. A skipped run (not configured) is a warning, not a failure.
- **Errors**: run-history messages name the cause (feed HTTP status, Graph credentials, wrong gateway URL, rejected
  data, broken rule file). Graph errors include Graph's correlation id for Optimizely support.

## Commands

```bash
npm run build      # tsc → dist/
npm run typecheck  # src + tests
npm run lint       # eslint strictTypeChecked
npm test           # vitest: unit, rule-file guards, C# parity
```
