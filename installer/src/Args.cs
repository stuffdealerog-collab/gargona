using System;
using System.Collections.Generic;
using System.Globalization;

namespace Gargona.Setup
{
    sealed class Args
    {
        public bool Silent;
        public string Dir;
        public bool NoDesktopShortcut;
        public bool NoLaunch;
        public string Snapshot;
        public string State = "welcome";
        public string Lang;
        public double Scale = 1;
        public bool Backdrop;
        public string Frames;
        public string Scene = "intro";
        public double Fps = 30;
        public int CanvasW, CanvasH;
        public bool Demo;
        public string DemoFail;
        public string CoreFile;
        public string InfoFile;
        public string Out;
        /// <summary>full | reduce | null (follow Windows «Show animations»)</summary>
        public string MotionMode;
        /// <summary>Test hook: press the primary button this many ms after the welcome appears (-1 = off).</summary>
        public double Autopilot = -1;
        /// <summary>Test hook (with --frames … --scene intro): check that the mark never overlaps the wordmark or the column.</summary>
        public bool CheckOverlap;

        public static Args Parse(string[] argv)
        {
            var a = new Args();
            var list = new List<string>(argv);
            for (int i = 0; i < list.Count; i++)
            {
                string k = list[i];
                string key = k.StartsWith("--") ? k.Substring(2) : k.StartsWith("-") || k.StartsWith("/") ? k.Substring(1) : k;
                key = key.ToLowerInvariant();
                string Next()
                {
                    if (i + 1 >= list.Count) throw new ArgumentException("missing value for " + k);
                    return list[++i];
                }
                switch (key)
                {
                    case "silent": case "s": a.Silent = true; break;
                    case "dir": a.Dir = Next(); break;
                    case "no-desktop-shortcut": a.NoDesktopShortcut = true; break;
                    case "no-launch": a.NoLaunch = true; break;
                    case "snapshot": a.Snapshot = Next(); break;
                    case "state": a.State = Next(); break;
                    case "lang": a.Lang = Next().ToLowerInvariant(); break;
                    case "scale": a.Scale = double.Parse(Next(), CultureInfo.InvariantCulture); break;
                    case "backdrop": a.Backdrop = true; break;
                    case "frames": a.Frames = Next(); break;
                    case "scene": a.Scene = Next(); break;
                    case "fps": a.Fps = double.Parse(Next(), CultureInfo.InvariantCulture); break;
                    case "canvas":
                        var wh = Next().ToLowerInvariant().Split('x');
                        a.CanvasW = int.Parse(wh[0], CultureInfo.InvariantCulture);
                        a.CanvasH = int.Parse(wh[1], CultureInfo.InvariantCulture);
                        break;
                    case "demo": a.Demo = true; break;
                    case "demo-fail": a.Demo = true; a.DemoFail = Next(); break;
                    case "core-file": a.CoreFile = Next(); break;
                    case "info-file": a.InfoFile = Next(); break;
                    case "out": a.Out = Next(); break;
                    case "motion": a.MotionMode = Next().ToLowerInvariant(); break;
                    case "autopilot": a.Autopilot = double.Parse(Next(), CultureInfo.InvariantCulture); break;
                    case "check-overlap": a.CheckOverlap = true; break;
                    default:
                        // NSIS-style "/D=<dir>" is accepted as an alias of --dir (it must be last).
                        if (k.StartsWith("/D=", StringComparison.OrdinalIgnoreCase))
                        {
                            a.Dir = string.Join(" ", list.GetRange(i, list.Count - i)).Substring(3);
                            i = list.Count;
                            break;
                        }
                        throw new ArgumentException("unknown argument " + k);
                }
            }
            if (a.Lang != null && a.Lang != "ru" && a.Lang != "uz" && a.Lang != "en") throw new ArgumentException("--lang must be ru, uz or en");
            if (a.Silent && string.IsNullOrWhiteSpace(a.Dir)) a.Dir = null; // the default folder is used
            if (a.Scale <= 0 || a.Scale > 4) throw new ArgumentException("--scale must be in (0, 4]");
            if (a.Fps <= 0 || a.Fps > 120) throw new ArgumentException("--fps must be in (0, 120]");
            return a;
        }
    }
}
