using EPiServer.DependencyInjection;
using EPiServer.OptimizelyIdentity;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Commerce.Demo.Tests.OptiId;

/// <summary>
/// Startup relies on EPiServer.OptimizelyIdentity binding its own section (no explicit Bind) and on the DXP
/// Turnstile* keys overriding it (ADR-011). Pinned against the real package so an upgrade that changes either
/// fails here instead of silently disabling or misconfiguring Opti ID.
/// </summary>
[TestClass]
public sealed class OptimizelyIdentityOptionsBindingTests
{
    private static OptimizelyIdentityOptions Resolve(Dictionary<string, string?> settings)
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
        var services = new ServiceCollection()
            .AddSingleton<IConfiguration>(configuration)
            .AddLogging();
        services.AddOptimizelyIdentity(useAsDefault: false);
        using var provider = services.BuildServiceProvider();
        return provider.GetRequiredService<IOptions<OptimizelyIdentityOptions>>().Value;
    }

    [TestMethod]
    public void Package_BindsCmsSection_WithoutExplicitBind()
    {
        var options = Resolve(new()
        {
            ["EPiServer:Cms:OptimizelyIdentity:Authority"] = "https://localhost:5100/oauth2/default",
            ["EPiServer:Cms:OptimizelyIdentity:InstanceId"] = "cms-local",
            ["EPiServer:Cms:OptimizelyIdentity:ClientId"] = "commerce-demo-local",
            ["EPiServer:Cms:OptimizelyIdentity:ClientSecret"] = "local-mock-not-a-secret",
        });

        Assert.AreEqual("https://localhost:5100/oauth2/default", options.Authority);
        Assert.AreEqual("cms-local", options.InstanceId);
        Assert.AreEqual("commerce-demo-local", options.ClientId);
        Assert.AreEqual("local-mock-not-a-secret", options.ClientSecret);
    }

    [TestMethod]
    public void Package_IgnoresOldSection()
    {
        var options = Resolve(new() { ["EPiServer:OptimizelyIdentity:ClientId"] = "old-section" });

        Assert.AreEqual(string.Empty, options.ClientId);
        Assert.AreEqual("https://login.optimizely.com/oauth2/default", options.Authority);
    }

    [TestMethod]
    public void DxpTurnstileKeys_OverrideCmsSection()
    {
        var options = Resolve(new()
        {
            ["EPiServer:Cms:OptimizelyIdentity:InstanceId"] = "from-section",
            ["EPiServer:Cms:OptimizelyIdentity:ClientId"] = "from-section",
            ["TurnstileEnvironmentInstanceId"] = "dxp-instance",
            ["TurnstileOktaClientId"] = "dxp-client",
            ["TurnstileOktaClientSecret"] = "dxp-secret",
        });

        Assert.AreEqual("dxp-instance", options.InstanceId);
        Assert.AreEqual("dxp-client", options.ClientId);
        Assert.AreEqual("dxp-secret", options.ClientSecret);
    }
}
