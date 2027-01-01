// Isolate sampling and persistence using the game's position tool, not a powered flight.
if (HighLogic.LoadedScene != GameScenes.FLIGHT ||
    !HighLogic.SaveFolder.StartsWith("rou-flight", StringComparison.Ordinal) ||
    HighLogic.CurrentGame.Mode != Game.Modes.SANDBOX) throw new InvalidOperationException("Expected a test flight");
var path = KSPUtil.ApplicationRootPath+"../../run/03/"+HighLogic.SaveFolder;
var vehicle = FlightGlobals.ActiveVessel;
var home = vehicle.mainBody;
var instrument = vehicle.parts.Single(p=>p.name=="sensorBarometer");
var cell = instrument.Modules["ROUAirSampler"];
var lines = new List<string>();
var index = FlightGlobals.Bodies.IndexOf(home);
double lat = vehicle.latitude, lon = vehicle.longitude;
foreach (int height in new[]{27500,32000}) {
    FlightGlobals.fetch.SetVesselPosition(index,lat,lon,height,0.0,0.0,true,false,1.0);
    await Wait.RealSeconds(3);
    string saved = (string)cell.Fields["sealedSample"].GetValue(cell);
    lines.Add("Trace = "+vehicle.situation+" / "+vehicle.altitude+" / "+vehicle.staticPressurekPa+" / "+saved);
    System.IO.File.AppendAllText(path+".txt",lines.Last()+"\n");
    if (vehicle.situation != Vessel.Situations.FLYING || Math.Abs(vehicle.altitude-height)>1500 ||
        ((height==27500) != string.IsNullOrEmpty(saved))) throw new Exception(lines.Last());
}
if (!UIPartActionController.Instance.ItemListContains(instrument,false))
    UIPartActionController.Instance.SpawnPartActionWindow(instrument);
await Wait.RealSeconds(1);
await Screenshot.Capture(path+"-sealed.png");
GamePersistence.SaveGame("sample",HighLogic.SaveFolder,SaveMode.OVERWRITE);
var previous = FlightGlobals.ActiveVessel;
var loaded = GamePersistence.LoadGame("sample",HighLogic.SaveFolder,true,false);
int active = loaded.flightState.protoVessels.FindIndex(x=>x.vesselID == previous.id);
if (active < 0) throw new Exception("No test craft in saved flight");
FlightDriver.StartAndFocusVessel(loaded,active);
await Wait.Until(()=>FlightGlobals.ready && FlightGlobals.ActiveVessel != null &&
    FlightGlobals.ActiveVessel != previous && !FlightGlobals.ActiveVessel.packed);
await Wait.RealSeconds(1);
var loadedPart = FlightGlobals.ActiveVessel.parts.Single(p=>p.name=="sensorBarometer");
var loadedCell = loadedPart.Modules["ROUAirSampler"];
string restored = (string)loadedCell.Fields["sealedSample"].GetValue(loadedCell);
lines.Add("Restored = "+restored);
System.IO.File.AppendAllText(path+".txt",lines.Last()+"\n");
if (string.IsNullOrEmpty(restored) || !lines[1].EndsWith(" / "+restored)) throw new Exception("Lost measurement");
return string.Join("\n",lines);
