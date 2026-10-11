using System;
using System.Collections.Generic;
using System.Diagnostics;

namespace Gargona.Setup.Anim
{
    /// <summary>
    /// One clock for every animation. Live it follows a stopwatch (ticked from CompositionTarget.Rendering,
    /// i.e. vsync); offscreen rendering (-frames/-snapshot) sets it frame by frame, so every choreography is
    /// a deterministic function of time.
    /// </summary>
    static class Clock
    {
        static readonly Stopwatch Sw = Stopwatch.StartNew();
        public static bool Manual;
        public static double ManualMs;
        static double vsync = -1, vsyncAt = -1, offset = double.NaN, last;

        /// <summary>
        /// Live: the frame time WPF renders for (RenderingEventArgs.RenderingTime, aligned to vsync) rather
        /// than the jittery moment the callback runs, so motion advances by whole frames. Between frames
        /// (or when the window stops rendering, e.g. minimised) the stopwatch carries on; never backwards.
        /// </summary>
        public static void Vsync(double renderingMs)
        {
            double sw = Sw.Elapsed.TotalMilliseconds;
            if (double.IsNaN(offset) || Math.Abs(renderingMs + offset - sw) > 60) offset = sw - renderingMs;
            vsync = renderingMs + offset;
            vsyncAt = sw;
        }

        public static double Now
        {
            get
            {
                if (Manual) return ManualMs;
                double sw = Sw.Elapsed.TotalMilliseconds;
                double t = vsync >= 0 && sw - vsyncAt < 100 ? vsync : sw;
                if (t < last) t = last;
                last = t;
                return t;
            }
        }
    }

    /// <summary>Windows «Show animations in Windows» off → static cross-fades only.</summary>
    static class Motion
    {
        public static bool Reduced;

        /// <summary>Duration of a movement (0 when reduced).</summary>
        public static double D(double ms) => Reduced ? 0 : ms;

        /// <summary>Duration of an opacity fade (kept a little shorter when reduced, but long enough to cross-fade).</summary>
        public static double Fade(double ms) => Reduced ? Math.Min(ms, 360) : ms;
    }

    /// <summary>CSS cubic-bezier() timing function.</summary>
    sealed class CubicBezier
    {
        readonly double cx, bx, ax, cy, by, ay;

        public CubicBezier(double x1, double y1, double x2, double y2)
        {
            cx = 3 * x1; bx = 3 * (x2 - x1) - cx; ax = 1 - cx - bx;
            cy = 3 * y1; by = 3 * (y2 - y1) - cy; ay = 1 - cy - by;
        }

        double X(double t) => ((ax * t + bx) * t + cx) * t;
        double Y(double t) => ((ay * t + by) * t + cy) * t;
        double Dx(double t) => (3 * ax * t + 2 * bx) * t + cx;

        public double Ease(double x)
        {
            if (x <= 0) return 0;
            if (x >= 1) return 1;
            double t = x;
            for (int i = 0; i < 8; i++)
            {
                double e = X(t) - x;
                if (Math.Abs(e) < 1e-6) return Y(t);
                double d = Dx(t);
                if (Math.Abs(d) < 1e-6) break;
                t -= e / d;
            }
            double lo = 0, hi = 1;
            t = x;
            for (int i = 0; i < 40; i++)
            {
                double v = X(t);
                if (Math.Abs(v - x) < 1e-6) break;
                if (x > v) lo = t; else hi = t;
                t = (lo + hi) / 2;
            }
            return Y(t);
        }
    }

    static class Ease
    {
        static readonly CubicBezier OutB = new CubicBezier(.16, 1, .3, 1);
        static readonly CubicBezier InB = new CubicBezier(.4, 0, 1, 1);
        static readonly CubicBezier InOutB = new CubicBezier(.65, 0, .35, 1);
        static readonly CubicBezier CoilB = new CubicBezier(.7, 0, .2, 1);
        static readonly CubicBezier TravelB = new CubicBezier(.42, 0, .2, 1);
        static readonly CubicBezier StdB = new CubicBezier(.25, .1, .25, 1);

        // DESIGN §3.9 motion tokens
        public static double Out(double t) => OutB.Ease(t);
        public static double In(double t) => InB.Ease(t);
        public static double InOut(double t) => InOutB.Ease(t);
        public static double Coil(double t) => CoilB.Ease(t);
        public static double Travel(double t) => TravelB.Ease(t);
        public static double Std(double t) => StdB.Ease(t);
        public static double Linear(double t) => Clamp01(t);

        static readonly double[] PopPts = { 0, .151, .468, .799, 1.048, 1.182, 1.213, 1.175, 1.106, 1.036, .986, .959, .955, .964, .98, .994, 1.004, 1.009, 1.01, 1.007, 1 };

        /// <summary>--spring-pop: scale only, small things (head, badge).</summary>
        public static double Pop(double t)
        {
            t = Clamp01(t);
            double f = t * (PopPts.Length - 1);
            int i = Math.Min(PopPts.Length - 2, (int)f);
            return PopPts[i] + (PopPts[i + 1] - PopPts[i]) * (f - i);
        }

        static readonly double[][] SoftPts = { new[] { 0, 0.0 }, new[] { .06, .024 }, new[] { .24, .052 }, new[] { .55, .096 }, new[] { .84, .152 }, new[] { 1.01, .216 }, new[] { 1.04, .26 }, new[] { 1.035, .31 }, new[] { 1.01, .40 }, new[] { .998, .52 }, new[] { 1, 1.0 } };

        /// <summary>--spring-soft (palette, drops).</summary>
        public static double Soft(double t)
        {
            t = Clamp01(t);
            for (int i = 1; i < SoftPts.Length; i++)
            {
                if (t <= SoftPts[i][1])
                {
                    double a = SoftPts[i - 1][1], b = SoftPts[i][1];
                    return SoftPts[i - 1][0] + (SoftPts[i][0] - SoftPts[i - 1][0]) * ((t - a) / (b - a));
                }
            }
            return 1;
        }

        public static double Clamp01(double t) => t < 0 ? 0 : t > 1 ? 1 : t;

        /// <summary>Progress of a segment [start, start+dur] at time t, 0…1.</summary>
        public static double Seg(double t, double start, double dur) => dur <= 0 ? (t >= start ? 1 : 0) : Clamp01((t - start) / dur);

        public static double Lerp(double a, double b, double k) => a + (b - a) * k;

        public static double Smooth(double t)
        {
            t = Clamp01(t);
            return t * t * (3 - 2 * t);
        }
    }

    /// <summary>Keyed tweens on the shared clock. Starting a tween on a key replaces the running one (from its current value).</summary>
    sealed class Tweens
    {
        sealed class Tw
        {
            public double From, To, Start, Dur;
            public Func<double, double> E;
            public Action<double> Set;
            public Action Done;
            public double Value;
        }

        readonly Dictionary<string, Tw> map = new Dictionary<string, Tw>();
        readonly Dictionary<string, double> last = new Dictionary<string, double>();
        readonly List<string> finished = new List<string>();

        public int Count => map.Count;

        /// <summary>Animates from the key's current value (or <paramref name="from"/> when it has none).</summary>
        public void To(string key, double to, double dur, Func<double, double> e, Action<double> set, double delay = 0, double? from = null, Action done = null)
        {
            double f = from ?? (last.TryGetValue(key, out var v) ? v : to);
            var tw = new Tw { From = f, To = to, Start = Clock.Now + delay, Dur = dur, E = e ?? Ease.Out, Set = set, Done = done, Value = f };
            map[key] = tw;
            if (dur <= 0 && delay <= 0)
            {
                Apply(key, tw, 1);
                map.Remove(key);
                tw.Done?.Invoke();
            }
            else if (delay <= 0)
            {
                Apply(key, tw, 0);
            }
        }

        /// <summary>Sets a value now and cancels a running tween on the key.</summary>
        public void Set(string key, double value, Action<double> set)
        {
            map.Remove(key);
            last[key] = value;
            set(value);
        }

        public double Get(string key, double def = 0) => last.TryGetValue(key, out var v) ? v : def;

        public bool Active(string key) => map.ContainsKey(key);

        void Apply(string key, Tw tw, double k)
        {
            double v = tw.From + (tw.To - tw.From) * tw.E(k);
            tw.Value = v;
            last[key] = v;
            tw.Set(v);
        }

        public void Tick()
        {
            double now = Clock.Now;
            finished.Clear();
            foreach (var kv in map)
            {
                var tw = kv.Value;
                if (now < tw.Start) continue;
                double k = tw.Dur <= 0 ? 1 : Math.Min(1, (now - tw.Start) / tw.Dur);
                Apply(kv.Key, tw, k);
                if (k >= 1) finished.Add(kv.Key);
            }
            foreach (var k in finished)
            {
                var tw = map[k];
                map.Remove(k);
                tw.Done?.Invoke();
            }
        }

        /// <summary>Jumps every running tween to its end (skip).</summary>
        public void Finish()
        {
            for (int guard = 0; guard < 8 && map.Count > 0; guard++)
            {
                var keys = new List<string>(map.Keys);
                foreach (var k in keys)
                {
                    if (!map.TryGetValue(k, out var tw)) continue;
                    Apply(k, tw, 1);
                    map.Remove(k);
                    tw.Done?.Invoke();
                }
            }
        }
    }

    /// <summary>Critically damped follower: the percent counts up smoothly and never overshoots or goes back.</summary>
    sealed class Follower
    {
        public double X, V;

        public void Step(double target, double dtMs, double omega = 7.5)
        {
            double dt = Math.Min(0.1, dtMs / 1000);
            if (dt <= 0) return;
            // critically damped spring (semi-implicit Euler, sub-stepped for stability)
            int n = (int)Math.Ceiling(dt / 0.008);
            double h = dt / n;
            for (int i = 0; i < n; i++)
            {
                double a = omega * omega * (target - X) - 2 * omega * V;
                V += a * h;
                double nx = X + V * h;
                if (nx < X) { V = 0; nx = X; } // monotonic
                if (nx > target && target >= X) { nx = target; V = 0; }
                X = nx;
            }
        }
    }
}
