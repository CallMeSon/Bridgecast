using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace ClickerSpike
{
    public class Device
    {
        public string Path { get; set; } = "";
        public string Vid { get; set; } = "";
        public string Pid { get; set; } = "";
        public string Product { get; set; } = "";

        public override string ToString() =>
            (Vid == "" ? "VID=? PID=?" : "VID=" + Vid + " PID=" + Pid) + (Product == "" ? "" : " \"" + Product + "\"");

        // USB: HID#VID_046D&PID_C52D...  Bluetooth LE/classic: ..._VID&0002046d_PID&b342...
        // (4 extra digits in front of the VID are the vendor-id source).
        public static void ParseIds(string path, out string vid, out string pid)
        {
            var v = Regex.Match(path, @"VID(?:_|&(?:[0-9A-F]{2,4}(?=[0-9A-F]{4}))?)([0-9A-F]{4})", RegexOptions.IgnoreCase);
            var p = Regex.Match(path, @"PID[_&]([0-9A-F]{4})", RegexOptions.IgnoreCase);
            vid = v.Success && p.Success ? v.Groups[1].Value.ToUpperInvariant() : "";
            pid = vid != "" ? p.Groups[1].Value.ToUpperInvariant() : "";
        }

        // By VID/PID, never by handle: the handle changes on every reconnect. Path only when there are no ids.
        // shortcut: two identical clickers/keyboards of one model match both; add the instance id if that matters.
        public bool Matches(Device other) =>
            Vid != "" ? Vid == other.Vid && Pid == other.Pid : string.Equals(Path, other.Path, StringComparison.OrdinalIgnoreCase);

        public static Device FromHandle(IntPtr handle)
        {
            uint size = 0;
            Native.GetRawInputDeviceInfo(handle, Native.RIDI_DEVICENAME, null, ref size);
            var name = new StringBuilder((int)size + 1);
            if (size == 0 || (int)Native.GetRawInputDeviceInfo(handle, Native.RIDI_DEVICENAME, name, ref size) < 0)
                return new Device { Path = "unknown" };
            var d = new Device { Path = name.ToString() };
            ParseIds(d.Path, out var vid, out var pid);
            d.Vid = vid;
            d.Pid = pid;
            // Access 0: keyboards are opened exclusively by Windows, but their strings stay readable.
            var file = Native.CreateFile(d.Path, 0, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
            if (file != new IntPtr(-1))
            {
                var product = new StringBuilder(256);
                if (Native.HidD_GetProductString(file, product, 512)) d.Product = product.ToString().Trim();
                Native.CloseHandle(file);
            }
            return d;
        }

        public static List<KeyValuePair<IntPtr, Device>> Keyboards()
        {
            uint count = 0, size = (uint)Marshal.SizeOf(typeof(Native.RAWINPUTDEVICELIST));
            Native.GetRawInputDeviceList(null, ref count, size);
            var raw = new Native.RAWINPUTDEVICELIST[count];
            var got = (int)Native.GetRawInputDeviceList(raw, ref count, size);
            var list = new List<KeyValuePair<IntPtr, Device>>();
            for (var i = 0; i < got; i++)
                if (raw[i].Type == Native.RIM_TYPEKEYBOARD)
                    list.Add(new KeyValuePair<IntPtr, Device>(raw[i].Device, FromHandle(raw[i].Device)));
            return list;
        }

        public static string ConfigPath => System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "clicker-spike.json");
        public void Save() => File.WriteAllText(ConfigPath, new JavaScriptSerializer().Serialize(this));
        public static Device Load() =>
            File.Exists(ConfigPath) ? new JavaScriptSerializer().Deserialize<Device>(File.ReadAllText(ConfigPath)) : null;
    }
}
