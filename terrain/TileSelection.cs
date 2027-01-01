using System;

namespace ROUnified.Terrain
{
    public struct TileSelection
    {
        public readonly int Level, X, Y;
        public readonly double U, V;
        public readonly double MetresPerTexel, MetresPerPixel;

        private TileSelection(int level, int x, int y, double u, double v,
                              double metresPerTexel, double metresPerPixel)
        {
            Level = level;
            X = x;
            Y = y;
            U = u;
            V = v;
            MetresPerTexel = metresPerTexel;
            MetresPerPixel = metresPerPixel;
        }

        private static void RequirePositive(double value, string name)
        {
            if (!(value > 0) || double.IsInfinity(value))
                throw new ArgumentOutOfRangeException(name);
        }

        public static TileSelection Select(double radiusMetres, double latitudeDegrees,
            double longitudeDegrees, double rangeMetres, double verticalFovDegrees,
            int viewportHeight, int tileSize, int maxLevel)
        {
            RequirePositive(radiusMetres, "radiusMetres");
            RequirePositive(rangeMetres, "rangeMetres");
            if (!(latitudeDegrees >= -90 && latitudeDegrees <= 90))
                throw new ArgumentOutOfRangeException("latitudeDegrees");
            if (double.IsNaN(longitudeDegrees) || double.IsInfinity(longitudeDegrees))
                throw new ArgumentOutOfRangeException("longitudeDegrees");
            if (!(verticalFovDegrees > 0 && verticalFovDegrees < 180))
                throw new ArgumentOutOfRangeException("verticalFovDegrees");
            if (viewportHeight <= 0) throw new ArgumentOutOfRangeException("viewportHeight");
            if (tileSize <= 0) throw new ArgumentOutOfRangeException("tileSize");
            if (maxLevel < 0 || maxLevel > 29) throw new ArgumentOutOfRangeException("maxLevel");

            double pixel = rangeMetres * (2 * Math.Tan(verticalFovDegrees * (Math.PI / 360)) / viewportHeight);
            RequirePositive(pixel, "rangeMetres");
            // North-south spacing bounds both axes even where meridians converge.
            double texel = radiusMetres * (Math.PI / tileSize);
            RequirePositive(texel, "radiusMetres");
            int level = 0;
            while (texel > pixel && level < maxLevel)
            {
                texel *= 0.5;
                level++;
            }

            double lon = longitudeDegrees % 360;
            if (lon >= 180) lon -= 360;
            if (lon < -180) lon += 360;
            if (Math.Abs(latitudeDegrees) == 90) lon = -180;

            int rows = 1 << level;
            double column = (lon + 180) / 180 * rows;
            double row = (90 - latitudeDegrees) / 180 * rows;
            // Keep the south edge and any rounded eastern edge in the last tile.
            int x = Math.Min((int)column, 2 * rows - 1);
            int y = Math.Min((int)row, rows - 1);
            return new TileSelection(level, x, y, column - x, row - y, texel, pixel);
        }

        public TileSelection? Resolve(Func<int, int, int, bool> isResident)
        {
            if (isResident == null) throw new ArgumentNullException("isResident");
            TileSelection tile = this;
            while (!isResident(tile.Level, tile.X, tile.Y))
            {
                if (tile.Level == 0) return null;
                // Low index bits identify the child's quadrant in its parent.
                tile = new TileSelection(tile.Level - 1, tile.X / 2, tile.Y / 2,
                    ((tile.X & 1) + tile.U) / 2, ((tile.Y & 1) + tile.V) / 2,
                    tile.MetresPerTexel * 2, tile.MetresPerPixel);
            }
            return tile;
        }
    }
}
