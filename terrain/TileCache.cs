using System;
using System.Collections.Generic;
using TileKey = System.ValueTuple<string, string, int, int, int>;

namespace ROUnified.Terrain
{
    // Single-threaded. The budget counts payload bytes. Treat shared arrays as read-only.
    public sealed class TileCache
    {
        private sealed class Entry
        {
            public byte[] Data;
            public LinkedListNode<TileKey> Node; // Protected roots stay outside the LRU.
        }

        private readonly Dictionary<TileKey, Entry> entries = new Dictionary<TileKey, Entry>();
        private readonly LinkedList<TileKey> lru = new LinkedList<TileKey>();
        private long protectedBytes;

        public long CapacityBytes { get; private set; }
        public long ResidentBytes { get; private set; }
        public int Count { get { return entries.Count; } }

        public TileCache(long capacityBytes)
        {
            if (capacityBytes < 0) throw new ArgumentOutOfRangeException("capacityBytes");
            CapacityBytes = capacityBytes;
        }

        private static void Validate(string body, string layer)
        {
            if (string.IsNullOrWhiteSpace(body)) throw new ArgumentException("Body required", "body");
            if (string.IsNullOrWhiteSpace(layer)) throw new ArgumentException("Layer required", "layer");
        }

        // Root protection survives replacement until explicit removal.
        public bool TryStore(string body, string layer, TileSelection tile, byte[] data,
                             bool protectRoot = false)
        {
            Validate(body, layer);
            if (data == null) throw new ArgumentNullException("data");
            if (data.Length == 0) throw new ArgumentException("Empty tile", "data");
            if (protectRoot && tile.Level != 0)
                throw new ArgumentException("Only level zero can be protected", "protectRoot");

            var key = new TileKey(body, layer, tile.Level, tile.X, tile.Y);
            Entry old;
            bool wasProtected = entries.TryGetValue(key, out old) && old.Node == null;
            // Check fit before touching the old entry, fallback parents or recency.
            long reserved = protectedBytes - (wasProtected ? old.Data.LongLength : 0);
            if (data.LongLength > CapacityBytes - reserved) return false;

            if (old != null) Remove(key, old);
            while (ResidentBytes > CapacityBytes - data.LongLength)
            {
                var victim = lru.First.Value;
                Remove(victim, entries[victim]);
            }

            var entry = new Entry { Data = data };
            if (protectRoot || wasProtected) protectedBytes += data.LongLength;
            else entry.Node = lru.AddLast(key);
            entries.Add(key, entry);
            ResidentBytes += data.LongLength;
            return true;
        }

        public bool Remove(string body, string layer, TileSelection tile)
        {
            Validate(body, layer);
            var key = new TileKey(body, layer, tile.Level, tile.X, tile.Y);
            Entry entry;
            if (!entries.TryGetValue(key, out entry)) return false;
            Remove(key, entry);
            return true;
        }

        private void Remove(TileKey key, Entry entry)
        {
            if (entry.Node == null) protectedBytes -= entry.Data.LongLength;
            else lru.Remove(entry.Node);
            entries.Remove(key);
            ResidentBytes -= entry.Data.LongLength;
        }

        public TileSelection? Resolve(string body, string layer, TileSelection request,
                                      out byte[] data)
        {
            Validate(body, layer);
            Entry hit = null;
            var sample = request.Resolve((level, x, y) =>
                entries.TryGetValue(new TileKey(body, layer, level, x, y), out hit));
            if (hit != null && hit.Node != null)
            {
                lru.Remove(hit.Node);
                lru.AddLast(hit.Node);
            }
            data = hit == null ? null : hit.Data;
            return sample;
        }
    }
}
