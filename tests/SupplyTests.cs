using System;
using ROUnified;
class SupplyTests
{
    static int checks;
    static void Check(Supply supply, Status state, string resource = null)
    {
        var s = supply.Result();
        if (s.State != state || resource != null && s.Resource != resource ||
            s.Fault != (state == Status.Missing || state == Status.Empty))
            throw new Exception("Expected " + state + " " + resource + ", got " + s.State + " " + s.Resource);
        checks++;
    }
    static void Main()
    {
        var s = new Supply();
        Check(s, Status.Unknown);
        s.Include("LF", .9, 90, 100);
        Check(s, Status.Loaded);
        s.Include("Ox", 1.1, 110, 150);
        Check(s, Status.Loaded);
        s.Include("X", 1, 99, 110);
        Check(s, Status.Loaded);
        s.Include("Y", 1, 90, 100);
        Check(s, Status.Imbalance, "Y");
        s.Include("Z", 1, 0, 100);
        Check(s, Status.Empty, "Z");
        s.Include("A", 1, 0, 0);
        Check(s, Status.Missing, "A");
        s.Include("B", 1, 0, 100);
        Check(s, Status.Missing, "A");
        s = new Supply();
        s.Include("LF", .4117, 42022.37, 42022.37);
        s.Include("O2", .5883, 60048, 60048);
        Check(s, Status.Loaded);
        s.Include("invalid", double.NaN, 10, 10);
        Check(s, Status.Unknown);
        s = new Supply();
        s.Include("LOX", .60, 50, 50);
        s.Include("Kerosene", .40, 40, 40);
        Check(s, Status.Imbalance, "LOX");
        s = new Supply();
        s.Include("Fuel", 1, 50, 50);
        s.Include("Oxidizer", 2, 100, 100);
        s.Include("Nitrogen", .01, 8, 10, false);
        Check(s, Status.Loaded);
        s.Include("Nitrogen", .01, 0, 10, false);
        Check(s, Status.Empty, "Nitrogen");
        s.Include("Nitrogen", .01, 0, 0, false);
        Check(s, Status.Missing, "Nitrogen");
        Console.WriteLine(checks+" supply cases passed");
    }
}
