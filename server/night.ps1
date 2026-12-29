# Night mode helper: looks at running programs, asks them to close, keeps Windows awake. Started by night.ts.
# One JSON line in, one JSON line out, plain ASCII both ways. When Synapane exits or crashes, stdin closes and Windows may sleep again.
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class Night {
  delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32")] static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32")] static extern bool EnumChildWindows(IntPtr h, EnumProc f, IntPtr p);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr r);
  [DllImport("dwmapi")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int size);
  [DllImport("kernel32", SetLastError = true)] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, int f, StringBuilder s, ref int n);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern int GetApplicationUserModelId(IntPtr h, ref int n, StringBuilder s);
  [DllImport("ntdll")] static extern int NtQuerySystemInformation(int what, IntPtr buf, int size, out int need);
  [DllImport("iphlpapi")] static extern int GetExtendedTcpTable(IntPtr buf, ref int size, bool sort, int family, int what, int r);
  [DllImport("kernel32")] static extern uint SetThreadExecutionState(uint flags);
  [DllImport("kernel32")] static extern bool GetSystemPowerStatus(byte[] s);
  [DllImport("user32")] static extern bool GetLastInputInfo(int[] info);
  [DllImport("powrprof")] static extern bool SetSuspendState(bool hibernate, bool force, bool noWake);

  static string Q(string s) {
    var b = new StringBuilder("\"");
    foreach (char c in s ?? "") {
      if (c == '"' || c == '\\') b.Append('\\').Append(c);
      else if (c < 32 || c > 126) b.Append("\\u").Append(((int)c).ToString("x4"));
      else b.Append(c);
    }
    return b.Append('"').ToString();
  }
  static string Path_(int pid) {
    IntPtr h = OpenProcess(0x1000, false, pid);
    if (h == IntPtr.Zero) return "";
    try { var s = new StringBuilder(1024); int n = 1024; return QueryFullProcessImageName(h, 0, s, ref n) ? s.ToString() : ""; }
    finally { CloseHandle(h); }
  }
  static string AppId(int pid) {
    IntPtr h = OpenProcess(0x1000, false, pid);
    if (h == IntPtr.Zero) return "";
    try { var s = new StringBuilder(512); int n = 512; return GetApplicationUserModelId(h, ref n, s) == 0 ? s.ToString() : ""; }
    finally { CloseHandle(h); }
  }
  /// <summary>Window -> process. Store apps live inside a frame that belongs to Windows: the program is in the child window.</summary>
  static int Owner(IntPtr h) {
    int pid; GetWindowThreadProcessId(h, out pid);
    var c = new StringBuilder(64); GetClassName(h, c, 64);
    if (c.ToString() != "ApplicationFrameWindow") return pid;
    int inner = 0;
    EnumChildWindows(h, (k, p) => { int x; GetWindowThreadProcessId(k, out x); if (x != pid) { inner = x; return false; } return true; }, IntPtr.Zero);
    return inner != 0 ? inner : pid;
  }
  static bool Shown(IntPtr h) {
    if (!IsWindowVisible(h) || GetWindowTextLength(h) == 0) return false;
    int cloaked; return DwmGetWindowAttribute(h, 14, out cloaked, 4) != 0 || cloaked == 0;
  }
  /// <summary>A window with its own taskbar button: no owner, not a floating tool.</summary>
  static bool OnScreen(IntPtr h) { return Shown(h) && GetWindow(h, 4) == IntPtr.Zero && (GetWindowLong(h, -20) & 0x80) == 0; }
  static List<IntPtr> Windows(Func<IntPtr, bool> take) {
    var r = new List<IntPtr>();
    EnumWindows((h, p) => { if (take(h)) r.Add(h); return true; }, IntPtr.Zero);
    return r;
  }

  /// <summary>Everything about running programs in one go. port - whose clients to report (the browser showing Synapane).</summary>
  public static string Look(int port) {
    var win = new Dictionary<int, bool>();
    foreach (var h in Windows(x => true)) { int p = Owner(h); bool v; win.TryGetValue(p, out v); win[p] = v || OnScreen(h); }
    var gpu = new Dictionary<int, long>();
    try {
      foreach (InstanceData d in new PerformanceCounterCategory("GPU Process Memory").ReadCategory()["Dedicated Usage"].Values) {
        int p; var t = d.InstanceName.Split('_');
        if (t.Length > 1 && int.TryParse(t[1], out p)) { long was; gpu.TryGetValue(p, out was); gpu[p] = was + d.RawValue; }
      }
    } catch { }
    var o = new StringBuilder("{\"procs\":[");
    int size = 1 << 20, need; IntPtr buf = Marshal.AllocHGlobal(size);
    while (NtQuerySystemInformation(5, buf, size, out need) == unchecked((int)0xC0000004)) { Marshal.FreeHGlobal(buf); size = need + (1 << 16); buf = Marshal.AllocHGlobal(size); }
    int me = Process.GetCurrentProcess().SessionId; bool first = true;
    for (IntPtr e = buf; ; ) {
      int pid = (int)Marshal.ReadInt64(e, 80);
      if (Marshal.ReadInt32(e, 100) == me && pid > 4) {
        bool vis; bool has = win.TryGetValue(pid, out vis); long g; gpu.TryGetValue(pid, out g);
        o.Append(first ? "" : ",").Append("{\"pid\":").Append(pid).Append(",\"parent\":").Append(Marshal.ReadInt64(e, 88)).Append(",\"born\":").Append(Marshal.ReadInt64(e, 32) / 10000)
          .Append(",\"mb\":").Append(Marshal.ReadInt64(e, 8) >> 20).Append(",\"gpu\":").Append(g >> 20).Append(",\"win\":").Append(vis ? 2 : has ? 1 : 0).Append(",\"path\":").Append(Q(Path_(pid))).Append('}');
        first = false;
      }
      int next = Marshal.ReadInt32(e); if (next == 0) break; e = new IntPtr(e.ToInt64() + next);
    }
    Marshal.FreeHGlobal(buf);
    o.Append("],\"clients\":["); first = true;
    size = 0; GetExtendedTcpTable(IntPtr.Zero, ref size, false, 2, 5, 0); size += 4096; buf = Marshal.AllocHGlobal(size);
    if (GetExtendedTcpTable(buf, ref size, false, 2, 5, 0) == 0)
      for (int i = 0, n = Marshal.ReadInt32(buf); i < n; i++) {
        int at = 4 + i * 24, rp = Marshal.ReadInt32(buf, at + 16);
        if (Marshal.ReadInt32(buf, at) == 5 && ((rp & 255) << 8 | rp >> 8 & 255) == port) { o.Append(first ? "" : ",").Append(Marshal.ReadInt32(buf, at + 20)); first = false; }
      }
    Marshal.FreeHGlobal(buf);
    var ps = new byte[12]; bool battery = GetSystemPowerStatus(ps) && ps[0] == 0;
    return o.Append("],\"battery\":").Append(battery ? "true" : "false").Append('}').ToString();
  }

  /// <summary>Human name, maker, icon and store id of a program.</summary>
  public static string About(int pid) {
    string path = Path_(pid), name = "", maker = "", icon = "";
    try { var v = FileVersionInfo.GetVersionInfo(path); name = v.FileDescription; maker = v.CompanyName; } catch { }
    try {
      using (var i = Icon.ExtractAssociatedIcon(path)) using (var b = i.ToBitmap()) using (var m = new MemoryStream()) { b.Save(m, System.Drawing.Imaging.ImageFormat.Png); icon = Convert.ToBase64String(m.ToArray()); }
    } catch { }
    return "{\"name\":" + Q(name) + ",\"maker\":" + Q(maker) + ",\"icon\":" + Q(icon) + ",\"app\":" + Q(AppId(pid)) + "}";
  }

  static bool Alive(int pid) {
    IntPtr h = OpenProcess(0x1000, false, pid);
    if (h == IntPtr.Zero) return Marshal.GetLastWin32Error() == 5;
    CloseHandle(h);
    try { return !Process.GetProcessById(pid).HasExited; } catch { return false; }
  }
  static bool Gone(int[] pids, int ms) {
    for (int t = 0; ; t += 200) {
      bool any = false; foreach (int p in pids) any |= Alive(p);
      if (!any) return true;
      if (t >= ms) return false;
      Thread.Sleep(200);
    }
  }
  /// <summary>Same as the X button. main - processes that must exit, all - the program with its helpers.</summary>
  public static void Ask(int[] all) {
    foreach (var h in Windows(x => OnScreen(x) && Array.IndexOf(all, Owner(x)) >= 0)) PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero);
  }
  /// <summary>
  /// Did it close? The X hides some programs to the tray: no window left, still running. Those get the request
  /// installers use before an update; a program may refuse. Nothing is ever killed.
  /// </summary>
  public static bool Closed(int[] main, int[] all, int ms) {
    if (Gone(main, ms)) return true;
    if (Windows(x => Shown(x) && Array.IndexOf(all, Owner(x)) >= 0).Count > 0) return false;
    var own = Windows(x => { int p; GetWindowThreadProcessId(x, out p); return Array.IndexOf(main, p) >= 0; });
    IntPtr r;
    foreach (var h in own) if (SendMessageTimeout(h, 0x11, IntPtr.Zero, new IntPtr(1), 2, 3000, out r) == IntPtr.Zero || r == IntPtr.Zero) return false;
    foreach (var h in own) SendMessageTimeout(h, 0x16, new IntPtr(1), new IntPtr(1), 2, 3000, out r);
    if (Gone(main, 1500)) return true;
    foreach (var h in own) PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero);
    return Gone(main, 3000);
  }

  public static void Awake(bool on) { SetThreadExecutionState(on ? 0x80000001u : 0x80000000u); }
  /// <summary>Seconds since the mouse or the keyboard was touched.</summary>
  public static long Still() { var i = new int[] { 8, 0 }; GetLastInputInfo(i); return unchecked((uint)(Environment.TickCount - i[1])) / 1000; }
  public static bool Sleep() { Awake(false); return SetSuspendState(false, false, false); }
}
'@
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $q = $line | ConvertFrom-Json
    $a = switch ($q.do) {
      'look' { [Night]::Look($q.port) }
      'about' { '[' + ((@($q.pids) | ForEach-Object { [Night]::About($_) }) -join ',') + ']' }
      'ask' { foreach ($g in $q.groups) { [Night]::Ask([int[]]@($g.all)) }; 'true' }
      'closed' { if ([Night]::Closed([int[]]@($q.main), [int[]]@($q.all), $q.ms)) { 'true' } else { 'false' } }
      'awake' { [Night]::Awake($q.on); [string][Night]::Still() }
      'open' { $o = @{ FilePath = $q.path }; if ($q.dir) { $o.WorkingDirectory = $q.dir }; Start-Process @o -ErrorAction Stop; 'true' }
      'sleep' { if ([Night]::Sleep()) { 'true' } else { 'false' } }
      'shutdown' { & "$env:SystemRoot\System32\shutdown.exe" /s /t 0; if ($LASTEXITCODE) { 'false' } else { 'true' } }
    }
    [Console]::Out.WriteLine($a)
  } catch { [Console]::Out.WriteLine('null') }
}
