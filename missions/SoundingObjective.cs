using System;
using System.Collections.Generic;

namespace ROUnified.Missions
{
    public enum SoundingPhase { Ready, Flying, Recorded, Failed, Complete }

    public struct SoundingState
    {
        public SoundingPhase Phase;
        public long Attempt;
        public string RecorderId;
        public Dictionary<string, double> Samples;

        internal SoundingState Snapshot()
        {
            var copy = this;
            if (Samples != null) copy.Samples = new Dictionary<string, double>(Samples, StringComparer.Ordinal);
            return copy;
        }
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
        public SoundingState State { get { return state.Snapshot(); } }

        public SoundingObjective() { }

        public SoundingObjective(SoundingState saved)
        {
            bool ready = saved.Phase == SoundingPhase.Ready;
            bool recorded = saved.Phase == SoundingPhase.Recorded || saved.Phase == SoundingPhase.Complete;
            if (!Enum.IsDefined(typeof(SoundingPhase), saved.Phase) ||
                (ready ? saved.Attempt != 0 || saved.RecorderId != null :
                    saved.Attempt <= 0 || string.IsNullOrWhiteSpace(saved.RecorderId)) ||
                recorded != (saved.Samples != null && saved.Samples.Count > 0))
                throw new ArgumentException("Inconsistent sounding objective", "saved");
            if (recorded)
                foreach (var sample in saved.Samples)
                    if (!Qualifies(sample.Key, sample.Value))
                        throw new ArgumentException("Invalid saved measurement", "saved");
            state = saved.Snapshot();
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

        // Retain each distinct qualifying atmospheric sample until recovery. Altitude telemetry alone cannot.
        public void Record(SoundingFlight flight, string body, double metresAsl, string sampleId, bool atmospheric)
        {
            if (!Active(flight) || body != "Earth" ||
                !atmospheric || !Qualifies(sampleId, metresAsl)) return;
            state.Phase = SoundingPhase.Recorded;
            if (state.Samples == null) state.Samples = new Dictionary<string, double>(StringComparer.Ordinal);
            if (!state.Samples.ContainsKey(sampleId)) state.Samples.Add(sampleId, metresAsl);
        }

        public void Lost(SoundingFlight flight)
        {
            if (!Active(flight)) return;
            state.Phase = SoundingPhase.Failed;
            state.Samples = null;
        }

        // Supply the recorder's entire recovery manifest. Only the transition to Complete returns true.
        public bool Recover(SoundingFlight flight, string body, params string[] sampleIds)
        {
            if (!Active(flight) || body != "Earth" || sampleIds == null) return false;
            var returned = new Dictionary<string, double>(StringComparer.Ordinal);
            if (state.Phase == SoundingPhase.Recorded)
            {
                foreach (string id in sampleIds)
                {
                    double altitude;
                    if (id != null && state.Samples.TryGetValue(id, out altitude))
                        returned[id] = altitude;
                }
            }
            if (returned.Count == 0)
            {
                Lost(flight);
                return false;
            }
            state.Samples = returned;
            state.Phase = SoundingPhase.Complete;
            return true;
        }
    }
}
