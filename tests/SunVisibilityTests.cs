using System;
using static ROUnified.Terrain.SunVisibility;

class SunVisibilityTests
{
    static int checks;

    static void Check(bool condition, string label)
    {
        if (!condition) throw new Exception(label);
        checks++;
    }

    static void Near(double actual, double expected, string label, double tolerance = 1e-13)
    {
        Check(Math.Abs(actual - expected) <= tolerance, label + ": got " + actual);
    }

    static void Contacts()
    {
        const double r = 1.0 / 256;
        Near(Fraction(2.3852447794681098e-18, .0078125, .007812500000000002),
             .9181, "partial contact with extreme radius ratio", .0001);
        Check(Fraction(r, 0, 0) == 1, "zero occultor");
        Check(Fraction(r, r, Math.PI) == 1, "opposite directions");
        Check(Fraction(r, r, 0) == 0, "coincident discs");
        Check(Fraction(r, 2*r, 3*r) == 1, "external tangent");
        Check(Fraction(r, 2*r, r) == 0, "internal tangent at totality");
        Check(Fraction(r, 2*r, r/2) == 0, "inside totality");
        Check(Fraction(2*r, r, 0) == 0.75, "centred annular eclipse");
        Check(Fraction(2*r, r, r) == 0.75, "internal tangent during transit");

        const double h = 1e-8;
        // At first emergence the gap between the two limbs is approximately
        // h - y^2/4 in units of r. Integrating the gap gives 8 h^(3/2) / 3.
        Near(Fraction(r, 2*r, (1+h)*r), 8*h*Math.Sqrt(h)/(3*Math.PI),
             "thin crescent", 1e-18);
        double last = Fraction(r, 2*r, (3-h)*r);
        Check(last < 1 && last > 1 - 1e-12, "last sliver before external contact");
    }

    static void Partial()
    {
        // Equal discs one radius apart give two 120 degree sectors less a rhombus.
        double equal = 1.0/3 + Math.Sqrt(3)/(2*Math.PI);
        Near(Fraction(0.004, 0.004, 0.004), equal, "equal partial");
        Near(Fraction(1e-200, 1e-200, 1e-200), equal, "scale below area underflow");
        Near(Fraction(1, 1, 1e-14), 2e-14/Math.PI, "nearly concentric", 1e-27);
        Near(Fraction(1e-20, Math.PI/2, Math.PI/2), 0.5, "straight limb limit");

        // At separation 5 the radii 3 and 4 meet at right angles.
        double lens = 9*Math.Atan(4.0/3) + 16*Math.Atan(3.0/4) - 12;
        Near(Fraction(0.003, 0.004, 0.005), 1 - lens/(9*Math.PI), "larger foreground disc");
        Near(Fraction(0.004, 0.003, 0.005), 1 - lens/(16*Math.PI), "partial transit");
    }

    static void Sweep(double sun, double body)
    {
        double start = Math.Abs(sun - body);
        double end = sun + body;
        double previous = Fraction(sun, body, start);
        for (int i = 1; i <= 256; i++)
        {
            double d = i == 256 ? end : start + (end - start) * i / 256;
            double current = Fraction(sun, body, d);
            Check(current > previous && current <= 1, "continuous egress at " + d);
            previous = current;
        }
        Check(previous == 1, "fully clear after egress");
    }

    static void Reject(Action request, string parameter)
    {
        try { request(); }
        catch (ArgumentOutOfRangeException ex)
        {
            Check(ex.ParamName == parameter, "wrong rejected parameter for " + parameter);
            return;
        }
        throw new Exception("Accepted invalid " + parameter);
    }

    static void Main()
    {
        Contacts();
        Partial();
        Sweep(0.00465, 0.00465);
        Sweep(0.00465, 0.0048);
        Sweep(0.00465, 0.0001);
        Sweep(0.00465, Math.PI/2);
        Reject(() => Fraction(0, 0, 0), "sunRadiusRadians");
        foreach (double bad in new[] { -1.0, double.NaN, double.PositiveInfinity, 4.0 })
        {
            Reject(() => Fraction(bad, 0, 0), "sunRadiusRadians");
            Reject(() => Fraction(1, bad, Math.PI), "occultorRadiusRadians");
            Reject(() => Fraction(1, 0, bad), "separationRadians");
        }
        Console.WriteLine("Sun visibility: " + checks + " checks passed");
    }
}
