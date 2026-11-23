using System.Net;
using System.Text;
using Commerce.Demo.Integrations.Clients.FinancialProducts;
using Commerce.Demo.Integrations.Startup;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace Commerce.Demo.Tests.FinancialProducts;

[TestClass]
public sealed class FinancialProductsFeedClientTests
{
    private const string SampleProduct = """
        {
          "productId": "2156ef09-3916-40fd-a43f-1abd16d426b8",
          "name": "1 Year Fixed Term Deposit",
          "bank": { "bankName": "Castle Trust Bank", "colorHexCode": null, "logoUrl": "https://assets.example.com/logo.png" },
          "productType": "TERM",
          "currency": "GBP",
          "depositRequirement": { "min": 1000, "max": 120000 },
          "periodFeature": { "noticePeriod": null, "termPeriod": 12, "coolOffPeriod": "NONE" },
          "productAvailability": { "availableFrom": "2026-11-17", "availableUntil": null },
          "rateDetails": [ { "aerRate": 0.05, "grossRate": 0.05, "startDate": "2026-11-17", "endDate": null, "announcedAt": "2026-11-17T00:00:00Z" } ],
          "productStatus": "ACTIVE",
          "recordVersion": "4"
        }
        """;

    [TestMethod]
    public async Task GetProducts_ArrayRoot_MapsImportedFields()
    {
        var client = CreateClient(_ => Json($"[{SampleProduct}]"));

        var result = await client.GetProductsAsync();

        Assert.AreEqual(0, result.UnreadableItems);
        var product = result.Products.Single();
        Assert.AreEqual("2156ef09-3916-40fd-a43f-1abd16d426b8", product.ProductId);
        Assert.AreEqual("Castle Trust Bank", product.Bank?.BankName);
        Assert.AreEqual(120000m, product.DepositRequirement?.Max);
        Assert.IsNull(product.PeriodFeature?.NoticePeriod);
        Assert.AreEqual(12, product.PeriodFeature?.TermPeriod);
        Assert.AreEqual("2026-11-17", product.ProductAvailability?.AvailableFrom);
        Assert.AreEqual(0.05m, product.RateDetails?.Single().AerRate);
    }

    [TestMethod]
    public async Task GetProducts_LiveFeedEnvelope_ReadsContent()
    {
        var client = CreateClient(_ => Json($$"""{ "content": [{{SampleProduct}}], "totalSize": 1 }"""));

        var result = await client.GetProductsAsync();

        Assert.AreEqual("2156ef09-3916-40fd-a43f-1abd16d426b8", result.Products.Single().ProductId);
    }

    [TestMethod]
    public async Task GetProducts_TotalSizeAboveItemCount_RefusesPartialFeed()
    {
        var client = CreateClient(_ => Json($$"""{ "content": [{{SampleProduct}}], "totalSize": 82 }"""));

        var ex = await Assert.ThrowsExactlyAsync<FinancialProductsFeedException>(() => client.GetProductsAsync());

        StringAssert.Contains(ex.Message, "1 of 82");
    }

    [TestMethod]
    [DataRow("items")]
    [DataRow("Products")]
    [DataRow("data")]
    public async Task GetProducts_WrapperObject_ReadsItems(string property)
    {
        var client = CreateClient(_ => Json($$"""{ "total": 1, "{{property}}": [{{SampleProduct}}] }"""));

        var result = await client.GetProductsAsync();

        Assert.HasCount(1, result.Products);
    }

    [TestMethod]
    public async Task GetProducts_UnreadableItem_IsSkippedAndCounted()
    {
        const string badItem = """{ "productId": "x", "depositRequirement": { "min": "not-a-number" } }""";
        var client = CreateClient(_ => Json($"[{SampleProduct}, {badItem}, 42]"));

        var result = await client.GetProductsAsync();

        Assert.HasCount(1, result.Products);
        Assert.AreEqual(2, result.UnreadableItems);
    }

    [TestMethod]
    public async Task GetProducts_SendsApiKeyHeader()
    {
        HttpRequestMessage? captured = null;
        var client = CreateClient(request => { captured = request; return Json("[]"); }, apiKey: "secret-key");

        await client.GetProductsAsync();

        Assert.IsNotNull(captured);
        Assert.AreEqual("https://feed.example.com/v1/products", captured.RequestUri?.ToString());
        Assert.AreEqual("secret-key", captured.Headers.GetValues("X-Api-Key").Single());
    }

    [TestMethod]
    public async Task GetProducts_HttpError_ThrowsFriendlyException()
    {
        var client = CreateClient(_ => new HttpResponseMessage(HttpStatusCode.Unauthorized));

        var ex = await Assert.ThrowsExactlyAsync<FinancialProductsFeedException>(() => client.GetProductsAsync());

        StringAssert.Contains(ex.Message, "HTTP 401");
    }

    [TestMethod]
    [DataRow("not json")]
    [DataRow("""{ "message": "no list here" }""")]
    [DataRow("\"text\"")]
    public async Task GetProducts_UnexpectedBody_ThrowsFriendlyException(string body)
    {
        var client = CreateClient(_ => Json(body));

        await Assert.ThrowsExactlyAsync<FinancialProductsFeedException>(() => client.GetProductsAsync());
    }

    [TestMethod]
    [DataRow("", true, 0)]
    [DataRow("https://feed.example.com", false, 0)]
    [DataRow("http://127.0.0.1:8090", true, 0)]
    [DataRow("http://feed.example.com", false, 1)]
    [DataRow("ftp://feed.example.com", false, 1)]
    [DataRow("feed.example.com", false, 1)]
    public void Options_ValidatesBaseUrl(string baseUrl, bool allowHttp, int expectedErrors)
    {
        var options = new FinancialProductsFeedOptions { BaseUrl = baseUrl, AllowInsecureHttp = allowHttp };

        Assert.HasCount(expectedErrors, options.GetValidationErrors().ToList());
    }

    [TestMethod]
    public void Registration_ResolvesTypedClient_AndRejectsInvalidSettings()
    {
        Assert.IsNotNull(BuildProvider("https://feed.example.com").GetRequiredService<IFinancialProductsFeedClient>());

        Assert.ThrowsExactly<OptionsValidationException>(
            () => BuildProvider("http://feed.example.com").GetRequiredService<IFinancialProductsFeedClient>());
    }

    private static ServiceProvider BuildProvider(string baseUrl)
    {
        var section = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["BaseUrl"] = baseUrl })
            .Build();
        return new ServiceCollection().AddLogging().AddFinancialProductsFeedClient(section).BuildServiceProvider();
    }

    private static FinancialProductsFeedClient CreateClient(Func<HttpRequestMessage, HttpResponseMessage> respond, string apiKey = "")
    {
        var http = new HttpClient(new StubHandler(respond)) { BaseAddress = new Uri("https://feed.example.com/v1/") };
        if (apiKey.Length > 0)
            http.DefaultRequestHeaders.Add("X-Api-Key", apiKey);

        var options = Options.Create(new FinancialProductsFeedOptions { BaseUrl = "https://feed.example.com/v1", ApiKey = apiKey });
        return new FinancialProductsFeedClient(http, options, NullLogger<FinancialProductsFeedClient>.Instance);
    }

    private static HttpResponseMessage Json(string body) =>
        new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private sealed class StubHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(respond(request));
    }
}
