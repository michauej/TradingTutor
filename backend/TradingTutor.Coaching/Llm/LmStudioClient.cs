using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using TradingTutor.Coaching.Llm.Models;

namespace TradingTutor.Coaching.Llm;

/// <summary>
/// OpenAI-compatible chat completions client for local LM Studio.
/// Response contract expected from the model (documented for prompt + parser):
/// assistant message content is a JSON object with required fields:
///   verdict: string
///   analysis: string
/// Parsing is performed by <see cref="CoachResponseParser"/>.
/// </summary>
public sealed class LmStudioClient : ILmStudioClient
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    /// <summary>
    /// JSON Schema must keep camelCase keywords (e.g. additionalProperties).
    /// Built as JsonElement so envelope snake_case serialization does not rewrite it.
    /// </summary>
    private static readonly JsonElement CoachAnalysisSchema = JsonSerializer.SerializeToElement(new
    {
        type = "object",
        additionalProperties = false,
        required = new[] { "verdict", "analysis" },
        properties = new
        {
            verdict = new
            {
                type = "string",
                description = "Concise high-level assessment of the learner's trading."
            },
            analysis = new
            {
                type = "string",
                description = "Actionable coaching details grounded in the provided trades and findings."
            }
        }
    });

    private readonly HttpClient _httpClient;
    private readonly CoachOptions _options;
    private readonly ILogger<LmStudioClient> _logger;

    public LmStudioClient(
        HttpClient httpClient,
        IOptions<CoachOptions> options,
        ILogger<LmStudioClient> logger)
    {
        _httpClient = httpClient;
        _options = options.Value;
        _logger = logger;
    }

    public async Task<string> CompleteChatAsync(
        string systemPrompt,
        string userPrompt,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(systemPrompt);
        ArgumentException.ThrowIfNullOrWhiteSpace(userPrompt);

        var body = new ChatCompletionRequest
        {
            Model = _options.Model,
            Messages =
            [
                new ChatMessage { Role = "system", Content = systemPrompt },
                new ChatMessage { Role = "user", Content = userPrompt }
            ],
            Temperature = 0.3,
            ResponseFormat = new ChatResponseFormat
            {
                Type = "json_schema",
                JsonSchema = new ChatJsonSchema
                {
                    Name = "coach_analysis",
                    Strict = true,
                    Schema = CoachAnalysisSchema
                }
            }
        };

        try
        {
            using var response = await _httpClient.PostAsJsonAsync(
                "chat/completions",
                body,
                JsonOptions,
                cancellationToken);

            if (!response.IsSuccessStatusCode)
            {
                var errorBody = await response.Content.ReadAsStringAsync(cancellationToken);
                _logger.LogWarning(
                    "LM Studio chat completions failed with {StatusCode}: {Body}",
                    (int)response.StatusCode,
                    Truncate(errorBody, 500));
                throw new LmStudioException(
                    $"LM Studio returned {(int)response.StatusCode} {response.ReasonPhrase}.");
            }

            await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
            var parsed = await JsonSerializer.DeserializeAsync<ChatCompletionResponse>(
                stream,
                JsonOptions,
                cancellationToken);

            var content = parsed?.Choices?.FirstOrDefault()?.Message?.Content;
            if (string.IsNullOrWhiteSpace(content))
            {
                throw new LmStudioException("LM Studio returned an empty assistant message.");
            }

            return content;
        }
        catch (LmStudioException)
        {
            throw;
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (OperationCanceledException ex)
        {
            _logger.LogWarning(ex, "LM Studio request timed out for model {Model}", _options.Model);
            throw new LmStudioException("LM Studio request timed out.", ex);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "LM Studio request failed for model {Model}", _options.Model);
            throw new LmStudioException("Failed to reach LM Studio chat completions endpoint.", ex);
        }
    }

    private static string Truncate(string value, int max)
        => value.Length <= max ? value : value[..max];
}
