using Commerce.Demo.Business.Features.FinancialProducts.Models;
using Commerce.Demo.Integrations.Clients.FinancialProducts.Models;

namespace Commerce.Demo.Business.Features.FinancialProducts.Interfaces;

public interface IFinancialProductMapper
{
    /// <summary>
    /// Validates feed items and maps them to Graph documents. Items without a valid productId or a name,
    /// and repeated productIds, are skipped; invalid optional values become null.
    /// </summary>
    FinancialProductMappingResult Map(IReadOnlyList<FinancialProductDto> items);
}
