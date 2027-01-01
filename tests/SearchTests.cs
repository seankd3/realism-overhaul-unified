using System;
using ROUnified;

class SearchTests
{
    static void Main()
    {
        var search = new EngineSearch("rocketdyne (atlas LR89");
        search.Include("XLR43-NA-3");
        search.Include("LR89");
        search.Include("LR89-NA-6");
        search.Include("LR89-NA-6");
        search.Include(null);
        search.Include("#untranslated");
        const string expected = "rocketdyne (atlas LR89 xlr43-na-3 xlr43na3 lr89-na-6 lr89na6";
        if (search.ToString() != expected) throw new Exception(search.ToString());
        search = new EngineSearch(expected);
        search.Include("xlr43-na-3");
        if (search.ToString() != expected) throw new Exception("Repeated indexing added aliases");
        search = new EngineSearch(null);
        search.Include("J-2 S");
        if (search.ToString() != "j-2 j2s") throw new Exception(search.ToString());
        Console.WriteLine("Catalog aliases, original tags, duplicates and missing data passed");
    }
}
