using Commerce.Demo.Business.Features.FinancialProducts.Interfaces;
using Commerce.Demo.Business.Features.FinancialProducts.Models;
using Commerce.Demo.Business.Features.FinancialProducts.Options;
using Commerce.Demo.Integrations.Clients.Graph;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Commerce.Demo.Business.Features.FinancialProducts.Services;

/// <summary>
/// Writer on the Graph REST API (ADR-009). <see cref="FinancialProductsGraphProtocol.Cloud"/> uses the documented
/// data routes; <see cref="FinancialProductsGraphProtocol.LocalEmulator"/> uses <c>/_stream</c> and purges with a
/// scoped source reset, because the emulator's data DELETE ignores the source id and removes all CMS content.
/// </summary>
public sealed class RestFinancialProductsGraphWriter(
    IGraphContentSourceClient client,
    IOptions<FinancialProductsGraphOptions> options,
    ILogger<RestFinancialProductsGraphWriter> logger) : IFinancialProductsGraphWriter
{
    private readonly FinancialProductsGraphOptions _options = options.Value;

    public string Name => $"Rest/{_options.Protocol}";

    public Task PurgeAsync(CancellationToken cancellationToken) => Run("purge", async () =>
    {
        if (_options.Protocol == FinancialProductsGraphProtocol.LocalEmulator)
        {
            await client.ResetSourceAsync(_options.SourceId, cancellationToken);
        }
        else if (await client.SourceExistsAsync(_options.SourceId, cancellationToken))
        {
            await client.DeleteDataAsync(_options.SourceId, _options.Language, cancellationToken);
        }
        else
        {
            // First run: the data DELETE answers 404 for a missing source; the types PUT creates it.
            logger.LogInformation("Graph source {SourceId} does not exist yet; nothing to purge", _options.SourceId);
        }
    });

    public Task EnsureSchemaAsync(CancellationToken cancellationToken) => Run("save types", () =>
        client.PutTypesAsync(_options.SourceId, FinancialProductsGraphSchema.BuildTypesJson(_options.Language), cancellationToken));

    public Task IndexAsync(IReadOnlyList<FinancialProduct> batch, string runId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(batch);
        if (batch.Count == 0)
            return Task.CompletedTask;

        return Run($"index {batch.Count} products", async () =>
        {
            var ndjson = FinancialProductsGraphSchema.BuildNdjson(batch, _options.Language);
            if (_options.Protocol == FinancialProductsGraphProtocol.Cloud)
            {
                var journalId = await client.PostDataAsync(_options.SourceId, ndjson, runId, cancellationToken);
                logger.LogDebug("Graph accepted {Count} products for source {SourceId}, journal {JournalId}", batch.Count, _options.SourceId, journalId);
                return;
            }

            // The emulator indexes synchronously and reports per-document failures only in the journal.
            var streamJournal = await client.PostStreamAsync(_options.SourceId, ndjson, runId, cancellationToken)
                ?? throw new FinancialProductsGraphException("The local Graph did not return a journal id for the indexed batch.");
            var failed = await client.GetStreamJournalFailuresAsync(streamJournal, cancellationToken);
            if (failed > 0)
                throw new FinancialProductsGraphException($"The local Graph rejected {failed} of {batch.Count} products (journal {streamJournal}).");
        });
    }

    private async Task Run(string operation, Func<Task> call)
    {
        try
        {
            await call();
            logger.LogInformation("Graph {Writer} {Operation} succeeded for source {SourceId}", Name, operation, _options.SourceId);
        }
        catch (GraphContentSourceException ex)
        {
            logger.LogError(ex, "Graph {Writer} {Operation} failed for source {SourceId} (HTTP {StatusCode}, correlationId {CorrelationId})",
                Name, operation, _options.SourceId, ex.StatusCode, ex.CorrelationId);
            throw new FinancialProductsGraphException(Describe(ex, operation), ex.StatusCode, ex);
        }
        catch (FinancialProductsGraphException ex)
        {
            logger.LogError(ex, "Graph {Writer} {Operation} failed for source {SourceId}", Name, operation, _options.SourceId);
            throw;
        }
    }

    private static string Describe(GraphContentSourceException ex, string operation) => ex.StatusCode switch
    {
        401 or 403 => "Optimizely Graph rejected the AppKey/Secret. Check the Graph credentials.",
        404 => $"Optimizely Graph does not support this request ({operation}); check FinancialProducts:Graph:Protocol.",
        400 => $"Optimizely Graph rejected the data ({operation}). See the log for details.",
        null => $"Optimizely Graph could not be reached or timed out ({operation}). Try again later.",
        _ => $"Optimizely Graph failed ({operation}, HTTP {ex.StatusCode}). Try again later.",
    };
}
