using Commerce.Demo.Business.Features.FinancialProducts.Interfaces;
using Commerce.Demo.Business.Features.FinancialProducts.Options;
using Commerce.Demo.Business.Features.FinancialProducts.Sdk;
using Commerce.Demo.Business.Features.FinancialProducts.Services;
using Commerce.Demo.Integrations.Clients.FinancialProducts;
using Commerce.Demo.Integrations.Clients.Graph;
using Commerce.Demo.Integrations.Startup;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Commerce.Demo.Business.Features.FinancialProducts;

public static class FinancialProductsServiceCollectionExtensions
{
    /// <summary>
    /// Registers the financial products → Graph import (ADR-009). Safe without configuration: nothing is resolved
    /// until the scheduled job runs, and the job checks the feed and Graph settings first.
    /// </summary>
    public static IServiceCollection AddFinancialProductsImport(this IServiceCollection services, IConfiguration configuration)
    {
        services
            .AddFinancialProductsFeedClient(configuration.GetSection(FinancialProductsFeedOptions.SectionName))
            .AddGraphContentSourceClient(configuration.GetSection(GraphConnectionOptions.SectionName));

        services.AddOptions<FinancialProductsGraphOptions>()
            .Bind(configuration.GetSection(FinancialProductsGraphOptions.SectionName));

        services
            .AddTransient<IFinancialProductMapper, FinancialProductMapper>()
            .AddTransient<RestFinancialProductsGraphWriter>()
            .AddSingleton<SdkFinancialProductsGraphWriter>() // SDK configuration is process-wide static state
            .AddTransient<IFinancialProductsGraphWriter>(sp =>
                sp.GetRequiredService<IOptions<FinancialProductsGraphOptions>>().Value.Client == FinancialProductsGraphClient.Sdk
                    ? sp.GetRequiredService<SdkFinancialProductsGraphWriter>()
                    : sp.GetRequiredService<RestFinancialProductsGraphWriter>())
            .AddTransient<IFinancialProductsImportService, FinancialProductsImportService>();

        return services;
    }
}
