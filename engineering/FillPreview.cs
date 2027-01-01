using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;

namespace ROUnified
{
    // One resolved engine and one tank. The caller must establish compatibility,
    // choose the engine and classify resources before requesting a preview.
    public static class FillPreview
    {
        public sealed class Resource
        {
            public string Name { get; }
            public double UnitsPerLitre { get; }
            public double? Ratio { get; }
            public double Amount { get; }
            public double Capacity { get; }

            Resource(string name, double unitsPerLitre, double? ratio, double amount, double capacity)
            {
                Name = name;
                UnitsPerLitre = unitsPerLitre;
                Ratio = ratio;
                Amount = amount;
                Capacity = capacity;
            }

            public static Resource Main(string name, double ratio, double unitsPerLitre)
            {
                return new Resource(name, unitsPerLitre, ratio, 0, 0);
            }

            // Preserve the entire allocation, including empty pressurant headroom.
            public static Resource Reserved(string name, double amount, double capacity, double unitsPerLitre)
            {
                return new Resource(name, unitsPerLitre, null, amount, capacity);
            }
        }

        static bool Positive(double value)
        {
            return value > 0 && !double.IsInfinity(value);
        }

        // capacityLitres includes listed reservations. If already deducted, omit
        // those rows. The result contains main propellant targets in units only.
        public static bool TryCalculate(double capacityLitres, IReadOnlyList<Resource> resources,
            out IReadOnlyDictionary<string, double> targets)
        {
            targets = null;
            if (!Positive(capacityLitres) || resources == null) return false;

            var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            double reservedLitres = 0, litresPerPortion = 0;
            foreach (var resource in resources)
            {
                if (resource == null || string.IsNullOrWhiteSpace(resource.Name) ||
                    resource.Name.Trim() != resource.Name || !names.Add(resource.Name) ||
                    !Positive(resource.UnitsPerLitre)) return false;

                if (resource.Ratio.HasValue)
                {
                    double litres = resource.Ratio.Value / resource.UnitsPerLitre;
                    if (!Positive(litres)) return false;
                    litresPerPortion += litres;
                }
                else
                {
                    if (!Positive(resource.Capacity) || !(resource.Amount >= 0 &&
                        resource.Amount <= resource.Capacity)) return false;
                    double litres = resource.Capacity / resource.UnitsPerLitre;
                    if (!Positive(litres)) return false;
                    reservedLitres += litres;
                }
            }

            double availableLitres = capacityLitres - reservedLitres;
            // Rounded divisions and sums can leave a phantom remainder in a full tank.
            const double relativePrecision = 2.2204460492503131e-16;
            if (availableLitres <= capacityLitres * relativePrecision * resources.Count) return false;
            if (!Positive(litresPerPortion)) return false;
            double portions = availableLitres / litresPerPortion;
            if (!Positive(portions)) return false;

            var amounts = new Dictionary<string, double>(StringComparer.Ordinal);
            foreach (var resource in resources)
            {
                if (!resource.Ratio.HasValue) continue;
                double units = portions * resource.Ratio.Value;
                if (!Positive(units)) return false;
                amounts.Add(resource.Name, units);
            }
            targets = new ReadOnlyDictionary<string, double>(amounts);
            return true;
        }
    }
}
