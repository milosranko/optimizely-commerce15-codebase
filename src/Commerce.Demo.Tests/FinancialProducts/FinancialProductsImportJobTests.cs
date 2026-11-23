using Commerce.Demo.Business.Features.FinancialProducts;
using Commerce.Demo.Business.Features.FinancialProducts.Interfaces;
using Commerce.Demo.Business.Features.FinancialProducts.Sdk;
using Commerce.Demo.Business.Features.FinancialProducts.Services;
using Commerce.Demo.Business.ScheduledJobs;
using Commerce.Demo.Integrations.Clients.FinancialProducts;
using Commerce.Demo.Integrations.Clients.Graph;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace Commerce.Demo.Tests.FinancialProducts;

[TestClass]
public sealed class FinancialProductsImportJobTests
{
    private static readonly Dictionary<string, string?> Configured = new()
    {
        ["FinancialProducts:Feed:BaseUrl"] = "https://feed.example.com",
        ["Optimizely:ContentGraph:GatewayAddress"] = "https://cg.optimizely.com",
        ["Optimizely:ContentGraph:AppKey"] = "app",
        ["Optimizely:ContentGraph:Secret"] = "secret",
    };

    [TestMethod]
    public void Registration_WithoutAnyConfiguration_DoesNotThrowUntilUsed()
    {
        using var provider = Provider(new Dictionary<string, string?>());

        Assert.IsFalse(provider.GetRequiredService<IOptions<FinancialProductsFeedOptions>>().Value.IsConfigured);
        Assert.IsFalse(provider.GetRequiredService<IOptions<GraphConnectionOptions>>().Value.IsConfigured);
    }

    [TestMethod]
    [DataRow(null, typeof(RestFinancialProductsGraphWriter))]
    [DataRow("Rest", typeof(RestFinancialProductsGraphWriter))]
    [DataRow("Sdk", typeof(SdkFinancialProductsGraphWriter))]
    public void Registration_SelectsWriterFromConfiguration(string? client, Type expected)
    {
        var settings = new Dictionary<string, string?>(Configured) { ["FinancialProducts:Graph:Client"] = client };
        using var provider = Provider(settings);

        Assert.IsInstanceOfType(provider.GetRequiredService<IFinancialProductsGraphWriter>(), expected);
        Assert.IsNotNull(provider.GetRequiredService<IFinancialProductsImportService>());
    }

    [TestMethod]
    public void Job_FeedNotConfigured_SkipsWithMessage()
    {
        using var provider = Provider(new Dictionary<string, string?>());

        var message = Job(provider).Execute();

        StringAssert.StartsWith(message, "Skipped: the products feed is not configured");
    }

    [TestMethod]
    public void Job_GraphNotConfigured_SkipsWithMessage()
    {
        using var provider = Provider(new Dictionary<string, string?> { ["FinancialProducts:Feed:BaseUrl"] = "https://feed.example.com" });

        var message = Job(provider).Execute();

        StringAssert.StartsWith(message, "Skipped: Optimizely Graph is not configured");
    }

    [TestMethod]
    public void Job_InvalidFeedSettings_FailsWithEverySettingNamed()
    {
        using var provider = Provider(new Dictionary<string, string?>(Configured)
        {
            ["FinancialProducts:Feed:BaseUrl"] = "http://feed.example.com",
            ["FinancialProducts:Feed:TimeoutSeconds"] = "0",
        });

        var ex = Assert.ThrowsExactly<InvalidOperationException>(() => Job(provider).Execute());

        StringAssert.Contains(ex.Message, "BaseUrl must use https");
        StringAssert.Contains(ex.Message, "TimeoutSeconds");
    }

    private static FinancialProductsImportJob Job(ServiceProvider provider) => new(
        provider.GetRequiredService<IServiceScopeFactory>(),
        provider.GetRequiredService<IOptions<FinancialProductsFeedOptions>>(),
        provider.GetRequiredService<IOptions<GraphConnectionOptions>>(),
        NullLogger<FinancialProductsImportJob>.Instance);

    private static ServiceProvider Provider(Dictionary<string, string?> settings)
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
        return new ServiceCollection().AddLogging().AddFinancialProductsImport(configuration).BuildServiceProvider();
    }
}
