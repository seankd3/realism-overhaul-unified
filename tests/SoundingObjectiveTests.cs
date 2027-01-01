using System;
using ROUnified.Missions;

class SoundingObjectiveTests
{
    static readonly SoundingFlight Flight = new SoundingFlight(1, "nose", false);
    static readonly SoundingFlight Other = new SoundingFlight(1, "stage", false);
    static readonly SoundingFlight Sim = new SoundingFlight(1, "nose", true);
    static readonly SoundingFlight Retry = new SoundingFlight(2, "nose", false);
    static int checks;

    static void Check(bool condition, string label)
    {
        if (!condition) throw new Exception(label);
        checks++;
    }

    static void Success()
    {
        var o = new SoundingObjective();
        o.Launch(Flight);
        o = new SoundingObjective(o.State);
        o.Record(Flight, "Earth", 30000, "air", true);
        var saved = o.State;
        o.Launch(Flight);
        o.Record(Flight, "Earth", 41000, "air", true);
        o.Record(Flight, "Earth", 42000, "later", true);
        Check(o.State.Phase == SoundingPhase.Recorded && o.State.Samples["air"] == 30000 &&
              o.State.Samples.Count == 2, "deduplicate sample IDs without losing another sample");
        var later = new SoundingObjective(o.State);
        Check(later.Recover(Flight, "Earth", null, "later", "later", "other"),
              "second sample alone qualifies after reload");
        var report = new SoundingObjective(later.State).State;
        Check(report.Phase == SoundingPhase.Complete && report.Samples.Count == 1 &&
              report.Samples["later"] == 42000, "report preserves only returned measurements after reload");
        var both = new SoundingObjective(o.State);
        Check(both.Recover(Flight, "Earth", "later", "air") && both.State.Samples.Count == 2,
              "report keeps all returned qualifying samples");
        Check(saved.Samples.Count == 1, "later samples do not change a snapshot");
        o = new SoundingObjective(saved);
        Check(!o.Recover(Other, "Earth", "air"), "wrong recorder");
        Check(!o.Recover(Flight, "Moon", "air"), "wrong recovery body");
        Check(!o.Recover(Flight, "Earth", null), "unknown manifest");
        Check(o.Recover(Flight, "Earth", "other", "air"), "returned sample after reload");
        Check(!o.Recover(Flight, "Earth", "air"), "duplicate recovery");
        Check(saved.Phase == SoundingPhase.Recorded, "independent snapshot");
        o = new SoundingObjective(o.State);
        o.Lost(Flight);
        o.Launch(Retry);
        Check(!o.Recover(Flight, "Earth", "air") && o.State.Phase == SoundingPhase.Complete &&
              o.State.Attempt == 1, "reopening report cannot repeat or undo completion");
    }

    static void InvalidEvidence()
    {
        var o = new SoundingObjective();
        o.Launch(new SoundingFlight(0, "nose", false));
        o.Launch(new SoundingFlight(1, " ", false));
        o.Record(Flight, "Earth", 40000, "air", true);
        Check(o.State.Phase == SoundingPhase.Ready, "missing flight identity");
        o.Launch(Flight);
        foreach (var altitude in new[] { 29999.99, double.NaN, double.PositiveInfinity, double.NegativeInfinity })
            o.Record(Flight, "Earth", altitude, "air", true);
        o.Record(Flight, "Mars", 35000, "air", true);
        o.Record(Other, "Earth", 35000, "air", true);
        o.Record(Flight, "Earth", 35000, " ", true);
        o.Record(Flight, "Earth", 35000, "air", false);
        Check(o.State.Phase == SoundingPhase.Flying, "no qualifying atmospheric sample");
        Check(!o.Recover(Flight, "Earth", "air"), "recovery alone cannot establish measurement");
        foreach (var manifest in new[] { new string[0], new[] { "different" } })
        {
            o = new SoundingObjective();
            o.Launch(Flight);
            o.Record(Flight, "Earth", 32000, "air", true);
            Check(!o.Recover(Flight, "Earth", manifest) && o.State.Phase == SoundingPhase.Failed,
                  "empty recorder or unrelated sample");
            Check(!o.Recover(Flight, "Earth", "air"), "late recovery after failure");
        }
    }

    static void LossAndRetry()
    {
        var o = new SoundingObjective();
        o.Launch(Flight);
        o.Record(Flight, "Earth", 31000, "air", true);
        o.Lost(Other);
        Check(o.State.Phase == SoundingPhase.Recorded, "discarded stage");
        o.Lost(Flight);
        o = new SoundingObjective(o.State);
        o.Launch(Flight);
        Check(o.State.Phase == SoundingPhase.Failed && o.State.Samples == null &&
              !o.Recover(Flight, "Earth", "air"), "lost recorder cannot be replayed");
        o.Launch(Retry);
        o.Record(Flight, "Earth", 31000, "air", true);
        o.Lost(Flight);
        Check(o.State.Phase == SoundingPhase.Flying, "stale attempt ignored");
        o.Record(Retry, "Earth", 35000, "new", true);
        Check(!o.Recover(Flight, "Earth", "new") && o.Recover(Retry, "Earth", "new"), "retry");
    }

    static void Simulation()
    {
        var o = new SoundingObjective();
        o.Launch(Sim);
        o.Record(Sim, "Earth", 31000, "air", true);
        Check(!o.Recover(Sim, "Earth", "air") && o.State.Phase == SoundingPhase.Ready, "rehearsal");
        o.Launch(Flight);
        o.Record(Sim, "Earth", 31000, "air", true);
        Check(o.State.Phase == SoundingPhase.Flying, "simulated sample");
        o.Record(Flight, "Earth", 31000, "air", true);
        o.Lost(Sim);
        Check(!o.Recover(Sim, "Earth", "air") && o.Recover(Flight, "Earth", "air"),
              "simulated loss and recovery leave flight unchanged");
    }

    static void Main()
    {
        Success();
        InvalidEvidence();
        LossAndRetry();
        Simulation();
        try
        {
            new SoundingObjective(new SoundingState { Phase = SoundingPhase.Complete, Attempt = 1,
                                                       RecorderId = "nose" });
            throw new Exception("accepted completion without sample");
        }
        catch (ArgumentException) { checks++; }
        Console.WriteLine(checks + " sounding objective cases passed");
    }
}
