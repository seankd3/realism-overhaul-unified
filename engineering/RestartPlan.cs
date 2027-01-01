using System;
using System.Collections.Generic;

namespace ROUnified
{
    // Only ignition availability is checked. All events are ordered from the snapshot forward.
    public static class RestartPlan
    {
        public enum Status { NoPlan, Supported, Unknown, Insufficient }

        public struct Engine
        {
            public readonly bool Running, Unlimited;
            public readonly int? Remaining;

            Engine(bool running, int? remaining, bool unlimited)
            {
                Running = running;
                Remaining = remaining;
                Unlimited = unlimited;
            }

            internal Engine Stopped() => new Engine(false, Remaining, Unlimited);
            internal Engine Started() => new Engine(true, Remaining - 1, Unlimited);

            public static Engine Limited(int remaining, bool running = false)
            {
                if (remaining < 0) throw new ArgumentOutOfRangeException(nameof(remaining));
                return new Engine(running, remaining, false);
            }

            public static Engine UnlimitedStarts(bool running = false) => new Engine(running, null, true);
            public static Engine Unknown(bool running = false) => new Engine(running, null, false);
        }

        // EngineId identifies a physical engine, even when several share a revision.
        public struct Event
        {
            public readonly string EngineId, BurnId;
            Event(string engineId, string burnId)
            {
                if (string.IsNullOrWhiteSpace(engineId)) throw new ArgumentException(nameof(engineId));
                EngineId = engineId;
                BurnId = burnId;
            }

            public static Event Burn(string engineId, string burnId)
            {
                if (string.IsNullOrWhiteSpace(burnId)) throw new ArgumentException(nameof(burnId));
                return new Event(engineId, burnId);
            }

            public static Event Shutdown(string engineId) => new Event(engineId, null);
        }

        public struct Result
        {
            public readonly Status State;
            public readonly string EngineId, BurnId, LastStartBurnId;

            internal Result(Status state, Event at = default(Event), string lastStart = null)
            {
                State = state;
                EngineId = at.EngineId;
                BurnId = at.BurnId;
                LastStartBurnId = lastStart;
            }
        }

        public static Result Check(Dictionary<string, Engine> engines, IEnumerable<Event> plan)
        {
            var result = new Result(Status.NoPlan);
            if (plan == null) return result;
            if (engines == null) throw new ArgumentNullException(nameof(engines));
            var projected = new Dictionary<string, Engine>(engines.Comparer);
            var lastStart = new Dictionary<string, string>(engines.Comparer);
            foreach (var e in plan)
            {
                Engine engine;
                if (!projected.TryGetValue(e.EngineId, out engine))
                    engines.TryGetValue(e.EngineId, out engine); // Missing snapshot is unknown.
                if (e.BurnId == null)
                {
                    projected[e.EngineId] = engine.Stopped();
                    continue;
                }

                if (result.State == Status.NoPlan) result = new Result(Status.Supported);
                if (engine.Running) continue;
                if (engine.Remaining == 0)
                {
                    string prior;
                    lastStart.TryGetValue(e.EngineId, out prior);
                    return new Result(Status.Insufficient, e, prior);
                }
                projected[e.EngineId] = engine.Started();
                if (engine.Remaining.HasValue)
                    lastStart[e.EngineId] = e.BurnId;
                else if (!engine.Unlimited && result.State != Status.Unknown)
                    result = new Result(Status.Unknown, e); // Keep looking for a definite shortage.
            }
            return result;
        }
    }
}
