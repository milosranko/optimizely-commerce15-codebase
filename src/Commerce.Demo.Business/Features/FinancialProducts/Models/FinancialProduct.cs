namespace Commerce.Demo.Business.Features.FinancialProducts.Models;

// Graph documents for the "fin" content source (ADR-009). Class and property names become the GraphQL
// type and field names: renaming one is a breaking change for every Graph consumer.

public sealed record FinancialProduct
{
    /// <summary>Normalized GUID ("D" format, lowercase); also the Graph document id.</summary>
    public required string ProductId { get; init; }
    public required string Name { get; init; }
    public string? ProductType { get; init; }
    public string? Currency { get; init; }
    public string? ProductStatus { get; init; }
    public FinancialBank? Bank { get; init; }
    public FinancialDepositRequirement? DepositRequirement { get; init; }
    public FinancialPeriodFeature? PeriodFeature { get; init; }
    public FinancialAvailability? ProductAvailability { get; init; }
    public IReadOnlyList<FinancialRate> RateDetails { get; init; } = [];
}

public sealed record FinancialBank
{
    public string? BankName { get; init; }
    /// <summary>Absolute http(s) URL only.</summary>
    public string? LogoUrl { get; init; }
}

public sealed record FinancialDepositRequirement
{
    public double? Min { get; init; }
    public double? Max { get; init; }
}

public sealed record FinancialPeriodFeature
{
    public int? NoticePeriod { get; init; }
    public int? TermPeriod { get; init; }
}

public sealed record FinancialAvailability
{
    /// <summary>UTC.</summary>
    public DateTime? AvailableFrom { get; init; }
    /// <summary>UTC.</summary>
    public DateTime? AvailableUntil { get; init; }
}

public sealed record FinancialRate
{
    public double? AerRate { get; init; }
    public double? GrossRate { get; init; }
    /// <summary>UTC.</summary>
    public DateTime? StartDate { get; init; }
    /// <summary>UTC.</summary>
    public DateTime? EndDate { get; init; }
}

/// <param name="Products">Valid, de-duplicated documents ready for indexing.</param>
/// <param name="Skipped">Feed items rejected (missing or invalid id or name, duplicate id).</param>
/// <param name="FieldsDropped">Individual invalid field values replaced by null on otherwise valid items.</param>
public sealed record FinancialProductMappingResult(IReadOnlyList<FinancialProduct> Products, int Skipped, int FieldsDropped);
