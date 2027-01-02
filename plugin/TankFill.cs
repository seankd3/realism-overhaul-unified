using System;
using System.Collections;
using System.Collections.Generic;
using System.Reflection;
using KSP.Localization;
using RealFuels.Tanks;
using UnityEngine;

namespace ROUnified
{
    // Use RealFuels' current candidate and generated action. Private fields
    // supply read-only metadata that is not exposed by ConfigureFor(Part).
    internal sealed class TankFill
    {
        const BindingFlags Flags = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
        static readonly FieldInfo Users = typeof(ModuleFuelTanks).GetField("usedBy", Flags);
        static readonly FieldInfo Tanks = typeof(ModuleFuelTanks).GetField("tanksDict", Flags);
        static readonly Type Info = typeof(ModuleFuelTanks).Assembly.GetType("RealFuels.Tanks.FuelInfo");
        static readonly FieldInfo Volumes = Info?.GetField("propellantVolumeMults", Flags);
        static readonly FieldInfo Valid = Info?.GetField("valid", Flags);
        static readonly FieldInfo Title = Info?.GetField("title", Flags);

        static readonly FieldInfo UndoLevel = typeof(EditorLogic).GetField("undoLevel", Flags);

        public readonly BaseEvent Action;
        public readonly string Engine;
        readonly ModuleEngines source;
        readonly ModuleFuelTanks tank;
        readonly string construction;
        public readonly List<FuelTank> Cells;
        public readonly IReadOnlyDictionary<string, double> Units;

        TankFill(ModuleFuelTanks tank, ModuleEngines source, BaseEvent action, string title,
                 List<FuelTank> cells, IReadOnlyDictionary<string, double> units)
        {
            this.tank = tank;
            this.source = source;
            construction = tank.type;
            Action = action;
            Engine = title;
            Cells = cells;
            Units = units;
        }

        // Match the provider's minimum free volume. A full or ambiguous tank,
        // symmetry group or manual mixture always retains the original editor.
        public static TankFill Read(ModuleFuelTanks tank, BaseEvent replaced)
        {
            // While the manual editor is open only RealFuels knows the player's
            // reserved empty volume. Never offer to consume it here.
            if (tank == null || !tank.isEnabled || tank.showUI || tank.part == null ||
                tank.part.symmetryCounterparts.Count != 0 || UndoLevel?.FieldType != typeof(int) ||
                EditorLogic.fetch == null || EditorLogic.fetch.ship == null ||
                !EditorLogic.fetch.ship.parts.Contains(tank.part)) return null;
            // Recompute UsedVolume when a compartment changed earlier this frame.
            tank.CalculateMass();
            if (!(tank.AvailableVolume >= 0.001)) return null;
            var users = Users?.GetValue(tank) as IDictionary;
            var cells = Tanks?.GetValue(tank) as Dictionary<string, FuelTank>;
            if (users == null || users.Count != 1 || cells == null || Info == null) return null;
            BaseEvent action = null;
            foreach (BaseEvent item in tank.Events)
            {
                int index;
                if (!item.name.StartsWith("MFT", StringComparison.Ordinal) ||
                    !int.TryParse(item.name.Substring(3), out index)) continue;
                if (action != null || (!item.active && item != replaced) || !item.guiActiveEditor) return null;
                action = item;
            }
            if (action == null) return null;
            var pair = users.GetEnumerator();
            if (!pair.MoveNext() || !Info.IsInstanceOfType(pair.Value) ||
                !true.Equals(Valid?.GetValue(pair.Value))) return null;
            var engine = pair.Key as ModuleEngines;
            if (engine == null || !engine.isEnabled || engine.part == null ||
                !EditorLogic.fetch.ship.parts.Contains(engine.part) || engine.part.crossfeedPartSet == null ||
                !engine.part.crossfeedPartSet.ContainsPart(tank.part)) return null;
            var props = Volumes?.GetValue(pair.Value) as Dictionary<Propellant, double>;
            string name = Title?.GetValue(pair.Value) as string;
            if (string.IsNullOrWhiteSpace(name) || props == null || props.Count < 2 || props.Count > 3) return null;

            var rows = new List<FillPreview.Resource>();
            var selected = new List<FuelTank>();
            foreach (var entry in props)
            {
                var prop = entry.Key;
                FuelTank cell;
                if (prop == null || prop.hasAlternatePropellant || !engine.propellants.Contains(prop) ||
                    !cells.TryGetValue(prop.name, out cell) || !cell.canHave || !cell.fillable ||
                    cell.resource != null || cell.maxAmount != 0 ||
                    tank.unmanagedResources.ContainsKey(prop.name)) return null;
                selected.Add(cell);
                rows.Add(FillPreview.Resource.Main(prop.name, prop.ratio, cell.utilization));
            }
            // AvailableVolume already excludes every reserved compartment.
            IReadOnlyDictionary<string, double> units;
            if (!FillPreview.TryCalculate(tank.AvailableVolume, rows, out units)) return null;
            return new TankFill(tank, engine, action, name, selected, units);
        }

        public bool Matches(TankFill other)
        {
            if (other == null || tank != other.tank || source != other.source || Engine != other.Engine ||
                construction != other.construction || Cells.Count != other.Cells.Count) return false;
            for (int i = 0; i < Cells.Count; i++)
            {
                if (Cells[i] != other.Cells[i] || Units[Cells[i].name] != other.Units[Cells[i].name]) return false;
            }
            return true;
        }

        public bool Commit()
        {
            // Only newly created compartments can be affected. Never write
            // PartResource or purchase an upgrade on the player's behalf.
            // Retooled stores the live state when undo starts. Save the
            // preceding state now and revalidate after the editor callbacks.
            var editor = EditorLogic.fetch;
            var before = ShipConstruction.backups.ToArray();
            var previous = ShipConstruction.ShipConfig;
            int cursor = (int)UndoLevel.GetValue(editor);
            bool committed = false, invoked = false;
            try
            {
                editor.SetBackup();
                var current = Read(tank, null);
                if (!Matches(current)) return false;
                invoked = true;
                current.Action.Invoke();
                tank.CalculateMass();
                if (!(tank.AvailableVolume >= -1e-6))
                    throw new InvalidOperationException("Fill exceeded tank capacity");
                foreach (var cell in Cells)
                {
                    double expected = Units[cell.name];
                    if (!(Math.Abs(cell.maxAmount - expected) <= expected * 1e-6 &&
                          Math.Abs(cell.amount - expected) <= expected * 1e-6))
                        throw new InvalidOperationException("Unexpected tank fill for " + cell.name);
                }
                committed = true;
                return true;
            }
            catch (Exception error)
            {
                Debug.LogError("[ROUnified] Rolling back failed fill. " + error);
                if (invoked)
                {
                    foreach (var cell in Cells)
                        if (cell.resource != null) cell.maxAmount = 0;
                    tank.CalculateMass();
                    GameEvents.onEditorShipModified.Fire(editor.ship);
                }
                return false;
            }
            finally
            {
                // SetBackup truncates redo entries before it calls listeners.
                if (!committed && EditorLogic.fetch == editor)
                {
                    ShipConstruction.backups.Clear();
                    ShipConstruction.backups.AddRange(before);
                    ShipConstruction.ShipConfig = previous;
                    UndoLevel.SetValue(editor, cursor);
                }
            }
        }
    }

    public sealed class ROUFill : PartModule
    {
        const string Group = "RealFuels";
        const string GroupTitle = "#RF_FuelTank_GroupDisplayName";
        [KSPField(guiName = "#ROU_ForEngine", groupName = Group, groupDisplayName = GroupTitle)] public string consumer = "";
        [KSPField(groupName = Group, groupDisplayName = GroupTitle)] public string fuel1 = "";
        [KSPField(groupName = Group, groupDisplayName = GroupTitle)] public string fuel2 = "";
        [KSPField(groupName = Group, groupDisplayName = GroupTitle)] public string fuel3 = "";
        static readonly string[] Rows = { nameof(fuel1), nameof(fuel2), nameof(fuel3) };
        ModuleFuelTanks tank;
        BaseEvent replaced;
        TankFill pending;
        bool inspect;

        internal void Open()
        {
            tank = part.FindModuleImplementing<ModuleFuelTanks>();
            inspect = true;
            Refresh();
        }

        internal void Close()
        {
            inspect = false;
            pending = null;
            Release();
            Draw(false);
        }

        void Release()
        {
            if (replaced != null) replaced.active = true;
            replaced = null;
        }

        internal void Refresh()
        {
            TankFill current = inspect ? TankFill.Read(tank, replaced) : null;
            if (pending != null && !pending.Matches(current)) pending = null;
            if (current == null || current.Action != replaced) Release();
            if (current != null)
            {
                replaced = current.Action;
                // RF owns guiActiveEditor and changes it during mass updates.
                replaced.active = false;
            }
            Draw(current != null);
        }

        void Draw(bool available)
        {
            bool preview = pending != null;
            bool changed = Events[nameof(Apply)].guiActiveEditor != preview ||
                Events[nameof(Preview)].guiActiveEditor != (available && !preview);
            Events[nameof(Preview)].guiActiveEditor = available && !preview;
            Events[nameof(Apply)].guiActiveEditor = Events[nameof(Cancel)].guiActiveEditor = preview;
            if (!changed) return;
            Fields[nameof(consumer)].guiActiveEditor = preview;
            consumer = preview ? pending.Engine : "";
            for (int i = 0; i < Rows.Length; i++)
            {
                var field = Fields[Rows[i]];
                field.guiActiveEditor = preview && i < pending.Cells.Count;
                if (!field.guiActiveEditor) continue;
                var cell = pending.Cells[i];
                var def = PartResourceLibrary.Instance.GetDefinition(cell.name);
                field.guiName = def == null ? cell.name : def.displayName;
                double addition = pending.Units[cell.name];
                field.SetValue("+" + addition.ToString(addition < 0.01 ? "G3" : "N2"), this);
            }
            if (inspect && part.PartActionWindow != null) part.PartActionWindow.displayDirty = true;
        }

        [KSPEvent(guiName = "#ROU_Match", groupName = Group, groupDisplayName = GroupTitle)]
        public void Preview()
        {
            if (!inspect || pending != null) return;
            pending = TankFill.Read(tank, replaced);
            Refresh();
        }

        [KSPEvent(guiName = "#ROU_Cancel", groupName = Group, groupDisplayName = GroupTitle)]
        public void Cancel()
        {
            if (pending == null) return;
            pending = null;
            Refresh();
        }

        [KSPEvent(guiName = "#ROU_Fill", groupName = Group, groupDisplayName = GroupTitle)]
        public void Apply()
        {
            if (!inspect || pending == null) return;
            var current = TankFill.Read(tank, replaced);
            bool valid = pending.Matches(current);
            pending = null;
            Release();
            if (!valid || !current.Commit())
                ScreenMessages.PostScreenMessage(Localizer.Format("#ROU_Recheck"), 3f, ScreenMessageStyle.UPPER_CENTER);
            Refresh();
        }
    }
}
