using System.Text.Json;

namespace TradingTutor.Coaching.Llm;

/// <summary>
/// Parses strict coach JSON output with required verdict/analysis fields.
/// </summary>
public static class CoachResponseParser
{
    public static (string Verdict, string Analysis) Parse(string assistantText)
    {
        ArgumentNullException.ThrowIfNull(assistantText);
        var text = assistantText.Trim();
        if (text.Length == 0)
        {
            throw new CoachResponseParseException("Coach response is empty.");
        }

        try
        {
            using var doc = JsonDocument.Parse(text);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                throw new CoachResponseParseException("Coach response must be a JSON object.");
            }

            if (!doc.RootElement.TryGetProperty("verdict", out var verdictElement) ||
                verdictElement.ValueKind != JsonValueKind.String)
            {
                throw new CoachResponseParseException("Coach response is missing required string field 'verdict'.");
            }

            if (!doc.RootElement.TryGetProperty("analysis", out var analysisElement) ||
                analysisElement.ValueKind != JsonValueKind.String)
            {
                throw new CoachResponseParseException("Coach response is missing required string field 'analysis'.");
            }

            var verdict = verdictElement.GetString()?.Trim();
            var analysis = analysisElement.GetString()?.Trim();

            if (string.IsNullOrWhiteSpace(verdict))
            {
                throw new CoachResponseParseException("Coach response field 'verdict' must not be empty.");
            }

            if (string.IsNullOrWhiteSpace(analysis))
            {
                throw new CoachResponseParseException("Coach response field 'analysis' must not be empty.");
            }

            return (verdict, analysis);
        }
        catch (JsonException ex)
        {
            throw new CoachResponseParseException("Coach response is not valid JSON.", ex);
        }
    }
}

public sealed class CoachResponseParseException : Exception
{
    public CoachResponseParseException(string message, Exception? innerException = null)
        : base(message, innerException)
    {
    }
}
