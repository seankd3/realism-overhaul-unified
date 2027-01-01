using System;

namespace ROUnified.Missions
{
    public enum SoundingPhase { Ready, Flying, Recorded, Failed, Complete }

    public struct SoundingState
    {
        public SoundingPhase Phase;
        public long Attempt;
        public string RecorderId, SampleId;
        public double MetresAsl;
    }

    // Tag each observation with the launch sequence and persistent part ID, even after staging.
    public struct SoundingFlight
    {
        public readonly long Attempt;
        public readonly string RecorderId;
        public readonly bool Simulation;

        public SoundingFlight(long attempt, string recorderId, bool simulation)
        {
            Attempt = attempt;
            RecorderId = recorderId;
            Simulation = simulation;
        }
    }

    public sealed class SoundingObjective
    {
        public const double TargetMetresAsl = 30000;
        SoundingState state;
        public SoundingState State { get { return state; } }

        public SoundingObjective() { }

        public SoundingObjective(SoundingState saved)
        {
            bool ready = saved.Phase == SoundingPhase.Ready;
            bool recorded = saved.Phase == SoundingPhase.Recorded || saved.Phase == SoundingPhase.Complete;
            if (!Enum.IsDefined(typeof(SoundingPhase), saved.Phase) ||
                (ready ? saved.Attempt != 0 || saved.RecorderId != null :
                    saved.Attempt <= 0 || string.IsNullOrWhiteSpace(saved.RecorderId)) ||
                (recorded ? !Qualifies(saved.SampleId, saved.MetresAsl) :
                    saved.SampleId != null || saved.MetresAsl != 0))
                throw new ArgumentException("Inconsistent sounding objective", "saved");
            state = saved;
        }

        static bool Qualifies(string sampleId, double metresAsl)
        {
            return !string.IsNullOrWhiteSpace(sampleId) && metresAsl >= TargetMetresAsl &&
                   !double.IsInfinity(metresAsl);
        }

        public void Launch(SoundingFlight flight)
        {
            if (flight.Simulation || flight.Attempt <= state.Attempt || string.IsNullOrWhiteSpace(flight.RecorderId) ||
                (state.Phase != SoundingPhase.Ready && state.Phase != SoundingPhase.Failed)) return;
            state = new SoundingState { Phase = SoundingPhase.Flying, Attempt = flight.Attempt,
                                        RecorderId = flight.RecorderId };
        }

        bool Active(SoundingFlight flight)
        {
            return !flight.Simulation && flight.Attempt == state.Attempt && flight.RecorderId == state.RecorderId &&
                   (state.Phase == SoundingPhase.Flying || state.Phase == SoundingPhase.Recorded);
        }

        // Only a confirmed atmospheric measurement can pin the sample. Altitude telemetry alone cannot.
        public void Record(SoundingFlight flight, string body, double metresAsl, string sampleId, bool atmospheric)
        {
            if (!Active(flight) || state.Phase != SoundingPhase.Flying || body != "Earth" ||
                !atmospheric || !Qualifies(sampleId, metresAsl)) return;
            state.Phase = SoundingPhase.Recorded;
            state.SampleId = sampleId;
            state.MetresAsl = metresAsl;
        }

        public void Lost(SoundingFlight flight)
        {
            if (!Active(flight)) return;
            state.Phase = SoundingPhase.Failed;
            state.SampleId = null;
            state.MetresAsl = 0;
        }

        // Supply the recorder's entire recovery manifest. Only the transition to Complete returns true.
        public bool Recover(SoundingFlight flight, string body, params string[] sampleIds)
        {
            if (!Active(flight) || body != "Earth" || sampleIds == null) return false;
            if (state.Phase != SoundingPhase.Recorded || Array.IndexOf(sampleIds, state.SampleId) < 0)
            {
                Lost(flight);
                return false;
            }
            state.Phase = SoundingPhase.Complete;
            return true;
        }
    }
}
