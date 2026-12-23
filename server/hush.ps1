# Quieter sound while dictating: "on" - lower the default speakers, "off" - restore. Started by hush.ts.
# When Synapane exits or crashes, stdin closes and the volume comes back.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int a(); int b(); int c(); int d();
  [PreserveSig] int SetMasterVolumeLevelScalar(float level, IntPtr context);
  int e();
  [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
}
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
  [PreserveSig] int Activate(ref Guid id, int context, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object result);
}
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
  int a();
  [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
}
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumerator { }
public static class Hush {
  // How much of the current volume is left while dictating
  const float Left = 0.2f;
  static IAudioEndpointVolume held;
  static float before, lowered;
  static float Level(IAudioEndpointVolume v) { float x; v.GetMasterVolumeLevelScalar(out x); return x; }
  static void Fade(IAudioEndpointVolume v, float from, float to) {
    for (int i = 1; i <= 10; i++) {
      v.SetMasterVolumeLevelScalar(from + (to - from) * i / 10, IntPtr.Zero);
      System.Threading.Thread.Sleep(20);
    }
  }
  public static string On() {
    if (held != null) return "on";
    IMMDevice device;
    if (((IMMDeviceEnumerator)new MMDeviceEnumerator()).GetDefaultAudioEndpoint(0, 1, out device) != 0) return "none";
    Guid id = typeof(IAudioEndpointVolume).GUID;
    object o;
    if (device.Activate(ref id, 23, IntPtr.Zero, out o) != 0) return "none";
    var v = (IAudioEndpointVolume)o;
    before = Level(v);
    held = v;
    Fade(v, before, before * Left);
    lowered = Level(v);
    return "on " + before + " -> " + lowered;
  }
  public static string Off() {
    if (held == null) return "off";
    var v = held;
    held = null;
    // The person moved the volume while dictating: keep their choice
    if (Math.Abs(Level(v) - lowered) < 0.015f) Fade(v, lowered, before);
    return "off " + Level(v);
  }
}
'@
try {
  while ($null -ne ($line = [Console]::In.ReadLine())) {
    if ($line -eq 'on') { [Console]::Out.WriteLine([Hush]::On()) } else { [Console]::Out.WriteLine([Hush]::Off()) }
  }
} finally { [void][Hush]::Off() }
