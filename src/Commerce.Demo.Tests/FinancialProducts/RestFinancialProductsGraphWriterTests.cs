using System.Net;
using System.Text;
using System.Text.Json;
using Commerce.Demo.Business.Features.FinancialProducts.Interfaces;
using Commerce.Demo.Business.Features.FinancialProducts.Models;
using Commerce.Demo.Business.Features.FinancialProducts.Options;
using Commerce.Demo.Business.Features.FinancialProducts.Services;
using Commerce.Demo.Integrations.Clients.Graph;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace Commerce.Demo.Tests.FinancialProducts;

[TestClass]
public sealed class RestFinancialProductsGraphWriterTests
{
    private static readonly FinancialProduct Product = new()
    {
        ProductId = "2156ef09-3916-40fd-a43f-1abd16d426b8",
        Name = "1 Year Fixed Term Deposit",
        ProductType = "TERM",
        Currency = "GBP",
        ProductStatus = "ACTIVE",
        Bank = new FinancialBank { BankName = "Castle Trust Bank", LogoUrl = "https://assets.example.com/logo.png" },
        DepositRequirement = new FinancialDepositRequirement { Min = 1000, Max = 120000 },
        PeriodFeature = new FinancialPeriodFeature { NoticePeriod = null, TermPeriod = 12 },
        ProductAvailability = new FinancialAvailability { AvailableFrom = new DateTime(2026, 11, 17, 0, 0, 0, DateTimeKind.Utc) },
        RateDetails = [new FinancialRate { AerRate = 0.05, GrossRate = 0.05, StartDate = new DateTime(2026, 11, 17, 0, 0, 0, DateTimeKind.Utc) }],
    };

    // ---- schema + NDJSON ----

    [TestMethod]
    public void TypesJson_DeclaresTypedRateDetailsArrayAndSearchableFields()
    {
        using var types = JsonDocument.Parse(FinancialProductsGraphSchema.BuildTypesJson("en"));
        var root = types.RootElement;

        Assert.IsTrue(root.GetProperty("useTypedFieldNames").GetBoolean());
        Assert.AreEqual("en", root.GetProperty("languages")[0].GetString());
        var product = root.GetProperty("contentTypes").GetProperty("FinancialProduct").GetProperty("properties");
        Assert.AreEqual("[FinancialRate]", product.GetProperty("RateDetails").GetProperty("type").GetString());
        Assert.AreEqual("FinancialBank", product.GetProperty("Bank").GetProperty("type").GetString());
        Assert.IsTrue(product.GetProperty("Name").GetProperty("searchable").GetBoolean());
        Assert.IsFalse(product.GetProperty("ProductId").GetProperty("searchable").GetBoolean());
        var propertyTypes = root.GetProperty("propertyTypes");
        Assert.IsTrue(propertyTypes.GetProperty("FinancialBank").GetProperty("properties").GetProperty("BankName").GetProperty("searchable").GetBoolean());
        Assert.AreEqual("DateTime", propertyTypes.GetProperty("FinancialRate").GetProperty("properties").GetProperty("EndDate").GetProperty("type").GetString());
        Assert.AreEqual("Int", propertyTypes.GetProperty("FinancialPeriodFeature").GetProperty("properties").GetProperty("TermPeriod").GetProperty("type").GetString());
    }

    [TestMethod]
    public void TypesJson_DeclaresEveryModelProperty()
    {
        // Guards the GraphQL contract: a property added to or renamed on a model must reach the Graph schema.
        using var types = JsonDocument.Parse(FinancialProductsGraphSchema.BuildTypesJson("en"));
        var root = types.RootElement;

        AssertDeclared(typeof(FinancialProduct), root.GetProperty("contentTypes").GetProperty(nameof(FinancialProduct)));
        foreach (var nested in new[] { typeof(FinancialBank), typeof(FinancialDepositRequirement), typeof(FinancialPeriodFeature), typeof(FinancialAvailability), typeof(FinancialRate) })
            AssertDeclared(nested, root.GetProperty("propertyTypes").GetProperty(nested.Name));

        static void AssertDeclared(Type model, JsonElement type)
        {
            var declared = type.GetProperty("properties").EnumerateObject().Select(p => p.Name).Order().ToArray();
            var expected = model.GetProperties().Select(p => p.Name).Order().ToArray();
            CollectionAssert.AreEqual(expected, declared, $"{model.Name} properties vs Graph schema");
        }
    }

    [TestMethod]
    public void Ndjson_HasOneActionLinePerDocument()
    {
        var second = Product with { ProductId = "3156ef09-3916-40fd-a43f-1abd16d426b8" };

        var lines = Encoding.UTF8.GetString(FinancialProductsGraphSchema.BuildNdjson([Product, second], "en"))
            .Split('\n', StringSplitOptions.RemoveEmptyEntries);

        Assert.HasCount(4, lines);
        using var action = JsonDocument.Parse(lines[2]);
        Assert.AreEqual(second.ProductId, action.RootElement.GetProperty("index").GetProperty("_id").GetString());
        Assert.AreEqual("en", action.RootElement.GetProperty("index").GetProperty("language_routing").GetString());
    }

    [TestMethod]
    public void Ndjson_DocumentUsesTypedNamesNullsAndEveryoneReadArray()
    {
        var line = Encoding.UTF8.GetString(FinancialProductsGraphSchema.BuildNdjson([Product], "en")).Split('\n')[1];
        using var document = JsonDocument.Parse(line);
        var d = document.RootElement;

        Assert.AreEqual("FinancialProduct", d.GetProperty("__typename").GetString());
        Assert.AreEqual(JsonValueKind.Array, d.GetProperty("_rbac").ValueKind);
        Assert.AreEqual("r:Everyone:Read", d.GetProperty("_rbac")[0].GetString());
        Assert.AreEqual("2156ef09391640fda43f1abd16d426b8", d.GetProperty("_metadata").GetProperty("key").GetString());
        Assert.AreEqual("Published", d.GetProperty("_metadata").GetProperty("status").GetString());
        Assert.AreEqual("1 Year Fixed Term Deposit", d.GetProperty("Name$$String___searchable").GetString());
        Assert.AreEqual("Castle Trust Bank", d.GetProperty("Bank").GetProperty("BankName$$String___searchable").GetString());
        Assert.AreEqual(120000, d.GetProperty("DepositRequirement").GetProperty("Max$$Float").GetDouble());
        Assert.AreEqual(JsonValueKind.Null, d.GetProperty("PeriodFeature").GetProperty("NoticePeriod$$Int").ValueKind);
        Assert.AreEqual(12, d.GetProperty("PeriodFeature").GetProperty("TermPeriod$$Int").GetInt32());
        Assert.AreEqual("2026-11-17T00:00:00Z", d.GetProperty("ProductAvailability").GetProperty("AvailableFrom$$DateTime").GetString());
        Assert.AreEqual(JsonValueKind.Null, d.GetProperty("ProductAvailability").GetProperty("AvailableUntil$$DateTime").ValueKind);
        var rate = d.GetProperty("RateDetails")[0];
        Assert.AreEqual(0.05, rate.GetProperty("AerRate$$Float").GetDouble());
        Assert.AreEqual(JsonValueKind.Null, rate.GetProperty("EndDate$$DateTime").ValueKind);
    }

    [TestMethod]
    public void Ndjson_MissingNestedObject_IsWrittenAsNull()
    {
        var line = Encoding.UTF8.GetString(FinancialProductsGraphSchema.BuildNdjson([Product with { Bank = null }], "en")).Split('\n')[1];
        using var document = JsonDocument.Parse(line);

        Assert.AreEqual(JsonValueKind.Null, document.RootElement.GetProperty("Bank").ValueKind);
    }

    // ---- protocol routing ----

    [TestMethod]
    public async Task Cloud_UsesDocumentedDataRoutes()
    {
        var client = new RecordingClient();
        var writer = Writer(client, FinancialProductsGraphProtocol.Cloud);

        await writer.PurgeAsync(CancellationToken.None);
        await writer.EnsureSchemaAsync(CancellationToken.None);
        await writer.IndexAsync([Product], "run-1", CancellationToken.None);

        CollectionAssert.AreEqual(new[] { "SourceExists fin", "DeleteData fin en", "PutTypes fin", "PostData fin run-1" }, client.Calls);
        Assert.AreEqual("Rest/Cloud", writer.Name);
    }

    [TestMethod]
    public async Task Cloud_FirstRun_SkipsDataDelete_AndCreatesSourceWithTypes()
    {
        var client = new RecordingClient { SourceExists = false };
        var writer = Writer(client, FinancialProductsGraphProtocol.Cloud);

        await writer.PurgeAsync(CancellationToken.None);
        await writer.EnsureSchemaAsync(CancellationToken.None);

        CollectionAssert.AreEqual(new[] { "SourceExists fin", "PutTypes fin" }, client.Calls);
    }

    [TestMethod]
    public async Task LocalEmulator_NeverCallsDataDelete_AndChecksJournal()
    {
        var client = new RecordingClient();
        var writer = Writer(client, FinancialProductsGraphProtocol.LocalEmulator);

        await writer.PurgeAsync(CancellationToken.None);
        await writer.EnsureSchemaAsync(CancellationToken.None);
        await writer.IndexAsync([Product], "run-1", CancellationToken.None);

        CollectionAssert.AreEqual(new[] { "ResetSource fin", "PutTypes fin", "PostStream fin run-1", "Journal j-1" }, client.Calls);
        Assert.IsFalse(client.Calls.Any(c => c.StartsWith("DeleteData")));
    }

    [TestMethod]
    public async Task LocalEmulator_JournalFailures_Throw()
    {
        var writer = Writer(new RecordingClient { JournalFailures = 1 }, FinancialProductsGraphProtocol.LocalEmulator);

        var ex = await Assert.ThrowsExactlyAsync<FinancialProductsGraphException>(
            () => writer.IndexAsync([Product], "run-1", CancellationToken.None));

        StringAssert.Contains(ex.Message, "rejected 1 of 1");
    }

    [TestMethod]
    [DataRow(401, "AppKey/Secret")]
    [DataRow(404, "Protocol")]
    [DataRow(null, "could not be reached")]
    public async Task TransportErrors_BecomeFriendlyMessages(int? status, string expected)
    {
        var writer = Writer(new RecordingClient { Failure = new GraphContentSourceException("x", status, "c-1") }, FinancialProductsGraphProtocol.Cloud);

        var ex = await Assert.ThrowsExactlyAsync<FinancialProductsGraphException>(() => writer.EnsureSchemaAsync(CancellationToken.None));

        StringAssert.Contains(ex.Message, expected);
        Assert.AreEqual(status, ex.StatusCode);
    }

    [TestMethod]
    public async Task EmptyBatch_SendsNothing()
    {
        var client = new RecordingClient();

        await Writer(client, FinancialProductsGraphProtocol.Cloud).IndexAsync([], "run-1", CancellationToken.None);

        Assert.IsEmpty(client.Calls);
    }

    // ---- transport client ----

    [TestMethod]
    public async Task Client_SendsRoutesHeadersAndContentTypes()
    {
        var requests = new List<(string Line, string? ContentType, string? JobId)>();
        var client = TransportClient(request =>
        {
            requests.Add(($"{request.Method} {request.RequestUri!.PathAndQuery}",
                request.Content?.Headers.ContentType?.MediaType,
                request.Headers.TryGetValues("og-job-id", out var job) ? job.Single() : null));
            return Json("""{"journalId":"j-9"}""");
        });

        await client.PutTypesAsync("fin", "{}", CancellationToken.None);
        Assert.AreEqual("j-9", await client.PostDataAsync("fin", "x"u8.ToArray(), "run-1", CancellationToken.None));
        await client.DeleteDataAsync("fin", "en", CancellationToken.None);
        Assert.AreEqual("j-9", await client.PostStreamAsync("fin", "x"u8.ToArray(), "run-1", CancellationToken.None));
        await client.ResetSourceAsync("fin", CancellationToken.None);

        CollectionAssert.AreEqual(new[]
        {
            "PUT /api/content/v3/types?id=fin",
            "POST /api/content/v2/data?id=fin",
            "DELETE /api/content/v2/data?id=fin&languages=en",
            "POST /_stream?id=fin",
            "DELETE /api/content/v3/sources?id=fin&mode=reset",
        }, requests.Select(r => r.Line).ToArray());
        Assert.AreEqual("application/json", requests[0].ContentType);
        Assert.AreEqual("text/plain", requests[1].ContentType);
        Assert.AreEqual("application/x-ndjson", requests[3].ContentType);
        Assert.AreEqual("run-1", requests[1].JobId);
        Assert.AreEqual("run-1", requests[3].JobId);
    }

    [TestMethod]
    [DataRow(HttpStatusCode.OK, true)]
    [DataRow(HttpStatusCode.NotFound, false)]
    public async Task Client_SourceExists_ReadsTypesRoute(HttpStatusCode status, bool expected)
    {
        string? line = null;
        var client = TransportClient(request =>
        {
            line = $"{request.Method} {request.RequestUri!.PathAndQuery}";
            return new HttpResponseMessage(status) { Content = new StringContent("{}") };
        });

        Assert.AreEqual(expected, await client.SourceExistsAsync("fin", CancellationToken.None));
        Assert.AreEqual("GET /api/content/v3/types?id=fin", line);
    }

    [TestMethod]
    public async Task Client_SourceExists_OtherErrorsThrow()
    {
        var client = TransportClient(_ => new HttpResponseMessage(HttpStatusCode.Unauthorized) { Content = new StringContent("{}") });

        var ex = await Assert.ThrowsExactlyAsync<GraphContentSourceException>(() => client.SourceExistsAsync("fin", CancellationToken.None));

        Assert.AreEqual(401, ex.StatusCode);
    }

    [TestMethod]
    public async Task Client_ErrorResponse_CarriesStatusAndCorrelationId()
    {
        var client = TransportClient(_ => new HttpResponseMessage(HttpStatusCode.Unauthorized)
        {
            Content = new StringContent("""{"code":"AUTHENTICATION_ERROR","status":401,"details":{"correlationId":"a5c6"}}"""),
        });

        var ex = await Assert.ThrowsExactlyAsync<GraphContentSourceException>(() => client.PutTypesAsync("fin", "{}", CancellationToken.None));

        Assert.AreEqual(401, ex.StatusCode);
        Assert.AreEqual("a5c6", ex.CorrelationId);
    }

    [TestMethod]
    public async Task Client_CountsJournalFailures()
    {
        var client = TransportClient(_ => Json("""
            {"took":2,"errors":true,"status":"done","items":[
              {"index":{"Status":201,"_id":"a","Result":"created"}},
              {"index":{"Status":400,"_id":"b","Result":"failed"}}]}
            """));

        Assert.AreEqual(1, await client.GetStreamJournalFailuresAsync("j-1", CancellationToken.None));
    }

    private static RestFinancialProductsGraphWriter Writer(IGraphContentSourceClient client, FinancialProductsGraphProtocol protocol) =>
        new(client, Options.Create(new FinancialProductsGraphOptions { Protocol = protocol }), NullLogger<RestFinancialProductsGraphWriter>.Instance);

    private static GraphContentSourceClient TransportClient(Func<HttpRequestMessage, HttpResponseMessage> respond) =>
        new(new HttpClient(new StubHandler(respond)) { BaseAddress = new Uri("https://graph.example.com/") },
            NullLogger<GraphContentSourceClient>.Instance);

    private static HttpResponseMessage Json(string body) =>
        new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private sealed class StubHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(respond(request));
    }

    private sealed class RecordingClient : IGraphContentSourceClient
    {
        public List<string> Calls { get; } = [];
        public int JournalFailures { get; init; }
        public GraphContentSourceException? Failure { get; init; }
        public bool SourceExists { get; init; } = true;

        public async Task<bool> SourceExistsAsync(string sourceId, CancellationToken cancellationToken)
        {
            await Record($"SourceExists {sourceId}");
            return SourceExists;
        }

        public Task PutTypesAsync(string sourceId, string typesJson, CancellationToken cancellationToken) => Record($"PutTypes {sourceId}");
        public Task DeleteDataAsync(string sourceId, string language, CancellationToken cancellationToken) => Record($"DeleteData {sourceId} {language}");
        public Task ResetSourceAsync(string sourceId, CancellationToken cancellationToken) => Record($"ResetSource {sourceId}");

        public async Task<string?> PostDataAsync(string sourceId, ReadOnlyMemory<byte> ndjson, string jobId, CancellationToken cancellationToken)
        {
            await Record($"PostData {sourceId} {jobId}");
            return "j-1";
        }

        public async Task<string?> PostStreamAsync(string sourceId, ReadOnlyMemory<byte> ndjson, string jobId, CancellationToken cancellationToken)
        {
            await Record($"PostStream {sourceId} {jobId}");
            return "j-1";
        }

        public async Task<int> GetStreamJournalFailuresAsync(string journalId, CancellationToken cancellationToken)
        {
            await Record($"Journal {journalId}");
            return JournalFailures;
        }

        private Task Record(string call)
        {
            if (Failure is not null)
                throw Failure;
            Calls.Add(call);
            return Task.CompletedTask;
        }
    }
}
