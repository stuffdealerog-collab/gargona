using System;
using System.Collections.Generic;
using System.Reflection;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Shapes;
using Gargona.Setup.Anim;

namespace Gargona.Setup.Ui
{
    /// <summary>
    /// The G-coil geometry exported from src/renderer-next/brand/geometry.ts (build/setup/geometry.json,
    /// embedded). 24-unit grid, y down — exactly the app's mark and boot strand.
    /// </summary>
    static class Geo
    {
        static Dictionary<string, object> j;
        static Dictionary<string, object> J
        {
            get
            {
                if (j != null) return j;
                using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("geometry.json"))
                using (var r = new System.IO.StreamReader(s))
                    j = (Dictionary<string, object>)Json.Parse(r.ReadToEnd());
                return j;
            }
        }

        static Dictionary<string, object> L => (Dictionary<string, object>)J["l"];
        static Dictionary<string, object> Sm => (Dictionary<string, object>)J["s"];
        public static Dictionary<string, object> Boot => (Dictionary<string, object>)J["boot"];

        static readonly Dictionary<string, Geometry> Cache = new Dictionary<string, Geometry>();

        public static Geometry Path(string d)
        {
            if (Cache.TryGetValue(d, out var g)) return g;
            g = Geometry.Parse(d);
            g.Freeze();
            Cache[d] = g;
            return g;
        }

        public static Geometry Body(bool small) => Path(Json.S(small ? Sm : L, "body"));
        public static Geometry Eye(bool small) => Path(Json.S(small ? Sm : L, "eye"));
        public static Rect EyeBox
        {
            get
            {
                var e = (Dictionary<string, object>)L["eyeBox"];
                return new Rect(Json.N(e, "cx") - Json.N(e, "w") / 2, Json.N(e, "cy") - Json.N(e, "h") / 2, Json.N(e, "w"), Json.N(e, "h"));
            }
        }
        public static Geometry Tongue => Path(Json.S(L, "tongue"));
        public static Point Pt(Dictionary<string, object> o, string key)
        {
            var p = (Dictionary<string, object>)o[key];
            return new Point(Json.N(p, "x"), Json.N(p, "y"));
        }
        public static Rect HeadClip
        {
            get
            {
                var c = (Dictionary<string, object>)Boot["headClip"];
                return new Rect(Json.N(c, "x"), Json.N(c, "y"), Json.N(c, "w"), Json.N(c, "h"));
            }
        }
        public static double[][] Rows(string key)
        {
            var list = Json.A(Boot, key);
            var r = new double[list.Count][];
            for (int i = 0; i < list.Count; i++)
            {
                var row = (List<object>)list[i];
                r[i] = new double[row.Count];
                for (int k = 0; k < row.Count; k++) r[i][k] = (double)row[k];
            }
            return r;
        }
        public static string OuroborosHead => Json.S(J, "ouroborosHead");

        static Poly strand, reveal;
        public static Poly Strand => strand ?? (strand = new Poly(Path(Json.S(Boot, "strand"))));
        public static Poly Reveal => reveal ?? (reveal = new Poly(Path(Json.S(Boot, "reveal"))));
        public static double LeadLen => Json.N(Boot, "leadLen");
        public static double RevealEnd => Json.N(Boot, "revealEnd");
    }

    /// <summary>A flattened path with arc-length lookup, for drawing strokes up to a point.</summary>
    sealed class Poly
    {
        public readonly Point[] P;
        public readonly double[] S;
        public double Length => S[S.Length - 1];

        public Poly(Geometry g, double tol = 0.015)
        {
            var flat = g.GetFlattenedPathGeometry(tol, ToleranceType.Absolute);
            var pts = new List<Point>();
            foreach (var fig in flat.Figures)
            {
                pts.Add(fig.StartPoint);
                foreach (var seg in fig.Segments)
                {
                    if (seg is PolyLineSegment pl) pts.AddRange(pl.Points);
                    else if (seg is LineSegment ls) pts.Add(ls.Point);
                }
                break;
            }
            var clean = new List<Point> { pts[0] };
            for (int i = 1; i < pts.Count; i++) if ((pts[i] - clean[clean.Count - 1]).Length > 1e-6) clean.Add(pts[i]);
            P = clean.ToArray();
            S = new double[P.Length];
            for (int i = 1; i < P.Length; i++) S[i] = S[i - 1] + (P[i] - P[i - 1]).Length;
        }

        int Index(double s)
        {
            int lo = 0, hi = S.Length - 1;
            while (hi - lo > 1)
            {
                int m = (lo + hi) / 2;
                if (S[m] <= s) lo = m; else hi = m;
            }
            return lo;
        }

        public Point At(double s)
        {
            s = Math.Max(0, Math.Min(Length, s));
            int i = Index(s);
            if (i >= P.Length - 1) return P[P.Length - 1];
            double seg = S[i + 1] - S[i];
            double k = seg > 0 ? (s - S[i]) / seg : 0;
            return P[i] + (P[i + 1] - P[i]) * k;
        }

        /// <summary>The polyline between arc lengths s0 and s1 (frozen geometry, null when empty).</summary>
        public Geometry Sub(double s0, double s1)
        {
            s0 = Math.Max(0, s0);
            s1 = Math.Min(Length, s1);
            if (s1 - s0 < 1e-4) return null;
            var g = new StreamGeometry();
            using (var c = g.Open())
            {
                c.BeginFigure(At(s0), false, false);
                int i0 = Index(s0) + 1, i1 = Index(s1);
                var list = new List<Point>(Math.Max(1, i1 - i0 + 2));
                for (int i = i0; i <= i1 && i < P.Length; i++) list.Add(P[i]);
                list.Add(At(s1));
                c.PolyLineTo(list, true, true);
            }
            g.Freeze();
            return g;
        }
    }

    /// <summary>
    /// The Coil logomark as live WPF shapes, able to replay the app's boot intro (DESIGN §5.1): a lilac comet
    /// swims in along one strand that becomes the G centreline, the filled body is revealed behind it, the
    /// head pops with a spring, the slit pupil opens, the tongue flicks once, the ink turns to paper.
    /// </summary>
    sealed class MarkView
    {
        public readonly Canvas Root;
        public readonly double Size;
        readonly bool small;
        readonly Path body, headShape, eye, tongue;
        readonly Canvas head;
        readonly ScaleTransform headScale, eyeScale, tongueScale;
        readonly Path[] trail;
        readonly Path glowPass;
        readonly Ellipse[] spark;
        readonly Canvas strandLayer, sparkLayer;
        readonly SolidColorBrush ink, eyeFill;
        readonly Pen revealPen;
        readonly GeometryDrawing revealDrawing;
        readonly DrawingBrush revealBrush;
        readonly double[][] trailSpec, sparkSpec;
        readonly double[] glowSpec;
        bool settled;
        /// <summary>Calm mode: the head fades and grows without the spring overshoot.</summary>
        public static bool Calm;

        // Setup intro beats (ms from the start of the draw). The app's boot runs 0–2150 ms; the Setup plays
        // the same choreography at ~0.7× so the whole draw lands in about 1.2 s.
        public const double TSpark = 120, TTravel = 150, THead = 900, TEye = 960, TTongue = 1010, TWord = 940, TLine = 1250, TEnd = 1400;

        public MarkView(double size, bool small = false, bool eyeVisible = true, Color? color = null)
        {
            Size = size;
            this.small = small;
            Root = new Canvas { Width = size, Height = size, IsHitTestVisible = false };
            var grid = new Canvas { Width = 24, Height = 24, RenderTransform = new ScaleTransform(size / 24, size / 24) };
            Root.Children.Add(grid);

            ink = new SolidColorBrush(color ?? Theme.Text1);
            eyeFill = new SolidColorBrush(Theme.Agent);

            body = new Path { Data = Geo.Body(small), Fill = ink };
            grid.Children.Add(body);

            head = new Canvas();
            headScale = new ScaleTransform(1, 1);
            if (!small)
            {
                var ho = Geo.Pt(Geo.Boot, "headOrigin");
                headScale.CenterX = ho.X;
                headScale.CenterY = ho.Y;
                head.RenderTransform = headScale;
                headShape = new Path { Data = Geo.Body(false), Fill = ink, Clip = new RectangleGeometry(Geo.HeadClip) };
                head.Children.Add(headShape);
                var eb = Geo.EyeBox;
                eyeScale = new ScaleTransform(1, 1, eb.X + eb.Width / 2, eb.Y + eb.Height / 2);
                eye = new Path { Data = Geo.Eye(false), Fill = eyeFill, RenderTransform = eyeScale, Visibility = eyeVisible ? Visibility.Visible : Visibility.Collapsed };
                head.Children.Add(eye);
                grid.Children.Add(head);

                var to = Geo.Pt(Geo.Boot, "tongueOrigin");
                tongueScale = new ScaleTransform(0, 1, to.X, to.Y);
                tongue = new Path
                {
                    Data = Geo.Tongue,
                    Stroke = Theme.B(Theme.Note),
                    StrokeThickness = 0.45,
                    StrokeStartLineCap = PenLineCap.Round,
                    StrokeEndLineCap = PenLineCap.Round,
                    StrokeLineJoin = PenLineJoin.Round,
                    RenderTransform = tongueScale,
                    Visibility = Visibility.Collapsed,
                };
                grid.Children.Add(tongue);

                // comet along the strand
                trailSpec = Geo.Rows("trail");
                sparkSpec = Geo.Rows("spark");
                var glowList = (List<object>)Geo.Boot["glow"];
                glowSpec = new[] { (double)glowList[0], (double)glowList[1], (double)glowList[2] };
                strandLayer = new Canvas { Visibility = Visibility.Collapsed };
                glowPass = StrokePath(Theme.AgentCore, glowSpec[1], glowSpec[2]);
                strandLayer.Children.Add(glowPass);
                trail = new Path[trailSpec.Length];
                for (int i = 0; i < trail.Length; i++)
                {
                    trail[i] = StrokePath(Theme.Agent, trailSpec[i][1], trailSpec[i][2]);
                    strandLayer.Children.Add(trail[i]);
                }
                grid.Children.Add(strandLayer);
                sparkLayer = new Canvas { Visibility = Visibility.Collapsed };
                spark = new Ellipse[sparkSpec.Length];
                for (int i = sparkSpec.Length - 1; i >= 0; i--)
                {
                    double d = sparkSpec[i][0];
                    spark[i] = new Ellipse
                    {
                        Width = d,
                        Height = d,
                        Fill = Theme.B(i == 0 ? Theme.Spark : Theme.AgentCore),
                        Opacity = sparkSpec[i][1],
                        RenderTransform = new TranslateTransform(),
                    };
                    sparkLayer.Children.Add(spark[i]);
                }
                grid.Children.Add(sparkLayer);

                revealPen = new Pen(Brushes.White, 7.2) { StartLineCap = PenLineCap.Flat, EndLineCap = PenLineCap.Flat, LineJoin = PenLineJoin.Round };
                revealDrawing = new GeometryDrawing(null, revealPen, null);
                revealBrush = new DrawingBrush(revealDrawing)
                {
                    ViewboxUnits = BrushMappingMode.Absolute,
                    Viewbox = new Rect(-4, -4, 32, 32),
                    ViewportUnits = BrushMappingMode.Absolute,
                    Viewport = new Rect(-4, -4, 32, 32),
                    Stretch = Stretch.Fill,
                };
            }
            settled = true;
        }

        static Path StrokePath(Color c, double w, double opacity) => new Path
        {
            Stroke = Theme.B(c),
            StrokeThickness = w,
            Opacity = opacity,
            StrokeStartLineCap = PenLineCap.Round,
            StrokeEndLineCap = PenLineCap.Round,
            StrokeLineJoin = PenLineJoin.Round,
        };

        public Color Ink
        {
            get => ink.Color;
            set => ink.Color = value;
        }

        public Color EyeColor
        {
            get => eyeFill.Color;
            set => eyeFill.Color = value;
        }

        /// <summary>The finished mark: paper body, lilac slit, no comet.</summary>
        public void Settle(Color? inkColor = null)
        {
            if (small) { if (inkColor.HasValue) ink.Color = inkColor.Value; return; }
            body.OpacityMask = null;
            head.Opacity = 1;
            headScale.ScaleX = headScale.ScaleY = 1;
            eyeScale.ScaleY = 1;
            eyeFill.Color = Theme.Agent;
            ink.Color = inkColor ?? Theme.Text1;
            tongue.Visibility = Visibility.Collapsed;
            strandLayer.Visibility = Visibility.Collapsed;
            sparkLayer.Visibility = Visibility.Collapsed;
            settled = true;
        }

        /// <summary>Hides everything before the draw starts.</summary>
        public void Reset()
        {
            if (small) return;
            settled = false;
            Intro(0);
        }

        /// <summary>The intro draw as a pure function of time (ms since the draw started).</summary>
        public void Intro(double t)
        {
            if (small) return;
            if (t >= TEnd + 400)
            {
                if (!settled) Settle();
                return;
            }
            settled = false;
            var strandPoly = Geo.Strand;
            double LT = strandPoly.Length;
            double p = Ease.Travel(Ease.Seg(t, TTravel, THead - TTravel));
            double s = p * LT;

            // comet + glow pass
            bool strandOn = t < THead + 180;
            strandLayer.Visibility = strandOn ? Visibility.Visible : Visibility.Collapsed;
            if (strandOn)
            {
                strandLayer.Opacity = 1 - Ease.In(Ease.Seg(t, THead, 180));
                for (int i = 0; i < trail.Length; i++) trail[i].Data = strandPoly.Sub(s - trailSpec[i][0], s);
                glowPass.Data = strandPoly.Sub(s - glowSpec[0], s);
            }
            // spark at the head of the comet
            double sparkOp = t < TSpark ? 0 : t < TSpark + 140 ? (t - TSpark) / 140 : t < THead ? 1 : 1 - Ease.Seg(t, THead, 260);
            sparkLayer.Visibility = sparkOp > 0.001 ? Visibility.Visible : Visibility.Collapsed;
            if (sparkOp > 0.001)
            {
                sparkLayer.Opacity = sparkOp;
                var at = strandPoly.At(Math.Max(0.0001, s));
                for (int i = 0; i < spark.Length; i++)
                {
                    var tr = (TranslateTransform)spark[i].RenderTransform;
                    tr.X = at.X - spark[i].Width / 2;
                    tr.Y = at.Y - spark[i].Height / 2;
                }
            }

            // body reveal behind the comet (mask), stopping at the neck where the head copy takes over
            var rev = Geo.Reveal;
            double g = (s - Geo.LeadLen + 0.9) / rev.Length;
            double lag = 3.2 / rev.Length;
            double r = Math.Max(0, Math.Min(g - lag, Geo.RevealEnd));
            if (r <= 0)
            {
                body.Visibility = Visibility.Hidden;
            }
            else
            {
                body.Visibility = Visibility.Visible;
                revealDrawing.Geometry = rev.Sub(0, r * rev.Length);
                body.OpacityMask = revealBrush;
            }
            if (t >= THead + 440) body.OpacityMask = null; // the popped head now covers the neck exactly

            // head pops with a spring, the slit opens, the ink settles to paper
            head.Opacity = Ease.Seg(t, THead, 60);
            double pop = t < THead ? (Calm ? 0.7 : 0.18) : Calm ? 0.7 + 0.3 * Ease.Out(Ease.Seg(t, THead, 300)) : 0.18 + 0.82 * Ease.Pop(Ease.Seg(t, THead, 420));
            headScale.ScaleX = headScale.ScaleY = pop;
            eyeScale.ScaleY = Ease.Out(Ease.Seg(t, TEye, 150));
            eyeFill.Color = Mix(Theme.Void, Theme.Agent, Ease.Std(Ease.Seg(t, TWord - 20, 380)));
            ink.Color = Mix(Theme.Agent, Theme.Text1, Ease.Std(Ease.Seg(t, TWord, 380)));

            double tk = Ease.Seg(t, TTongue, 150);
            tongue.Visibility = tk > 0 && tk < 1 ? Visibility.Visible : Visibility.Collapsed;
            tongueScale.ScaleX = tk < 0.45 ? Ease.Out(tk / 0.45) : 1 - Ease.In((tk - 0.45) / 0.55);
        }

        public static Color Mix(Color a, Color b, double k)
        {
            k = Ease.Clamp01(k);
            return Color.FromArgb(
                (byte)Math.Round(a.A + (b.A - a.A) * k),
                (byte)Math.Round(a.R + (b.R - a.R) * k),
                (byte)Math.Round(a.G + (b.G - a.G) * k),
                (byte)Math.Round(a.B + (b.B - a.B) * k));
        }
    }
}
