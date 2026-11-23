using Microsoft.Extensions.Options;

namespace Commerce.Demo.Integrations.Clients.FinancialProducts;

/// <summary>Reports every invalid setting by name (an <see cref="OptionsValidationException"/> lists them).</summary>
internal sealed class FinancialProductsFeedOptionsValidator : IValidateOptions<FinancialProductsFeedOptions>
{
    public ValidateOptionsResult Validate(string? name, FinancialProductsFeedOptions options)
    {
        var errors = options.GetValidationErrors().ToList();
        return errors.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(errors);
    }
}

/// <summary>Settings for the external financial products feed (section <c>FinancialProducts:Feed</c>).</summary>
public sealed class FinancialProductsFeedOptions
{
    public const string SectionName = "FinancialProducts:Feed";

    /// <summary>Absolute base URL of the feed API. Empty disables the import.</summary>
    public string BaseUrl { get; set; } = "";

    /// <summary>Path of the product list, relative to <see cref="BaseUrl"/>.</summary>
    public string Path { get; set; } = "products";

    /// <summary>Feed API key. Supply through user-secrets or DXP App Settings only.</summary>
    public string ApiKey { get; set; } = "";

    public string ApiKeyHeaderName { get; set; } = "X-Api-Key";

    /// <summary>Per-attempt timeout; the whole request (with retries) gets three times as long.</summary>
    public int TimeoutSeconds { get; set; } = 30;

    public long MaxResponseBytes { get; set; } = 10 * 1024 * 1024;

    /// <summary>Allows a plain-http feed URL. Development only (local sample feed).</summary>
    public bool AllowInsecureHttp { get; set; }

    public bool IsConfigured => !string.IsNullOrWhiteSpace(BaseUrl);

    public IEnumerable<string> GetValidationErrors()
    {
        if (!IsConfigured)
            yield break;

        if (!Uri.TryCreate(BaseUrl, UriKind.Absolute, out var uri)
            || (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp))
        {
            yield return $"{SectionName}:BaseUrl must be an absolute http(s) URL.";
        }
        else if (uri.Scheme == Uri.UriSchemeHttp && !AllowInsecureHttp)
        {
            yield return $"{SectionName}:BaseUrl must use https (set AllowInsecureHttp only for local development).";
        }

        if (string.IsNullOrWhiteSpace(Path) || Uri.TryCreate(Path, UriKind.Absolute, out _))
            yield return $"{SectionName}:Path must be a relative path.";

        if (TimeoutSeconds is < 1 or > 300)
            yield return $"{SectionName}:TimeoutSeconds must be between 1 and 300.";

        if (MaxResponseBytes is < 1024 or > 100 * 1024 * 1024)
            yield return $"{SectionName}:MaxResponseBytes must be between 1 KB and 100 MB.";

        if (!string.IsNullOrEmpty(ApiKey) && string.IsNullOrWhiteSpace(ApiKeyHeaderName))
            yield return $"{SectionName}:ApiKeyHeaderName is required when ApiKey is set.";
    }
}
