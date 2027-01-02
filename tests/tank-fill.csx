// Disposable Retooled VAB only. Drive the tank menu and let RealFuels own every edit.
var root = KSPUtil.ApplicationRootPath;
var dir = root+"../../run/retooled/";
if (HighLogic.LoadedScene != GameScenes.EDITOR || EditorDriver.editorFacility != EditorFacility.VAB ||
    HighLogic.SaveFolder != "rou-sandbox" || HighLogic.CurrentGame.Mode != Game.Modes.SANDBOX ||
    !System.IO.Directory.Exists(root+"GameData/Retooled") || !System.IO.Directory.Exists(dir))
    throw new InvalidOperationException("Expected the isolated Retooled rou-sandbox VAB");

var path = dir+"tank-fill.txt";
System.IO.File.WriteAllText(path,"Reloading Propellant test.craft\n");
var log = new Action<string>(line=>System.IO.File.AppendAllText(path,line+"\n"));
try {
    var previous = EditorLogic.fetch.ship.parts.ToArray();
    EditorLogic.LoadShipFromFile(root+"Ships/VAB/Propellant test.craft");
    await Wait.RealSeconds(6);
    var tank = new Func<Part>(()=>EditorLogic.fetch.ship.parts.Single(p=>p.name=="Rockomax32.BW"));
    var motor = EditorLogic.fetch.ship.parts.Single(p=>p.name=="RO-LR-89");
    if (previous.Any(p=>ReferenceEquals(p,motor) || ReferenceEquals(p,tank())) || motor.parent!=tank() ||
        !tank().Modules.Contains("ModuleFuelTanks") || !tank().Modules.Contains("ROUFill"))
        throw new Exception("Expected a freshly loaded Rockomax32_BW with RealFuels, ROUFill and LR-89");
    var engine = (ModuleEngines)motor.Modules["ModuleEnginesRF"];
    var main = engine.propellants.Where(p=>!p.ignoreForIsp && p.ratio>0 && p.resourceDef.density>0).ToArray();
    log(motor.name+" main ratios = "+string.Join(", ",main.Select(p=>p.name+" "+p.ratio.ToString("R"))));
    if (main.Length!=2) throw new Exception("Expected two LR-89 main propellants");

    var snapshot = new Func<string>(() => {
        var rows = new List<string>();
        foreach (var part in EditorLogic.fetch.ship.parts)
            foreach (PartResource r in part.Resources)
                rows.Add(part.name+" "+r.resourceName+" "+r.amount.ToString("R")+"/"+r.maxAmount.ToString("R")+" flow="+r.flowState);
        return string.Join(", ",rows.OrderBy(s=>s));
    });
    var button = new Func<string,UIPartActionButton>(name=>{
        var fill = tank().Modules["ROUFill"];
        return tank().PartActionWindow.ListItems.OfType<UIPartActionButton>().SingleOrDefault(b=>
            b.PartModule==fill && b.Evt==fill.Events[name] && b.gameObject.activeInHierarchy);
    });
    var record = new Func<string,System.Threading.Tasks.Task>(async label=>{
        await Wait.RealSeconds(1);
        var fill = tank().Modules["ROUFill"];
        log(label+" backups="+ShipConstruction.backups.Count+" resources="+snapshot());
        var lines = tank().PartActionWindow.ListItems.OfType<UIPartActionFieldItem>()
            .Where(item=>item.PartModule==fill && item.gameObject.activeInHierarchy)
            .Select(item=>item.Field).Where(f=>new[]{"fuel1","fuel2","fuel3"}.Contains(f.name)).ToList();
        log("Visible preview = "+string.Join(" | ",lines.Select(f=>f.guiName+" "+f.GetStringValue(fill,false))));
        await Screenshot.Capture(dir+"tank-fill-"+label+".png");
        var preview = label.StartsWith("preview");
        if (lines.Count!=(preview ? main.Length : 0) || lines.Any(f=>string.IsNullOrWhiteSpace(f.GetStringValue(fill,false))) ||
            (button("Apply")!=null)!=preview || (button("Cancel")!=null)!=preview)
            throw new Exception("Unexpected tank menu at "+label);
    });

    var initial = snapshot();
    int backups = ShipConstruction.backups.Count;
    UIPartActionController.Instance.SpawnPartActionWindow(tank());
    await record("initial");
    foreach (var stage in new[]{"preview-1","cancel","preview-2"}) {
        var row = button(stage=="cancel" ? "Cancel" : "Preview");
        if (row==null) throw new Exception("Missing tank button for "+stage);
        row.OnClick();
        await record(stage);
        if (snapshot()!=initial || ShipConstruction.backups.Count!=backups)
            throw new Exception(stage+" changed resources or history");
    }

    // Deliver the second click before the menu rebuilds.
    var apply = button("Apply");
    apply.OnClick();
    var applied = snapshot();
    int after = ShipConstruction.backups.Count;
    log("apply backups="+after+" resources="+applied);
    apply.OnClick();
    await record("apply-twice");
    if (applied==initial || snapshot()!=applied || ShipConstruction.backups.Count!=after)
        throw new Exception("Apply failed or the repeated click changed resources or history");
    var loads = main.Select(p=>tank().Resources.Get(p.id)).ToArray();
    if (loads.Any(r=>r==null || !(r.amount>0) || r.amount!=r.maxAmount))
        throw new Exception("Expected two full main propellants");
    double error = loads[0].amount*main[1].ratio/(loads[1].amount*main[0].ratio)-1;
    log("Relative mixture error = "+error.ToString("R"));
    if (!(Math.Abs(error)<1e-6)) throw new Exception("Wrong LR-89 mixture");

    // Retooled's UndoRedoInputUpdate calls RestoreState(-1/+1), replacing the ship.
    var restore = typeof(EditorLogic).GetMethod("RestoreState",System.Reflection.BindingFlags.Instance |
        System.Reflection.BindingFlags.NonPublic);
    foreach (int step in new[]{-1,1}) {
        var label = step<0 ? "undo" : "redo";
        restore.Invoke(EditorLogic.fetch,new object[]{step});
        await Wait.RealSeconds(2);
        UIPartActionController.Instance.SpawnPartActionWindow(tank());
        await record(label);
        if (snapshot()!=(step<0 ? initial : applied)) throw new Exception(label+" resource mismatch");
    }
    log("PASS");
} catch (Exception ex) {
    log("FAIL "+ex);
    throw;
}
return System.IO.File.ReadAllText(path);
