using System.Collections.Generic;
using System.Reflection;
using KSP.Localization;
using KSP.UI.Screens;
using PreFlightTests;
using UnityEngine;

[assembly: AssemblyVersion("0.4.0.0")]
[assembly: KSPAssembly("ROUnified", 0, 4)]

namespace ROUnified
{
    public static class Feed
    {
        // Editors can contain engines with several operating modes, or several
        // independent motors. A shared inventory is not a separate tank per motor.
        public static Supply Read(Part part)
        {
            Supply worst = default(Supply);
            var mode = part.FindModuleImplementing<MultiModeEngine>();
            bool uncertain = false;
            for (int i = 0; i < part.Modules.Count; ++i)
            {
                var engine = part.Modules[i] as ModuleEngines;
                if (engine == null || !engine.isEnabled) continue;
                if (mode != null && engine.engineID !=
                    (mode.runningPrimary ? mode.primaryEngineID : mode.secondaryEngineID)) continue;
                Supply next = ForEngine(engine);
                if (next.State == Status.Unknown) uncertain = true;
                if (next.State > worst.State) worst = next;
            }
            return uncertain && !worst.Fault ? default(Supply) : worst;
        }

        static Supply ForEngine(ModuleEngines engine)
        {
            var supply = new Supply();
            if (!engine.part.editorStarted || engine.propellants == null ||
                engine.part.crossfeedPartSet == null) return supply;
            foreach (var prop in engine.propellants)
            {
                // Atmospheric supply, alternate resources and non-mass consumers
                // require other checks. Leave them to KSP and their own modules.
                if (prop.hasAlternatePropellant || prop.resourceDef == null ||
                    prop.name.StartsWith("Intake", System.StringComparison.Ordinal)) return new Supply();
                if (prop.resourceDef.density <= 0 || prop.ratio <= 0) continue;
                double amount, capacity;
                try
                {
                    engine.part.GetConnectedResourceTotals(prop.id, prop.GetFlowMode(), out amount, out capacity, true);
                }
                catch (System.NullReferenceException)
                {
                    // KSP can call the report while PartSet.BuildResList is
                    // rebuilding the craft. Never diagnose an incomplete graph.
                    return new Supply();
                }
                string name = prop.resourceDef.displayName;
                if (string.IsNullOrEmpty(name)) name = prop.name;
                if (name.Length > 12 && !string.IsNullOrEmpty(prop.resourceDef.abbreviation))
                    name = prop.resourceDef.abbreviation;
                supply.Include(name, prop.ratio, amount, capacity, !prop.ignoreForIsp);
            }
            return supply.Result();
        }

        public static string Message(Supply s)
        {
            switch (s.State)
            {
                case Status.Missing: return Localizer.Format("#ROU_Missing", s.Resource);
                case Status.Empty: return Localizer.Format("#ROU_Empty", s.Resource);
                case Status.Imbalance: return Localizer.Format("#ROU_Short", s.Resource);
                case Status.Loaded: return Localizer.Format("#ROU_Loaded");
                default: return Localizer.Format("#ROU_Unknown");
            }
        }
    }

    public sealed class ROUPropellant : PartModule
    {
        [KSPField(guiActiveEditor = true, guiName = "#ROU_Supply")]
        public string supply = "";
        public override void OnStart(StartState state)
        {
            base.OnStart(state);
            supply = Localizer.Format("#ROU_Check");
        }

        public override void OnStartFinished(StartState state)
        {
            base.OnStartFinished(state);
            if (!HighLogic.LoadedSceneIsEditor) return;

            // Keep the original field objects, their visibility rules, units and
            // bindings. Only move secondary readouts inside a known RF layout.
            var details = new List<BaseField>();
            foreach (PartModule motor in part.Modules)
            {
                if (motor.moduleName == "ModuleEngineConfigs")
                {
                    foreach (BaseField field in motor.Fields)
                    {
                        if (field.group == null || field.group.name != "ModuleEnginesRF") continue;
                        field.group = new BasePAWGroup(field.group.name, field.group.displayName, false);
                        if (field.name != "showRFGUI" || !field.guiActiveEditor) continue;
                        var toggle = field.uiControlEditor as UI_Toggle;
                        if (toggle == null) continue;
                        field.guiName = Localizer.Format("#ROU_Setup");
                        toggle.enabledText = Localizer.Format("#ROU_Close");
                        toggle.disabledText = Localizer.Format("#ROU_Open");
                    }
                }
                if (motor.moduleName != "ModuleEnginesRF") continue;
                foreach (BaseField field in motor.Fields)
                {
                    if (field.group == null || field.group.name != "ModuleEnginesRF") continue;
                    field.group = new BasePAWGroup(field.group.name, field.group.displayName, false);
                    if (field.name == "sThrust") Fields[nameof(supply)].group = field.group;
                    if (field.name == "propellantStatus") field.guiName = Localizer.Format("#ROU_Condition");
                    switch (field.name)
                    {
                        case "tags":
                        case "dispMass":
                        case "predictedMaximumResidualsGUI":
                        case "effectiveSpoolUpTime":
                            // RealFuels can enable additional fields later in Start.
                            details.Add(field);
                            break;
                    }
                }
            }
            if (details.FindAll(field => field.guiActiveEditor).Count < 2) return;
            var group = new BasePAWGroup("ROUEngineDetails", Localizer.Format("#ROU_Details"), true);
            foreach (var field in details) field.group = group;
        }

        internal void Refresh()
        {
            supply = Feed.Message(Feed.Read(part));
        }
    }

    public sealed class SupplyConcern : DesignConcernBase
    {
        readonly List<Part> affected = new List<Part>();
        string first;
        public override bool TestCondition()
        {
            affected.Clear();
            first = null;
            var editor = EditorLogic.fetch;
            if (editor == null || editor.ship == null) return true;
            foreach (var part in editor.ship.parts)
            {
                if (part == null || part.FindModuleImplementing<ROUPropellant>() == null) continue;
                var s = Feed.Read(part);
                if (!s.Fault) continue;
                if (first == null) first = Localizer.Format("#ROU_Problem", part.partInfo.title, Feed.Message(s));
                affected.Add(part);
            }
            return affected.Count == 0;
        }
        public override List<Part> GetAffectedParts() { return affected; }
        public override string GetConcernTitle() { return Localizer.Format("#ROU_Report"); }
        public override string GetConcernDescription()
        {
            return (first == null ? "" : first + "\n") + Localizer.Format("#ROU_Help");
        }
        public override DesignConcernSeverity GetSeverity() { return DesignConcernSeverity.WARNING; }
    }

    // One editor listener, no per-engine Update and no flight listener.
    [KSPAddon(KSPAddon.Startup.EditorAny, false)]
    public sealed class EditorChecks : MonoBehaviour
    {
        readonly SupplyConcern concern = new SupplyConcern();
        readonly List<ROUPropellant> open = new List<ROUPropellant>();
        readonly List<ROUFill> tanks = new List<ROUFill>();
        EngineersReport report;
        float nextUpdate;

        void Start()
        {
            GameEvents.onPartActionUIShown.Add(Shown);
            GameEvents.onPartActionUIDismiss.Add(Dismissed);
            GameEvents.onGUIEngineersReportReady.Add(Register);
            GameEvents.onGUIEngineersReportDestroy.Add(Unregister);
            if (EngineersReport.Ready) Register();
        }

        void Register()
        {
            if (report == EngineersReport.Instance) return;
            Unregister();
            report = EngineersReport.Instance;
            if (report != null) report.AddTest(concern);
        }

        void Unregister()
        {
            if (report != null) report.RemoveTest(concern);
            report = null;
        }

        void Shown(UIPartActionWindow window, Part part)
        {
            if (part == null) return;
            var tank = part.FindModuleImplementing<ROUFill>();
            if (tank != null && !tanks.Contains(tank))
            {
                tanks.Add(tank);
                tank.Open();
            }
            var item = part.FindModuleImplementing<ROUPropellant>();
            if (item == null) return;
            item.Refresh();
            if (!open.Contains(item)) open.Add(item);
        }

        void Dismissed(Part part)
        {
            if (part == null) return;
            open.Remove(part.FindModuleImplementing<ROUPropellant>());
            var tank = part.FindModuleImplementing<ROUFill>();
            if (tank != null && tanks.Remove(tank)) tank.Close();
        }

        void Update()
        {
            if ((open.Count == 0 && tanks.Count == 0) || Time.unscaledTime < nextUpdate) return;
            nextUpdate = Time.unscaledTime + .3f;
            for (int i = tanks.Count - 1; i >= 0; --i)
            {
                var tank = tanks[i];
                if (tank == null || tank.part == null || tank.part.PartActionWindow == null)
                {
                    if (tank != null) tank.Close();
                    tanks.RemoveAt(i);
                }
                else tank.Refresh();
            }
            for (int i = open.Count - 1; i >= 0; --i)
            {
                var item = open[i];
                if (item == null || item.part == null || item.part.PartActionWindow == null) open.RemoveAt(i);
                else item.Refresh();
            }
        }

        void OnDestroy()
        {
            GameEvents.onPartActionUIShown.Remove(Shown);
            GameEvents.onPartActionUIDismiss.Remove(Dismissed);
            GameEvents.onGUIEngineersReportReady.Remove(Register);
            GameEvents.onGUIEngineersReportDestroy.Remove(Unregister);
            Unregister();
            open.Clear();
            foreach (var tank in tanks) if (tank != null) tank.Close();
            tanks.Clear();
        }
    }
}
