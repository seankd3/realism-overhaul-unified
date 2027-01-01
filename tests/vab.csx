if (HighLogic.SaveFolder != "rou-sandbox" || HighLogic.LoadedScene != GameScenes.SPACECENTER) throw new InvalidOperationException("Use the disposable test save");
await Wait.RealSeconds(1);
var found = UnityEngine.Object.FindObjectsOfType<MonoBehaviour>();
var tours = new List<string>();
foreach (var obj in found) {
    var type = obj.GetType();
    var key = type.FullName=="ToolbarControl_NS.IntroWindowClass" ? "showHelp" :
        type.FullName=="ClickThroughFix.OneTimePopup" ? "visible" : null;
    if (key==null) continue;
    var bits = System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.Instance;
    tours.Add(type.FullName+" "+key+" = "+type.GetField(key,bits).GetValue(obj));
}
foreach (var type in GameParameters.ParameterTypes) {
    string setting = type.Name=="RFGameParameters" ? "autoOpenEngineGUI" : type.Name=="CTB" ? "showPopup" : null;
    if (setting==null) continue;
    var current = HighLogic.CurrentGame.Parameters.CustomParams(type);
    tours.Add(setting+" = "+type.GetField(setting).GetValue(current));
}
var proof = KSPUtil.ApplicationRootPath+"../../run/retooled/";
System.IO.File.WriteAllLines(proof+"first-visit.txt",tours);
await Screenshot.Capture(proof+"first-visit.png");
var path = KSPUtil.ApplicationRootPath + "Ships/VAB/Propellant test.craft";
EditorDriver.StartAndLoadVessel(path, EditorFacility.VAB);
await Wait.Scene(GameScenes.EDITOR);
await Wait.RealSeconds(6);
return EditorLogic.fetch.ship.shipName + " parts = " + EditorLogic.fetch.ship.parts.Count;
