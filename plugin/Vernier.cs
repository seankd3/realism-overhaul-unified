using System;
using System.IO;
using System.Linq;
using UnityEngine;

namespace ROUnified
{
    // Called by ModuleManager after the model database is available and before
    // PartLoader binds the texture replacements on the individual engine models.
    public static class Vernier
    {
        const string Diffuse = "ksp_r_microEngine_diff";
        const string Target = "Squad/Parts/Engine/liquidEngineLV-1R/" + Diffuse;
        const string Source = "Squad/zDeprecated/Parts/Engine/liquidEngineLV-1R_v1/" + Diffuse;

        static bool NeedsMap(ConfigNode part)
        {
            switch (part.GetValue("name"))
            {
                case "RO-KTDU5A": case "RO-KTDU417": case "RO_KVD1":
                    return part.GetNodes("MODEL").Any(model =>
                        model.GetValue("model") == "RealismOverhaul/Models/KVDvernStock" &&
                        model.GetValues("texture").Contains(Diffuse + ", " + Target));
                default: return false;
            }
        }

        static void MissingMap()
        {
            Debug.LogWarning("[ROUnified] Stock vernier DDS missing or unsupported. Check GameData/" + Source + ".dds");
        }

        public static void ModuleManagerPostLoad()
        {
            var db = GameDatabase.Instance;
            if (db == null || db.ExistsTexture(Target) || !db.GetConfigNodes("PART").Any(NeedsMap)) return;
            Texture2D map = null;
            try
            {
                // This stock folder is normally excluded from KSP's database.
                // Only accept the original 256px DXT1 layout and full mip chain.
                var file = new FileInfo(Path.Combine(KSPUtil.ApplicationRootPath, "GameData/" + Source + ".dds"));
                if (!file.Exists || file.Length != 43832) { MissingMap(); return; }
                var data = File.ReadAllBytes(file.FullName);
                if (BitConverter.ToInt32(data,0) != 0x20534444 || BitConverter.ToInt32(data,4) != 124 ||
                    BitConverter.ToInt32(data,12) != 256 || BitConverter.ToInt32(data,16) != 256 ||
                    BitConverter.ToInt32(data,28) != 9 || BitConverter.ToInt32(data,84) != 0x31545844) { MissingMap(); return; }
                var pixels = new byte[data.Length - 128];
                Buffer.BlockCopy(data,128,pixels,0,pixels.Length);
                map = new Texture2D(256,256,TextureFormat.DXT1,true) { name = Target };
                map.LoadRawTextureData(pixels);
                map.Apply(false,true);
                db.databaseTexture.Add(new GameDatabase.TextureInfo(db.GetTextureFile(Source),map,false,false,true)
                    { name = Target });
                Debug.Log("[ROUnified] Restored stock vernier diffuse from " + Source);
            }
            catch (Exception e)
            {
                if (map != null) UnityEngine.Object.Destroy(map);
                Debug.LogWarning("[ROUnified] Could not load stock vernier diffuse (" + e.GetType().Name + ")");
            }
        }
    }
}
