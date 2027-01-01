using System;
using ROUnified;
class HardwareTests
{
    static void Assert(bool ok, string message)
    {
        if (!ok) throw new Exception(message);
    }

    public static void Main(string[] args)
    {
        const string generic = "NASA Docking System";
        const string id = "dockingPortLateral";
        string title = Hardware.Title(id, generic);
        Assert(title == "NASA Docking System, Side Port", "Docking port role");
        Assert(Hardware.Title(id, title) == title, "Repeated initialization");
        Assert(Hardware.Title("foreign", generic) == generic, "Unknown mod");
        Assert(Hardware.Title(id, "Custom NDS") == "Custom NDS", "Alternate title");
        Assert(Hardware.Title("ROE-LR101", "LR101 (DEPRECATED)").Contains("DEPRECATED"), "Legacy status");
        const string raw = "A sample. <b><color=green>From Example mod</color></b> <i>Audio credit</i>";
        string credit = Hardware.Description(raw);
        Assert(credit == "A sample.\n<i>From Example mod</i> <i>Audio credit</i>", "Credit and tail");
        Assert(Hardware.Description(credit) == credit, "Idempotent credits");
        const string creditA = "<b><color=green>From Stock (RO Addition) mod</color></b>";
        const string creditB = "<b><color=green>From Another mod</color></b>";
        Assert(Hardware.Description(creditA + " " + creditA + " " + creditB)
            == "<i>From Stock (RO Addition) mod</i>\n<i>From Another mod</i>", "Duplicate service bay credit");
        const string other = "<b><color=green>From A</color></b> and B mod</color></b>";
        Assert(Hardware.Description(other) == other, "Unknown markup");
        Console.WriteLine("Hardware roles, title guards, legacy status, credits and idempotency passed");
    }
}
