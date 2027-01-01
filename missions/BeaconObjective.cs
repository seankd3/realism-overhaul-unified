using System;

namespace ROUnified.Missions
{
    public enum BeaconSource { Unknown, AttachedBeacon, DetachedBeacon, Booster }
    public enum BeaconEvent { Unknown, Separation, PartialReception, CompleteReception }
    public enum BeaconProgress { AwaitingSeparation, AwaitingPacket, Complete }

    // One observed event. For a reception, all measurements describe the sender
    // at receipt, including Earth revolutions counted from its own separation.
    // The provider owns tracking, packet assembly and orbital measurements.
    public struct BeaconObservation
    {
        public bool IsCareerFlight;
        public string PayloadId;
        public BeaconSource Source;
        public BeaconEvent Event;
        public string Body;
        public double PeriapsisMetres, ApoapsisMetres;
        public double RevolutionsSinceSeparation;
    }

    public sealed class BeaconObjective
    {
        // Persist both fields per attempt. Use a stable payload identifier
        // across staging and vessel switches, independent of the active vessel.
        public readonly string PayloadId;
        public readonly BeaconProgress Progress;

        public BeaconObjective(string payloadId, BeaconProgress progress = BeaconProgress.AwaitingSeparation)
        {
            if (string.IsNullOrWhiteSpace(payloadId))
                throw new ArgumentException("A payload identifier is required.", "payloadId");
            if (!Enum.IsDefined(typeof(BeaconProgress), progress))
                throw new ArgumentOutOfRangeException("progress");
            PayloadId = payloadId;
            Progress = progress;
        }

        // Only a transition into Complete signals a new result to the contract owner.
        public BeaconObjective Observe(BeaconObservation observation)
        {
            if (!observation.IsCareerFlight || observation.PayloadId != PayloadId ||
                observation.Source != BeaconSource.DetachedBeacon)
                return this;

            if (Progress == BeaconProgress.AwaitingSeparation &&
                observation.Event == BeaconEvent.Separation)
                return new BeaconObjective(PayloadId, BeaconProgress.AwaitingPacket);

            if (Progress == BeaconProgress.AwaitingPacket &&
                observation.Event == BeaconEvent.CompleteReception &&
                observation.Body == "Earth" &&
                observation.PeriapsisMetres >= 200000 &&
                observation.PeriapsisMetres <= observation.ApoapsisMetres &&
                observation.ApoapsisMetres <= 400000 &&
                observation.RevolutionsSinceSeparation >= 1 &&
                !double.IsInfinity(observation.RevolutionsSinceSeparation))
                return new BeaconObjective(PayloadId, BeaconProgress.Complete);

            return this;
        }
    }
}
