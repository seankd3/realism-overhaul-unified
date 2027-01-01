if (HighLogic.SaveFolder != "rou-sandbox" || HighLogic.LoadedScene != GameScenes.SPACECENTER) throw new InvalidOperationException("Use the disposable test save");
var isRO = System.IO.Directory.Exists(KSPUtil.ApplicationRootPath+"GameData/RealismOverhaul");
var path = KSPUtil.ApplicationRootPath + "Ships/VAB/" + (isRO ? "Propellant test.craft" : "Kerbal X.craft");
EditorDriver.StartAndLoadVessel(path, EditorFacility.VAB);
await Wait.Scene(GameScenes.EDITOR);
await Wait.RealSeconds(4);
await Wait.RealSeconds(2);
return EditorLogic.fetch.ship.shipName + " parts = " + EditorLogic.fetch.ship.parts.Count;
