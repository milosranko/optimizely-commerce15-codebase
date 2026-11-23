using System.Diagnostics;
using Commerce.Demo.Business.Features.FinancialProducts.Interfaces;
using Commerce.Demo.Business.Features.FinancialProducts.Options;
using Commerce.Demo.Integrations.Clients.FinancialProducts;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Commerce.Demo.Business.Features.FinancialProducts.Services;

public sealed class FinancialProductsImportService(
    IFinancialProductsFeedClient feed,
    IFinancialProductMapper mapper,
    IFinancialProductsGraphWriter writer,
    IOptions<FinancialProductsGraphOptions> options,
    ILogger<FinancialProductsImportService> logger) : IFinancialProductsImportService
{
    private readonly FinancialProductsGraphOptions _options = options.Value;

    public async Task<FinancialProductsImportResult> ImportAsync(IProgress<string>? progress, CancellationToken cancellationToken)
    {
        var errors = _options.GetValidationErrors().ToList();
        if (errors.Count > 0)
            throw new FinancialProductsGraphException("Invalid financial products Graph settings: " + string.Join(" ", errors));

        var runId = Guid.NewGuid().ToString("N")[..12];
        var stopwatch = Stopwatch.StartNew();
        using var scope = logger.BeginScope(new Dictionary<string, object> { ["FinancialProductsRunId"] = runId });
        logger.LogInformation("Financial products import {RunId} started: writer {Writer}, source {SourceId}, language {Language}",
            runId, writer.Name, _options.SourceId, _options.Language);

        progress?.Report("Fetching the products feed…");
        var fetched = await feed.GetProductsAsync(cancellationToken);
        var mapped = mapper.Map(fetched.Products);
        logger.LogInformation(
            "Financial products import {RunId}: feed {Fetched}, unreadable {Unreadable}, skipped {Skipped}, fields cleared {FieldsDropped}, valid {Valid}",
            runId, fetched.Products.Count, fetched.UnreadableItems, mapped.Skipped, mapped.FieldsDropped, mapped.Products.Count);

        if (mapped.Products.Count == 0)
        {
            logger.LogWarning("Financial products import {RunId} aborted: no valid products, Graph left unchanged", runId);
            throw new FinancialProductsGraphException(
                "The products feed returned no valid products. Graph was left unchanged; check the feed and the log.");
        }

        var products = mapped.Products;
        if (_options.MaxProducts is { } max && products.Count > max)
        {
            logger.LogWarning("Financial products import {RunId} limited to {MaxProducts} of {Valid} valid products (FinancialProducts:Graph:MaxProducts)",
                runId, max, products.Count);
            products = products.Take(max).ToList();
        }

        cancellationToken.ThrowIfCancellationRequested();
        progress?.Report($"Replacing Graph source '{_options.SourceId}' ({products.Count} products)…");
        await writer.PurgeAsync(cancellationToken);
        await writer.EnsureSchemaAsync(cancellationToken);

        var indexed = 0;
        foreach (var batch in products.Chunk(_options.BatchSize))
        {
            // Stop between batches; a stopped run leaves a partially filled source until the next run.
            cancellationToken.ThrowIfCancellationRequested();
            await writer.IndexAsync(batch, runId, cancellationToken);
            indexed += batch.Length;
            progress?.Report($"Indexed {indexed} of {products.Count} products…");
        }

        var result = new FinancialProductsImportResult(runId, writer.Name, fetched.Products.Count, fetched.UnreadableItems,
            mapped.Skipped, mapped.FieldsDropped, indexed, stopwatch.Elapsed);
        logger.LogInformation("Financial products import {RunId} completed: {Indexed} indexed in {ElapsedMs} ms",
            runId, indexed, stopwatch.ElapsedMilliseconds);
        return result;
    }
}
