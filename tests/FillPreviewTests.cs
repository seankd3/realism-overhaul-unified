using System;
using System.Collections.Generic;
using ROUnified;
using Resource = ROUnified.FillPreview.Resource;

class FillPreviewTests
{
    static int checks;

    static void Check(bool condition, string message)
    {
        if (!condition) throw new Exception(message);
        checks++;
    }

    static void Reject(double capacity, params Resource[] resources)
    {
        IReadOnlyDictionary<string, double> targets;
        Check(!FillPreview.TryCalculate(capacity, resources, out targets) && targets == null,
            "Expected no preview for invalid input at check " + checks);
    }

    static void Main()
    {
        var fuel = Resource.Main("Fuel", 2, 4);
        var oxidizer = Resource.Main("Ox", 3, 1);
        var gas = Resource.Reserved("Nitrogen", 20, 500, 100);
        var service = Resource.Reserved("Water", 0, 4, 2);
        var contents = new[] { fuel, gas, oxidizer, service };
        IReadOnlyDictionary<string, double> targets;
        // 42 L minus 5 L of nitrogen and 2 L of water leaves 35 L.
        // Each 2:3 portion occupies 0.5 L of fuel and 3 L of oxidizer.
        Check(FillPreview.TryCalculate(42, contents, out targets), "Mixture unavailable");
        Check(targets.Count == 2 && targets["Fuel"] == 20 && targets["Ox"] == 30,
            "Expected 20 and 30 units with reservations untouched");
        Check(contents[1] == gas && gas.Amount == 20 && gas.Capacity == 500 &&
            contents[3] == service && service.Amount == 0 && service.Capacity == 4,
            "Existing contents changed");
        Check(FillPreview.TryCalculate(35, new[] { oxidizer, fuel }, out targets) &&
            targets["Fuel"] == 20 && targets["Ox"] == 30, "Already available volume");
        Check(FillPreview.TryCalculate(10, new[] { fuel }, out targets) &&
            targets["Fuel"] == 40, "Single main propellant");

        Reject(7, contents);
        Reject(6, contents);
        Reject(.8, fuel, Resource.Reserved("Gas", 1, 1, 10), Resource.Reserved("Water", 0, 7, 10));
        Reject(42, gas, service);
        Reject(42);
        Reject(42, null);
        Reject(42, fuel, null);
        Reject(42, fuel, fuel);
        Reject(42, fuel, Resource.Reserved("FUEL", 1, 2, 1));
        Reject(42, fuel, Resource.Main(" ", 1, 1));
        Reject(42, fuel, Resource.Reserved("Water", 3, 2, 1));
        Reject(42, fuel, Resource.Reserved("Water", -1, 2, 1));
        Reject(42, fuel, Resource.Reserved("Water", double.NaN, 2, 1));
        foreach (double invalid in new[] { 0.0, -1, double.NaN, double.PositiveInfinity, double.NegativeInfinity })
        {
            Reject(invalid, fuel);
            Reject(42, fuel, Resource.Main("Ox", invalid, 1));
            Reject(42, fuel, Resource.Main("Ox", 1, invalid));
            Reject(42, fuel, Resource.Reserved("Water", 0, invalid, 1));
            Reject(42, fuel, Resource.Reserved("Water", 0, 2, invalid));
        }
        Reject(42, fuel, Resource.Main("Ox", double.MaxValue, .5));
        Reject(42, fuel, Resource.Main("Ox", double.Epsilon, 2));
        Reject(42, fuel, Resource.Main("Ox", double.MaxValue, double.MaxValue));
        Check(gas.Amount == 20 && gas.Capacity == 500, "Rejected preview changed nitrogen");
        Console.WriteLine(checks + " fill preview checks passed");
    }
}
