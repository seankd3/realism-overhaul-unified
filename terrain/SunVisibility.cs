using System;

namespace ROUnified.Terrain
{
    public static class SunVisibility
    {
        // Visible fraction of a uniformly bright Sun behind one opaque foreground
        // disc. Supply apparent angular radii and centre separation in radians
        // from the same observer and time. The caller checks foreground ordering.
        // Planar angular disc areas approximate small angles, with no spherical
        // distortion correction, limb darkening, atmosphere or other occluders.
        public static double Fraction(double sunRadiusRadians, double occultorRadiusRadians,
                                      double separationRadians)
        {
            if (!(sunRadiusRadians > 0 && sunRadiusRadians <= Math.PI / 2))
                throw new ArgumentOutOfRangeException(nameof(sunRadiusRadians));
            if (!(occultorRadiusRadians >= 0 && occultorRadiusRadians <= Math.PI / 2))
                throw new ArgumentOutOfRangeException(nameof(occultorRadiusRadians));
            if (!(separationRadians >= 0 && separationRadians <= Math.PI))
                throw new ArgumentOutOfRangeException(nameof(separationRadians));

            double small = Math.Min(sunRadiusRadians, occultorRadiusRadians);
            double large = Math.Max(sunRadiusRadians, occultorRadiusRadians);
            double d = separationRadians;
            // When small is below the precision of large, d == large still
            // means the limb runs through the centre of the smaller disc.
            if (small == 0 || d - large >= small) return 1;

            double ratio = small / large;
            double annulus = ratio < 0.5 ? 1 - ratio * ratio : (large - small) / large * (1 + ratio);
            bool transit = occultorRadiusRadians < sunRadiusRadians;
            if (d < small ? d <= large - small : large - d >= small) return transit ? annulus : 0;

            // Work in units of the smaller radius. The chord lies at x towards
            // the larger centre and has half-length y. Factor the difference
            // of the two most nearly equal squared lengths before dividing.
            double t = d / small;
            double x = d < small
                ? (t - (large - small) / d * (1 + large / small)) / 2
                : ((d - large) / small * (1 + large / d) + small / d) / 2;
            x = Math.Max(-1, Math.Min(1, x));
            double y = Math.Sqrt((1 - x) * (1 + x));

            double exposed;
            if (d < small)
            {
                // Nearly concentric discs can have almost identical segments.
                // Use the angle between their radii at the intersection and
                // the difference of squared radii instead of subtracting areas.
                double angle = Math.Atan2(t * y, 1 - t * x);
                double delta = (large - small) / small;
                exposed = angle + t * y - delta * (2 + delta) * Math.Atan2(y, t - x);
            }
            else
            {
                // Subtract the large disc's cap from the far side of the small disc.
                exposed = Segment(-x, y) - Segment(t - x, y);
            }

            double fraction = Math.Max(0, Math.Min(1, exposed / Math.PI));
            return transit ? Math.Min(1, annulus + ratio * ratio * fraction) : fraction;
        }

        // Area cut off by a chord at signed distance x with half-length y.
        private static double Segment(double x, double y)
        {
            if (x > 100 * y)
            {
                // Expand in y/x to avoid cancellation at grazing contact and
                // squaring a very large radius when the limb is nearly straight.
                double z = y / x;
                return y * y * z * (2.0 / 3 - z * z * (2.0 / 15 - z * z * 2.0 / 35));
            }
            return (x * x + y * y) * Math.Atan2(y, x) - x * y;
        }
    }
}
