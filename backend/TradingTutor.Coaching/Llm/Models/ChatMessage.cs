namespace TradingTutor.Coaching.Llm.Models;

internal sealed class ChatMessage
{
    public string Role { get; set; } = string.Empty;
    public string Content { get; set; } = string.Empty;
}
