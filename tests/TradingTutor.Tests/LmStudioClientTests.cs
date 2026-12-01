using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using TradingTutor.Coaching;
using TradingTutor.Coaching.Llm;
using Xunit;

namespace TradingTutor.Tests;

public class LmStudioClientTests
{
    [Fact]
    public async Task CompleteChatAsync_MapsAssistantContent_AndPostsExpectedPath()
    {
        const string payload = """
            {
              "choices": [
                {
                  "message": {
                    "role": "assistant",
                    "content": "{\"verdict\":\"Good\",\"analysis\":\"Details here\"}"
                  }
                }
              ]
            }
            """;

        var handler = new StubHttpMessageHandler((request, _) =>
        {
            Assert.Equal(HttpMethod.Post, request.Method);
            Assert.EndsWith("/chat/completions", request.RequestUri!.AbsolutePath, StringComparison.Ordinal);

            var bodyText = request.Content!.ReadAsStringAsync().GetAwaiter().GetResult();
            using var body = JsonDocument.Parse(bodyText);
            Assert.Equal("test-model", body.RootElement.GetProperty("model").GetString());
            Assert.Equal("json_schema", body.RootElement.GetProperty("response_format").GetProperty("type").GetString());
            Assert.Equal(
                "coach_analysis",
                body.RootElement.GetProperty("response_format").GetProperty("json_schema").GetProperty("name").GetString());
            Assert.True(
                body.RootElement.GetProperty("response_format").GetProperty("json_schema").GetProperty("strict").GetBoolean());
            Assert.Equal(
                "object",
                body.RootElement.GetProperty("response_format").GetProperty("json_schema").GetProperty("schema").GetProperty("type").GetString());
            var schema = body.RootElement.GetProperty("response_format").GetProperty("json_schema").GetProperty("schema");
            Assert.False(schema.GetProperty("additionalProperties").GetBoolean());
            Assert.False(schema.TryGetProperty("additional_properties", out JsonElement _));
            Assert.Equal("system", body.RootElement.GetProperty("messages")[0].GetProperty("role").GetString());
            Assert.Equal("sys", body.RootElement.GetProperty("messages")[0].GetProperty("content").GetString());
            Assert.Equal("user", body.RootElement.GetProperty("messages")[1].GetProperty("role").GetString());
            Assert.Equal("user", body.RootElement.GetProperty("messages")[1].GetProperty("content").GetString());

            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(payload, Encoding.UTF8, "application/json")
            };
        });

        using var http = new HttpClient(handler)
        {
            BaseAddress = new Uri("http://127.0.0.1:1234/v1/")
        };
        var client = new LmStudioClient(
            http,
            Options.Create(new CoachOptions { Model = "test-model" }),
            NullLogger<LmStudioClient>.Instance);

        var text = await client.CompleteChatAsync("sys", "user");
        Assert.Contains("\"verdict\":\"Good\"", text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task CompleteChatAsync_NonOkStatus_ThrowsLmStudioException()
    {
        var handler = new StubHttpMessageHandler((_, _) =>
            new HttpResponseMessage(HttpStatusCode.BadGateway)
            {
                Content = new StringContent("nope", Encoding.UTF8, "text/plain")
            });

        using var http = new HttpClient(handler)
        {
            BaseAddress = new Uri("http://127.0.0.1:1234/v1/")
        };
        var client = new LmStudioClient(
            http,
            Options.Create(new CoachOptions { Model = "test-model" }),
            NullLogger<LmStudioClient>.Instance);

        await Assert.ThrowsAsync<LmStudioException>(
            () => client.CompleteChatAsync("sys", "user"));
    }

    [Fact]
    public async Task CompleteChatAsync_HttpClientTimeout_ThrowsLmStudioException()
    {
        var handler = new DelayHttpMessageHandler(TimeSpan.FromSeconds(2));
        using var http = new HttpClient(handler)
        {
            BaseAddress = new Uri("http://127.0.0.1:1234/v1/"),
            Timeout = TimeSpan.FromMilliseconds(100)
        };
        var client = new LmStudioClient(
            http,
            Options.Create(new CoachOptions { Model = "test-model" }),
            NullLogger<LmStudioClient>.Instance);

        var ex = await Assert.ThrowsAsync<LmStudioException>(
            () => client.CompleteChatAsync("sys", "user"));
        Assert.Contains("timed out", ex.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void CoachResponseParser_ParsesStrictJson()
    {
        var (v, a) = CoachResponseParser.Parse("""{"verdict":"A","analysis":"B"}""");
        Assert.Equal("A", v);
        Assert.Equal("B", a);
    }

    [Theory]
    [InlineData("")]
    [InlineData("not-json")]
    [InlineData("""{"verdict":"A"}""")]
    [InlineData("""{"analysis":"B"}""")]
    [InlineData("""{"verdict":"","analysis":"B"}""")]
    [InlineData("""{"verdict":"A","analysis":""}""")]
    public void CoachResponseParser_InvalidContract_Throws(string input)
    {
        Assert.Throws<CoachResponseParseException>(() => CoachResponseParser.Parse(input));
    }

    private sealed class StubHttpMessageHandler : HttpMessageHandler
    {
        private readonly Func<HttpRequestMessage, CancellationToken, HttpResponseMessage> _responder;

        public StubHttpMessageHandler(
            Func<HttpRequestMessage, CancellationToken, HttpResponseMessage> responder)
        {
            _responder = responder;
        }

        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken) =>
            Task.FromResult(_responder(request, cancellationToken));
    }

    private sealed class DelayHttpMessageHandler : HttpMessageHandler
    {
        private readonly TimeSpan _delay;

        public DelayHttpMessageHandler(TimeSpan delay)
        {
            _delay = delay;
        }

        protected override async Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken)
        {
            await Task.Delay(_delay, cancellationToken);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{}", Encoding.UTF8, "application/json")
            };
        }
    }
}
