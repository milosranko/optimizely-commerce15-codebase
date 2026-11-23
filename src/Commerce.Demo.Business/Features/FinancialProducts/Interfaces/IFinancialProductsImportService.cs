namespace Commerce.Demo.Business.Features.FinancialProducts.Interfaces;

public interface IFinancialProductsImportService
{
    /// <summary>
    /// Full refresh: fetch the feed, map, purge the Graph source, push the schema, index in batches.
    /// Aborts before purging when the feed yields no valid products, so a feed outage never empties Graph.
    /// </summary>
    /// <exception cref="Integrations.Clients.FinancialProducts.FinancialProductsFeedException">Feed failure (user-safe message).</exception>
    /// <exception cref="FinancialProductsGraphException">Graph failure or invalid settings (user-safe message).</exception>
    /// <exception cref="OperationCanceledException">The run was stopped.</exception>
    Task<FinancialProductsImportResult> ImportAsync(IProgress<string>? progress, CancellationToken cancellationToken);
}

public sealed record FinancialProductsImportResult(
    string RunId,
    string Writer,
    int Fetched,
    int Unreadable,
    int Skipped,
    int FieldsDropped,
    int Indexed,
    TimeSpan Duration)
{
    public string Summary =>
        $"Imported {Indexed} financial products to Graph via {Writer} in {Duration.TotalSeconds:0.0}s " +
        $"(feed: {Fetched}, unreadable: {Unreadable}, skipped: {Skipped}, invalid fields cleared: {FieldsDropped}). Run {RunId}.";
}
