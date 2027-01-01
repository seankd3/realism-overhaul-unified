// Disposable sandbox only. Build an unpowered return capsule with a radial barometer.
// This exercises the sensor and recovery path independently of ascent performance.
if (HighLogic.LoadedScene != GameScenes.SPACECENTER ||
    !HighLogic.SaveFolder.StartsWith("rou-flight", StringComparison.Ordinal) ||
    HighLogic.CurrentGame.Mode != Game.Modes.SANDBOX) throw new InvalidOperationException("Expected a test sandbox");
var root = KSPUtil.ApplicationRootPath;
var folder = root+"../../run/03/";
var craft = ConfigNode.Load(root+"Ships/VAB/Propellant test.craft");
craft.SetValue("ship","Sample return test");
var parts = craft.GetNodes("PART");
craft.RemoveNode(parts[2]);
var pod = parts[0];
pod.RemoveValues("attN");
pod.SetValue("link","sensorBarometer_188200007");
var meter = parts[1];
meter.RemoveValues("attN");
meter.RemoveValues("link");
meter.SetValue("part","sensorBarometer_188200007");
meter.SetValue("pos","0,20.1,1.26");
meter.SetValue("attm","1");
meter.AddValue("srfN","srfAttach,"+pod.GetValue("part"));
var sampler = meter.AddNode("MODULE");
sampler.AddValue("name","ROUAirSampler");
sampler.AddValue("armed",true);
var path = root+"saves/"+HighLogic.SaveFolder+"/Ships/VAB/Sample return test.craft";
craft.Save(path);
var crew = HighLogic.CurrentGame.CrewRoster.DefaultCrewForVessel(craft);
FlightDriver.StartWithNewLaunch(path, HighLogic.CurrentGame.flagURL, "LaunchPad", crew);
await Wait.Scene(GameScenes.FLIGHT);
await Wait.Until(()=>FlightGlobals.ready && FlightGlobals.ActiveVessel != null && !FlightGlobals.ActiveVessel.packed);
await Wait.RealSeconds(2);
var vehicle = FlightGlobals.ActiveVessel;
var instrument = vehicle.parts.Single(p=>p.name=="sensorBarometer");
var cell = instrument.Modules["ROUAirSampler"];
UIPartActionController.Instance.SpawnPartActionWindow(instrument);
await Wait.RealSeconds(1);
var home = vehicle.mainBody;
var lines = new List<string>{
    "Body = "+home.bodyName+" / "+home.Radius+" / "+home.atmosphereDepth,
    "Pad = "+vehicle.latitude+" / "+vehicle.longitude,
    "Instrument = "+instrument.launchID+" / "+instrument.persistentId,
    "Armed = "+cell.Fields["armed"].GetValue(cell),
    "Pad sample = "+cell.Fields["sealedSample"].GetValue(cell),
    "Readout = "+cell.Fields["readout"].GetValue(cell)
};
System.IO.File.WriteAllLines(folder+HighLogic.SaveFolder+".txt",lines);
await Screenshot.Capture(folder+HighLogic.SaveFolder+"-pad.png");
return string.Join("\n",lines);
