// Place the test capsule just above the ocean to exercise splashdown and normal recovery.
if (HighLogic.LoadedScene != GameScenes.FLIGHT ||
    !HighLogic.SaveFolder.StartsWith("rou-flight", StringComparison.Ordinal) ||
    HighLogic.CurrentGame.Mode != Game.Modes.SANDBOX) throw new InvalidOperationException("Expected a test flight");
var path = KSPUtil.ApplicationRootPath+"../../run/03/"+HighLogic.SaveFolder;
var vehicle = FlightGlobals.ActiveVessel;
var home = vehicle.mainBody;
var index = FlightGlobals.Bodies.IndexOf(home);
var instrument = vehicle.parts.Single(p=>p.name=="sensorBarometer");
var cell = instrument.Modules["ROUAirSampler"];
string sealedId = (string)cell.Fields["sealedSample"].GetValue(cell);
if (string.IsNullOrEmpty(sealedId)) throw new Exception("No sample");
FlightGlobals.fetch.SetVesselPosition(index,home.bodyName=="Earth"?28.5:0.0,home.bodyName=="Earth"?-79.9:-72.0,3.0,0.0,0.0,true,false,1.0);
await Wait.RealSeconds(6);
var line = "Landing = "+vehicle.situation+" / "+vehicle.parts.Count+" / "+vehicle.srfSpeed;
System.IO.File.AppendAllText(path+".txt",line+"\n");
if (!vehicle.LandedOrSplashed || !vehicle.parts.Contains(instrument) || vehicle.srfSpeed>1)
    throw new Exception(line);
await Screenshot.Capture(path+"-return.png");
GameEvents.OnVesselRecoveryRequested.Fire(vehicle);
await Wait.Scene(GameScenes.SPACECENTER);
await Wait.RealSeconds(4);
var messages = KSP.UI.Screens.MessageSystem.Instance;
var reports = messages.FindMessages(m=>m.messageTitle=="Practice sample recovered" || m.messageTitle=="Bring the air back");
System.IO.File.AppendAllText(path+".txt","Reports = "+reports.Count+"\n");
if (reports.Count!=1) throw new Exception("Expected one report");
var notice = reports.Single();
System.IO.File.AppendAllText(path+".txt","Title = "+notice.messageTitle+"\n"+notice.message+"\n");
GamePersistence.SaveGame("after-return",HighLogic.SaveFolder,SaveMode.OVERWRITE);
if (notice.button!=null) messages.OnClick(notice.button);
await Wait.RealSeconds(1);
await Screenshot.Capture(path+"-report.png");
return notice.message;
