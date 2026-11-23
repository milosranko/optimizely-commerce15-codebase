using Commerce.Demo.Integrations.Clients.FinancialProducts.Models;

namespace Commerce.Demo.Integrations.Clients.FinancialProducts;

public interface IFinancialProductsFeedClient
{
    /// <summary>Fetches the full product list.</summary>
    /// <exception cref="FinancialProductsFeedException">The feed is unreachable, rejected the request, or returned an unreadable body.</exception>
    Task<FinancialProductsFeedResult> GetProductsAsync(CancellationToken cancellationToken = default);
}

/// <param name="Products">Items that deserialized successfully.</param>
/// <param name="UnreadableItems">Items that could not be deserialized and were skipped.</param>
public sealed record FinancialProductsFeedResult(IReadOnlyList<FinancialProductDto> Products, int UnreadableItems);

/// <summary>Feed failure with a message that is safe to show in the scheduled job status.</summary>
public sealed class FinancialProductsFeedException(string message, Exception? innerException = null)
    : Exception(message, innerException);
