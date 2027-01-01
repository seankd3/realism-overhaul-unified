using UnityEngine;
using System.Linq;

namespace ROUnified
{
    [KSPAddon(KSPAddon.Startup.MainMenu, true)]
    public sealed class Catalog : MonoBehaviour
    {
        void Start()
        {
            if (!AssemblyLoader.loadedAssemblies.Any(a => a.name == "RealFuels")) return;
            bool ro = AssemblyLoader.loadedAssemblies.Any(a => a.name == "RealismOverhaul");
            int indexed = 0, named = 0, credited = 0;
            foreach (var part in PartLoader.LoadedPartsList)
            {
                if (part == null || part.partConfig == null) continue;
                EngineSearch search = null;
                if (ro)
                {
                    // PartLoader consumes "name" from partConfig. The URL retains
                    // the exact identifier, including underscores lost in part.name.
                    string url = part.partUrl;
                    string id = string.IsNullOrEmpty(url) ? part.name : url.Substring(url.LastIndexOf('/') + 1);
                    string title = Hardware.Title(id, part.title);
                    if (title != part.title)
                    {
                        search = new EngineSearch(part.tags);
                        search.Include(part.title);
                        part.title = title;
                        named++;
                    }
                    string description = Hardware.Description(part.description);
                    if (description != part.description)
                    {
                        part.description = description;
                        credited++;
                    }
                }
                foreach (var module in part.partConfig.GetNodes("MODULE"))
                {
                    string type = module.GetValue("name");
                    if (type != "ModuleEngineConfigs" && type != "ModuleHybridEngine") continue;
                    foreach (var config in module.GetNodes("CONFIG"))
                    {
                        if (search == null) search = new EngineSearch(part.tags);
                        search.Include(config.GetValue("name"));
                    }
                }
                if (search == null) continue;
                var tags = search.ToString();
                if (tags == part.tags) continue;
                part.tags = tags;
                indexed++;
            }
            Debug.Log("[ROUnified] Catalog labels " + named + ", source credits " + credited +
                      ", searchable entries updated " + indexed);
        }
    }
}
