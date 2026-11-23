namespace Commerce.Demo.Integrations.Clients.Graph;

/// <summary>Graph gateway and keys, bound from the existing <c>Optimizely:ContentGraph</c> section.</summary>
public sealed class GraphConnectionOptions
{
    public const string SectionName = "Optimizely:ContentGraph";

    public string GatewayAddress { get; set; } = "";
    public string AppKey { get; set; } = "";
    public string Secret { get; set; } = "";

    /// <summary>Per-attempt timeout for writes; the whole request (with retries) gets three times as long.</summary>
    public int WriteTimeoutSeconds { get; set; } = 60;

    public bool IsConfigured =>
        Uri.TryCreate(GatewayAddress, UriKind.Absolute, out var uri)
        && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp)
        && !string.IsNullOrWhiteSpace(AppKey)
        && !string.IsNullOrWhiteSpace(Secret);
}
