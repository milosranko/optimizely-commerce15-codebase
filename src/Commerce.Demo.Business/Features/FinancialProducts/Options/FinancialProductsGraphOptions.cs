using System.Text.RegularExpressions;

namespace Commerce.Demo.Business.Features.FinancialProducts.Options;

public enum FinancialProductsGraphClient
{
    /// <summary>Own REST client; supports both protocols (ADR-009).</summary>
    Rest,
    /// <summary>Optimizely.Graph.Source.Sdk; Cloud only, lossy for nulls and RateDetails (ADR-009).</summary>
    Sdk,
}

public enum FinancialProductsGraphProtocol
{
    /// <summary>Documented Optimizely Graph API (/api/content/v2/data).</summary>
    Cloud,
    /// <summary>LDA Local Graph emulator (/_stream, scoped source reset).</summary>
    LocalEmulator,
}

/// <summary>Where and how products are written to Graph (section <c>FinancialProducts:Graph</c>).</summary>
public sealed partial class FinancialProductsGraphOptions
{
    public const string SectionName = "FinancialProducts:Graph";

    /// <summary>Graph content source id: 1–4 chars a-z0-9, never "default" (a type save replaces the whole source).</summary>
    public string SourceId { get; set; } = "fin";

    public string Language { get; set; } = "en";

    public FinancialProductsGraphClient Client { get; set; } = FinancialProductsGraphClient.Rest;

    public FinancialProductsGraphProtocol Protocol { get; set; } = FinancialProductsGraphProtocol.Cloud;

    public int BatchSize { get; set; } = 100;

    /// <summary>Indexes only the first N valid products (feed order); null = all. Caps trial runs against a real Graph.</summary>
    public int? MaxProducts { get; set; }

    public IEnumerable<string> GetValidationErrors()
    {
        if (!SourceIdPattern().IsMatch(SourceId ?? "") || SourceId == "default")
            yield return $"{SectionName}:SourceId must be 1-4 characters a-z/0-9 and not 'default'.";

        if (!LanguagePattern().IsMatch(Language ?? ""))
            yield return $"{SectionName}:Language must be a language code such as 'en'.";

        if (BatchSize is < 1 or > 1000)
            yield return $"{SectionName}:BatchSize must be between 1 and 1000.";

        if (MaxProducts is < 1)
            yield return $"{SectionName}:MaxProducts must be at least 1, or empty for no limit.";
    }

    [GeneratedRegex("^[a-z0-9]{1,4}$")]
    private static partial Regex SourceIdPattern();

    [GeneratedRegex("^[a-z]{2}(-[a-z]{2})?$")]
    private static partial Regex LanguagePattern();
}
