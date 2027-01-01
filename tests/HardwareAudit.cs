using System;
using ROUnified;

static class HardwareAudit
{
    // Exercise the exact presentation functions compiled into the shipped DLL.
    public static void Main(string[] args)
    {
        string row;
        using (var output = new System.IO.StreamWriter(args[0]))
        while ((row = Console.ReadLine()) != null)
        {
            string[] values = row.Split('\t');
            var title = Hardware.Title(values[0], values[1]);
            var body = Hardware.Description(values[2]);
            if (Hardware.Title(values[0], title) != title || Hardware.Description(body) != body)
                throw new Exception("Unstable catalog entry " + values[0]);
            output.WriteLine(title + "\t" + body.Replace("\n", "\\n"));
        }
    }
}
