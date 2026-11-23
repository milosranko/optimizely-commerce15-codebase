using Commerce.Demo.Business.Features.FinancialProducts.Models;

namespace Commerce.Demo.Business.Features.FinancialProducts.Sdk;

// Document shapes for Optimizely.Graph.Source.Sdk 2.0.1. The SDK uses the CLR type name as the GraphQL type
// name, so these must keep the same names as Models/FinancialProduct.cs. The SDK cannot map nullable value
// types (ADR-009): missing numbers become 0 and missing dates DateTime.MinValue (0001-01-01T00:00:00Z), and
// nested objects can never be null.

internal sealed class FinancialProduct
{
    public string ProductId { get; set; } = "";
    public string Name { get; set; } = "";
    public string? ProductType { get; set; }
    public string? Currency { get; set; }
    public string? ProductStatus { get; set; }
    public FinancialBank Bank { get; set; } = new();
    public FinancialDepositRequirement DepositRequirement { get; set; } = new();
    public FinancialPeriodFeature PeriodFeature { get; set; } = new();
    public FinancialAvailability ProductAvailability { get; set; } = new();
    public List<FinancialRate> RateDetails { get; set; } = [];

    public static FinancialProduct From(Models.FinancialProduct source) => new()
    {
        ProductId = source.ProductId,
        Name = source.Name,
        ProductType = source.ProductType,
        Currency = source.Currency,
        ProductStatus = source.ProductStatus,
        // The SDK serializer throws on a null nested object (TargetException), so these are always created.
        Bank = new FinancialBank { BankName = source.Bank?.BankName, LogoUrl = source.Bank?.LogoUrl },
        DepositRequirement = new FinancialDepositRequirement
        {
            Min = source.DepositRequirement?.Min ?? 0,
            Max = source.DepositRequirement?.Max ?? 0,
        },
        PeriodFeature = new FinancialPeriodFeature
        {
            NoticePeriod = source.PeriodFeature?.NoticePeriod ?? 0,
            TermPeriod = source.PeriodFeature?.TermPeriod ?? 0,
        },
        ProductAvailability = new FinancialAvailability
        {
            AvailableFrom = OrMin(source.ProductAvailability?.AvailableFrom),
            AvailableUntil = OrMin(source.ProductAvailability?.AvailableUntil),
        },
        RateDetails = source.RateDetails
            .Select(rate => new FinancialRate
            {
                AerRate = rate.AerRate ?? 0,
                GrossRate = rate.GrossRate ?? 0,
                StartDate = OrMin(rate.StartDate),
                EndDate = OrMin(rate.EndDate),
            })
            .ToList(),
    };

    private static DateTime OrMin(DateTime? value) => value ?? DateTime.SpecifyKind(DateTime.MinValue, DateTimeKind.Utc);
}

internal sealed class FinancialBank
{
    public string? BankName { get; set; }
    public string? LogoUrl { get; set; }
}

internal sealed class FinancialDepositRequirement
{
    public double Min { get; set; }
    public double Max { get; set; }
}

internal sealed class FinancialPeriodFeature
{
    public int NoticePeriod { get; set; }
    public int TermPeriod { get; set; }
}

internal sealed class FinancialAvailability
{
    public DateTime AvailableFrom { get; set; }
    public DateTime AvailableUntil { get; set; }
}

internal sealed class FinancialRate
{
    public double AerRate { get; set; }
    public double GrossRate { get; set; }
    public DateTime StartDate { get; set; }
    public DateTime EndDate { get; set; }
}
