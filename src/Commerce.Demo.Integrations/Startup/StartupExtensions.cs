using Commerce.Demo.Integrations.Clients;
using Commerce.Demo.Integrations.Clients.FinancialProducts;
using Commerce.Demo.Integrations.Clients.Graph;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Http.Resilience;
using Microsoft.Extensions.Options;

namespace Commerce.Demo.Integrations.Startup;

public static class StartupExtensions
{
    public static IServiceCollection AddHttpClients(this IServiceCollection services)
    {
        services
            .AddHttpClient<ExampleClient>(client =>
            {
                client.BaseAddress = new Uri("https://example.com/");
                client.DefaultRequestHeaders.Add("Accept", "application/json");
            })
            .AddStandardResilienceHandler();

        return services;
    }

    /// <summary>
    /// Registers <see cref="IFinancialProductsFeedClient"/> bound to <paramref name="section"/>
    /// (<see cref="FinancialProductsFeedOptions.SectionName"/>). Options are validated when the client is
    /// first resolved, not at startup, so an unconfigured feed never blocks the site.
    /// </summary>
    public static IServiceCollection AddFinancialProductsFeedClient(this IServiceCollection services, IConfiguration section)
    {
        services.AddOptions<FinancialProductsFeedOptions>().Bind(section);
        services.AddSingleton<IValidateOptions<FinancialProductsFeedOptions>, FinancialProductsFeedOptionsValidator>();

        var resilience = services
            .AddHttpClient<IFinancialProductsFeedClient, FinancialProductsFeedClient>((sp, client) =>
            {
                var options = sp.GetRequiredService<IOptions<FinancialProductsFeedOptions>>().Value;
                if (!options.IsConfigured)
                    throw new FinancialProductsFeedException("The products feed is not configured (FinancialProducts:Feed:BaseUrl).");

                client.BaseAddress = new Uri(options.BaseUrl.TrimEnd('/') + "/");
                client.MaxResponseContentBufferSize = options.MaxResponseBytes;
                client.Timeout = Timeout.InfiniteTimeSpan; // the resilience pipeline owns timeouts
                client.DefaultRequestHeaders.Accept.ParseAdd("application/json");
                if (!string.IsNullOrEmpty(options.ApiKey))
                    client.DefaultRequestHeaders.TryAddWithoutValidation(options.ApiKeyHeaderName, options.ApiKey);
            })
            .AddStandardResilienceHandler();

        services.AddOptions<HttpStandardResilienceOptions>(resilience.PipelineName)
            .Configure<IOptions<FinancialProductsFeedOptions>>((pipeline, feed) =>
            {
                var attempt = TimeSpan.FromSeconds(feed.Value.TimeoutSeconds);
                pipeline.AttemptTimeout.Timeout = attempt;
                pipeline.TotalRequestTimeout.Timeout = attempt * 3;
                pipeline.CircuitBreaker.SamplingDuration = attempt * 2;
            });

        return services;
    }

    /// <summary>
    /// Registers <see cref="IGraphContentSourceClient"/> and <see cref="GraphConnectionOptions"/> bound to
    /// <paramref name="graphSection"/> (<c>Optimizely:ContentGraph</c>). Resolving the client throws when Graph is not configured.
    /// </summary>
    public static IServiceCollection AddGraphContentSourceClient(this IServiceCollection services, IConfiguration graphSection)
    {
        services.AddOptions<GraphConnectionOptions>().Bind(graphSection);

        var resilience = services
            .AddHttpClient<IGraphContentSourceClient, GraphContentSourceClient>((sp, client) =>
            {
                var options = sp.GetRequiredService<IOptions<GraphConnectionOptions>>().Value;
                if (!options.IsConfigured)
                    throw new GraphContentSourceException("Optimizely Graph is not configured (Optimizely:ContentGraph gateway, AppKey, Secret).", null, null);

                client.BaseAddress = new Uri(options.GatewayAddress.TrimEnd('/') + "/");
                client.Timeout = Timeout.InfiniteTimeSpan; // the resilience pipeline owns timeouts
                client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue(
                    "Basic", Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes($"{options.AppKey}:{options.Secret}")));
                client.DefaultRequestHeaders.Accept.ParseAdd("application/json");
            })
            .AddStandardResilienceHandler();

        services.AddOptions<HttpStandardResilienceOptions>(resilience.PipelineName)
            .Configure<IOptions<GraphConnectionOptions>>((pipeline, graph) =>
            {
                var attempt = TimeSpan.FromSeconds(Math.Clamp(graph.Value.WriteTimeoutSeconds, 5, 300));
                pipeline.AttemptTimeout.Timeout = attempt;
                pipeline.TotalRequestTimeout.Timeout = attempt * 3;
                pipeline.CircuitBreaker.SamplingDuration = attempt * 2;
            });

        return services;
    }
}
