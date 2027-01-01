using System;
using System.Collections.Generic;
using ROUnified;
using ROUnified.Missions;
using Resource = ROUnified.FillPreview.Resource;
using Event = ROUnified.RestartPlan.Event;
using Engine = ROUnified.RestartPlan.Engine;

// A synthetic contract between the independent planners, current feed check and
// mission evaluators. Fixtures are observations, not a flight dynamics model.
class FirstFlightsTests
{
    static void Require(bool ok, string detail)
    {
        if (!ok) throw new Exception(detail);
    }

    static void Main()
    {
        var fuel = Resource.Main("ANFA22", .3531, 1);
        var oxidizer = Resource.Main("IRFNA-III", .6469, 1);
        var gas = Resource.Reserved("Nitrogen", 0, 10, 1);
        IReadOnlyDictionary<string, double> fill;
        Require(FillPreview.TryCalculate(110, new[]{fuel, oxidizer, gas}, out fill), "preview");
        var feed = new Supply();
        foreach (var row in new[]{fuel, oxidizer})
            feed.Include(row.Name, row.Ratio.Value, fill[row.Name], fill[row.Name]);
        var empty = feed;
        empty.Include(gas.Name, 30.9, gas.Amount, gas.Capacity, false);
        Require(empty.Result().State == Status.Empty && empty.Resource == gas.Name, "pressurant warning");
        feed.Include(gas.Name, 30.9, 8, gas.Capacity, false);
        Require(feed.Result().State == Status.Loaded, "corrected feed");

        var rocket = new SoundingObjective();
        var flight = new SoundingFlight(1, "recorder", false);
        rocket.Launch(flight);
        rocket.Record(flight, "Earth", 31000, "sample", true);
        rocket = new SoundingObjective(rocket.State);
        Require(rocket.Recover(flight, "Earth", "sample"), "return sample");
        Require(!rocket.Recover(flight, "Earth", "sample"), "duplicate reward");

        var burns = new[]{Event.Burn("upper", "ascent"), Event.Shutdown("upper"),
                          Event.Burn("upper", "insertion")};
        var stages = new Dictionary<string,Engine> {{"upper", Engine.Limited(1)}};
        var fault = RestartPlan.Check(stages, burns);
        Require(fault.State == RestartPlan.Status.Insufficient && fault.BurnId == "insertion", "failed restart");
        stages["upper"] = Engine.Limited(2);
        Require(RestartPlan.Check(stages, burns).State == RestartPlan.Status.Supported, "revised plan");

        var signal = new BeaconObservation {
            IsCareerFlight = true, PayloadId = "beacon", Source = BeaconSource.DetachedBeacon,
            Event = BeaconEvent.Separation, Body = "Earth", PeriapsisMetres = 210000, ApoapsisMetres = 340000
        };
        var objective = new BeaconObjective(signal.PayloadId).Observe(signal);
        signal.Event = BeaconEvent.CompleteReception;
        Require(objective.Observe(signal).Progress == BeaconProgress.AwaitingPacket, "early packet");
        signal.RevolutionsSinceSeparation = 1;
        Require(objective.Observe(signal).Progress == BeaconProgress.Complete, "orbital packet");
        Console.WriteLine("First two mission scenarios passed with synthetic observations");
    }
}
