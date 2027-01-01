using System;
using System.Reflection;
using KSP.Localization;
using KSP.UI.Screens;
using ROUnified.Missions;
using UnityEngine;

namespace ROUnified
{
    internal static class SoundingProfile
    {
        public static bool Practice
        {
            get { return HighLogic.CurrentGame != null && HighLogic.CurrentGame.Mode == Game.Modes.SANDBOX; }
        }

        // RP-1 owns simulation state. If it is present but unavailable,
        // wait for a definite answer before recording or accepting a sample.
        static bool checkedProvider;
        static PropertyInfo instance;
        static FieldInfo simulated;
        public static bool InSimulation()
        {
            if (!checkedProvider)
            {
                foreach (var plugin in AssemblyLoader.loadedAssemblies)
                {
                    if (plugin.assembly == null || plugin.assembly.GetName().Name != "RP0") continue;
                    var type = plugin.assembly.GetType("RP0.SpaceCenterManagement", false);
                    if (type == null) return true;
                    instance = type.GetProperty("Instance", BindingFlags.Public | BindingFlags.Static);
                    simulated = type.GetField("IsSimulatedFlight", BindingFlags.Public | BindingFlags.Instance);
                    if (instance == null || simulated == null || simulated.FieldType != typeof(bool)) return true;
                    break;
                }
                checkedProvider = true;
            }
            if (instance == null) return false;
            object manager = instance.GetValue(null, null);
            return manager == null || (bool)simulated.GetValue(manager);
        }

        public static string TargetKm { get { return (SoundingObjective.TargetMetresAsl / 1000).ToString("0"); } }
    }

    public sealed class ROUAirSampler : PartModule
    {
        [KSPField(isPersistant = true, guiActiveEditor = true, guiName = "#ROU_Sampler")]
        [UI_Toggle(enabledText = "#ROU_Armed", disabledText = "#ROU_Disarmed")]
        public bool armed;
        [KSPField(isPersistant = true)] public string sealedSample = "";
        [KSPField(guiName = "#ROU_Sampler")] public string readout = "";

        public override string GetInfo()
        {
            return Localizer.Format("#ROU_SamplerInfo", SoundingProfile.TargetKm);
        }

        public override void OnStart(StartState state)
        {
            base.OnStart(state);
            if (HighLogic.LoadedSceneIsEditor) { sealedSample = ""; return; }
            if (!HighLogic.LoadedSceneIsFlight || !armed) return;
            Fields[nameof(readout)].guiActive = true;
            var home = FlightGlobals.GetHomeBody();
            readout = Localizer.Format("#ROU_Disabled");
            if (home == null) return;
            if (!string.IsNullOrEmpty(sealedSample))
            {
                AirSample sample;
                if (AirSample.TryRead(sealedSample, part.launchID, part.persistentId, home.bodyName,
                                      SoundingProfile.Practice, home.atmosphereDepth, out sample))
                    Display(sample);
                return;
            }
            if (home.bodyName == "Earth" || (home.bodyName == "Kerbin" && SoundingProfile.Practice))
                readout = Localizer.Format(home.bodyName == "Earth" ? "#ROU_Waiting" : "#ROU_Training",
                                           SoundingProfile.TargetKm);
        }

        void Display(AirSample sample)
        {
            readout = Localizer.Format("#ROU_Sealed", sample.Metres.ToString("N0"));
        }

        // The barometer is unstaged. Its passive sampler must run without activating stock science.
        void FixedUpdate()
        {
            if (!isEnabled || !armed || !string.IsNullOrEmpty(sealedSample) || !HighLogic.LoadedSceneIsFlight ||
                !FlightGlobals.ready || vessel == null || vessel.packed || vessel.situation != Vessel.Situations.FLYING ||
                vessel.altitude < SoundingObjective.TargetMetresAsl) return;
            var body = vessel.mainBody;
            AirSample sample;
            if (body == null || !body.isHomeWorld || !body.atmosphere ||
                !AirSample.TryCapture(part.launchID, part.persistentId, body.bodyName, SoundingProfile.Practice,
                                      body.atmosphereDepth, vessel.altitude, vessel.staticPressurekPa, out sample) ||
                SoundingProfile.InSimulation()) return;
            sealedSample = sample.Save();
            Display(sample);
            Debug.Log("[ROUnified] Sealed atmospheric sample " + sealedSample);
        }
    }

    [KSPScenario(ScenarioCreationOptions.AddToNewGames,
        GameScenes.FLIGHT, GameScenes.SPACECENTER, GameScenes.TRACKSTATION)]
    public sealed class ROUSoundingReport : ScenarioModule
    {
        // This is a first-return milestone. Only a validated recovery can write it.
        [KSPField(isPersistant = true)] public string firstReturn = "";

        [KSPField(isPersistant = true)] public bool notified;

        public override void OnAwake()
        {
            base.OnAwake();
            GameEvents.onVesselRecovered.Add(Recovered);
        }

        void OnDestroy() { GameEvents.onVesselRecovered.Remove(Recovered); }

        void Recovered(ProtoVessel vessel, bool quick)
        {
            if (!string.IsNullOrEmpty(firstReturn) || vessel == null || vessel.protoPartSnapshots == null ||
                vessel.orbitSnapShot == null || !(vessel.landed || vessel.splashed)) return;
            var home = FlightGlobals.GetHomeBody();
            if (home == null || vessel.orbitSnapShot.ReferenceBodyIndex != home.flightGlobalsIndex) return;
            foreach (var hardware in vessel.protoPartSnapshots)
            {
                var sampler = hardware.FindModule(nameof(ROUAirSampler));
                if (sampler == null || sampler.moduleValues == null) continue;
                AirSample sample;
                if (!AirSample.TryRead(sampler.moduleValues.GetValue(nameof(ROUAirSampler.sealedSample)),
                    hardware.launchID, hardware.persistentId, home.bodyName, SoundingProfile.Practice,
                    home.atmosphereDepth, out sample) || SoundingProfile.InSimulation()) continue;
                bool rehearsal = sample.Body == "Kerbin";
                if (!rehearsal && !sample.MeetsObjective(hardware.launchID, hardware.persistentId, home.bodyName, false))
                    continue;
                firstReturn = sample.Save();
                Debug.Log("[ROUnified] Recovered atmospheric sample " + firstReturn);
                Deliver();
                return;
            }
        }

        void Update()
        {
            if (!notified && !string.IsNullOrEmpty(firstReturn)) Deliver();
        }

        void Deliver()
        {
            if (!MessageSystem.Ready || MessageSystem.Instance == null) return;
            var home = FlightGlobals.GetHomeBody();
            AirSample sample;
            if (home == null || !AirSample.TryRestore(firstReturn, home.bodyName, SoundingProfile.Practice,
                                                       home.atmosphereDepth, out sample)) return;
            bool rehearsal = sample.Body == "Kerbin";
            string title = Localizer.Format(rehearsal ? "#ROU_PracticeReturned" : "#ROU_Returned");
            string text = Localizer.Format("#ROU_Result", sample.Metres.ToString("N0"), sample.KPa.ToString("G4"));
            if (rehearsal) text += "\n\n" + Localizer.Format("#ROU_PracticeNote");
            MessageSystem.Instance.AddMessage(new MessageSystem.Message(title, text,
                    MessageSystemButton.MessageButtonColor.GREEN, MessageSystemButton.ButtonIcons.COMPLETE), true);
            notified = true;
        }
    }
}
