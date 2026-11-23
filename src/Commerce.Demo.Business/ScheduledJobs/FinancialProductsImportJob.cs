using Commerce.Demo.Business.Features.FinancialProducts.Interfaces;
using Commerce.Demo.Integrations.Clients.FinancialProducts;
using Commerce.Demo.Integrations.Clients.Graph;
using EPiServer.Scheduler;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Commerce.Demo.Business.ScheduledJobs;

/// <summary>
/// Full refresh of the external financial products in their own Optimizely Graph source (ADR-009).
/// Disabled by default: enable and schedule it in Admin once the feed and Graph keys are configured.
/// </summary>
[ScheduledJob(
    DisplayName = "Financial Products Import",
    Description = "Fetches external financial products and fully refreshes their Optimizely Graph content source",
    GUID = JobId,
    DefaultEnabled = false,
    Restartable = true)]
public class FinancialProductsImportJob : ScheduledJobBase
{
    public const string JobId = "6F3B2E1A-9C4D-4B7E-8A21-5D0C7E93F4B6";

    private readonly IServiceScopeFactory _scopeFactory;
    private readonly IOptions<FinancialProductsFeedOptions> _feedOptions;
    private readonly IOptions<GraphConnectionOptions> _graphOptions;
    private readonly ILogger<FinancialProductsImportJob> _logger;
    private readonly CancellationTokenSource _stop = new();

    public FinancialProductsImportJob(
        IServiceScopeFactory scopeFactory,
        IOptions<FinancialProductsFeedOptions> feedOptions,
        IOptions<GraphConnectionOptions> graphOptions,
        ILogger<FinancialProductsImportJob> logger)
    {
        _scopeFactory = scopeFactory;
        _feedOptions = feedOptions;
        _graphOptions = graphOptions;
        _logger = logger;
        IsStoppable = true;
    }

    public override string Execute()
    {
        try
        {
            // Checked before resolving the import: the HTTP clients refuse to be created without settings.
            if (!_feedOptions.Value.IsConfigured)
                return "Skipped: the products feed is not configured (FinancialProducts:Feed:BaseUrl).";
            if (!_graphOptions.Value.IsConfigured)
                return "Skipped: Optimizely Graph is not configured (Optimizely:ContentGraph gateway, AppKey, Secret).";

            using var scope = _scopeFactory.CreateScope();
            var import = scope.ServiceProvider.GetRequiredService<IFinancialProductsImportService>();

            // ScheduledJobBase.Execute is synchronous; the job runs on a scheduler thread with no sync context.
            var result = import.ImportAsync(new StatusProgress(OnStatusChanged), _stop.Token).GetAwaiter().GetResult();
            return result.Summary;
        }
        catch (OptionsValidationException ex)
        {
            _logger.LogError("Financial products import has invalid settings: {Failures}", string.Join(" ", ex.Failures));
            throw new InvalidOperationException("Invalid settings: " + string.Join(" ", ex.Failures), ex);
        }
        catch (OperationCanceledException) when (_stop.IsCancellationRequested)
        {
            _logger.LogWarning("Financial products import stopped by request; the Graph source may be partially filled until the next run");
            return "Stopped. The Graph source may be incomplete until the next run.";
        }
        catch (Exception ex) when (ex is FinancialProductsFeedException or FinancialProductsGraphException or GraphContentSourceException)
        {
            // Already logged with details where it happened; the message is safe for the job history.
            throw new InvalidOperationException(ex.Message, ex);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Financial products import failed unexpectedly");
            throw new InvalidOperationException("The financial products import failed unexpectedly. See the application log.", ex);
        }
    }

    public override void Stop()
    {
        _stop.Cancel();
        base.Stop();
    }

    /// <summary>Reports synchronously, so status lines reach the job in order (Progress&lt;T&gt; posts to the thread pool).</summary>
    private sealed class StatusProgress(Action<string> report) : IProgress<string>
    {
        public void Report(string value) => report(value);
    }
}
