// Run after the LR-89 checks in the same disposable sandbox.
if (HighLogic.SaveFolder != "rou-sandbox" || HighLogic.LoadedScene != GameScenes.EDITOR)
    throw new InvalidOperationException("Expected disposable sandbox in the editor");
var nitrogenLog = new List<string>();
var nitrogenPath = KSPUtil.ApplicationRootPath + "../../run/retooled/pressurant.txt";
EditorLogic.LoadShipFromFile(KSPUtil.ApplicationRootPath+"Ships/VAB/Pressurant test.craft");
await Wait.RealSeconds(6);
var rocket = EditorLogic.fetch.ship;
var motor = rocket.parts.First(item=>item.name=="ROAerobeeSustainer");
var requirements = motor.FindModuleImplementing<ModuleEngines>().propellants;
nitrogenLog.Add("Propellants = "+string.Join(", ",requirements.Select(x=>x.name)));
var nitrogen = requirements.Single(x=>x.name=="Nitrogen" && x.ignoreForIsp);
foreach (var requirement in requirements) {
    foreach (var container in rocket.parts) {
        var fuel = container.Resources.Get(requirement.id);
        if (fuel!=null) { fuel.amount=0; fuel.flowState=false; }
    }
    if (requirement==nitrogen) continue;
    var target = motor.parent.Resources.Get(requirement.id);
    if (target==null) {
        var node=new ConfigNode("RESOURCE");
        node.AddValue("name",requirement.name);
        node.AddValue("amount",0);
        node.AddValue("maxAmount",requirement.ratio*100);
        target=motor.parent.AddResource(node);
    }
    target.flowState=true;
    target.maxAmount=requirement.ratio*100;
    target.amount=target.maxAmount;
}
var meter = motor.Modules["ROUPropellant"];
UIPartActionController.Instance.SpawnPartActionWindow(motor);
foreach (var step in new[]{"missing","empty","available"}) {
    if (step!="missing") {
        var gas = motor.parent.Resources.Get(nitrogen.id);
        if (gas==null) {
            var node=new ConfigNode("RESOURCE");
            node.AddValue("name",nitrogen.name);
            node.AddValue("amount",0);
            node.AddValue("maxAmount",10);
            gas=motor.parent.AddResource(node);
        }
        gas.flowState=true;
        gas.maxAmount=10;
        gas.amount=step=="available" ? 8 : 0;
    }
    rocket.UpdateResourceSets();
    GameEvents.onEditorShipModified.Fire(rocket);
    await Wait.RealSeconds(1.5);
    nitrogenLog.Add(step+" = "+meter.Fields["supply"].GetStringValue(meter,false));
    System.IO.File.WriteAllLines(nitrogenPath,nitrogenLog);
    await Screenshot.Capture(KSPUtil.ApplicationRootPath+"../../run/retooled/nitrogen-"+step+".png");
}
return string.Join("\n", nitrogenLog);
