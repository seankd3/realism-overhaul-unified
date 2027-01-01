using System;
using System.Collections;
using System.Reflection;
using UnityEngine;

namespace ROUnified
{
    // Work through the existing settings. Never write to another mod's files,
    // touch a loaded save or reapply defaults after a player changes them.
    [KSPAddon(KSPAddon.Startup.MainMenu, false)]
    public sealed class NewGame : MonoBehaviour
    {
        static bool pending;

        void Awake()
        {
            pending = false;
            GameEvents.onGameNewStart.Add(Initialize);
        }

        void OnDestroy() { GameEvents.onGameNewStart.Remove(Initialize); }

        void Initialize()
        {
            var game = HighLogic.CurrentGame;
            if (game == null || game.Parameters == null ||
                game.Parameters.preset == GameParameters.Preset.Custom ||
                !Enabled() || OptionalType("RealFuels", "RealFuels.RFGameParameters") == null) return;

            // ClickThroughBlocker checks the transient game in its KSC Awake.
            // KSP then reloads the initial save before players see the KSC.
            SetPreference(game.Parameters, "ClickThroughBlocker", "ClickThroughFix.CTB", "showPopup");
            pending = true;
        }

        internal static bool ApplyDefaults()
        {
            if (!pending) return false;
            pending = false;
            var game = HighLogic.CurrentGame;
            if (game == null || game.Parameters == null ||
                game.Parameters.preset == GameParameters.Preset.Custom) return false;
            SetPreference(game.Parameters, "RealFuels", "RealFuels.RFGameParameters", "autoOpenEngineGUI");
            SetPreference(game.Parameters, "ClickThroughBlocker", "ClickThroughFix.CTB", "showPopup");
            return true;
        }

        static bool Enabled()
        {
            var configs = GameDatabase.Instance.GetConfigNodes("ROU_EDITOR");
            if (configs.Length != 1) return false;
            var config = configs[0];
            bool enabled;
            return config != null && bool.TryParse(config.GetValue("quietNewGames"), out enabled) && enabled;
        }

        static Type OptionalType(string name, string type)
        {
            foreach (var plugin in AssemblyLoader.loadedAssemblies)
            {
                var assembly = plugin.assembly;
                if (assembly != null && assembly.GetName().Name == name)
                    return assembly.GetType(type, false);
            }
            return null;
        }

        static void SetPreference(GameParameters parameters, string assembly, string name, string setting)
        {
            var type = OptionalType(assembly, name);
            if (type == null || !typeof(GameParameters.CustomParameterNode).IsAssignableFrom(type)) return;
            var field = type.GetField(setting, BindingFlags.Public | BindingFlags.Instance);
            if (field == null || field.FieldType != typeof(bool) || field.IsInitOnly) return;
            var node = parameters.CustomParams(type);
            if (node == null) return;
            field.SetValue(node, false);
            Debug.Log("[ROUnified] New game default " + setting + " = false");
        }

        internal static void DismissIntro()
        {
            // This version opens an informational tour in Start. Only dismiss
            // the current tour. Preserve its persisted preference and Help action.
            var intro = OptionalType("ToolbarControl", "ToolbarControl_NS.IntroWindowClass");
            if (intro == null || intro.Assembly.GetName().Version != new Version(0,1,9,15)) return;
            const BindingFlags flags = BindingFlags.Static | BindingFlags.NonPublic;
            var automatic = intro.GetField("showIntroAtStartup", flags);
            var showing = intro.GetField("showHelp", flags);
            if (automatic == null || showing == null || automatic.FieldType != typeof(bool) ||
                showing.FieldType != typeof(bool) || showing.IsInitOnly) return;
            if ((bool)automatic.GetValue(null) && (bool)showing.GetValue(null))
            {
                showing.SetValue(null, false);
                Debug.Log("[ROUnified] Dismissed automatic Toolbar Controller introduction");
            }
        }
    }

    [KSPAddon(KSPAddon.Startup.SpaceCentre, false)]
    public sealed class FirstVisit : MonoBehaviour
    {
        IEnumerator Start()
        {
            // Wait for the initial game to replace the menu's temporary copy
            // and for Toolbar Controller to finish its own Start method.
            yield return null;
            if (NewGame.ApplyDefaults()) NewGame.DismissIntro();
        }
    }
}
