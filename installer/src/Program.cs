// Gargona Setup — entry point.
//
// Modes
//   (none)                                 the animated installer window
//   --silent --dir <path> [--no-desktop-shortcut] [--no-launch]
//                                          no UI; exit code 0 ok, 2 args, 3 payload, 4 disk, 5 folder,
//                                          6 app running, 7 core failed, 8 app missing, 10 unexpected,
//                                          11 another Setup kept running for a minute
//   --snapshot <dir> --state <s> [--lang ru|uz|en] [--scale 1|2] [--backdrop]
//                                          renders one state to PNG offscreen (no desktop session needed);
//                                          states: intro welcome options update reinstall running-app
//                                          installing:<0..1> done error[:<kind>]
//   --frames <dir> --scene intro|installing|done|showcase [--fps 30] [--scale s] [--canvas WxH]
//                                          renders an animation sequence offscreen
//   --frames <dir> --scene intro --check-overlap [--motion full|reduce]
//                                          the intro's acceptance check: exit 0 when the mark never overlaps
//                                          the wordmark or the welcome column (test/setup.mjs)
//   --demo [--demo-fail <kind>]            plays every scene live with a simulated install
// Dev helpers: --core-file <exe> (use an external Core instead of the embedded payload),
//              --info-file <json> (build info override), --lang. A Setup WITH an embedded Core
//              honours the first two only when it installs nothing (snapshots, frames, the demo).
using System;
using System.Threading;
using System.Windows;

namespace Gargona.Setup
{
    static class Program
    {
        [STAThread]
        static int Main(string[] argv)
        {
            // The Setup is started from Downloads: never resolve DLLs from its own folder.
            Native.HardenDllSearch();
            Args a;
            try
            {
                a = Args.Parse(argv);
            }
            catch (Exception e)
            {
                Console.Error.WriteLine("gargona-setup: " + e.Message);
                return 2;
            }

            var info = Payload.Load(a);

            if (a.Snapshot != null || a.Frames != null)
            {
                try
                {
                    return Render.Run(a, info);
                }
                catch (Exception e)
                {
                    Console.Error.WriteLine("gargona-setup: render failed: " + e);
                    return 10;
                }
            }

            Log.Open(info);
            Log.Info($"Gargona Setup {info.Version} ({(info.Qa ? "QA" : info.Channel)}) args: {string.Join(" ", argv)}");
            Log.Info($"self: {info.SelfPath}; payload: {(info.HasPayload ? info.CoreName + " " + info.CoreSize + " bytes" : info.ExternalCore ?? "none")}");
            Log.Info($"os: {Environment.OSVersion.VersionString}; clr {Environment.Version}; ui {System.Globalization.CultureInfo.CurrentUICulture.Name}");

            if (a.Silent)
            {
                var code = Installer.RunSilent(a, info);
                Log.Close();
                return code;
            }

            bool created;
            using (var mutex = new Mutex(true, "Local\\Gargona.Setup." + info.AppId, out created))
            {
                if (!created && !a.Demo)
                {
                    Log.Info("another Setup window is open; bringing it to front");
                    Native.ActivateWindowByTitle(Strings.WindowTitle(info));
                    return 0;
                }
                var app = new Application { ShutdownMode = ShutdownMode.OnMainWindowClose };
                int uiErrors = 0;
                app.DispatcherUnhandledException += (s, e) =>
                {
                    // never die silently mid-install: log it and keep the window (and the install thread) alive
                    if (++uiErrors <= 5) Log.Error("ui", e.Exception);
                    e.Handled = true;
                };
                AppDomain.CurrentDomain.UnhandledException += (s, e) => Log.Error("fatal", e.ExceptionObject as Exception);
                var win = new SetupWindow(a, info);
                app.Run(win);
                Log.Info("exit " + win.ExitCode);
                Log.Close();
                return win.ExitCode;
            }
        }
    }
}
