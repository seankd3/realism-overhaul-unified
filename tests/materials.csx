// Read shared prefab bindings, including inactive renderers. Never instantiate materials or read pixels.
if (HighLogic.SaveFolder != "rou-sandbox" || HighLogic.LoadedScene != GameScenes.EDITOR)
    throw new InvalidOperationException("Expected the RO Unified test sandbox in the editor");
var referenceIds = new[] {
    "RO-LR-89", "RO-KTDU5A", "RO-KTDU417", "RO_KVD1", "dockingPort2", "dockingPortLateral",
    "ServiceModule25", "kv2Pod", "kv3Pod", "KzProcFairingSide1", "KzProcFairingSide1_TU",
    "ROT-GenericTank-Separate", "ROT-AtlasTank-Balloon"
};
var slots = new[]{"_MainTex","_BaseMap","_BumpMap","_NormalMap","_MaskTex","_MaskMap"};
var rows = new List<string>{"part,loaded,renderer,mesh,material,shader,slot,texture,width,height,state"};
var csv = new Func<string,string>(s => "\"" + (s ?? "").Replace("\"","\"\"") + "\"");
foreach (var id in referenceIds) {
    var entry = PartLoader.LoadedPartsList.FirstOrDefault(a => a.name == id.Replace('_','.'));
    var prefix = csv(id)+","+csv(entry==null ? "" : entry.name)+",";
    if (entry==null || entry.partPrefab==null) {
        rows.Add(prefix+",,,,,,,,"+(entry==null ? "missing part" : "missing prefab"));
        continue;
    }
    var before = rows.Count;
    foreach (var renderer in entry.partPrefab.GetComponentsInChildren<Renderer>(true)) {
        var skin = renderer as SkinnedMeshRenderer;
        var filter = renderer.GetComponent<MeshFilter>();
        var mesh = skin!=null ? skin.sharedMesh : filter!=null ? filter.sharedMesh : null;
        var model = prefix+csv(renderer.name)+","+csv(mesh==null ? "" : mesh.name)+",";
        foreach (var mat in renderer.sharedMaterials) {
            if (mat==null) {
                rows.Add(model+",,,,,,missing material");
                continue;
            }
            var signature = model+csv(mat.name)+","+csv(mat.shader==null ? "" : mat.shader.name)+",";
            var start = rows.Count;
            foreach (var slot in slots) {
                if (mat.shader==null || !mat.HasProperty(slot)) continue;
                var tex = mat.GetTexture(slot);
                rows.Add(signature+slot+","+(tex==null ? ",,,unbound" :
                    csv(tex.name)+","+tex.width+","+tex.height+",bound"));
            }
            if (rows.Count==start) rows.Add(signature+",,,,"+(mat.shader==null ? "missing shader" : "no matching slots"));
        }
    }
    if (rows.Count==before) rows.Add(prefix+",,,,,,,,no prefab materials");
}
var materialDir = KSPUtil.ApplicationRootPath+"../../run/retooled/";
System.IO.Directory.CreateDirectory(materialDir);
System.IO.File.WriteAllLines(materialDir+"materials.csv",rows);
return "Material capture: "+(rows.Count-1)+" rows for "+referenceIds.Length+" requested parts";
