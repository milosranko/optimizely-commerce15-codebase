using System.Buffers;
using System.Globalization;
using System.Text;
using System.Text.Json;
using Commerce.Demo.Business.Features.FinancialProducts.Models;

namespace Commerce.Demo.Business.Features.FinancialProducts.Services;

/// <summary>
/// Graph wire format for the financial products source (ADR-009): the types model and the NDJSON documents.
/// Both are produced from the same field table, so a field can never be indexed without being declared.
/// Documents use typed field names (<c>Name$$String___searchable</c>) because the model sets <c>useTypedFieldNames</c>.
/// </summary>
public static class FinancialProductsGraphSchema
{
    public const string ProductType = nameof(FinancialProduct);
    private const string EveryoneRead = "r:Everyone:Read";

    private sealed record Field(string Name, string Type, bool Searchable = false)
    {
        public string Key => Searchable ? $"{Name}$${Type}___searchable" : $"{Name}$${Type}";
    }

    private static readonly Field ProductId = new(nameof(FinancialProduct.ProductId), "String");
    private static readonly Field Name = new(nameof(FinancialProduct.Name), "String", Searchable: true);
    private static readonly Field Type = new(nameof(FinancialProduct.ProductType), "String");
    private static readonly Field Currency = new(nameof(FinancialProduct.Currency), "String");
    private static readonly Field Status = new(nameof(FinancialProduct.ProductStatus), "String");
    private static readonly Field BankName = new(nameof(FinancialBank.BankName), "String", Searchable: true);
    private static readonly Field LogoUrl = new(nameof(FinancialBank.LogoUrl), "String");
    private static readonly Field Min = new(nameof(FinancialDepositRequirement.Min), "Float");
    private static readonly Field Max = new(nameof(FinancialDepositRequirement.Max), "Float");
    private static readonly Field NoticePeriod = new(nameof(FinancialPeriodFeature.NoticePeriod), "Int");
    private static readonly Field TermPeriod = new(nameof(FinancialPeriodFeature.TermPeriod), "Int");
    private static readonly Field AvailableFrom = new(nameof(FinancialAvailability.AvailableFrom), "DateTime");
    private static readonly Field AvailableUntil = new(nameof(FinancialAvailability.AvailableUntil), "DateTime");
    private static readonly Field AerRate = new(nameof(FinancialRate.AerRate), "Float");
    private static readonly Field GrossRate = new(nameof(FinancialRate.GrossRate), "Float");
    private static readonly Field StartDate = new(nameof(FinancialRate.StartDate), "DateTime");
    private static readonly Field EndDate = new(nameof(FinancialRate.EndDate), "DateTime");

    private static readonly (string Property, string TypeName, bool IsList)[] Nested =
    [
        (nameof(FinancialProduct.Bank), nameof(FinancialBank), false),
        (nameof(FinancialProduct.DepositRequirement), nameof(FinancialDepositRequirement), false),
        (nameof(FinancialProduct.PeriodFeature), nameof(FinancialPeriodFeature), false),
        (nameof(FinancialProduct.ProductAvailability), nameof(FinancialAvailability), false),
        (nameof(FinancialProduct.RateDetails), nameof(FinancialRate), true),
    ];

    private static readonly (string TypeName, Field[] Fields)[] PropertyTypes =
    [
        (nameof(FinancialBank), [BankName, LogoUrl]),
        (nameof(FinancialDepositRequirement), [Min, Max]),
        (nameof(FinancialPeriodFeature), [NoticePeriod, TermPeriod]),
        (nameof(FinancialAvailability), [AvailableFrom, AvailableUntil]),
        (nameof(FinancialRate), [AerRate, GrossRate, StartDate, EndDate]),
    ];

    /// <summary>Body for <c>PUT /api/content/v3/types</c>.</summary>
    public static string BuildTypesJson(string language)
    {
        var buffer = new ArrayBufferWriter<byte>();
        using (var w = new Utf8JsonWriter(buffer))
        {
            w.WriteStartObject();
            w.WriteBoolean("useTypedFieldNames", true);
            w.WriteStartArray("languages");
            w.WriteStringValue(language);
            w.WriteEndArray();
            w.WriteStartObject("links");
            w.WriteEndObject();

            w.WriteStartObject("contentTypes");
            w.WriteStartObject(ProductType);
            w.WriteStartArray("contentType");
            w.WriteEndArray();
            w.WriteStartObject("properties");
            foreach (var field in new[] { ProductId, Name, Type, Currency, Status })
                WriteFieldDefinition(w, field);
            foreach (var (property, typeName, isList) in Nested)
            {
                w.WriteStartObject(property);
                w.WriteString("type", isList ? $"[{typeName}]" : typeName);
                w.WriteEndObject();
            }
            w.WriteEndObject();
            w.WriteEndObject();
            w.WriteEndObject();

            w.WriteStartObject("propertyTypes");
            foreach (var (typeName, fields) in PropertyTypes)
            {
                w.WriteStartObject(typeName);
                w.WriteStartObject("properties");
                foreach (var field in fields)
                    WriteFieldDefinition(w, field);
                w.WriteEndObject();
                w.WriteEndObject();
            }
            w.WriteEndObject();
            w.WriteEndObject();
        }

        return Encoding.UTF8.GetString(buffer.WrittenSpan);
    }

    /// <summary>NDJSON body: one <c>index</c> action line and one document line per product.</summary>
    public static byte[] BuildNdjson(IReadOnlyList<FinancialProduct> products, string language)
    {
        var buffer = new ArrayBufferWriter<byte>(products.Count * 1024);
        var options = new JsonWriterOptions { Indented = false };
        foreach (var product in products)
        {
            using (var action = new Utf8JsonWriter(buffer, options))
            {
                action.WriteStartObject();
                action.WriteStartObject("index");
                action.WriteString("_id", product.ProductId);
                action.WriteString("language_routing", language);
                action.WriteEndObject();
                action.WriteEndObject();
            }
            buffer.Write("\n"u8);

            using (var document = new Utf8JsonWriter(buffer, options))
                WriteDocument(document, product, language);
            buffer.Write("\n"u8);
        }

        return buffer.WrittenSpan.ToArray();
    }

    private static void WriteDocument(Utf8JsonWriter w, FinancialProduct p, string language)
    {
        w.WriteStartObject();
        w.WriteString("__typename", ProductType);
        // Array form: as a string the emulator stores the document but hides it from SingleKey queries.
        w.WriteStartArray("_rbac");
        w.WriteStringValue(EveryoneRead);
        w.WriteEndArray();
        w.WriteStartObject("_metadata");
        w.WriteString("key", Guid.Parse(p.ProductId).ToString("N"));
        w.WriteString("locale", language);
        w.WriteString("status", "Published");
        w.WriteStartArray("types");
        w.WriteStringValue(ProductType);
        w.WriteEndArray();
        w.WriteEndObject();
        // System fields in the shape the Graph Source SDK sends to the cloud service.
        w.WriteString("Status$$String", "Published");
        w.WriteStartArray("ContentType$$String");
        w.WriteStringValue(ProductType);
        w.WriteEndArray();
        w.WriteStartObject("Language");
        w.WriteString("Name$$String", language);
        w.WriteEndObject();

        WriteString(w, ProductId, p.ProductId);
        WriteString(w, Name, p.Name);
        WriteString(w, Type, p.ProductType);
        WriteString(w, Currency, p.Currency);
        WriteString(w, Status, p.ProductStatus);

        WriteObject(w, nameof(FinancialProduct.Bank), p.Bank, (o, bank) =>
        {
            WriteString(o, BankName, bank.BankName);
            WriteString(o, LogoUrl, bank.LogoUrl);
        });
        WriteObject(w, nameof(FinancialProduct.DepositRequirement), p.DepositRequirement, (o, deposit) =>
        {
            WriteNumber(o, Min, deposit.Min);
            WriteNumber(o, Max, deposit.Max);
        });
        WriteObject(w, nameof(FinancialProduct.PeriodFeature), p.PeriodFeature, (o, period) =>
        {
            WriteNumber(o, NoticePeriod, period.NoticePeriod);
            WriteNumber(o, TermPeriod, period.TermPeriod);
        });
        WriteObject(w, nameof(FinancialProduct.ProductAvailability), p.ProductAvailability, (o, availability) =>
        {
            WriteDate(o, AvailableFrom, availability.AvailableFrom);
            WriteDate(o, AvailableUntil, availability.AvailableUntil);
        });

        w.WriteStartArray(nameof(FinancialProduct.RateDetails));
        foreach (var rate in p.RateDetails)
        {
            w.WriteStartObject();
            WriteNumber(w, AerRate, rate.AerRate);
            WriteNumber(w, GrossRate, rate.GrossRate);
            WriteDate(w, StartDate, rate.StartDate);
            WriteDate(w, EndDate, rate.EndDate);
            w.WriteEndObject();
        }
        w.WriteEndArray();

        w.WriteEndObject();
    }

    private static void WriteFieldDefinition(Utf8JsonWriter w, Field field)
    {
        w.WriteStartObject(field.Name);
        w.WriteString("type", field.Type);
        w.WriteBoolean("searchable", field.Searchable);
        w.WriteBoolean("skip", false);
        w.WriteEndObject();
    }

    private static void WriteObject<T>(Utf8JsonWriter w, string property, T? value, Action<Utf8JsonWriter, T> write) where T : class
    {
        if (value is null)
        {
            w.WriteNull(property);
            return;
        }

        w.WriteStartObject(property);
        write(w, value);
        w.WriteEndObject();
    }

    private static void WriteString(Utf8JsonWriter w, Field field, string? value)
    {
        if (value is null) w.WriteNull(field.Key);
        else w.WriteString(field.Key, value);
    }

    private static void WriteNumber(Utf8JsonWriter w, Field field, double? value)
    {
        if (value is null) w.WriteNull(field.Key);
        else w.WriteNumber(field.Key, value.Value);
    }

    private static void WriteNumber(Utf8JsonWriter w, Field field, int? value)
    {
        if (value is null) w.WriteNull(field.Key);
        else w.WriteNumber(field.Key, value.Value);
    }

    private static void WriteDate(Utf8JsonWriter w, Field field, DateTime? value)
    {
        if (value is null) w.WriteNull(field.Key);
        else w.WriteString(field.Key, value.Value.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.FFFFFFF'Z'", CultureInfo.InvariantCulture));
    }
}
