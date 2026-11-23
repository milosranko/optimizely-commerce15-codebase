# API Documentation

> Last Updated: 2026-02-09 [RETROACTIVE]
> Base URL: `/api`

## Overview

Custom API endpoints are implemented using ASP.NET Core Minimal API in `Commerce.Demo.Web\Api\Endpoints.cs`, mounted at `/api` via `endpoints.AddApiEndpoints()` in Startup.cs.

Optimizely's built-in content routing (`MapContent()`) handles CMS and Commerce URLs separately.

## Authentication

Currently: **No authentication** on custom API endpoints (`.RequireAuthorization()` is commented out).

[TODO: Define authentication strategy for API endpoints]

## Response Format

### List Response (ResponseList<T>)
```json
{
  "results": [
    { "name": "Page Name 1" },
    { "name": "Page Name 2" }
  ]
}
```

### Single Response (ResponseSingle<T>)
```json
{
  "result": {
    "name": "Page Name"
  }
}
```

## Custom Endpoints

### GET /api/subpage
**Purpose:** Get all child pages of the start page

**Query Parameters:** None

**Response:** `ResponseList<SubPage>`

| Field | Type | Description |
|-------|------|-------------|
| results | SubPage[] | Array of sub-page objects |
| results[].name | string | Page name |

**Notes:** Currently hardcoded to Serbian culture (`sr`). [TODO: Make culture configurable]

---

### GET /api/subpage/{id}
**Purpose:** Get a single child page of the start page

**Path Parameters:**

| Param | Type | Description |
|-------|------|-------------|
| id | int | Page identifier |

**Response:** `ResponseSingle<SubPage>`

**Error Responses:**
- `404 Not Found` — Page not found

**Notes:** Currently returns the first child page regardless of `id` parameter. [TODO: Implement actual ID-based lookup]

---

### POST /api/post
**Purpose:** Create a new resource (demo endpoint)

**Request Body:** `PostRequest`

| Field | Type | Description |
|-------|------|-------------|
| id | int/string | Resource identifier |

**Response:** `201 Created` with the request echoed back

**Notes:** Demo/stub endpoint — echoes back the request. [TODO: Implement actual resource creation]

---

### POST /api/consent/audit
**Purpose:** Record a visitor's cookie-consent decision to the audit trail (anonymous, fire-and-forget from the consent banner)

**Request Body:** `RecordConsentRequest`

| Field | Type | Description |
|-------|------|-------------|
| action | string | Required. Must parse to `ConsentAction` (`Accepted`/`Denied`/`Modified`) |
| categoriesSelected | string | Required. `false` (deny) or a pipe-delimited list of `SnippetUsage` categories |
| cookieName | string? | Optional. Consent cookie name (length-capped) |
| policyVersion | string? | Optional. Consent policy version (length-capped) |

**Responses:**
- `200 OK` — recorded (also returned on internal audit failure; logged, never thrown to the client)
- `400 Bad Request` — invalid action, unknown category, or oversized field
- `429 Too Many Requests` — per-IP rate limit exceeded (policy `consent-audit`: 10/min)

**Server-side handling:** client IP is anonymized before storage (last IPv4 octet / last 80 bits of IPv6 dropped); `User-Agent` and visitor id (authenticated name or anonymous-id cookie) are captured. Entries persist to the `CookieConsentAuditStore` DynamicDataStore.

**Notes:** No CORS is applied by design — the endpoint is same-origin, returns no sensitive data, and CORS does not block non-browser clients (handled by validation + rate limiting). See ADR-007.

## Optimizely Graph — Financial Products (ADR-009, ADR-010)

External savings/term-deposit products in their own Graph content source (`fin`, language `en`). Not CMS content. Queried directly from Optimizely Graph, not through `/api`.

Who writes them:
- **Cloud Graph:** the Azure Function `financialProductsImport` (`functions/financial-products-import/`), which runs daily at 02:00 UTC.
- **Local Graph emulator:** the **Financial Products Import** scheduled job.

Both produce the same documents. Each run fully replaces the source, so results are briefly empty during a run.

**Endpoint:** `POST {Optimizely:ContentGraph:GatewayAddress}/content/v2?auth={SingleKey}` with `{ "query": "...", "variables": { } }`
- Local: `http://127.0.0.1:8082` (LDA Local Graph emulator); cloud: `https://cg.optimizely.com`
- The SingleKey is public/read-only; documents are readable by Everyone. Never use AppKey/Secret in a browser.

**Schema** (type and field names are the contract: renaming a C# model class or property breaks consumers):

| Field | Type | Notes |
|-------|------|-------|
| `ProductId` | String | Lowercase dashed GUID; also the document id |
| `Name` | String | Full-text searchable |
| `ProductType`, `Currency`, `ProductStatus` | String | Upper-case codes (`TERM`, `NOTICE`, `GBP`, `ACTIVE`, …); facetable |
| `Bank { BankName LogoUrl }` | FinancialBank | `BankName` searchable; `LogoUrl` absolute http(s) or null |
| `DepositRequirement { Min Max }` | FinancialDepositRequirement | Float, ≥ 0 |
| `PeriodFeature { NoticePeriod TermPeriod }` | FinancialPeriodFeature | Int, ≥ 0 (as delivered by the feed) |
| `ProductAvailability { AvailableFrom AvailableUntil }` | FinancialAvailability | DateTime, UTC ISO 8601 |
| `RateDetails { AerRate GrossRate StartDate EndDate }` | [FinancialRate] | Rates are fractions (0.05 = 5 %); dates UTC |

Any field or nested object may be `null` (missing or invalid in the feed). With the SDK writer (`FinancialProducts:Graph:Client = Sdk`, cloud only) nulls arrive as `0` / `0001-01-01T00:00:00Z` and `RateDetails` is untyped JSON — consumers should rely on the default REST writer.

**Examples** (verified against the local Graph, 2026-11-18; the same shape verified on the cloud Graph, 2026-11-19 — note `_metadata` is not queryable on `FinancialProduct`):
```graphql
# Active products, alphabetical
query ActiveProducts($limit: Int) {
  FinancialProduct(where: { ProductStatus: { eq: "ACTIVE" } }, orderBy: { Name: ASC }, limit: $limit) {
    total
    items {
      ProductId Name ProductType Currency
      Bank { BankName LogoUrl }
      DepositRequirement { Min Max }
      PeriodFeature { NoticePeriod TermPeriod }
      ProductAvailability { AvailableFrom AvailableUntil }
      RateDetails { AerRate GrossRate StartDate EndDate }
    }
  }
}

# One product
query ProductById($id: String) { FinancialProduct(where: { ProductId: { eq: $id } }) { item { ProductId Name } } }

# Filters on nested fields; an array filter matches when any element matches
{ FinancialProduct(where: { ProductType: { eq: "TERM" }, PeriodFeature: { TermPeriod: { lte: 24 } } }) { total } }
{ FinancialProduct(where: { RateDetails: { AerRate: { gte: 0.046 } } }) { total } }

# Full-text (Name, Bank.BankName) and facets
{ FinancialProduct(where: { _fulltext: { match: "notice" } }) { items { Name } } }
{ FinancialProduct { facets { ProductType { name count } ProductStatus { name count } } } }
```

**Freshness:** each job run fully replaces the source (purge → schema → index); results are briefly empty during a run. A run with no valid feed products is aborted and leaves Graph unchanged.

## Optimizely Built-in APIs

### Content Delivery API (Commented Out)
The following Optimizely APIs are configured but currently disabled in Startup.cs:
- Content Delivery API (`AddContentDeliveryApi`)
- Content Delivery Forms API (`AddFormsApi`)
- Content Delivery Commerce API (`AddCommerceApi`)
- Content Definitions API (`AddContentDefinitionsApi`)
- Content Management API (`AddContentManagementApi`)

[TODO: Decide which Optimizely APIs to enable]

## Request/Response Models

### Location
- Requests: `Commerce.Demo.Web\Api\Requests\`
- Responses: `Commerce.Demo.Web\Api\Responses\`
- Base classes: `Commerce.Demo.Web\Api\Responses\Base\`

### Service Layer
- Interface: `IApiService` in `Commerce.Demo.Web\Api\Services\`
- Implementation: `ApiService` in `Commerce.Demo.Web\Api\Services\`
