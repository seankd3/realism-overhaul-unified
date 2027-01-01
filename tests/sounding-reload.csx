// Reload the completed report and check that the stock inbox did not gain a duplicate.
if (HighLogic.LoadedScene != GameScenes.SPACECENTER ||
    !HighLogic.SaveFolder.StartsWith("rou-flight",StringComparison.Ordinal) ||
    HighLogic.CurrentGame.Mode != Game.Modes.SANDBOX) throw new InvalidOperationException("Expected test sandbox");
var path = KSPUtil.ApplicationRootPath+"../../run/03/"+HighLogic.SaveFolder;
var log = System.IO.File.ReadAllLines(path+".txt");
var sample = log.Single(l=>l.StartsWith("Restored = ")).Substring("Restored = ".Length);
var title = log.Single(l=>l.StartsWith("Title = ")).Substring("Title = ".Length);
var previous = UnityEngine.Object.FindObjectsByType<ScenarioModule>().Single(x=>x.GetType().Name=="ROUSoundingReport");
var game = GamePersistence.LoadGame("after-return",HighLogic.SaveFolder,true,false);
if (game==null || game.startScene!=GameScenes.SPACECENTER) throw new Exception("Expected recovered game");
HighLogic.CurrentGame = game;
GamePersistence.UpdateScenarioModules(game);
game.Start();
await Wait.Until(()=>previous==null && HighLogic.LoadedScene==GameScenes.SPACECENTER && KSP.UI.Screens.MessageSystem.Ready);
await Wait.RealSeconds(3);
var report = UnityEngine.Object.FindObjectsByType<ScenarioModule>().Single(x=>x.GetType().Name=="ROUSoundingReport");
var count = KSP.UI.Screens.MessageSystem.Instance.FindMessages(m=>m.messageTitle==title).Count;
if (count!=1 || (string)report.Fields["firstReturn"].GetValue(report)!=sample ||
    !(bool)report.Fields["notified"].GetValue(report)) throw new Exception("Missing receipt or report count "+count);
System.IO.File.AppendAllText(path+".txt","Reports after reload = "+count+"\n");
return "Restored one recovery report";
