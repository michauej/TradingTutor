namespace TradingTutor.Coaching.Llm.Models;

internal sealed class ChatCompletionRequest
{
    public string Model { get; set; } = string.Empty;
    public List<ChatMessage> Messages { get; set; } = [];
    public double Temperature { get; set; }
    public ChatResponseFormat? ResponseFormat { get; set; }
}
