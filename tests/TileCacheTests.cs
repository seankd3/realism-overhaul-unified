using System;
using ROUnified.Terrain;

class TileCacheTests
{
    static int checks;

    static void Check(bool condition, string label)
    {
        if (!condition) throw new Exception(label);
        checks++;
    }

    static TileSelection Cape(int maxLevel, double longitude = -80.6)
    {
        return TileSelection.Select(6371000, 28.5, longitude, 250000, 60, 1080, 256, maxLevel);
    }

    static void CapeFallback()
    {
        var cache = new TileCache(8);
        var fine = Cape(12);
        var coarse = Cape(3);
        var root = Cape(0);
        var global = new byte[3];
        var detail = new byte[3];
        byte[] data;
        Check(cache.TryStore("Earth", "color", root, new byte[2], true), "protect west root");
        Check(cache.TryStore("Earth", "color", coarse, global), "store parent");
        Check(cache.TryStore("Earth", "color", fine, detail), "store detail");
        var sample = cache.Resolve("Earth", "color", fine, out data).Value;
        Check(sample.Level == 9 && data == detail, "Cape detail");

        // A nearby request touches the same parent, leaving detail least recently used.
        var nearby = cache.Resolve("Earth", "color", Cape(12, -81.6), out data).Value;
        Check(nearby.Level == 3 && data == global, "neighbor reuses parent");
        Check(cache.TryStore("Moon", "color", coarse, new byte[3]), "cross-body pressure");
        sample = cache.Resolve("Earth", "color", fine, out data).Value;
        Check(sample.Level == 3 && sample.X == 4 && sample.Y == 2 && data == global, "Cape parent");
        Check(Math.Abs(sample.U - coarse.U) < 1e-9 && Math.Abs(sample.V - coarse.V) < 1e-9 &&
              sample.MetresPerPixel == fine.MetresPerPixel, "remap the requested point");
        Check(cache.TryStore("Mars", "color", coarse, new byte[6]), "evict two tiles");
        Check(cache.Count == 2 && cache.ResidentBytes == 8, "exact budget");
        Check(cache.Resolve("Earth", "color", fine, out data).Value.Level == 0, "protected root");
        Check(!cache.Resolve("Earth", "color", Cape(12, 80), out data).HasValue && data == null,
              "west root cannot serve east");
    }

    static void Isolation()
    {
        var cache = new TileCache(3);
        var tile = Cape(3);
        var earth = new byte[] { 1 };
        var moon = new byte[] { 2 };
        var height = new byte[] { 3 };
        byte[] data;
        Check(cache.TryStore("Earth", "color", tile, earth), "Earth color");
        Check(!cache.Resolve("Moon", "color", tile, out data).HasValue && data == null, "body miss");
        Check(!cache.Resolve("Earth", "height", tile, out data).HasValue && data == null, "layer miss");
        Check(cache.TryStore("Moon", "color", tile, moon), "Moon color");
        Check(cache.TryStore("Earth", "height", tile, height), "Earth height");
        Check(cache.Resolve("Moon", "color", tile, out data).HasValue && data == moon, "Moon hit");
        Check(cache.Resolve("Earth", "height", tile, out data).HasValue && data == height, "height hit");
        Check(cache.Resolve("Earth", "color", tile, out data).HasValue && data == earth, "color hit");
    }

    static void Admission()
    {
        var cache = new TileCache(7);
        var west = Cape(0);
        var east = Cape(0, 80);
        var parent = Cape(3);
        var fine = Cape(12);
        var global = new byte[3];
        var original = new byte[2];
        byte[] data;
        Check(cache.TryStore("Earth", "color", west, original, true), "west");
        Check(cache.TryStore("Earth", "color", east, new byte[2], true), "east");
        Check(cache.TryStore("Earth", "color", parent, global), "fill");
        Check(!cache.TryStore("Earth", "color", fine, new byte[4]), "protected budget");
        Check(!cache.TryStore("Earth", "color", parent, new byte[8]), "oversize replacement");
        Check(!cache.TryStore("Earth", "color", west, new byte[6]), "failed root replacement");
        Check(cache.Count == 3 && cache.ResidentBytes == 7, "failure preserves accounting");
        Check(cache.Resolve("Earth", "color", fine, out data).Value.Level == 3 && data == global,
              "failure preserves usable parent");
        Check(cache.Resolve("Earth", "color", west, out data).HasValue && data == original,
              "failure preserves root bytes");
        Check(cache.TryStore("Earth", "color", west, new byte[4]), "reuse old root budget");
        Check(cache.Count == 2 && cache.ResidentBytes == 6, "replacement counted once");
        Check(!cache.TryStore("Earth", "color", fine, new byte[2]), "replacement retains protection");
        Check(cache.Remove("Earth", "color", east) && !cache.Remove("Earth", "color", east),
              "release exactly once");
        Check(cache.TryStore("Earth", "color", fine, new byte[3]), "reuse released bytes");
        Check(cache.TryStore("Earth", "color", fine, new byte[1]) && cache.ResidentBytes == 5,
              "shrink detail");
        Check(!new TileCache(0).TryStore("Earth", "color", fine, new byte[1]), "zero budget");
        try { cache.TryStore("Earth", "color", fine, new byte[1], true); }
        catch (ArgumentException ex)
        {
            Check(ex.ParamName == "protectRoot", "reject protected detail");
            return;
        }
        throw new Exception("Accepted protected detail");
    }

    static void Main()
    {
        CapeFallback();
        Isolation();
        Admission();
        Console.WriteLine("Tile cache: " + checks + " checks passed");
    }
}
