// Separate test from the position-tool rehearsal. Use only ordinary staging and physics.
if (HighLogic.LoadedScene != GameScenes.SPACECENTER ||
    !HighLogic.SaveFolder.EndsWith("-powered",StringComparison.Ordinal) ||
    !HighLogic.SaveFolder.StartsWith("rou-flight",StringComparison.Ordinal) ||
    HighLogic.CurrentGame.Mode != Game.Modes.SANDBOX) throw new InvalidOperationException("Expected test sandbox");
var prefix = KSPUtil.ApplicationRootPath+"../../run/03/"+HighLogic.SaveFolder;
var prior = UnityEngine.Object.FindObjectsByType<ScenarioModule>().Single(x=>x.GetType().Name=="ROUSoundingReport");
if (HighLogic.CurrentGame.launchID != 1 || !string.IsNullOrEmpty((string)prior.Fields["firstReturn"].GetValue(prior)))
    throw new Exception("Use a fresh save for powered flight");
var path = KSPUtil.ApplicationRootPath+"Ships/VAB/Sounding.craft";
var craft = ConfigNode.Load(path);
if (craft==null || craft.GetValue("ship")!="Sounding") throw new Exception("Expected generated fixture");
var crew = HighLogic.CurrentGame.CrewRoster.DefaultCrewForVessel(craft);
FlightDriver.StartWithNewLaunch(path, HighLogic.CurrentGame.flagURL, "LaunchPad", crew);
await Wait.Scene(GameScenes.FLIGHT);
await Wait.Until(()=>FlightGlobals.ready && FlightGlobals.ActiveVessel != null && !FlightGlobals.ActiveVessel.packed);
await Wait.RealSeconds(3);
var ship = FlightGlobals.ActiveVessel;
var instrument = ship.parts.Single(p=>p.name=="sensorBarometer");
var sensor = instrument.Modules["ROUAirSampler"];
var chute = ship.parts.Single(p=>p.name=="parachuteSingle").Modules["RealChuteModule"];
var canopies = (System.Collections.IList)chute.GetType().GetField("parachutes").GetValue(chute);
var state = canopies[0].GetType().GetProperty("DeploymentState");
var motor = ship.parts.Select(p=>p.FindModuleImplementing<ModuleEngines>()).Single(m=>m!=null);
if (!(bool)sensor.Fields["armed"].GetValue(sensor) || ship.GetCrewCount()!=0 ||
    !string.IsNullOrEmpty((string)sensor.Fields["sealedSample"].GetValue(sensor)))
    throw new Exception("Expected an armed, empty sampler and an uncrewed vehicle");
System.IO.File.WriteAllText(prefix+".csv","ut,stage,parts,situation,asl_m,vertical_mps,surface_mps,thrust_kn,chute,sample\n");
Action record = () => {
    var row = string.Format(System.Globalization.CultureInfo.InvariantCulture,
        "{0:F3},{1},{2},{3},{4:F2},{5:F2},{6:F2},{7:F2},{8},{9}\n",Planetarium.GetUniversalTime(),
        KSP.UI.Screens.StageManager.CurrentStage,ship.parts.Count,ship.situation,ship.altitude,
        ship.verticalSpeed,ship.srfSpeed,motor==null?0:motor.finalThrust,state.GetValue(canopies[0],null),sensor.Fields["sealedSample"].GetValue(sensor));
    System.IO.File.AppendAllText(prefix+".csv",row);
};
record();
await Screenshot.Capture(prefix+"-pad.png");
if (KSP.UI.Screens.StageManager.CurrentStage!=3) throw new Exception("Unexpected staging order");
KSP.UI.Screens.StageManager.ActivateNextStage();
bool fired=false, released=false, deployed=false, coast=false, opened=false, separated=false;
double peak=0;
for (int tick=0;tick<800;tick++) {
    await Wait.RealSeconds(0.5);
    if (ship==null || instrument==null || ship!=FlightGlobals.ActiveVessel || instrument.vessel!=ship)
        throw new Exception("Lost the instrument or control of the probe");
    peak=Math.Max(peak,ship.altitude);
    record();
    if (released && motor!=null && motor.vessel!=ship && !ship.parts.Contains(motor.part)) separated=true;
    if (deployed && state.GetValue(canopies[0],null).ToString()=="DEPLOYED") opened=true;
    if (tick==5) await Screenshot.Capture(prefix+"-launch.png");
    if (motor!=null && motor.finalThrust>0) fired=true;
    if (tick>20 && !fired) throw new Exception("Booster did not ignite");
    if (!released && fired && motor!=null && motor.finalThrust<=0) {
        if (KSP.UI.Screens.StageManager.CurrentStage!=2) throw new Exception("No separation stage");
        KSP.UI.Screens.StageManager.ActivateNextStage();
        released=true;
    }
    if (released && !coast && ship.verticalSpeed<0) {
        coast=true;
        await Screenshot.Capture(prefix+"-peak.png");
    }
    if (coast && !deployed && ship.radarAltitude<5000 && ship.verticalSpeed<0) {
        if (KSP.UI.Screens.StageManager.CurrentStage!=1) throw new Exception("No parachute stage");
        KSP.UI.Screens.StageManager.ActivateNextStage();
        deployed=true;
        await Wait.RealSeconds(1);
        await Screenshot.Capture(prefix+"-chute.png");
    }
    if (fired && tick>10 && ship.LandedOrSplashed && ship.srfSpeed<1) {
        await Screenshot.Capture(prefix+"-landed.png");
        string sealedId = (string)sensor.Fields["sealedSample"].GetValue(sensor);
        string result = "Peak = "+peak+" / Sample = "+sealedId+" / Separated = "+separated+" / Canopy open = "+opened;
        GameEvents.OnVesselRecoveryRequested.Fire(ship);
        await Wait.Scene(GameScenes.SPACECENTER);
        await Wait.RealSeconds(3);
        GamePersistence.SaveGame("after-powered",HighLogic.SaveFolder,SaveMode.OVERWRITE);
        var report = UnityEngine.Object.FindObjectsByType<ScenarioModule>().Single(x=>x.GetType().Name=="ROUSoundingReport");
        if (!opened || !separated || string.IsNullOrEmpty(sealedId) ||
            (string)report.Fields["firstReturn"].GetValue(report)!=sealedId) throw new Exception(result);
        return result;
    }
}
throw new Exception("Flight did not complete before timeout");
