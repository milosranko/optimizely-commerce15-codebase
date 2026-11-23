using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging;

namespace Commerce.Demo.Integrations.Clients.Graph;

internal sealed class GraphContentSourceClient(HttpClient client, ILogger<GraphContentSourceClient> logger) : IGraphContentSourceClient
{
    private const int MaxLoggedBodyLength = 500;

    public Task PutTypesAsync(string sourceId, string typesJson, CancellationToken cancellationToken) =>
        SendAsync(HttpMethod.Put, $"api/content/v3/types?id={Escape(sourceId)}",
            new StringContent(typesJson, Encoding.UTF8, "application/json"), jobId: null, cancellationToken);

    public async Task<bool> SourceExistsAsync(string sourceId, CancellationToken cancellationToken) =>
        await SendAsync(HttpMethod.Get, $"api/content/v3/types?id={Escape(sourceId)}", null, jobId: null, cancellationToken, notFoundIsNull: true) is not null;

    public async Task<string?> PostDataAsync(string sourceId, ReadOnlyMemory<byte> ndjson, string jobId, CancellationToken cancellationToken) =>
        ReadJournalId(await SendAsync(HttpMethod.Post, $"api/content/v2/data?id={Escape(sourceId)}", Ndjson(ndjson, "text/plain"), jobId, cancellationToken));

    public Task DeleteDataAsync(string sourceId, string language, CancellationToken cancellationToken) =>
        SendAsync(HttpMethod.Delete, $"api/content/v2/data?id={Escape(sourceId)}&languages={Escape(language)}", null, jobId: null, cancellationToken);

    public async Task<string?> PostStreamAsync(string sourceId, ReadOnlyMemory<byte> ndjson, string jobId, CancellationToken cancellationToken) =>
        ReadJournalId(await SendAsync(HttpMethod.Post, $"_stream?id={Escape(sourceId)}", Ndjson(ndjson, "application/x-ndjson"), jobId, cancellationToken));

    public async Task<int> GetStreamJournalFailuresAsync(string journalId, CancellationToken cancellationToken)
    {
        var body = await SendAsync(HttpMethod.Get, $"journal/stream/{Escape(journalId)}", null, jobId: null, cancellationToken);
        using var journal = JsonDocument.Parse(body);
        if (!journal.RootElement.TryGetProperty("items", out var items) || items.ValueKind != JsonValueKind.Array)
            return 0;

        var failed = 0;
        foreach (var item in items.EnumerateArray())
        {
            foreach (var operation in item.EnumerateObject())
            {
                if (operation.Value.TryGetProperty("Status", out var status) && status.TryGetInt32(out var code) && code >= 300)
                    failed++;
            }
        }

        return failed;
    }

    public Task ResetSourceAsync(string sourceId, CancellationToken cancellationToken) =>
        SendAsync(HttpMethod.Delete, $"api/content/v3/sources?id={Escape(sourceId)}&mode=reset", null, jobId: null, cancellationToken);

    private async Task<string> SendAsync(HttpMethod method, string path, HttpContent? content, string? jobId, CancellationToken cancellationToken) =>
        (await SendAsync(method, path, content, jobId, cancellationToken, notFoundIsNull: false))!;

    private async Task<string?> SendAsync(HttpMethod method, string path, HttpContent? content, string? jobId, CancellationToken cancellationToken, bool notFoundIsNull)
    {
        using var request = new HttpRequestMessage(method, path) { Content = content };
        if (jobId is not null)
            request.Headers.TryAddWithoutValidation("og-job-id", jobId);

        HttpResponseMessage response;
        try
        {
            response = await client.SendAsync(request, cancellationToken);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            // Transport failures and resilience-pipeline rejections (Polly types not referenced: Polly 7 and 8 both load).
            logger.LogError(ex, "Graph {Method} {Path} failed before a response", method, StripQuery(path));
            throw new GraphContentSourceException("Optimizely Graph could not be reached or timed out.", null, null, ex);
        }

        using (response)
        {
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            if (response.IsSuccessStatusCode)
                return body;

            if (notFoundIsNull && response.StatusCode == System.Net.HttpStatusCode.NotFound)
                return null;

            var status = (int)response.StatusCode;
            var correlationId = ReadCorrelationId(body);
            logger.LogError("Graph {Method} {Path} returned HTTP {StatusCode} (correlationId {CorrelationId}): {Body}",
                method, StripQuery(path), status, correlationId, Truncate(body));
            throw new GraphContentSourceException($"Optimizely Graph returned HTTP {status}.", status, correlationId);
        }
    }

    private static HttpContent Ndjson(ReadOnlyMemory<byte> body, string mediaType)
    {
        var content = new ReadOnlyMemoryContent(body);
        content.Headers.ContentType = new MediaTypeHeaderValue(mediaType) { CharSet = "utf-8" };
        return content;
    }

    private static string? ReadJournalId(string body) => TryRead(body, root =>
        root.TryGetProperty("journalId", out var id) && id.ValueKind == JsonValueKind.String ? id.GetString() : null);

    private static string? ReadCorrelationId(string body) => TryRead(body, root =>
        root.TryGetProperty("details", out var details) && details.ValueKind == JsonValueKind.Object
        && details.TryGetProperty("correlationId", out var id) ? id.ToString()
        : root.TryGetProperty("correlationId", out var direct) ? direct.ToString() : null);

    private static string? TryRead(string body, Func<JsonElement, string?> read)
    {
        try
        {
            using var document = JsonDocument.Parse(body);
            return document.RootElement.ValueKind == JsonValueKind.Object ? read(document.RootElement) : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static string Escape(string value) => Uri.EscapeDataString(value);

    private static string StripQuery(string path) => path.Split('?')[0];

    private static string Truncate(string body) => body.Length <= MaxLoggedBodyLength ? body : body[..MaxLoggedBodyLength] + "…";
}
