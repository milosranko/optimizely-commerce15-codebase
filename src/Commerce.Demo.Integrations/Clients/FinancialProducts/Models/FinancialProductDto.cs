namespace Commerce.Demo.Integrations.Clients.FinancialProducts.Models;

// Source shape of one feed item, limited to the imported fields; System.Text.Json ignores the rest.
// Dates stay strings so one malformed value skips one item in the mapper instead of failing the feed.

public sealed record FinancialProductDto
{
    public string? ProductId { get; init; }
    public string? ProductType { get; init; }
    public string? Name { get; init; }
    public BankDto? Bank { get; init; }
    public string? Currency { get; init; }
    public DepositRequirementDto? DepositRequirement { get; init; }
    public PeriodFeatureDto? PeriodFeature { get; init; }
    public ProductAvailabilityDto? ProductAvailability { get; init; }
    public IReadOnlyList<RateDetailDto>? RateDetails { get; init; }
    public string? ProductStatus { get; init; }
}

public sealed record BankDto
{
    public string? BankName { get; init; }
    public string? LogoUrl { get; init; }
}

public sealed record DepositRequirementDto
{
    public decimal? Min { get; init; }
    public decimal? Max { get; init; }
}

public sealed record PeriodFeatureDto
{
    public int? NoticePeriod { get; init; }
    public int? TermPeriod { get; init; }
}

public sealed record ProductAvailabilityDto
{
    public string? AvailableFrom { get; init; }
    public string? AvailableUntil { get; init; }
}

public sealed record RateDetailDto
{
    public decimal? AerRate { get; init; }
    public decimal? GrossRate { get; init; }
    public string? StartDate { get; init; }
    public string? EndDate { get; init; }
}
