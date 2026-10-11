using System;
using System.Diagnostics;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shell;
using System.Windows.Threading;
using Gargona.Setup.Anim;
using Gargona.Setup.Ui;

namespace Gargona.Setup
{
    /// <summary>
    /// Borderless, per-pixel transparent window (rounded card + soft shadow), draggable anywhere, with a
    /// taskbar icon and taskbar progress. Drives the view from CompositionTarget.Rendering (vsync).
    /// </summary>
    sealed class SetupWindow : Window, ISetupHost
    {
        readonly SetupView view;
        readonly Args args;
        public int ExitCode = 1;
        bool closing, allowClose;
        double openedAt = -1;
        int tickErrors, frames, ticks, fpsReports;
        double fpsMark = -1;
        // frame pacing: the measured refresh interval (median of the last 30 frames) and a frame counter
        readonly double[] dts = new double[30];
        int dtCount, dtAt;
        double lastRendering = double.NaN;
        double lastInputAt;
        double lastTickRendering = double.NaN;

        public SetupWindow(Args a, BuildInfo info)
        {
            args = a;
            Motion.Reduced = a.MotionMode == "reduce" || (a.MotionMode != "full" && !SystemParameters.ClientAreaAnimation);
            WindowStyle = WindowStyle.None;
            AllowsTransparency = true;
            Background = Brushes.Transparent;
            ResizeMode = ResizeMode.CanMinimize;
            ShowInTaskbar = true;
            SizeToContent = SizeToContent.WidthAndHeight;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            UseLayoutRounding = false;
            try
            {
                Icon = BitmapFrame.Create(new Uri("pack://application:,,,/icon.ico", UriKind.Absolute));
            }
            catch (Exception e)
            {
                Log.Error("icon", e);
            }

            string lang = a.Lang ?? Strings.Detect();
            Title = Strings.WindowTitle(info);
            view = new SetupView(info, lang) { Host = this, Demo = a.Demo, Autopilot = a.Autopilot };
            if (a.Demo)
            {
                view.DemoFail = a.DemoFail != null ? Installer.ParseFail(a.DemoFail) : Fail.None;
                view.ForceVariant(Variant.Fresh);
            }
            else
            {
                Installer.CleanStaleTemp();
                view.DetectVariant();
            }
            // command-line options also preset the window (folder, shortcut, launch)
            view.ApplyOptions(a.Dir, a.NoDesktopShortcut ? false : (bool?)null, a.NoLaunch ? false : (bool?)null);
            Content = view;
            TaskbarItemInfo = new TaskbarItemInfo();
            Opacity = 0;
            Log.Info($"ui: lang {lang}, animations {(Motion.Reduced ? "off" : "on")}, variant {view.Variant}");

            ContentRendered += (s, e) =>
            {
                openedAt = Clock.Now;
                view.StartIntro();
                CompositionTarget.Rendering += OnFrame;
            };
            Closing += (s, e) =>
            {
                if (allowClose) return;
                if (!view.CanClose)
                {
                    e.Cancel = true;
                    view.NudgeBusy();
                    return;
                }
                e.Cancel = true;
                Close(ExitCode);
            };
            Closed += (s, e) => CompositionTarget.Rendering -= OnFrame;
            PreviewKeyDown += (s, e) =>
            {
                lastInputAt = Clock.Now;
                if (e.Key == Key.System && e.SystemKey == Key.F4 && !view.CanClose) { e.Handled = true; view.NudgeBusy(); }
            };
            PreviewMouseMove += (s, e) => lastInputAt = Clock.Now;
            PreviewMouseDown += (s, e) => lastInputAt = Clock.Now;
        }

        double RefreshMs()
        {
            if (dtCount < 5) return 1000.0 / 60;
            var a = new double[dtCount];
            Array.Copy(dts, a, dtCount);
            Array.Sort(a);
            return a[dtCount / 2];
        }

        void OnFrame(object sender, EventArgs e)
        {
            // WPF may raise Rendering more than once per frame: one tick per rendered frame
            double rendering = e is RenderingEventArgs re ? re.RenderingTime.TotalMilliseconds : Clock.Now;
            if (rendering == lastRendering) return;
            if (!double.IsNaN(lastRendering))
            {
                double d = rendering - lastRendering;
                if (d > 1 && d < 250)
                {
                    dts[dtAt] = d;
                    dtAt = (dtAt + 1) % dts.Length;
                    if (dtCount < dts.Length) dtCount++;
                }
            }
            lastRendering = rendering;
            Clock.Vsync(rendering);
            frames++;
            double nowMs = Clock.Now;
            if (fpsMark < 0) fpsMark = nowMs;
            else if (nowMs - fpsMark >= 1000 && fpsReports < 4)
            {
                fpsReports++;
                Log.Info($"render: {frames * 1000.0 / (nowMs - fpsMark):0} frames/s, scene {ticks * 1000.0 / (nowMs - fpsMark):0} fps, tier {RenderCapability.Tier >> 16}, phase {view.Phase}");
                frames = 0;
                ticks = 0;
                fpsMark = nowMs;
            }
            // Frame budget: ≈60 fps while something moves, ≈30 idle (no motion of its own, no input for 6 s,
            // or in the background), ≈10 minimised. A frame is skipped only when it comes sooner than the budget
            // MINUS a tolerance of ¾ of the measured callback interval (at most half the budget): every frame
            // of a 60/75/90 Hz panel is drawn (a 60 Hz callback that is a few ms early is not dropped), 120 Hz →
            // 60 fps, 144 → 72, 165 → 82, 240 → 60 — and the pacing stays even however fast WPF calls back
            // (on a layered window the callback rate swings with the work per frame, so a fixed «every n-th
            // frame» divisor would flap between rates).
            bool minimised = WindowState == WindowState.Minimized;
            bool idle = !view.Animating && (nowMs - lastInputAt > 6000 || !IsForeground);
            double budget = 1000.0 / (minimised ? 10 : idle ? 30 : 60);
            double tolerance = Math.Min(budget * 0.5, RefreshMs() * 0.75);
            if (!double.IsNaN(lastTickRendering) && rendering - lastTickRendering < budget - tolerance) return;
            lastTickRendering = rendering;
            ticks++;
            if (openedAt >= 0 && !closing)
            {
                double k = (Clock.Now - openedAt) / (Motion.Reduced ? 150 : 520);
                if (k <= 1.05)
                {
                    Opacity = Math.Min(1, (Clock.Now - openedAt) / (Motion.Reduced ? 150 : 220));
                    view.Entrance(Math.Min(1, k));
                }
                else if (Opacity < 1) Opacity = 1;
            }
            try
            {
                view.Tick();
            }
            catch (Exception ex)
            {
                if (++tickErrors <= 3) Log.Error("frame", ex);
            }
        }

        // ---------------- ISetupHost ----------------
        public IntPtr Hwnd => new WindowInteropHelper(this).Handle;
        public bool IsForeground => Native.GetForegroundWindow() == Hwnd;

        public new void DragMove()
        {
            try
            {
                if (Mouse.LeftButton == MouseButtonState.Pressed) base.DragMove();
            }
            catch (InvalidOperationException) { }
        }

        public void Minimize() => WindowState = WindowState.Minimized;

        public void SetTitle(string title) => Title = title;

        public void SetTaskbar(double progress, int state)
        {
            if (TaskbarItemInfo == null) return;
            TaskbarItemInfo.ProgressState = state == 1 ? TaskbarItemProgressState.Normal : state == 2 ? TaskbarItemProgressState.Error : TaskbarItemProgressState.None;
            TaskbarItemInfo.ProgressValue = Math.Max(0, Math.Min(1, progress));
        }

        /// <summary>Fades the window out and closes it.</summary>
        public void Close(int exitCode) => Close(exitCode, Motion.Fade(180));

        void Close(int exitCode, double fadeMs)
        {
            if (closing) return;
            closing = true;
            ExitCode = exitCode;
            double from = Opacity;
            Fx.Tw.To("win.fade", 0, fadeMs, Ease.In, v => Opacity = v, 0, from, () =>
            {
                allowClose = true;
                base.Close();
            });
        }

        /// <summary>
        /// The app has been started: keep the coil on the void until its window is up (or 7 s), then dissolve
        /// in 150 ms, so the Setup's last frame flows into the app's own intro without a flash of anything
        /// else. Started by the Setup, the app shows its window only once its first frame (the same G on the
        /// void, mid-screen) has painted, and continues from there (boot.ts, data-intro-from="installer").
        /// </summary>
        public void HandOff(Process app, int exitCode)
        {
            ExitCode = exitCode;
            var started = Clock.Now;
            var timer = new DispatcherTimer(DispatcherPriority.Normal) { Interval = TimeSpan.FromMilliseconds(100) };
            timer.Tick += (s, e) =>
            {
                double t = Clock.Now - started;
                bool ready = false;
                try
                {
                    if (app == null) ready = t > 1300;
                    else
                    {
                        app.Refresh();
                        ready = app.HasExited || app.MainWindowHandle != IntPtr.Zero;
                    }
                }
                catch
                {
                    ready = true;
                }
                if ((ready && t > 900) || t > 7000)
                {
                    timer.Stop();
                    Log.Info($"hand-off after {t:0} ms (app window {(ready ? "up" : "not seen")})");
                    try { app?.Dispose(); } catch { }
                    Close(exitCode, 150);
                }
            };
            timer.Start();
        }
    }
}
