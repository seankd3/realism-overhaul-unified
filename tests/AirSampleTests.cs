using System;
using System.Globalization;
using ROUnified.Missions;

class AirSampleTests
{
    static int checks;
    static void Check(bool ok, string label)
    {
        if (!ok) throw new Exception(label);
        checks++;
    }

    static void Main()
    {
        CultureInfo.CurrentCulture = new CultureInfo("fr-FR");
        AirSample raw, cell;
        Check(AirSample.TryCapture(5, 23, "Earth", false, 140000, 30000, 1.125, out raw),
              "launch at threshold");
        Check(!AirSample.TryCapture(0, 23, "Earth", false, 140000, 30000, 1, out cell), "missing launch");
        Check(!AirSample.TryRestore("0|23|Earth|31000|1", "Earth", false, 140000, out cell), "unlaunched save");
        string saved = raw.Save();
        Check(saved == "5|23|Earth|30000|1.125", "invariant serialization");
        Check(AirSample.TryRead(saved, 5, 23, "Earth", false, 140000, out cell) &&
              cell.Metres == 30000 && cell.KPa == 1.125, "flight snapshot");
        Check(cell.MeetsObjective(5, 23, "Earth", false), "matching recovered instrument");
        Check(!cell.MeetsObjective(5, 23, "Earth", true), "simulation");
        Check(!cell.MeetsObjective(1, 23, "Earth", false), "retry");
        Check(!cell.MeetsObjective(5, 93, "Earth", false), "different instrument");
        Check(!cell.MeetsObjective(5, 23, "Moon", false), "wrong recovery");
        Check(!AirSample.TryRead(saved, 5, 20, "Earth", true, 140000, out cell), "stale ID");
        Check(!AirSample.TryRead(saved, 7, 23, "Earth", true, 140000, out cell), "copied from another flight");
        Check(!AirSample.TryRead(saved, 5, 23, "Kerbin", true, 70000, out cell), "wrong home");
        foreach (string damaged in new[] { null, "", "5|23|Earth|30000", "5|23|Earth|30000|",
                 "5|23|Earth|30,001|1", saved+"|1", "5|23|Earth|NaN|1", "5|23|Earth|31000|Infinity" })
            Check(!AirSample.TryRead(damaged, 5, 23, "Earth", false, 140000, out cell), "invalid manifest");
        foreach (double h in new[] {29999.9, 140000, 140001, double.PositiveInfinity, double.NaN})
            Check(!AirSample.TryCapture(1, 12, "Earth", false, 140000, h, 1, out cell), "height");
        foreach (double p in new[] {-1, 0, double.NaN, double.PositiveInfinity})
            Check(!AirSample.TryCapture(1, 12, "Earth", false, 140000, 31000, p, out cell), "pressure");
        Check(!AirSample.TryCapture(1, 0, "Earth", false, 140000, 31000, 1, out cell), "no recorder");
        Check(!AirSample.TryCapture(1, 3, "Mars", true, 100000, 31000, 1, out cell), "other body");
        Check(!AirSample.TryCapture(1, 3, "Kerbin", false, 70000, 31000, 1, out cell), "no practice in career");
        Check(AirSample.TryCapture(1, 3, "Kerbin", true, 70000, 31000, 1, out cell), "practice in sandbox");
        Check(!cell.MeetsObjective(1, 3, "Earth", false), "practice cannot qualify on Earth");
        Check(!AirSample.TryRead(cell.Save(), 1, 3, "Kerbin", false, 70000, out raw), "practice in live save");
        Console.WriteLine(checks+" air sampler checks passed");
    }
}
