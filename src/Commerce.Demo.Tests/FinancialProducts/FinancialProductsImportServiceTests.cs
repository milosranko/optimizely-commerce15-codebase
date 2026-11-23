using Commerce.Demo.Business.Features.FinancialProducts.Interfaces;
using Commerce.Demo.Business.Features.FinancialProducts.Models;
using Commerce.Demo.Business.Features.FinancialProducts.Options;
using Commerce.Demo.Business.Features.FinancialProducts.Services;
using Commerce.Demo.Integrations.Clients.FinancialProducts;
using Commerce.Demo.Integrations.Clients.FinancialProducts.Models;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace Commerce.Demo.Tests.FinancialProducts;

[TestClass]
public sealed class FinancialProductsImportServiceTests
{
    [TestMethod]
    public async Task Import_PurgesThenSavesSchemaThenIndexesInBatches()
    {
        var writer = new RecordingWriter();
        var service = Service(Feed(5), writer, batchSize: 2);

        var result = await service.ImportAsync(null, CancellationToken.None);

        CollectionAssert.AreEqual(new[] { "purge", "schema", "index 2", "index 2", "index 1" }, writer.Calls);
        Assert.AreEqual(5, result.Indexed);
        Assert.AreEqual(5, result.Fetched);
        Assert.AreEqual("Fake", result.Writer);
        Assert.IsTrue(writer.RunIds.Distinct().Count() == 1 && writer.RunIds[0] == result.RunId);
    }

    [TestMethod]
    public async Task Import_MaxProducts_IndexesOnlyFirstN()
    {
        var feed = Feed(82);
        var writer = new RecordingWriter();
        var service = Service(feed, writer, batchSize: 100, maxProducts: 20);

        var result = await service.ImportAsync(null, CancellationToken.None);

        CollectionAssert.AreEqual(new[] { "purge", "schema", "index 20" }, writer.Calls);
        Assert.AreEqual(20, result.Indexed);
        Assert.AreEqual(82, result.Fetched);
        CollectionAssert.AreEqual(feed.Products.Take(20).Select(p => p.ProductId).ToList(), writer.ProductIds);
    }

    [TestMethod]
    [DataRow(0)]
    [DataRow(-5)]
    public void Options_MaxProductsBelowOne_IsInvalid(int maxProducts)
    {
        var errors = new FinancialProductsGraphOptions { MaxProducts = maxProducts }.GetValidationErrors().ToList();

        Assert.HasCount(1, errors);
        StringAssert.Contains(errors[0], "MaxProducts");
    }

    [TestMethod]
    public async Task Import_ReportsSkippedAndUnreadableCounts()
    {
        var items = Feed(2).Products.Append(new FinancialProductDto { ProductId = "bad", Name = "x" }).ToList();
        var service = Service(new FinancialProductsFeedResult(items, UnreadableItems: 3), new RecordingWriter());

        var result = await service.ImportAsync(null, CancellationToken.None);

        Assert.AreEqual(2, result.Indexed);
        Assert.AreEqual(1, result.Skipped);
        Assert.AreEqual(3, result.Unreadable);
        StringAssert.Contains(result.Summary, "Imported 2 financial products");
    }

    [TestMethod]
    public async Task Import_NoValidProducts_LeavesGraphUntouched()
    {
        var writer = new RecordingWriter();
        var service = Service(new FinancialProductsFeedResult([new FinancialProductDto { ProductId = "bad" }], 0), writer);

        await Assert.ThrowsExactlyAsync<FinancialProductsGraphException>(() => service.ImportAsync(null, CancellationToken.None));

        Assert.IsEmpty(writer.Calls);
    }

    [TestMethod]
    public async Task Import_Cancelled_StopsBetweenBatches()
    {
        using var cts = new CancellationTokenSource();
        var writer = new RecordingWriter { OnIndex = cts.Cancel };
        var service = Service(Feed(5), writer, batchSize: 2);

        await Assert.ThrowsAsync<OperationCanceledException>(() => service.ImportAsync(null, cts.Token));

        CollectionAssert.AreEqual(new[] { "purge", "schema", "index 2" }, writer.Calls);
    }

    [TestMethod]
    public async Task Import_InvalidSourceId_FailsBeforeFetching()
    {
        var writer = new RecordingWriter();
        var service = Service(Feed(1), writer, sourceId: "default");

        var ex = await Assert.ThrowsExactlyAsync<FinancialProductsGraphException>(() => service.ImportAsync(null, CancellationToken.None));

        StringAssert.Contains(ex.Message, "SourceId");
        Assert.IsEmpty(writer.Calls);
    }

    [TestMethod]
    public async Task Import_ReportsProgress()
    {
        var messages = new List<string>();
        var service = Service(Feed(3), new RecordingWriter(), batchSize: 2);

        await service.ImportAsync(new SyncProgress(messages.Add), CancellationToken.None);

        Assert.AreEqual("Fetching the products feed…", messages[0]);
        Assert.AreEqual("Indexed 3 of 3 products…", messages[^1]);
    }

    private static FinancialProductsFeedResult Feed(int count) => new(
        Enumerable.Range(1, count)
            .Select(i => new FinancialProductDto { ProductId = Guid.NewGuid().ToString(), Name = $"Product {i}" })
            .ToList(),
        0);

    private static FinancialProductsImportService Service(FinancialProductsFeedResult feed, RecordingWriter writer, int batchSize = 100, string sourceId = "fin", int? maxProducts = null) =>
        new(new StubFeed(feed),
            new FinancialProductMapper(NullLogger<FinancialProductMapper>.Instance),
            writer,
            Options.Create(new FinancialProductsGraphOptions { BatchSize = batchSize, SourceId = sourceId, MaxProducts = maxProducts }),
            NullLogger<FinancialProductsImportService>.Instance);

    private sealed class StubFeed(FinancialProductsFeedResult result) : IFinancialProductsFeedClient
    {
        public Task<FinancialProductsFeedResult> GetProductsAsync(CancellationToken cancellationToken = default) => Task.FromResult(result);
    }

    private sealed class SyncProgress(Action<string> report) : IProgress<string>
    {
        public void Report(string value) => report(value);
    }

    private sealed class RecordingWriter : IFinancialProductsGraphWriter
    {
        public List<string> Calls { get; } = [];
        public List<string> RunIds { get; } = [];
        public List<string> ProductIds { get; } = [];
        public Action? OnIndex { get; init; }
        public string Name => "Fake";

        public Task PurgeAsync(CancellationToken cancellationToken) { Calls.Add("purge"); return Task.CompletedTask; }
        public Task EnsureSchemaAsync(CancellationToken cancellationToken) { Calls.Add("schema"); return Task.CompletedTask; }

        public Task IndexAsync(IReadOnlyList<FinancialProduct> batch, string runId, CancellationToken cancellationToken)
        {
            Calls.Add($"index {batch.Count}");
            RunIds.Add(runId);
            ProductIds.AddRange(batch.Select(p => p.ProductId));
            OnIndex?.Invoke();
            return Task.CompletedTask;
        }
    }
}
