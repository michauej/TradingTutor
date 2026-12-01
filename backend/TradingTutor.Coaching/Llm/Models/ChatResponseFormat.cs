namespace TradingTutor.Coaching.Llm.Models;

internal sealed class ChatResponseFormat
{
    public string Type { get; set; } = string.Empty;
    public ChatJsonSchema? JsonSchema { get; set; }
}
