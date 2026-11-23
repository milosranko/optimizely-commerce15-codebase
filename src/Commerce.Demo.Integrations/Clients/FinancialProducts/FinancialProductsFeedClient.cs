using System.Diagnostics;
using System.Text.Json;
using Commerce.Demo.Integrations.Clients.FinancialProducts.Models;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Commerce.Demo.Integrations.Clients.FinancialProducts;

internal sealed class FinancialProductsFeedClient(
    HttpClient client,
    IOptions<FinancialProductsFeedOptions> options,
    ILogger<FinancialProductsFeedClient> logger) : IFinancialProductsFeedClient
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    // "content" + "totalSize" is the live feed's envelope; the others cover common list envelopes.
    private static readonly string[] WrapperProperties = ["content", "items", "products", "data"];

    public async Task<FinancialProductsFeedResult> GetProductsAsync(CancellationToken cancellationToken = default)
    {
        var path = options.Value.Path;
        var stopwatch = Stopwatch.StartNew();
        logger.LogInformation("Fetching financial products feed from {FeedHost}/{FeedPath}", client.BaseAddress?.Host, path);

        string body;
        try
        {
            using var response = await client.GetAsync(path, cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                logger.LogError("Financial products feed returned HTTP {StatusCode} after {ElapsedMs} ms",
                    (int)response.StatusCode, stopwatch.ElapsedMilliseconds);
                throw new FinancialProductsFeedException(
                    $"The products feed returned HTTP {(int)response.StatusCode}. Check the feed URL and API key.");
            }

            body = await response.Content.ReadAsStringAsync(cancellationToken);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex) when (ex is not FinancialProductsFeedException)
        {
            // Transport failures: HttpRequestException (incl. body over MaxResponseBytes), timeouts and
            // rejections from the resilience pipeline (Polly types are not referenced: Polly 7 and 8 both load here).
            logger.LogError(ex, "Financial products feed request failed after {ElapsedMs} ms", stopwatch.ElapsedMilliseconds);
            throw new FinancialProductsFeedException("The products feed could not be reached or timed out. Try again later.", ex);
        }

        var result = Parse(body);
        logger.LogInformation(
            "Fetched financial products feed: {ProductCount} items, {UnreadableCount} unreadable, {ElapsedMs} ms",
            result.Products.Count, result.UnreadableItems, stopwatch.ElapsedMilliseconds);
        return result;
    }

    private FinancialProductsFeedResult Parse(string body)
    {
        JsonDocument document;
        try
        {
            document = JsonDocument.Parse(body);
        }
        catch (JsonException ex)
        {
            logger.LogError(ex, "Financial products feed returned invalid JSON ({Length} chars)", body.Length);
            throw new FinancialProductsFeedException("The products feed returned invalid JSON.", ex);
        }

        using (document)
        {
            var items = FindItemsArray(document.RootElement)
                ?? throw new FinancialProductsFeedException(
                    "The products feed returned an unexpected format (expected a JSON array of products).");

            // The import fully replaces the Graph source, so a partial list would delete live products.
            if (ReadTotalSize(document.RootElement) is { } totalSize && totalSize > items.GetArrayLength())
            {
                logger.LogError("Financial products feed returned {ItemCount} of {TotalSize} items; refusing a partial import",
                    items.GetArrayLength(), totalSize);
                throw new FinancialProductsFeedException(
                    $"The products feed returned only {items.GetArrayLength()} of {totalSize} products. The import was not run; try again later.");
            }

            var products = new List<FinancialProductDto>(items.GetArrayLength());
            var unreadable = 0;
            var index = 0;
            foreach (var item in items.EnumerateArray())
            {
                try
                {
                    if (item.ValueKind == JsonValueKind.Object && item.Deserialize<FinancialProductDto>(JsonOptions) is { } dto)
                        products.Add(dto);
                    else
                        unreadable++;
                }
                catch (JsonException ex)
                {
                    unreadable++;
                    logger.LogWarning("Skipping unreadable feed item at index {Index} (productId {ProductId}): {Reason}",
                        index, ReadProductId(item), ex.Message);
                }

                index++;
            }

            return new FinancialProductsFeedResult(products, unreadable);
        }
    }

    private static JsonElement? FindItemsArray(JsonElement root)
    {
        if (root.ValueKind == JsonValueKind.Array)
            return root;

        if (root.ValueKind != JsonValueKind.Object)
            return null;

        foreach (var property in root.EnumerateObject())
        {
            if (property.Value.ValueKind == JsonValueKind.Array
                && WrapperProperties.Contains(property.Name, StringComparer.OrdinalIgnoreCase))
            {
                return property.Value;
            }
        }

        return null;
    }

    private static int? ReadTotalSize(JsonElement root) =>
        root.ValueKind == JsonValueKind.Object
        && root.TryGetProperty("totalSize", out var total)
        && total.ValueKind == JsonValueKind.Number
        && total.TryGetInt32(out var value)
            ? value
            : null;

    private static string? ReadProductId(JsonElement item) =>
        item.ValueKind == JsonValueKind.Object
        && item.TryGetProperty("productId", out var id)
        && id.ValueKind == JsonValueKind.String
            ? id.GetString()
            : null;
}
