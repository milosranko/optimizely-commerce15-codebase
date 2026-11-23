using Commerce.Demo.Business.Features.FinancialProducts.Services;
using Commerce.Demo.Integrations.Clients.FinancialProducts.Models;
using Microsoft.Extensions.Logging.Abstractions;

namespace Commerce.Demo.Tests.FinancialProducts;

[TestClass]
public sealed class FinancialProductMapperTests
{
    private const string Id = "2156ef09-3916-40fd-a43f-1abd16d426b8";
    private readonly FinancialProductMapper _mapper = new(NullLogger<FinancialProductMapper>.Instance);

    private static FinancialProductDto Valid(string id = Id) => new()
    {
        ProductId = id,
        Name = "  1 Year Fixed Term Deposit ",
        ProductType = "term",
        Currency = "gbp",
        ProductStatus = "ACTIVE",
        Bank = new BankDto { BankName = "Castle Trust Bank", LogoUrl = "https://assets.example.com/logo.png" },
        DepositRequirement = new DepositRequirementDto { Min = 1000, Max = 120000 },
        PeriodFeature = new PeriodFeatureDto { NoticePeriod = null, TermPeriod = 12 },
        ProductAvailability = new ProductAvailabilityDto { AvailableFrom = "2026-11-17", AvailableUntil = null },
        RateDetails = [new RateDetailDto { AerRate = 0.05m, GrossRate = 0.049m, StartDate = "2026-11-17", EndDate = null }],
    };

    [TestMethod]
    public void Map_ValidItem_MapsAllImportedFields()
    {
        var result = _mapper.Map([Valid()]);

        Assert.AreEqual(0, result.Skipped);
        Assert.AreEqual(0, result.FieldsDropped);
        var p = result.Products.Single();
        Assert.AreEqual(Id, p.ProductId);
        Assert.AreEqual("1 Year Fixed Term Deposit", p.Name);
        Assert.AreEqual("TERM", p.ProductType);
        Assert.AreEqual("GBP", p.Currency);
        Assert.AreEqual("ACTIVE", p.ProductStatus);
        Assert.AreEqual("Castle Trust Bank", p.Bank?.BankName);
        Assert.AreEqual("https://assets.example.com/logo.png", p.Bank?.LogoUrl);
        Assert.AreEqual(1000d, p.DepositRequirement?.Min);
        Assert.AreEqual(120000d, p.DepositRequirement?.Max);
        Assert.IsNull(p.PeriodFeature?.NoticePeriod);
        Assert.AreEqual(12, p.PeriodFeature?.TermPeriod);
        Assert.AreEqual(new DateTime(2026, 11, 17, 0, 0, 0, DateTimeKind.Utc), p.ProductAvailability?.AvailableFrom);
        Assert.AreEqual(DateTimeKind.Utc, p.ProductAvailability?.AvailableFrom?.Kind);
        Assert.IsNull(p.ProductAvailability?.AvailableUntil);
        var rate = p.RateDetails.Single();
        Assert.AreEqual(0.05d, rate.AerRate);
        Assert.AreEqual(0.049d, rate.GrossRate);
        Assert.AreEqual(new DateTime(2026, 11, 17, 0, 0, 0, DateTimeKind.Utc), rate.StartDate);
        Assert.IsNull(rate.EndDate);
    }

    [TestMethod]
    [DataRow(null)]
    [DataRow("")]
    [DataRow("not-a-guid")]
    public void Map_InvalidProductId_SkipsItem(string? id)
    {
        var result = _mapper.Map([Valid(id!), Valid()]);

        Assert.AreEqual(1, result.Skipped);
        Assert.HasCount(1, result.Products);
    }

    [TestMethod]
    public void Map_ProductId_IsNormalizedToLowercaseDashedGuid()
    {
        var result = _mapper.Map([Valid("{2156EF09-3916-40FD-A43F-1ABD16D426B8}")]);

        Assert.AreEqual(Id, result.Products.Single().ProductId);
    }

    [TestMethod]
    [DataRow(null)]
    [DataRow("   ")]
    public void Map_MissingName_SkipsItem(string? name)
    {
        var result = _mapper.Map([Valid() with { Name = name }]);

        Assert.AreEqual(1, result.Skipped);
        Assert.IsEmpty(result.Products);
    }

    [TestMethod]
    public void Map_DuplicateProductId_KeepsFirst()
    {
        var result = _mapper.Map([Valid(), Valid(Id.ToUpperInvariant()) with { Name = "Second" }]);

        Assert.AreEqual(1, result.Skipped);
        Assert.AreEqual("1 Year Fixed Term Deposit", result.Products.Single().Name);
    }

    [TestMethod]
    [DataRow("javascript:alert(1)")]
    [DataRow("data:image/png;base64,AAAA")]
    [DataRow("/relative/logo.png")]
    [DataRow("ftp://assets.example.com/logo.png")]
    public void Map_UnsafeLogoUrl_IsDropped(string url)
    {
        var result = _mapper.Map([Valid() with { Bank = new BankDto { BankName = "Bank", LogoUrl = url } }]);

        var product = result.Products.Single();
        Assert.IsNull(product.Bank?.LogoUrl);
        Assert.AreEqual("Bank", product.Bank?.BankName);
        Assert.AreEqual(1, result.FieldsDropped);
    }

    [TestMethod]
    [DataRow("2026-11-17T09:30:00Z", 9)]
    [DataRow("2026-11-17T10:30:00+01:00", 9)]
    [DataRow("2026-11-17T09:30:00", 9)]
    public void Map_DateTimeValues_AreConvertedToUtc(string value, int expectedHour)
    {
        var result = _mapper.Map([Valid() with { ProductAvailability = new ProductAvailabilityDto { AvailableFrom = value } }]);

        var date = result.Products.Single().ProductAvailability?.AvailableFrom;
        Assert.AreEqual(expectedHour, date?.Hour);
        Assert.AreEqual(DateTimeKind.Utc, date?.Kind);
    }

    [TestMethod]
    public void Map_InvalidOptionalValues_BecomeNullAndAreCounted()
    {
        var item = Valid() with
        {
            Currency = "pounds",
            DepositRequirement = new DepositRequirementDto { Min = -5, Max = 100 },
            PeriodFeature = new PeriodFeatureDto { NoticePeriod = -1, TermPeriod = 12 },
            ProductAvailability = new ProductAvailabilityDto { AvailableFrom = "17/11/2026" },
            RateDetails = [new RateDetailDto { AerRate = 5m, GrossRate = 0.05m }],
        };

        var result = _mapper.Map([item]);

        var p = result.Products.Single();
        Assert.AreEqual(5, result.FieldsDropped);
        Assert.IsNull(p.Currency);
        Assert.IsNull(p.DepositRequirement?.Min);
        Assert.AreEqual(100d, p.DepositRequirement?.Max);
        Assert.IsNull(p.PeriodFeature?.NoticePeriod);
        Assert.IsNull(p.ProductAvailability?.AvailableFrom);
        Assert.IsNull(p.RateDetails.Single().AerRate);
        Assert.AreEqual(0.05d, p.RateDetails.Single().GrossRate);
    }

    [TestMethod]
    public void Map_MissingNestedObjects_StayNull()
    {
        var result = _mapper.Map([new FinancialProductDto { ProductId = Id, Name = "Minimal" }]);

        var p = result.Products.Single();
        Assert.IsNull(p.Bank);
        Assert.IsNull(p.DepositRequirement);
        Assert.IsNull(p.PeriodFeature);
        Assert.IsNull(p.ProductAvailability);
        Assert.IsEmpty(p.RateDetails);
    }

    [TestMethod]
    public void Map_LongName_IsTruncated()
    {
        var result = _mapper.Map([Valid() with { Name = new string('x', 500) }]);

        Assert.HasCount(200, result.Products.Single().Name);
    }
}
