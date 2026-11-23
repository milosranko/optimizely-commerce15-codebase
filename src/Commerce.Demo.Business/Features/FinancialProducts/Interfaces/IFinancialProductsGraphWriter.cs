using Commerce.Demo.Business.Features.FinancialProducts.Models;

namespace Commerce.Demo.Business.Features.FinancialProducts.Interfaces;

/// <summary>
/// Writes financial products to their own Graph content source. A full refresh calls, in order:
/// <see cref="PurgeAsync"/>, <see cref="EnsureSchemaAsync"/>, then <see cref="IndexAsync"/> once per batch.
/// Implementations never touch any other source.
/// </summary>
public interface IFinancialProductsGraphWriter
{
    /// <summary>Short name for logs and the job status ("Rest/Cloud", "Sdk").</summary>
    string Name { get; }

    /// <summary>Removes every document of the source. The schema may be removed too; <see cref="EnsureSchemaAsync"/> restores it.</summary>
    Task PurgeAsync(CancellationToken cancellationToken);

    /// <summary>Creates or replaces the source's content types.</summary>
    Task EnsureSchemaAsync(CancellationToken cancellationToken);

    /// <summary>Indexes one batch of documents, keyed by <see cref="FinancialProduct.ProductId"/>.</summary>
    /// <param name="runId">Import run id; sent as the Graph job id where the protocol supports it.</param>
    Task IndexAsync(IReadOnlyList<FinancialProduct> batch, string runId, CancellationToken cancellationToken);
}

/// <summary>Graph write failure with a message that is safe to show in the scheduled job status.</summary>
public sealed class FinancialProductsGraphException(string message, int? statusCode = null, Exception? innerException = null)
    : Exception(message, innerException)
{
    public int? StatusCode { get; } = statusCode;
}
