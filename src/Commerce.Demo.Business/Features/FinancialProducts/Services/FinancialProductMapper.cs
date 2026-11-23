using System.Globalization;
using Commerce.Demo.Business.Features.FinancialProducts.Interfaces;
using Commerce.Demo.Business.Features.FinancialProducts.Models;
using Commerce.Demo.Integrations.Clients.FinancialProducts.Models;
using Microsoft.Extensions.Logging;

namespace Commerce.Demo.Business.Features.FinancialProducts.Services;

public sealed class FinancialProductMapper(ILogger<FinancialProductMapper> logger) : IFinancialProductMapper
{
    private const int MaxNameLength = 200;
    private const int MaxCodeLength = 50;
    private const int MaxUrlLength = 2048;
    private const int MaxRatesPerProduct = 100;

    private static readonly string[] DateFormats = ["yyyy-MM-dd", "yyyy-MM-ddTHH:mm:ssK", "yyyy-MM-ddTHH:mm:ss.FFFFFFFK", "yyyy-MM-ddTHH:mm:ss"];

    public FinancialProductMappingResult Map(IReadOnlyList<FinancialProductDto> items)
    {
        ArgumentNullException.ThrowIfNull(items);

        var products = new List<FinancialProduct>(items.Count);
        var seenIds = new HashSet<string>(StringComparer.Ordinal);
        var skipped = 0;
        var dropped = 0;

        for (var index = 0; index < items.Count; index++)
        {
            var item = items[index];

            if (!Guid.TryParse(item.ProductId, out var id))
            {
                skipped++;
                logger.LogWarning("Skipping financial product at index {Index}: missing or invalid productId", index);
                continue;
            }

            var productId = id.ToString("D");
            var name = Text(item.Name, MaxNameLength);
            if (name is null)
            {
                skipped++;
                logger.LogWarning("Skipping financial product {ProductId}: missing name", productId);
                continue;
            }

            if (!seenIds.Add(productId))
            {
                skipped++;
                logger.LogWarning("Skipping financial product {ProductId}: duplicate productId in feed", productId);
                continue;
            }

            var field = new FieldTracker();
            products.Add(new FinancialProduct
            {
                ProductId = productId,
                Name = name,
                ProductType = Code(item.ProductType),
                Currency = Currency(item.Currency, field),
                ProductStatus = Code(item.ProductStatus),
                Bank = item.Bank is null ? null : new FinancialBank
                {
                    BankName = Text(item.Bank.BankName, MaxNameLength),
                    LogoUrl = Url(item.Bank.LogoUrl, field),
                },
                DepositRequirement = item.DepositRequirement is null ? null : new FinancialDepositRequirement
                {
                    Min = Amount(item.DepositRequirement.Min, field),
                    Max = Amount(item.DepositRequirement.Max, field),
                },
                PeriodFeature = item.PeriodFeature is null ? null : new FinancialPeriodFeature
                {
                    NoticePeriod = Period(item.PeriodFeature.NoticePeriod, field),
                    TermPeriod = Period(item.PeriodFeature.TermPeriod, field),
                },
                ProductAvailability = item.ProductAvailability is null ? null : new FinancialAvailability
                {
                    AvailableFrom = Date(item.ProductAvailability.AvailableFrom, field),
                    AvailableUntil = Date(item.ProductAvailability.AvailableUntil, field),
                },
                RateDetails = (item.RateDetails ?? [])
                    .Where(rate => rate is not null)
                    .Take(MaxRatesPerProduct)
                    .Select(rate => new FinancialRate
                    {
                        AerRate = Rate(rate.AerRate, field),
                        GrossRate = Rate(rate.GrossRate, field),
                        StartDate = Date(rate.StartDate, field),
                        EndDate = Date(rate.EndDate, field),
                    })
                    .ToList(),
            });

            if (field.Dropped > 0)
            {
                dropped += field.Dropped;
                logger.LogWarning("Financial product {ProductId}: {DroppedCount} invalid field value(s) set to null ({Fields})",
                    productId, field.Dropped, string.Join(", ", field.Names));
            }
        }

        return new FinancialProductMappingResult(products, skipped, dropped);
    }

    private static string? Text(string? value, int maxLength)
    {
        var trimmed = value?.Trim();
        if (string.IsNullOrEmpty(trimmed))
            return null;

        return trimmed.Length <= maxLength ? trimmed : trimmed[..maxLength];
    }

    private static string? Code(string? value) => Text(value, MaxCodeLength)?.ToUpperInvariant();

    private static string? Currency(string? value, FieldTracker field)
    {
        var code = Code(value);
        if (code is null || (code.Length == 3 && code.All(char.IsAsciiLetterUpper)))
            return code;

        return field.DropText("currency");
    }

    private static string? Url(string? value, FieldTracker field)
    {
        var trimmed = value?.Trim();
        if (string.IsNullOrEmpty(trimmed))
            return null;

        // Only absolute http(s) URLs reach Graph: consumers render these as img/href attributes.
        return trimmed.Length <= MaxUrlLength
               && Uri.TryCreate(trimmed, UriKind.Absolute, out var uri)
               && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp)
            ? uri.AbsoluteUri
            : field.DropText("bank.logoUrl");
    }

    private static double? Amount(decimal? value, FieldTracker field) =>
        value is null ? null : value >= 0 ? (double)value.Value : field.DropValue<double>("depositRequirement");

    private static double? Rate(decimal? value, FieldTracker field) =>
        value is null ? null : value is >= -1 and <= 1 ? (double)value.Value : field.DropValue<double>("rateDetails.rate");

    private static int? Period(int? value, FieldTracker field) =>
        value is null ? null : value >= 0 ? value : field.DropValue<int>("periodFeature");

    private static DateTime? Date(string? value, FieldTracker field)
    {
        if (string.IsNullOrWhiteSpace(value))
            return null;

        return DateTime.TryParseExact(value.Trim(), DateFormats, CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var date)
            ? DateTime.SpecifyKind(date, DateTimeKind.Utc)
            : field.DropValue<DateTime>("date");
    }

    private sealed class FieldTracker
    {
        public int Dropped { get; private set; }
        public SortedSet<string> Names { get; } = new(StringComparer.Ordinal);

        public T? DropValue<T>(string name) where T : struct
        {
            Record(name);
            return null;
        }

        public string? DropText(string name)
        {
            Record(name);
            return null;
        }

        private void Record(string name)
        {
            Dropped++;
            Names.Add(name);
        }
    }
}
