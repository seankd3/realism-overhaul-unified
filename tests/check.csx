// Disposable VAB fixture only. Changes resource amounts and flow locks in memory.
if (HighLogic.SaveFolder != "rou-sandbox" || HighLogic.LoadedScene != GameScenes.EDITOR)
    throw new InvalidOperationException("Expected the RO Unified test sandbox in the editor");
var log = new List<string>();
var isRO = System.IO.Directory.Exists(KSPUtil.ApplicationRootPath+"GameData/RealismOverhaul");
var isRetooled = System.IO.Directory.Exists(KSPUtil.ApplicationRootPath+"GameData/Retooled");
var dir = KSPUtil.ApplicationRootPath + "../../run/" + (isRetooled ? "retooled/" : isRO ? "ro/" : "");
System.IO.Directory.CreateDirectory(dir);
var ship = EditorLogic.fetch.ship;
var engineParts = ship.parts.Where(p => p.Modules.Contains("ModuleEnginesRF")).ToList();
log.Add("RF engines: "+string.Join(", ",engineParts.Select(p=>p.name)));
var part = isRO ? engineParts.First() : engineParts.FirstOrDefault(p=>p.name.Contains("liquidEngine1-2") || p.name.Contains("Mainsail")) ?? engineParts.First(p=>p.FindModuleImplementing<ModuleEngines>().propellants.Count==2);
var engine = part.FindModuleImplementing<ModuleEngines>();
var module = part.Modules["ROUPropellant"];
var field = module.Fields["supply"];
var props = engine.propellants.Where(p=>p.ratio>0 && p.resourceDef.density>0).ToList();
log.Add("Engine: "+part.name+" fuels = "+string.Join(", ",props.Select(p=>p.name)));
var report = KSP.UI.Screens.EngineersReport.Instance;
var flags = System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic;
var rf = part.Modules["ModuleEngineConfigs"];
var running = rf.GetType().GetField("showRFGUI",flags);
var parts = PartLoader.LoadedPartsList;
if (isRO) {
    var verniers = new List<string>();
    var stock = GameDatabase.Instance.GetTexture("Squad/Parts/Engine/liquidEngineLV-1R/ksp_r_microEngine_diff",false);
    foreach (var id in new[]{"RO-KTDU5A","RO-KTDU417","RO_KVD1"}) {
        var entry = parts.FirstOrDefault(a=>a.name==id.Replace('_','.'));
        if (entry==null || entry.partPrefab==null) continue;
        int bound=0;
        foreach (var renderer in entry.partPrefab.GetComponentsInChildren<Renderer>(true)) {
            foreach (var material in renderer.sharedMaterials) {
                if (material==null || !material.HasProperty("_MainTex")) continue;
                var map=material.GetTexture("_MainTex");
                if (map==null) continue;
                if (map==stock && map.width==256 && map.height==256) bound++;
                verniers.Add(id+" | "+renderer.name+" | "+material.shader.name+" | "+map.name+" | "+map.width+"x"+map.height);
            }
        }
        log.Add(id+" stock verniers = "+bound);
    }
    System.IO.File.WriteAllLines(dir+"verniers.txt",verniers);
    foreach (var id in new[]{"dockingPort2","dockingPortLateral","ServiceModule25","kv2Pod","kv3Pod"}) {
        var entry = parts.FirstOrDefault(a=>a.name==id);
        if (entry!=null) log.Add("Catalog "+id+" = "+entry.title);
    }
    foreach (var t in GameParameters.ParameterTypes) {
        string setting = t.Name=="RFGameParameters" ? "autoOpenEngineGUI" : t.Name=="CTB" ? "showPopup" : null;
        if (setting==null) continue;
        var original = HighLogic.CurrentGame.Parameters.CustomParams(t);
        log.Add(setting+" = "+t.GetField(setting,flags).GetValue(original));
    }
}
var registered = new List<PreFlightTests.IDesignConcern>();
if (report != null) {
    var wrappers = (System.Collections.IEnumerable) report.GetType().GetField("tests",flags).GetValue(report);
    foreach (var wrapper in wrappers) {
        var test = (PreFlightTests.IDesignConcern)wrapper.GetType().GetProperty("test",flags).GetValue(wrapper,null);
        if (test.GetType().FullName=="ROUnified.SupplyConcern") registered.Add(test);
    }
}
log.Add("Registered supply checks = "+registered.Count);
var concern = registered.FirstOrDefault();
UIPartActionController.Instance.SpawnPartActionWindow(part);
await Wait.RealSeconds(1.5);
log.Add("Auto-opened setup = "+running.GetValue(rf));
log.Add("Feed label = "+field.guiName);
log.Add("Condition label = "+engine.Fields["propellantStatus"].guiName);
log.Add("Selector = "+rf.Fields["showRFGUI"].guiName);
var intro = UnityEngine.Object.FindObjectsOfType<MonoBehaviour>().FirstOrDefault(x=>x.GetType().FullName=="ToolbarControl_NS.IntroWindowClass");
var popup = UnityEngine.Object.FindObjectsOfType<MonoBehaviour>().FirstOrDefault(x=>x.GetType().FullName=="ClickThroughFix.OneTimePopup");
var staticFlags = System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static;
log.Add("Toolbar tour = "+(intro!=null && (bool)intro.GetType().GetField("showHelp",staticFlags).GetValue(null)));
log.Add("Focus tour = "+(popup!=null && (bool)popup.GetType().GetField("visible",flags).GetValue(popup)));
System.IO.File.WriteAllLines(dir+"checks.txt",log);
await Screenshot.Capture(dir+"first-open.png");
log.Add("Supply group = "+(field.group==null?"none":field.group.name));
foreach (BaseField f in engine.Fields)
    if (f.guiActiveEditor && f.group != null) log.Add(f.name+" group = "+f.group.name);
var groups = part.PartActionWindow.GetComponentsInChildren<UIPartActionGroup>(true);
var main = groups.FirstOrDefault(g => (string)typeof(UIPartActionGroup).GetField("groupName",flags).GetValue(g)=="ModuleEnginesRF");
var detail = groups.FirstOrDefault(g => (string)typeof(UIPartActionGroup).GetField("groupName",flags).GetValue(g)=="ROUEngineDetails");
var collapsed = typeof(UIPartActionGroup).GetField("isContentCollapsed",flags);
if (main!=null) log.Add("Engine collapsed = "+collapsed.GetValue(main));
if (detail!=null) log.Add("Details collapsed = "+collapsed.GetValue(detail));
// Keep the test camera and the report unobstructed after recording the default.
var panel = part.PartActionWindow.transform;
panel.localPosition = new Vector3(-405f,245f,panel.localPosition.z);
if (report!=null && report.appLauncherButton!=null) report.appLauncherButton.SetTrue(true);
await Wait.RealSeconds(1);
var supply = new Func<string>(()=>field.GetStringValue(module,false));
var record = new Action<string>(label=>{
    string result = concern==null ? "unregistered" : concern.GetAffectedParts().Contains(part).ToString();
    int rows = part.PartActionWindow==null ? 0 : part.PartActionWindow.ListItems.Count(x=>x.PartModule==module);
    log.Add(label+" = "+supply()+" / highlighted = "+result+" / PAW rows = "+rows);
    System.IO.File.WriteAllLines(dir+"checks.txt",log);
});
record("initial");
await Screenshot.Capture(dir+"vab.png");
var resources = new List<PartResource>();
foreach (var p in props) {
    foreach (var tank in ship.parts) {
        var res = tank.Resources.Get(p.id);
        if (res!=null) {res.amount=0; res.flowState=true;}
    }
    var r=part.parent.Resources.Get(p.id);
    if (r==null) {
        var cfg=new ConfigNode("RESOURCE");
        cfg.AddValue("name",p.name);
        cfg.AddValue("amount",0);
        cfg.AddValue("maxAmount",p.ratio*100);
        r=part.parent.AddResource(cfg);
    }
    r.maxAmount=p.ratio*100;
    r.amount=r.maxAmount;
    r.flowState=true;
    resources.Add(r);
}
var update = new Action(()=>{ship.UpdateResourceSets(); GameEvents.onEditorShipModified.Fire(ship);});
update();
await Wait.RealSeconds(1.5);
record("full");
await Screenshot.Capture(dir+"full.png");
resources[0].amount *= .5;
update();
await Wait.RealSeconds(1.5);
record("half");
resources[0].amount=0;
update();
await Wait.RealSeconds(1.5);
record("empty");
await Screenshot.Capture(dir+"empty.png");
foreach (var tank in ship.parts) {
    var res = tank.Resources.Get(props[0].id);
    if (res!=null) res.flowState=false;
}
update();
await Wait.RealSeconds(1.5);
record("locked");
resources[0].flowState=true;
resources[0].amount=resources[0].maxAmount;
update();
await Wait.RealSeconds(1.5);
record("refilled");
if (report!=null && report.appLauncherButton!=null) report.appLauncherButton.SetFalse(true);
if (detail!=null) {
    detail.Expand();
    await Wait.RealSeconds(1);
    log.Add("Details open = "+(!(bool)collapsed.GetValue(detail)));
    record("expanded");
    await Screenshot.Capture(dir+"details.png");
}
rf.Fields["showRFGUI"].SetValue(true,rf);
await Wait.RealSeconds(.7);
log.Add("Manual setup = "+running.GetValue(rf));
await Screenshot.Capture(dir+"manual-setup.png");
rf.Fields["showRFGUI"].SetValue(false,rf);
System.IO.File.WriteAllLines(dir+"checks.txt",log);
if (isRO) {
    var match = typeof(KSP.UI.Screens.BasePartCategorizer).GetMethod("PartMatchesSearch",flags);
    foreach (var term in new[]{"xlr43-na-3","xlr43na3","unrelatednomatch991"}) {
        var terms = KSP.UI.Screens.BasePartCategorizer.SearchTagSplit(term);
        var hit = match.Invoke(KSP.UI.Screens.PartCategorizer.Instance,new object[]{part.partInfo,terms});
        log.Add("Editor search "+term+" = "+hit);
    }
    System.IO.File.WriteAllLines(dir+"checks.txt",log);
}
return string.Join("\n", log);
