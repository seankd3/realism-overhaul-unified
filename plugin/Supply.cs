namespace ROUnified
{
    public enum Status { Unknown, Loaded, Imbalance, Empty, Missing }

    // Compare amounts in resource units to the engine's own volume ratios.
    // Never infer burn time, post-staging availability or ignition success.
    public struct Supply
    {
        public Status State { get; private set; }
        public string Resource { get; private set; }
        public bool Fault { get { return State == Status.Empty || State == Status.Missing; } }
        double least, most;
        bool invalid;

        public void Include(string name, double ratio, double amount, double capacity, bool inMixture = true)
        {
            if (!(ratio > 0) || double.IsInfinity(ratio) || !(capacity >= 0) ||
                !(amount >= 0) || double.IsInfinity(amount) || double.IsInfinity(capacity))
            {
                invalid = true;
                return;
            }
            var state = capacity == 0 ? Status.Missing : amount == 0 ? Status.Empty : Status.Loaded;
            if (state > State) { State = state; Resource = name; }
            // Pressurants can be required without contributing to the main mixture.
            if (Fault || !inMixture) return;

            double portions = amount / ratio;
            if (most == 0 || portions < least) { least = portions; Resource = name; }
            if (portions > most) most = portions;
        }

        public Supply Result()
        {
            var result = this;
            if (Fault) return result;
            if (invalid) return new Supply();
            if (most > 0 && least < most * .98) result.State = Status.Imbalance;
            return result;
        }
    }
}
