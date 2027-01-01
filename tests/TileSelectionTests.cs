using System;
using ROUnified.Terrain;

class TileSelectionTests
{
    const double Earth = 6371000;
    static int checks;

    static void Check(bool condition, string label)
    {
        if (!condition) throw new Exception(label);
        checks++;
    }

    static void Near(double actual, double expected, string label, double tolerance = 1e-9)
    {
        Check(Math.Abs(actual - expected) <= tolerance, label + ": got " + actual);
    }

    static TileSelection Sample(double lat, double lon, int max = 3)
    {
        return TileSelection.Select(Earth, lat, lon, 250000, 60, 1080, 256, max);
    }

    static void Body(double radius, double spacing, int distantLevel)
    {
        // 4096 by 2048 color references in evidence/world-maps.csv.
        var close = TileSelection.Select(radius, 0, 0, 1000, 60, 1080, 256, 3);
        Check(close.Level == 3, "source ceiling");
        Near(close.MetresPerTexel, spacing, "equatorial spacing", 0.005);
        var far = TileSelection.Select(radius, 0, 0, 10000000, 60, 1080, 256, 3);
        Check(far.Level == distantLevel, "body-dependent level");
        Near(far.MetresPerPixel, 10691.67165, "projected footprint", 0.00001);
        Check(far.MetresPerTexel <= far.MetresPerPixel &&
              far.MetresPerTexel * 2 > far.MetresPerPixel, "coarsest sufficient level");
    }

    static void Coordinates()
    {
        foreach (double lon in new double[] { -540, -180, 180, 540 })
        {
            var seam = Sample(0, lon);
            Check(seam.X == 0 && seam.Y == 4 && seam.U == 0 && seam.V == 0, "wrapped seam");
        }
        var west = Sample(0, 179.999);
        var east = Sample(0, -179.999);
        Check(west.X == 15 && east.X == 0, "seam neighbors");
        Near(west.U + east.U, 1, "symmetric seam");
        var north = Sample(90, 75);
        var south = Sample(-90, -45);
        Check(north.X == 0 && north.U == 0 && north.Y == 0 && north.V == 0, "north pole");
        Check(south.X == 0 && south.U == 0 && south.Y == 7 && south.V == 1, "south pole");
        var root = south.Resolve((level, x, y) => level == 0).Value;
        Check(root.Y == 0 && root.V == 1, "south edge in root");
        Check(Sample(89.999, 90, 12).Level == 9, "polar convergence");
        Check(Sample(0, 0, 0).X == 1, "second root");
    }

    static void Residency()
    {
        var cape = Sample(28.5, -80.6, 12);
        Check(cape.Level == 9 && cape.X == 282 && cape.Y == 174, "Cape request");
        Near(cape.U, 0.737777777778, "Cape U");
        Near(cape.V, 0.933333333333, "Cape V");
        int probes = 0;
        var fallback = cape.Resolve((level, x, y) => {
            Check(level == 9 - probes++, "probe order");
            return (level == 3 && x == 4 && y == 2) || level == 0;
        }).Value;
        Check(probes == 7 && fallback.Level == 3, "nearest resident ancestor");
        Near(fallback.U, 0.417777777778, "ancestor U");
        Near(fallback.V, 0.733333333333, "ancestor V");
        Near(fallback.MetresPerTexel, 9772.99, "ancestor spacing", 0.005);
        Near(fallback.MetresPerPixel, cape.MetresPerPixel, "fixed footprint");
        Check(cape.Resolve((l, x, y) => true).Value.Level == 9, "resident child");
        Check(!cape.Resolve((l, x, y) => x == 1 && l == 0).HasValue, "unrelated root");
    }

    static void Reject(Action request, string parameter)
    {
        try { request(); }
        catch (ArgumentException ex)
        {
            Check(ex.ParamName == parameter, "wrong rejected parameter for " + parameter);
            return;
        }
        throw new Exception("Accepted invalid " + parameter);
    }

    static void Main()
    {
        Body(Earth, 9772.99, 3);
        Body(1737100, 2664.68, 1);
        Body(3375800, 5178.41, 2);
        Coordinates();
        Residency();
        Check(TileSelection.Select(Earth, 0, 0, 250000, 60, 1080, 512, 12).Level == 8, "tile size");
        Check(TileSelection.Select(Earth, 0, 0, 1e9, 60, 1080, 256, 12).Level == 0, "distant root");
        Reject(() => Sample(91, 0), "latitudeDegrees");
        Reject(() => Sample(double.NaN, 0), "latitudeDegrees");
        Reject(() => Sample(0, double.PositiveInfinity), "longitudeDegrees");
        Reject(() => Sample(0, 0, -1), "maxLevel");
        Reject(() => Sample(0, 0, 30), "maxLevel");
        Reject(() => TileSelection.Select(0, 0, 0, 1, 60, 1080, 256, 3), "radiusMetres");
        Reject(() => TileSelection.Select(Earth, 0, 0, -1, 60, 1080, 256, 3), "rangeMetres");
        Reject(() => TileSelection.Select(Earth, 0, 0, 1, 180, 1080, 256, 3), "verticalFovDegrees");
        Reject(() => TileSelection.Select(Earth, 0, 0, 1, 60, 0, 256, 3), "viewportHeight");
        Reject(() => TileSelection.Select(Earth, 0, 0, 1, 60, 1080, 0, 3), "tileSize");
        Reject(() => Sample(0, 0).Resolve(null), "isResident");
        Console.WriteLine("Tile selection: " + checks + " checks passed");
    }
}
