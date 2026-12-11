using EPiServer.DependencyInjection;
using EPiServer.Shell;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Commerce.Demo.Tests.OptiId;

/// <summary>
/// With the local mock, Startup turns Optimizely's common header off (ADR-011): that header calls Optimizely's
/// own services, which reject mock tokens, so the CMS/Commerce product dropdown never appears. The fix relies
/// on a PostConfigure running after the package's own ConfigureGlobalHeader; these tests pin that down
/// against the real EPiServer.OptimizelyIdentity registration.
/// </summary>
[TestClass]
public sealed class GlobalHeaderOptionsTests
{
    private static GlobalHeaderOptions Resolve(Action<IServiceCollection>? afterOptiId = null)
    {
        var services = new ServiceCollection()
            .AddSingleton<IConfiguration>(new ConfigurationBuilder().Build())
            .AddLogging();
        services.AddOptimizelyIdentity(useAsDefault: false, o => o.InstanceId = "cms-local");
        afterOptiId?.Invoke(services);
        using var provider = services.BuildServiceProvider();
        return provider.GetRequiredService<IOptions<GlobalHeaderOptions>>().Value;
    }

    [TestMethod]
    public void OptiId_TurnsCommonHeaderOn()
    {
        var options = Resolve();

        Assert.IsTrue(options.UseCommonComponent);
        Assert.AreEqual("cms-local", options.InstanceId);
    }

    [TestMethod]
    public void PostConfigure_AfterOptiId_TurnsCommonHeaderOff()
    {
        var options = Resolve(s => s.PostConfigure<GlobalHeaderOptions>(o => o.UseCommonComponent = false));

        Assert.IsFalse(options.UseCommonComponent);
        Assert.AreEqual("cms-local", options.InstanceId, "the package's own configuration still ran");
    }
}
