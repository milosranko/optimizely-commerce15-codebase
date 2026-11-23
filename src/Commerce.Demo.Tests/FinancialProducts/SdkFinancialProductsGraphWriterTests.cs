using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using Commerce.Demo.Business.Features.FinancialProducts.Interfaces;
using Commerce.Demo.Business.Features.FinancialProducts.Models;
using Commerce.Demo.Business.Features.FinancialProducts.Options;
using Commerce.Demo.Integrations.Clients.Graph;
using SdkFinancialProductsGraphWriter = Commerce.Demo.Business.Features.FinancialProducts.Sdk.SdkFinancialProductsGraphWriter;
using DomainProduct = Commerce.Demo.Business.Features.FinancialProducts.Models.FinancialProduct;
using SdkProduct = Commerce.Demo.Business.Features.FinancialProducts.Sdk.FinancialProduct;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace Commerce.Demo.Tests.FinancialProducts;

[TestClass]
[DoNotParallelize] // the SDK's type configuration is process-wide static state
public sealed class SdkFinancialProductsGraphWriterTests
{
    private static readonly GraphConnectionOptions Cloud = new() { GatewayAddress = "https://cg.optimizely.com", AppKey = "app", Secret = "secret" };

    private static readonly DomainProduct Product = new()
    {
        ProductId = "2156ef09-3916-40fd-a43f-1abd16d426b8",
        Name = "1 Year Fixed Term Deposit",
        Currency = "GBP",
        Bank = new FinancialBank { BankName = "Castle Trust Bank" },
        PeriodFeature = new FinancialPeriodFeature { NoticePeriod = null, TermPeriod = 12 },
        ProductAvailability = new FinancialAvailability { AvailableFrom = new DateTime(2026, 11, 17, 0, 0, 0, DateTimeKind.Utc) },
        RateDetails = [new FinancialRate { AerRate = 0.05, EndDate = null }],
    };

    [TestMethod]
    public void EnsureSupported_CloudGateway_Passes()
    {
        SdkFinancialProductsGraphWriter.EnsureSupported(new FinancialProductsGraphOptions(), Cloud);
    }

    [TestMethod]
    public void EnsureSupported_LocalEmulatorProtocol_Throws()
    {
        var options = new FinancialProductsGraphOptions { Protocol = FinancialProductsGraphProtocol.LocalEmulator };

        Assert.ThrowsExactly<FinancialProductsGraphException>(() => SdkFinancialProductsGraphWriter.EnsureSupported(options, Cloud));
        Assert.ThrowsExactly<FinancialProductsGraphException>(() => SdkFinancialProductsGraphWriter.EnsureSupported(options, Cloud, allowLoopback: true));
    }

    [TestMethod]
    [DataRow("http://127.0.0.1:8082")]
    [DataRow("http://localhost:8082")]
    [DataRow("http://[::1]:8082")]
    public void EnsureSupported_LoopbackGateway_Throws(string gateway)
    {
        var connection = new GraphConnectionOptions { GatewayAddress = gateway, AppKey = "app", Secret = "secret" };

        Assert.ThrowsExactly<FinancialProductsGraphException>(
            () => SdkFinancialProductsGraphWriter.EnsureSupported(new FinancialProductsGraphOptions(), connection));
    }

    [TestMethod]
    public void EnsureSupported_MissingKeys_Throws()
    {
        Assert.ThrowsExactly<FinancialProductsGraphException>(
            () => SdkFinancialProductsGraphWriter.EnsureSupported(new FinancialProductsGraphOptions(), new GraphConnectionOptions()));
    }

    [TestMethod]
    public void SdkDocument_ReplacesNullsWithSdkDefaults()
    {
        var document = SdkProduct.From(Product);

        Assert.AreEqual(0, document.PeriodFeature?.NoticePeriod);
        Assert.AreEqual(12, document.PeriodFeature?.TermPeriod);
        Assert.AreEqual(DateTime.MinValue, document.ProductAvailability?.AvailableUntil);
        Assert.AreEqual(0d, document.RateDetails.Single().GrossRate);
        Assert.AreEqual(0d, document.DepositRequirement.Min, "SDK cannot serialize null nested objects");
        Assert.IsNull(document.Bank.LogoUrl);
    }

    [TestMethod]
    public async Task Writer_SendsSchemaAndDocumentsWithGraphTypeNames()
    {
        using var graph = new FakeGraph();
        var writer = new SdkFinancialProductsGraphWriter(
            Options.Create(new FinancialProductsGraphOptions()),
            Options.Create(new GraphConnectionOptions { GatewayAddress = graph.Address, AppKey = "app", Secret = "secret" }),
            NullLogger<SdkFinancialProductsGraphWriter>.Instance,
            allowLoopback: true);

        await writer.PurgeAsync(CancellationToken.None);
        await writer.EnsureSchemaAsync(CancellationToken.None);
        await writer.IndexAsync([Product], "run-1", CancellationToken.None);

        var requests = graph.Requests.ToArray();
        Assert.AreEqual("DELETE /api/content/v2/data?id=fin", requests[0].Line);
        Assert.AreEqual("PUT /api/content/v3/types?id=fin", requests[1].Line);
        Assert.AreEqual("POST /api/content/v2/data?id=fin", requests[2].Line);
        Assert.IsTrue(requests.All(r => r.Authorization == "Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes("app:secret"))));

        using var schema = JsonDocument.Parse(requests[1].Body);
        var contentTypes = schema.RootElement.GetProperty("contentTypes");
        Assert.IsTrue(contentTypes.TryGetProperty("FinancialProduct", out _), "type name must not include the namespace");
        Assert.IsTrue(schema.RootElement.GetProperty("propertyTypes").TryGetProperty("FinancialRate", out _));

        var lines = requests[2].Body.Split('\n', StringSplitOptions.RemoveEmptyEntries);
        Assert.HasCount(2, lines);
        StringAssert.Contains(lines[0], "\"_id\":\"2156ef09-3916-40fd-a43f-1abd16d426b8\"");
        StringAssert.Contains(lines[1], "\"__typename\":\"FinancialProduct\"");
        StringAssert.Contains(lines[1], "\"Name$$String___searchable\":\"1 Year Fixed Term Deposit\"");
    }

    [TestMethod]
    public async Task Writer_Unauthorized_ThrowsFriendlyException()
    {
        using var graph = new FakeGraph(HttpStatusCode.Unauthorized);
        var writer = new SdkFinancialProductsGraphWriter(
            Options.Create(new FinancialProductsGraphOptions()),
            Options.Create(new GraphConnectionOptions { GatewayAddress = graph.Address, AppKey = "app", Secret = "secret" }),
            NullLogger<SdkFinancialProductsGraphWriter>.Instance,
            allowLoopback: true);

        var ex = await Assert.ThrowsExactlyAsync<FinancialProductsGraphException>(() => writer.EnsureSchemaAsync(CancellationToken.None));

        StringAssert.Contains(ex.Message, "AppKey/Secret");
    }

    private sealed record CapturedRequest(string Line, string? Authorization, string Body);

    /// <summary>In-process Graph stand-in: records requests, never forwards anything.</summary>
    private sealed class FakeGraph : IDisposable
    {
        private readonly HttpListener _listener = new();
        private readonly HttpStatusCode _status;

        public FakeGraph(HttpStatusCode status = HttpStatusCode.OK)
        {
            _status = status;
            var port = FreePort();
            Address = $"http://127.0.0.1:{port}";
            _listener.Prefixes.Add(Address + "/");
            _listener.Start();
            _ = Task.Run(Serve);
        }

        public string Address { get; }
        public ConcurrentQueue<CapturedRequest> Requests { get; } = new();

        private async Task Serve()
        {
            while (_listener.IsListening)
            {
                HttpListenerContext context;
                try { context = await _listener.GetContextAsync(); }
                catch (Exception) { return; }

                using var reader = new StreamReader(context.Request.InputStream);
                Requests.Enqueue(new CapturedRequest(
                    $"{context.Request.HttpMethod} {context.Request.Url!.PathAndQuery}",
                    context.Request.Headers["Authorization"],
                    await reader.ReadToEndAsync()));

                context.Response.StatusCode = (int)_status;
                context.Response.ContentType = "application/json";
                var body = Encoding.UTF8.GetBytes(_status == HttpStatusCode.OK ? "{}" : "{\"message\":\"denied\"}");
                await context.Response.OutputStream.WriteAsync(body);
                context.Response.Close();
            }
        }

        private static int FreePort()
        {
            using var socket = new TcpListener(IPAddress.Loopback, 0);
            socket.Start();
            return ((IPEndPoint)socket.LocalEndpoint).Port;
        }

        public void Dispose()
        {
            _listener.Stop();
            _listener.Close();
        }
    }
}
