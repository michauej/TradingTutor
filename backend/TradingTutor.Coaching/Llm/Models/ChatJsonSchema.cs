namespace TradingTutor.Coaching.Llm.Models;

internal sealed class ChatJsonSchema
{
    public string Name { get; set; } = string.Empty;
    public bool Strict { get; set; }
    public object Schema { get; set; } = new();
}
