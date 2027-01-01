using System;
using ROUnified.Missions;

class BeaconObjectiveTests
{
    const string Payload = "beacon-1";
    static int checks;

    static void Check(bool condition, string label)
    {
        if (!condition) throw new Exception(label);
        checks++;
    }

    static BeaconObservation Observation(BeaconEvent kind, string id = Payload,
        BeaconSource source = BeaconSource.DetachedBeacon, bool career = true)
    {
        return new BeaconObservation {
            IsCareerFlight = career, PayloadId = id, Source = source, Event = kind
        };
    }

    static BeaconObservation Packet(double turns = 1, double periapsis = 200000,
        double apoapsis = 400000, string body = "Earth")
    {
        var packet = Observation(BeaconEvent.CompleteReception);
        packet.Body = body;
        packet.PeriapsisMetres = periapsis;
        packet.ApoapsisMetres = apoapsis;
        packet.RevolutionsSinceSeparation = turns;
        return packet;
    }

    static BeaconObjective Reload(BeaconObjective saved)
    {
        return new BeaconObjective(saved.PayloadId, saved.Progress);
    }

    static void CheckSource(BeaconObjective start, BeaconObjective detached,
        string label, string id = Payload, BeaconSource source = BeaconSource.DetachedBeacon,
        bool career = true)
    {
        var separation = Observation(BeaconEvent.Separation, id, source, career);
        var packet = Packet();
        packet.PayloadId = id;
        packet.Source = source;
        packet.IsCareerFlight = career;
        Check(start.Observe(separation) == start, label + " separation");
        Check(detached.Observe(packet) == detached, label + " reception");
    }

    static void Main()
    {
        var start = new BeaconObjective(Payload);
        var separation = Observation(BeaconEvent.Separation);
        Check(start.Observe(Packet()) == start, "receipt before separation");
        var detached = start.Observe(separation);
        Check(start.Progress == BeaconProgress.AwaitingSeparation, "original state unchanged");
        Check(detached.Progress == BeaconProgress.AwaitingPacket, "separation recorded");
        Check(detached.Observe(separation) == detached, "duplicate separation");
        CheckSource(start, detached, "simulation", career: false);
        CheckSource(start, detached, "spent upper stage", source: BeaconSource.Booster);
        CheckSource(start, detached, "still attached", source: BeaconSource.AttachedBeacon);
        CheckSource(start, detached, "unidentified vessel", source: BeaconSource.Unknown);
        CheckSource(start, detached, "other beacon", id: "beacon-2");
        CheckSource(start, detached, "missing identity", id: null);

        Check(detached.Observe(Packet(body: "Moon")) == detached, "wrong body");
        Check(detached.Observe(Packet(body: null)) == detached, "unknown body");
        Check(detached.Observe(Packet(periapsis: 199999)) == detached, "low periapsis");
        Check(detached.Observe(Packet(apoapsis: 400001)) == detached, "high apoapsis");
        Check(detached.Observe(Packet(1, 300001, 300000)) == detached, "reversed apsides");
        Check(detached.Observe(Packet(periapsis: double.NaN)) == detached, "missing periapsis");
        Check(detached.Observe(Packet(apoapsis: double.NaN)) == detached, "missing apoapsis");
        Check(detached.Observe(Packet(double.NaN)) == detached, "unknown revolution count");
        Check(detached.Observe(Packet(double.PositiveInfinity)) == detached, "invalid count");

        var early = Packet(0.99999);
        var partial = Packet(1.1);
        partial.Event = BeaconEvent.PartialReception;
        var resumed = Reload(detached.Observe(early)).Observe(partial).Observe(early);
        Check(resumed.Progress == BeaconProgress.AwaitingPacket, "no mixing early and partial receipts");
        Check(resumed.Observe(Packet(2, 300000, 300000)).Progress == BeaconProgress.Complete,
              "later pass in circular orbit");
        var complete = resumed.Observe(Packet());
        Check(complete.Progress == BeaconProgress.Complete, "exact orbit and revolution limits");
        var reopened = Reload(complete);
        Check(reopened.Progress == BeaconProgress.Complete &&
              reopened.Observe(Packet()) == reopened && reopened.Observe(separation) == reopened,
              "replay after reload cannot trigger a second completion");
        Console.WriteLine("Beacon objective: " + checks + " checks passed");
    }
}
