using System.Net;
using Commerce.Demo.Business.Features.FinancialProducts.Interfaces;
using Commerce.Demo.Business.Features.FinancialProducts.Options;
using Commerce.Demo.Integrations.Clients.Graph;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Optimizely.Graph.Source.Sdk;
using Optimizely.Graph.Source.Sdk.Core.Exceptions;
using Optimizely.Graph.Source.Sdk.SourceConfiguration;

namespace Commerce.Demo.Business.Features.FinancialProducts.Sdk;

/// <summary>
/// Writer on Optimizely.Graph.Source.Sdk 2.0.1 (ADR-009). Cloud only: the SDK purges with
/// <c>DELETE /api/content/v2/data?id=…</c>, which on the local emulator deletes every document (CMS included),
/// and its data route does not exist there. Stores nulls as 0 / 0001-01-01 and RateDetails as untyped JSON.
/// The SDK takes no CancellationToken, so cancellation is honoured between calls only.
/// Register as a singleton: the SDK keeps its type configuration in process-wide static state.
/// </summary>
public sealed class SdkFinancialProductsGraphWriter : IFinancialProductsGraphWriter
{
    private readonly FinancialProductsGraphOptions _options;
    private readonly GraphConnectionOptions _connection;
    private readonly ILogger<SdkFinancialProductsGraphWriter> _logger;
    private readonly bool _allowLoopback;
    private readonly Lazy<GraphSourceClient> _client;

    public SdkFinancialProductsGraphWriter(
        IOptions<FinancialProductsGraphOptions> options,
        IOptions<GraphConnectionOptions> connection,
        ILogger<SdkFinancialProductsGraphWriter> logger)
        : this(options, connection, logger, allowLoopback: false)
    {
    }

    /// <param name="allowLoopback">Tests only: lets the writer talk to an in-process fake Graph.</param>
    internal SdkFinancialProductsGraphWriter(
        IOptions<FinancialProductsGraphOptions> options,
        IOptions<GraphConnectionOptions> connection,
        ILogger<SdkFinancialProductsGraphWriter> logger,
        bool allowLoopback)
    {
        _options = options.Value;
        _connection = connection.Value;
        _logger = logger;
        _allowLoopback = allowLoopback;
        _client = new Lazy<GraphSourceClient>(CreateClient, LazyThreadSafetyMode.ExecutionAndPublication);
    }

    public string Name => "Sdk";

    public Task PurgeAsync(CancellationToken cancellationToken) =>
        Run("purge", cancellationToken, () => _client.Value.DeleteContentAsync());

    public Task EnsureSchemaAsync(CancellationToken cancellationToken) =>
        Run("save types", cancellationToken, () => _client.Value.SaveTypesAsync());

    public Task IndexAsync(IReadOnlyList<Models.FinancialProduct> batch, string runId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(batch);
        if (batch.Count == 0)
            return Task.CompletedTask;

        // The SDK cannot send a job id header; the run id only appears in our log.
        var documents = batch.Select(FinancialProduct.From).ToArray();
        return Run($"index {documents.Length} products (run {runId})", cancellationToken,
            () => _client.Value.SaveContentAsync(document => document.ProductId, _options.Language, documents));
    }

    /// <summary>Throws when this writer must not run against the configured Graph.</summary>
    internal static void EnsureSupported(FinancialProductsGraphOptions options, GraphConnectionOptions connection, bool allowLoopback = false)
    {
        if (!connection.IsConfigured)
            throw new FinancialProductsGraphException("Optimizely Graph is not configured (Optimizely:ContentGraph gateway, AppKey, Secret).");

        if (options.Protocol != FinancialProductsGraphProtocol.Cloud)
            throw new FinancialProductsGraphException(
                "The SDK writer supports only the Cloud protocol. Use FinancialProducts:Graph:Client = Rest with the local Graph.");

        var host = new Uri(connection.GatewayAddress).Host;
        if (!allowLoopback
            && (host.Equals("localhost", StringComparison.OrdinalIgnoreCase) || (IPAddress.TryParse(host, out var ip) && IPAddress.IsLoopback(ip))))
            throw new FinancialProductsGraphException(
                "The SDK writer cannot target a local Graph: its purge would delete all CMS content there. Use the Rest writer.");
    }

    private GraphSourceClient CreateClient()
    {
        EnsureSupported(_options, _connection, _allowLoopback);

        // The SDK keeps types and languages in static dictionaries: configuring twice in one process throws
        // "same key has already been added", and a second configuration replaces the first. Reset first.
        lock (SdkConfigurationLock)
        {
            SourceConfigurationModel.Reset();
            return ConfigureClient();
        }
    }

    private static readonly Lock SdkConfigurationLock = new();

    private GraphSourceClient ConfigureClient()
    {
        var client = GraphSourceClient.Create(new Uri(_connection.GatewayAddress), _options.SourceId, _connection.AppKey, _connection.Secret);
        client.AddLanguage(_options.Language);

        client.ConfigureContentType<FinancialProduct>()
            .Field(x => x.ProductId, IndexingType.Queryable)
            .Field(x => x.Name, IndexingType.Searchable)
            .Field(x => x.ProductType!, IndexingType.Queryable)
            .Field(x => x.Currency!, IndexingType.Queryable)
            .Field(x => x.ProductStatus!, IndexingType.Queryable)
            .Field(x => x.Bank!, IndexingType.PropertyType)
            .Field(x => x.DepositRequirement!, IndexingType.PropertyType)
            .Field(x => x.PeriodFeature!, IndexingType.PropertyType)
            .Field(x => x.ProductAvailability!, IndexingType.PropertyType)
            .Field(x => x.RateDetails, IndexingType.PropertyType);
        client.ConfigurePropertyType<FinancialBank>()
            .Field(x => x.BankName!, IndexingType.Searchable)
            .Field(x => x.LogoUrl!, IndexingType.Queryable);
        client.ConfigurePropertyType<FinancialDepositRequirement>()
            .Field(x => x.Min, IndexingType.Queryable)
            .Field(x => x.Max, IndexingType.Queryable);
        client.ConfigurePropertyType<FinancialPeriodFeature>()
            .Field(x => x.NoticePeriod, IndexingType.Queryable)
            .Field(x => x.TermPeriod, IndexingType.Queryable);
        client.ConfigurePropertyType<FinancialAvailability>()
            .Field(x => x.AvailableFrom, IndexingType.Queryable)
            .Field(x => x.AvailableUntil, IndexingType.Queryable);
        client.ConfigurePropertyType<FinancialRate>()
            .Field(x => x.AerRate, IndexingType.Queryable)
            .Field(x => x.GrossRate, IndexingType.Queryable)
            .Field(x => x.StartDate, IndexingType.Queryable)
            .Field(x => x.EndDate, IndexingType.Queryable);

        _logger.LogInformation("Graph Source SDK client created for source {SourceId} at {GraphHost}",
            _options.SourceId, new Uri(_connection.GatewayAddress).Host);
        return client;
    }

    private async Task Run(string operation, CancellationToken cancellationToken, Func<Task<string>> call)
    {
        cancellationToken.ThrowIfCancellationRequested();
        try
        {
            await call();
            _logger.LogInformation("Graph SDK {Operation} succeeded for source {SourceId}", operation, _options.SourceId);
        }
        catch (FinancialProductsGraphException)
        {
            throw;
        }
        catch (Exception ex)
        {
            var status = (ex as ClientException)?.StatusCode;
            _logger.LogError(ex, "Graph SDK {Operation} failed for source {SourceId} (HTTP {StatusCode})",
                operation, _options.SourceId, status);
            throw new FinancialProductsGraphException(Describe(ex, operation), status, ex);
        }
    }

    private static string Describe(Exception ex, string operation) => ex switch
    {
        NotAuthorizedException or ForbiddenException => "Optimizely Graph rejected the AppKey/Secret. Check the Graph credentials.",
        NotFoundException => $"Optimizely Graph does not support this request ({operation}); check the gateway address.",
        ValidationException => $"Optimizely Graph rejected the data ({operation}). See the log for details.",
        _ => $"Optimizely Graph could not be reached or failed ({operation}). Try again later.",
    };
}
