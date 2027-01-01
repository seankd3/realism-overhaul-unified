// Record what Retooled actually instantiated. No planetary assets are copied.
if (HighLogic.LoadedScene != GameScenes.SPACECENTER ||
    !HighLogic.SaveFolder.StartsWith("rou-flight",StringComparison.Ordinal) ||
    HighLogic.CurrentGame.Mode != Game.Modes.SANDBOX) throw new InvalidOperationException("Expected test sandbox");
var path = KSPUtil.ApplicationRootPath+"../../run/03/"+HighLogic.SaveFolder;
var rows = new List<string>{"body,parent,index,home,radius_m,atmosphere_m,terrain,scaled"};
foreach (var body in FlightGlobals.Bodies) {
    var parent = body.referenceBody;
    var primary = parent==null || parent==body ? "" : parent.bodyName;
    rows.Add(string.Format(System.Globalization.CultureInfo.InvariantCulture,
        "{0},{1},{2},{3},{4:R},{5:R},{6},{7}",body.bodyName,primary,body.flightGlobalsIndex,body.isHomeWorld,
        body.Radius,body.atmosphere ? body.atmosphereDepth : 0.0,body.pqsController!=null,body.scaledBody!=null));
}
System.IO.File.WriteAllLines(path+"-bodies.csv",rows);
await Wait.RealSeconds(2);
await Screenshot.Capture(path+"-center.png");
return "Home = "+FlightGlobals.GetHomeBody().bodyName+" / Bodies = "+(rows.Count-1);
