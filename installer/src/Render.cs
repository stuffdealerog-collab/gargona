using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using Gargona.Setup.Anim;
using Gargona.Setup.Ui;

namespace Gargona.Setup
{
    /// <summary>
    /// Offscreen rendering with RenderTargetBitmap (no window, no desktop session needed):
    /// -snapshot renders one state, -frames renders a scene as a PNG sequence on the manual clock.
    /// </summary>
    static class Render
    {
        public static int Run(Args a, BuildInfo info)
        {
            if (Application.Current == null) new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
            Clock.Manual = true;
            Clock.ManualMs = 100000;
            Motion.Reduced = a.MotionMode == "reduce";
            string lang = a.Lang ?? "ru";
            if (a.CheckOverlap) return CheckOverlap(a, info, lang);
            return a.Snapshot != null ? Snapshot(a, info, lang) : Frames(a, info, lang);
        }

        /// <summary>
        /// The intro's acceptance check (no picture): at every frame the mark's box must not overlap the
        /// wordmark or a visible element of the welcome column. Prints one JSON line; exit 0 when clean.
        /// </summary>
        static int CheckOverlap(Args a, BuildInfo info, string lang)
        {
            var view = new SetupView(info, lang);
            var size = new Size(view.Width, view.Height);
            view.Measure(size);
            view.Arrange(new Rect(size));
            view.UpdateLayout();
            int frames = 0, bad = 0;
            var hits = new List<string>();
            double step = 1000.0 / a.Fps;
            for (double t = 0; t <= SetupView.IntroEnd + 100; t += step)
            {
                frames++;
                string o = view.IntroOverlaps(t);
                if (o == null) continue;
                bad++;
                if (hits.Count < 12) hits.Add($"{t:0} ms: {o}");
            }
            Console.Out.WriteLine("{\"frames\":" + frames + ",\"overlapping\":" + bad + ",\"motion\":\"" + (Motion.Reduced ? "reduce" : "full") + "\",\"hits\":[" + string.Join(",", hits.ConvertAll(Json.Quote)) + "]}");
            return bad == 0 ? 0 : 1;
        }

        static int Snapshot(Args a, BuildInfo info, string lang)
        {
            Directory.CreateDirectory(a.Snapshot);
            var sw = Stopwatch.StartNew();
            var view = new SetupView(info, lang) { SnapshotScale = a.CanvasW > 0 ? 1 : a.Scale };
            view.Warm(4000);
            view.ApplyState(a.State);
            if (a.State.StartsWith("installing") || a.State.StartsWith("done")) view.Warm(3500);
            view.Tick();
            string name = a.State.Replace(':', '-') + "-" + lang + "@" + a.Scale.ToString("0.##", CultureInfo.InvariantCulture) + "x.png";
            string path = System.IO.Path.Combine(a.Snapshot, name);
            var target = Compose(view, a.Backdrop, a.CanvasW, a.CanvasH, out double w, out double h);
            Save(target, w, h, a.CanvasW > 0 ? 1 : a.Scale, path);
            Console.Out.WriteLine(path + " (" + sw.ElapsedMilliseconds + " ms)");
            return 0;
        }

        /// <summary>The view alone (transparent margin with its shadow) or on a desktop-like backdrop.</summary>
        static FrameworkElement Compose(SetupView view, bool backdrop, int cw, int ch, out double w, out double h)
        {
            if (!backdrop && cw <= 0)
            {
                w = view.Width;
                h = view.Height;
                return view;
            }
            w = cw > 0 ? cw : view.Width + 160;
            h = ch > 0 ? ch : view.Height + 120;
            var g = new Grid { Width = w, Height = h, Background = Wallpaper(w, h) };
            if (cw > 0)
            {
                // fit the window at a pleasant size on the canvas, vector-scaled (crisp)
                double s = Math.Min((w * 0.74) / view.Width, (h * 0.86) / view.Height);
                view.LayoutTransform = new ScaleTransform(s, s);
            }
            view.HorizontalAlignment = HorizontalAlignment.Center;
            view.VerticalAlignment = VerticalAlignment.Center;
            g.Children.Add(view);
            return g;
        }

        /// <summary>A calm dark "desktop" for showcase shots: graphite gradient, a lilac haze, fine grain.</summary>
        static Brush Wallpaper(double w, double h)
        {
            var vb = new DrawingGroup();
            var lin = new LinearGradientBrush(Theme.Rgb(0x121119), Theme.Rgb(0x060608), new Point(0, 0), new Point(1, 1));
            vb.Children.Add(new GeometryDrawing(lin, null, new RectangleGeometry(new Rect(0, 0, w, h))));
            var haze = new RadialGradientBrush { Center = new Point(.22, .18), GradientOrigin = new Point(.22, .18), RadiusX = .6, RadiusY = .7 };
            haze.GradientStops.Add(new GradientStop(Theme.A(Theme.AgentDeep, .30), 0));
            haze.GradientStops.Add(new GradientStop(Theme.A(Theme.AgentDeep, 0), 1));
            vb.Children.Add(new GeometryDrawing(haze, null, new RectangleGeometry(new Rect(0, 0, w, h))));
            var haze2 = new RadialGradientBrush { Center = new Point(.86, .92), GradientOrigin = new Point(.86, .92), RadiusX = .55, RadiusY = .6 };
            haze2.GradientStops.Add(new GradientStop(Theme.A(Theme.Rgb(0x1E3A8A), .18), 0));
            haze2.GradientStops.Add(new GradientStop(Theme.A(Theme.Rgb(0x1E3A8A), 0), 1));
            vb.Children.Add(new GeometryDrawing(haze2, null, new RectangleGeometry(new Rect(0, 0, w, h))));
            var b = new DrawingBrush(vb) { Stretch = Stretch.Fill };
            b.Freeze();
            return b;
        }

        static void Save(FrameworkElement el, double w, double h, double scale, string path)
        {
            var size = new Size(w, h);
            el.Measure(size);
            el.Arrange(new Rect(size));
            el.UpdateLayout();
            int pw = (int)Math.Ceiling(w * scale), ph = (int)Math.Ceiling(h * scale);
            var rtb = new RenderTargetBitmap(pw, ph, 96 * scale, 96 * scale, PixelFormats.Pbgra32);
            rtb.Render(el);
            var enc = new PngBitmapEncoder();
            enc.Frames.Add(BitmapFrame.Create(rtb));
            using (var f = File.Create(path)) enc.Save(f);
        }

        // ---------------- frame sequences ----------------

        sealed class Cue
        {
            public double At;
            public Action Do;
            public bool Done;
        }

        static int Frames(Args a, BuildInfo info, string lang)
        {
            Directory.CreateDirectory(a.Frames);
            foreach (var old in Directory.GetFiles(a.Frames, "frame_*.png")) File.Delete(old);
            var view = new SetupView(info, lang) { SnapshotScale = a.CanvasW > 0 ? 1 : a.Scale };
            double t0 = Clock.ManualMs;
            view.Warm(3000);
            Clock.ManualMs = t0 = t0 + 3000;
            var cues = new List<Cue>();
            double duration;
            Func<bool> stop = () => false;
            switch (a.Scene)
            {
                case "intro":
                    duration = 3000;
                    cues.Add(new Cue { At = 0, Do = view.StartIntro });
                    break;
                case "installing":
                    view.ApplyState("welcome");
                    duration = 5600;
                    cues.Add(new Cue { At = 200, Do = () => view.StartInstall(new FakeInstallJob(info, 4000, Fail.None)) });
                    break;
                case "done":
                    view.ApplyState("installing:0.88");
                    view.LaunchAfter = false;
                    duration = 2600;
                    cues.Add(new Cue { At = 0, Do = () => { var j = new FakeInstallJob(info, 1, Fail.None); j.Start(); ForceJob(view, j); } });
                    break;
                case "error":
                    view.ApplyState("welcome");
                    duration = 5200;
                    cues.Add(new Cue { At = 200, Do = () => view.StartInstall(new FakeInstallJob(info, 4200, Fail.CoreFailed)) });
                    break;
                case "showcase":
                    // intro → welcome → install → done → hand-off to the app (≈ 9 s)
                    duration = 9300;
                    view.LaunchAfter = true;
                    cues.Add(new Cue { At = 0, Do = view.StartIntro });
                    cues.Add(new Cue { At = 2950, Do = () => view.PrimaryButton.FakeHover(true) });
                    cues.Add(new Cue { At = 3250, Do = () => view.PrimaryButton.Pulse() });
                    cues.Add(new Cue { At = 3350, Do = () => { view.PrimaryButton.FakeHover(false); view.StartInstall(new FakeInstallJob(info, 2600, Fail.None)); } });
                    cues.Add(new Cue { At = 8150, Do = () => { view.EndPrimaryButton.FakeHover(true); view.EndPrimaryButton.Pulse(); } });
                    cues.Add(new Cue { At = 8250, Do = () => view.Launch() });
                    break;
                default:
                    Console.Error.WriteLine("unknown scene " + a.Scene);
                    return 2;
            }
            var target = Compose(view, a.Backdrop, a.CanvasW, a.CanvasH, out double w, out double h);
            double scale = a.CanvasW > 0 ? 1 : a.Scale;
            int n = (int)Math.Ceiling(duration / 1000.0 * a.Fps);
            var size = new Size(w, h);
            int pw = (int)Math.Ceiling(w * scale), ph = (int)Math.Ceiling(h * scale);
            var rtb = new RenderTargetBitmap(pw, ph, 96 * scale, 96 * scale, PixelFormats.Pbgra32);
            var sw = Stopwatch.StartNew();
            for (int i = 0; i <= n; i++)
            {
                double t = i * 1000.0 / a.Fps;
                Clock.ManualMs = t0 + t;
                foreach (var c in cues)
                {
                    if (!c.Done && t >= c.At)
                    {
                        c.Done = true;
                        c.Do();
                    }
                }
                view.Tick();
                target.Measure(size);
                target.Arrange(new Rect(size));
                target.UpdateLayout();
                rtb.Clear();
                rtb.Render(target);
                var enc = new PngBitmapEncoder();
                enc.Frames.Add(BitmapFrame.Create(rtb));
                using (var f = File.Create(System.IO.Path.Combine(a.Frames, $"frame_{i:0000}.png"))) enc.Save(f);
            }
            Console.Out.WriteLine($"{n + 1} frames → {a.Frames} ({sw.ElapsedMilliseconds} ms, {pw}x{ph})");
            return 0;
        }

        static void ForceJob(SetupView view, IInstallJob j)
        {
            var f = typeof(SetupView).GetField("job", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance);
            f.SetValue(view, j);
        }
    }
}
