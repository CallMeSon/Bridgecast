# Dot-source, then: Read-Enum <type library id> <enum name> <prefix to drop from the names>
# The lists come from Office's own type libraries; the installed .NET assembly is older.
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Runtime.InteropServices.ComTypes;
public static class TypeLibEnum {
  [DllImport("oleaut32.dll", CharSet=CharSet.Unicode, PreserveSig=false)] static extern void LoadTypeLibEx(string f, int regkind, out ITypeLib lib);
  public static SortedDictionary<int,string> Read(string file, string want) {
    ITypeLib lib; LoadTypeLibEx(file, 2, out lib); var found = new SortedDictionary<int,string>();
    for (int i = 0; i < lib.GetTypeInfoCount(); i++) {
      string name, doc, help; int context; lib.GetDocumentation(i, out name, out doc, out context, out help);
      if (name != want) continue;
      ITypeInfo type; lib.GetTypeInfo(i, out type); IntPtr pa; type.GetTypeAttr(out pa);
      var attr = (System.Runtime.InteropServices.ComTypes.TYPEATTR)Marshal.PtrToStructure(pa, typeof(System.Runtime.InteropServices.ComTypes.TYPEATTR));
      for (int v = 0; v < attr.cVars; v++) {
        IntPtr pv; type.GetVarDesc(v, out pv);
        var variable = (System.Runtime.InteropServices.ComTypes.VARDESC)Marshal.PtrToStructure(pv, typeof(System.Runtime.InteropServices.ComTypes.VARDESC));
        var names = new string[1]; int got; type.GetNames(variable.memid, names, 1, out got);
        found[Convert.ToInt32(Marshal.GetObjectForNativeVariant(variable.desc.lpvarValue))] = names[0];
        type.ReleaseVarDesc(pv);
      }
      type.ReleaseTypeAttr(pa);
    }
    if (found.Count == 0) throw new Exception("no " + want + " in " + file);
    return found;
  }
}
'@
function Read-Enum($Library, $Name, $Prefix) {
  $file = (Get-ChildItem "Registry::HKEY_CLASSES_ROOT\TypeLib\$Library" -Recurse | Where-Object PSChildName -eq 'win64' | Select-Object -Last 1).GetValue('')
  $out = [ordered]@{}
  foreach ($e in [TypeLibEnum]::Read($file, $Name).GetEnumerator()) {
    # "msoAnimEffectPathSCurve1" -> "Path S Curve 1"
    $out["$($e.Key)"] = ($e.Value -creplace "^$Prefix", '' -creplace '(?<=[a-z])(?=[A-Z0-9])|(?<=[A-Z0-9])(?=[A-Z][a-z])', ' ')
  }
  $out
}
