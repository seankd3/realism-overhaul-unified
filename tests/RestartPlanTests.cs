using System;
using System.Collections.Generic;
using static ROUnified.RestartPlan;

class RestartPlanTests
{
    static void Expect(Result result, Status state, string engine = null, string burn = null, string prior = null)
    {
        if (result.State != state || result.EngineId != engine || result.BurnId != burn ||
            result.LastStartBurnId != prior)
            throw new Exception("Unexpected " + result.State + " at " + result.EngineId + "/" + result.BurnId);
    }

    static void Main()
    {
        var engines = new Dictionary<string, Engine> { { "L", Engine.Limited(1) }, { "R", Engine.Limited(1) } };
        var first = Event.Burn("L", "ascent");
        var cut = Event.Shutdown("L");
        var aliases = new Dictionary<string, Engine>(engines, StringComparer.OrdinalIgnoreCase);
        Expect(Check(aliases, new[] { first, cut, Event.Burn("l", "insertion") }),
               Status.Insufficient, "l", "insertion", "ascent");
        var second = Event.Burn("L", "insertion");
        var other = Event.Burn("R", "insertion");
        var coast = new[] { first, cut, second };

        Expect(Check(engines, new[] { first }), Status.Supported);
        Expect(Check(engines, new[] { first, second }), Status.Supported);
        Expect(Check(engines, new[] { first, cut, other }), Status.Supported);
        Expect(Check(engines, coast), Status.Insufficient, "L", "insertion", "ascent");
        Expect(Check(engines, null), Status.NoPlan);
        Expect(Check(engines, new Event[0]), Status.NoPlan);
        Expect(Check(engines, coast), Status.Insufficient, "L", "insertion", "ascent");

        engines["L"] = Engine.Limited(2);
        Expect(Check(engines, coast), Status.Supported);
        engines["L"] = Engine.Limited(0, true);
        Expect(Check(engines, new[] { first, second }), Status.Supported);
        Expect(Check(engines, coast), Status.Insufficient, "L", "insertion");
        engines["L"] = Engine.Limited(0);
        Expect(Check(engines, coast), Status.Insufficient, "L", "ascent");
        engines["L"] = Engine.UnlimitedStarts();
        Expect(Check(engines, coast), Status.Supported);
        engines["L"] = Engine.Unknown(true);
        Expect(Check(engines, coast), Status.Unknown, "L", "insertion");
        engines.Remove("L");
        Expect(Check(engines, coast), Status.Unknown, "L", "ascent");
        engines["R"] = Engine.Limited(0);
        Expect(Check(engines, new[] { first, other, second }), Status.Insufficient, "R", "insertion");
        Console.WriteLine("Restart plan cases passed");
    }
}
