using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;

namespace ROUnified
{
    // Catalog presentation only. Require the known ID and exact title, so other
    // languages, renamed parts and alternative configurations retain their labels.
    public static class Hardware
    {
        sealed class Label
        {
            public readonly string Original, Display;
            public Label(string original, string display) { Original = original; Display = display; }
        }

        static readonly Dictionary<string, Label> labels = new Dictionary<string, Label>();

        static Hardware()
        {
            Mounts("Algol1", "Algol IB");
            Mounts("Algol2", "Algol II");
            Mounts("Algol3", "Algol III");
            Mounts("Castor1", "Castor 1");
            Mounts("Castor2", "Castor 2");
            // Both Antares models have stack nodes. Do not label the basic one radial.
            Mounts("Antares1", "Antares I X-254", "Basic");
            Mounts("Antares2", "Antares IIA X-259", "Basic");
            Mounts("Antares3", "Antares III (STAR 31)", "Basic");
            Pair("LR101", "ROE-LR101_2", "Radial", "ROE-LR101Inline_2", "Inline");
            Pair("LR101 (DEPRECATED)", "ROE-LR101", "Radial", "ROE-LR101Inline", "Inline");
            Pair("LR87", "ROE-LR87", "Twin Assembly", "ROE-LR87_Single", "Single Chamber");
            Pair("NASA Docking System", "dockingPort2", "End Port", "dockingPortLateral", "Side Port");
            Pair("Sputnik PS-1", "probeCoreSphere_v2", "Satellite", "SXTSputnik", "With Decoupler");
            Pair("Biological Sample Capsule", "GooExperiment", "Radial", "SXTProbeGooo", "Stack");
            Pair("Lunar Module Ascent Engine (LMAE)", "ROC-LEMLMAEBDB", "LM Mount", "ROE-LMAE", "General Mount");
            Pair("Lunar Module Descent Engine (LMDE)", "ROC-LEMLMDEBDB", "LM Mount", "ROE-LMDE", "General Mount");
            // Use mesh names when the functional differences have yet to be certified.
            Pair("RSRM", "restock-srb-anvil-1", "Anvil Model", "RO-RSRM", "Kickback Model");
            Pair("RD-0410", "restock-engine-cherenkov", "Cherenkov Model", "RD0410MID", "Nerv Model");
            Pair("1.1/1.78kN Thruster", "ROE-generic-full", "S400 Model", "microEngine", "OMS-L Model");
            Pair("AJ10-137 (Service Propulsion System)", "ROAJ10-137", "Standard", "LiquidEngineRE-J10", "Optional Shroud");
            Pair("F-1", "Size3AdvancedEngine", "Standard", "LiquidEngineKE-1", "Mount Options");
            Pair("Service Bay [3m]", "RO_ServiceBay_300", "Doors", "ServiceModule18", "Jettison Panels");
            Pair("Service Bay [4m]", "ServiceBay_250_v2", "Doors", "ServiceModule25", "Jettison Panels");
            labels.Add("kv2Pod", new Label("KV-3 Rentry Vehicle", "KV-2 Reentry Vehicle (2 seats)"));
            labels.Add("kv3Pod", new Label("KV-3 Rentry Vehicle", "KV-3 Reentry Vehicle (3 seats)"));
            Tanks("MiscTank", "Another Modular Tank", "Modular Tank, Alternate");
            Tanks("MiscTank-Radial", "Another Modular Radial Tank", "Radial Tank, Alternate");
            Tanks("KatnissTank", "Katniss Parts Pack Tank", "Katniss Tank");
        }

        static void Mounts(string family, string title, string basic = "Radial")
        {
            Pair(title, "ROE-" + family, basic, "ROE-" + family + "_Inline", "Inline");
        }

        static void Pair(string title, string a, string variantA, string b, string variantB)
        {
            labels.Add(a, new Label(title, title + ", " + variantA));
            labels.Add(b, new Label(title, title + ", " + variantB));
        }

        static void Tanks(string family, string old, string title)
        {
            var choices = new Dictionary<string,string> {
                {"Separate", "Conventional Structure"}, {"Integral", "Isogrid Structure"},
                {"Balloon", "Balloon"}, {"Shielded", "Shielded"}, {"ServiceModule", "Service Module"}
            };
            foreach (var choice in choices)
            {
                var suffix = " (" + choice.Value + ")";
                labels.Add("ROT-" + family + "-" + choice.Key, new Label(old + suffix, title + suffix));
            }
        }

        public static string Title(string id, string title)
        {
            Label match;
            return id != null && labels.TryGetValue(id, out match) && title == match.Original
                ? match.Display : title;
        }

        static readonly Regex Credit = new Regex(
            @" *(<b><color=green>From ([^<>\r\n]+?) mod</color></b>)(?: +\1)*",
            RegexOptions.CultureInvariant);

        public static string Description(string text)
        {
            // Keep the complete source credit and any later effect attribution.
            // Only restyle the exact decoration added by the RO part pass.
            if (string.IsNullOrEmpty(text)) return text;
            if (text.IndexOf("<b><color=green>From ", StringComparison.Ordinal) < 0) return text;
            return Credit.Replace(text, m => (m.Index > 0 ? "\n" : "") +
                "<i>From " + m.Groups[2].Value + " mod</i>");
        }
    }
}
