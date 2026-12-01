using Microsoft.AspNetCore.Mvc;
using TradingTutor.Coaching;
using TradingTutor.Core.Models;
using TradingTutor.Core.Observability;
using TradingTutor.Trading.Interfaces;
using TradingTutor.Trading.Services;

namespace TradingTutor.API.Controllers;

[ApiController]
[Route("api/coach")]
public class CoachController : ControllerBase
{
    private readonly CoachAnalyzeService _analyzeService;
    private readonly ISessionRepository _sessions;
    private readonly SessionCommandLock _commandLock;

    public CoachController(
        CoachAnalyzeService analyzeService,
        ISessionRepository sessions,
        SessionCommandLock commandLock)
    {
        _analyzeService = analyzeService;
        _sessions = sessions;
        _commandLock = commandLock;
    }

    [HttpPost("analyze")]
    public async Task<IActionResult> Analyze(
        [FromBody] CoachAnalyzeRequest? request,
        CancellationToken cancellationToken = default)
    {
        if (request is null || string.IsNullOrWhiteSpace(request.SessionId))
        {
            return Problem(
                detail: "Request body must include a sessionId.",
                statusCode: StatusCodes.Status400BadRequest,
                title: "Invalid request");
        }

        using var activity = TradingTutorActivitySources.Source.StartActivity("coach.analyze");
        activity?.SetTag("session.id", request.SessionId);

        var session = await _sessions.GetSessionAsync(request.SessionId, cancellationToken);
        if (session is null)
        {
            throw new KeyNotFoundException($"Session '{request.SessionId}' was not found.");
        }

        var result = await _analyzeService.AnalyzeTradesAsync(
            session.ClosedTrades,
            cancellationToken);

        var gate = _commandLock.GetGate(request.SessionId);
        await gate.WaitAsync(cancellationToken);
        try
        {
            var latest = await _sessions.GetSessionAsync(request.SessionId, cancellationToken)
                ?? throw new KeyNotFoundException($"Session '{request.SessionId}' was not found.");

            latest.CoachVerdict = result.Verdict;
            latest.CoachAnalysis = result.Analysis;
            latest.CoachFindings = result.Findings.ToList();
            latest.CoachAnalyzedAt = DateTime.UtcNow;
            latest.UpdatedAt = DateTime.UtcNow;
            await _sessions.UpsertSessionAsync(latest, cancellationToken);
        }
        finally
        {
            gate.Release();
        }

        return Ok(result);
    }
}
