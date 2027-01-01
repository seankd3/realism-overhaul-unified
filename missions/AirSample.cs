using System;
using System.Globalization;

namespace ROUnified.Missions
{
    // A sealed sample belongs to the part, even if the vessel changes after staging.
    public struct AirSample
    {
        public readonly uint Launch, Recorder;
        public readonly string Body;
        public readonly double Metres, KPa;
        static readonly CultureInfo Invariant = CultureInfo.InvariantCulture;

        AirSample(uint launch, uint recorder, string body, double metres, double kPa)
        {
            Launch = launch;
            Recorder = recorder;
            Body = body;
            Metres = metres;
            KPa = kPa;
        }

        public static bool TryCapture(uint launch, uint recorder, string body, bool practice,
                                      double atmosphereDepth, double metres, double kPa, out AirSample sample)
        {
            sample = default(AirSample);
            if (launch == 0 || recorder == 0 || (body != "Earth" && !(practice && body == "Kerbin")) ||
                !(metres >= SoundingObjective.TargetMetresAsl && metres < atmosphereDepth) ||
                double.IsInfinity(atmosphereDepth) || !(kPa > 0 && kPa < double.PositiveInfinity)) return false;
            sample = new AirSample(launch, recorder, body, metres, kPa);
            return true;
        }

        public string Save()
        {
            return string.Format(Invariant, "{0}|{1}|{2}|{3:R}|{4:R}", Launch, Recorder, Body, Metres, KPa);
        }

        public static bool TryRead(string saved, uint launch, uint recorder, string home, bool practice,
                                   double atmosphereDepth, out AirSample sample)
        {
            sample = default(AirSample);
            return TryRestore(saved, home, practice, atmosphereDepth, out sample) &&
                launch == sample.Launch && recorder == sample.Recorder;
        }

        public static bool TryRestore(string saved, string home, bool practice, double atmosphereDepth,
                                      out AirSample sample)
        {
            sample = default(AirSample);
            if (string.IsNullOrEmpty(saved)) return false;
            string[] fields = saved.Split('|');
            uint launch, recorder;
            double metres, kPa;
            return fields.Length == 5 && fields[2] == home &&
                uint.TryParse(fields[0], NumberStyles.None, Invariant, out launch) &&
                uint.TryParse(fields[1], NumberStyles.None, Invariant, out recorder) &&
                double.TryParse(fields[3], NumberStyles.Float, Invariant, out metres) &&
                double.TryParse(fields[4], NumberStyles.Float, Invariant, out kPa) &&
                TryCapture(launch, recorder, home, practice, atmosphereDepth, metres, kPa, out sample);
        }

        // Only real Earth flights enter the mission rules. Kerbin rehearsals
        // can demonstrate the instrument but cannot complete the Earth objective.
        public bool MeetsObjective(uint launch, uint recorder, string recoveryBody, bool simulation)
        {
            if (Body != "Earth") return false;
            var flight = new SoundingFlight(Launch, Recorder.ToString(Invariant), simulation);
            var recovery = new SoundingFlight(launch, recorder.ToString(Invariant), simulation);
            var objective = new SoundingObjective();
            objective.Launch(flight);
            objective.Record(flight, Body, Metres, Save(), KPa > 0);
            return objective.Recover(recovery, recoveryBody, Save());
        }
    }
}
