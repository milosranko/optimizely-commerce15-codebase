namespace Commerce.Demo.Integrations.Clients.Graph;

/// <summary>
/// Transport for a custom Optimizely Graph content source (Basic auth with AppKey/Secret). Knows routes, not
/// documents. Routes differ between the cloud service and the LDA Local Graph emulator (ADR-009): callers pick
/// the right method per protocol.
/// </summary>
public interface IGraphContentSourceClient
{
    /// <summary><c>PUT /api/content/v3/types?id={sourceId}</c>: replaces every content type of the source.</summary>
    Task PutTypesAsync(string sourceId, string typesJson, CancellationToken cancellationToken);

    /// <summary><c>GET /api/content/v3/types?id={sourceId}</c>: false when Graph answers 404 (source not created yet).</summary>
    Task<bool> SourceExistsAsync(string sourceId, CancellationToken cancellationToken);

    /// <summary>Cloud: <c>POST /api/content/v2/data?id={sourceId}</c> with an NDJSON body.</summary>
    Task<string?> PostDataAsync(string sourceId, ReadOnlyMemory<byte> ndjson, string jobId, CancellationToken cancellationToken);

    /// <summary>
    /// Cloud: <c>DELETE /api/content/v2/data?id={sourceId}&amp;languages={language}</c>.
    /// <b>Never call against the local emulator</b>: it ignores <c>id</c> and deletes every document, CMS included.
    /// </summary>
    Task DeleteDataAsync(string sourceId, string language, CancellationToken cancellationToken);

    /// <summary>Emulator: <c>POST /_stream</c> with an NDJSON body. Returns the journal id.</summary>
    Task<string?> PostStreamAsync(string sourceId, ReadOnlyMemory<byte> ndjson, string jobId, CancellationToken cancellationToken);

    /// <summary>Emulator: <c>GET /journal/stream/{journalId}</c>. Returns the number of failed operations.</summary>
    Task<int> GetStreamJournalFailuresAsync(string journalId, CancellationToken cancellationToken);

    /// <summary>
    /// Emulator: <c>DELETE /api/content/v3/sources?id={sourceId}&amp;mode=reset</c>: removes the source's types and
    /// only the documents of those types. Other sources are untouched.
    /// </summary>
    Task ResetSourceAsync(string sourceId, CancellationToken cancellationToken);
}

/// <summary>Graph rejected a request or could not be reached. <see cref="Exception.Message"/> holds no secrets.</summary>
public sealed class GraphContentSourceException(string message, int? statusCode, string? correlationId, Exception? innerException = null)
    : Exception(message, innerException)
{
    public int? StatusCode { get; } = statusCode;
    public string? CorrelationId { get; } = correlationId;
}
