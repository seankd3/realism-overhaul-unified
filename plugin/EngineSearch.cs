using System;
using System.Collections.Generic;
using System.Text;

namespace ROUnified
{
    // KSP shares the catalog's tags across the editor and R&D. Only add
    // aliases from the part's own installed configurations, never other parts.
    public sealed class EngineSearch
    {
        readonly HashSet<string> seen;
        readonly StringBuilder tags;
        public EngineSearch(string existing)
        {
            tags = new StringBuilder(existing ?? "");
            seen = new HashSet<string>((existing ?? "").Split((char[])null,
                StringSplitOptions.RemoveEmptyEntries), StringComparer.OrdinalIgnoreCase);
        }

        public void Include(string designation)
        {
            if (string.IsNullOrWhiteSpace(designation) || designation.StartsWith("#")) return;
            var compact = new StringBuilder();
            foreach (var word in designation.Split((char[])null, StringSplitOptions.RemoveEmptyEntries))
            {
                if (word.Length >= 3 && char.IsLetterOrDigit(word[0])) Add(word);
                foreach (char ch in word)
                    if (char.IsLetterOrDigit(ch)) compact.Append(ch);
            }
            if (compact.Length >= 3) Add(compact.ToString());
        }

        void Add(string word)
        {
            if (!seen.Add(word)) return;
            if (tags.Length != 0) tags.Append(' ');
            tags.Append(word.ToLowerInvariant());
        }

        public override string ToString() { return tags.ToString(); }
    }
}
