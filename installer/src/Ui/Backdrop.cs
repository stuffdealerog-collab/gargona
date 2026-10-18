using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using Gargona.Setup.Anim;

namespace Gargona.Setup.Ui
{
    /// <summary>
    /// The dark hall: the void (#08080A), a vignette and fine grain, nothing moving (note 27, ВЗ.30 and
    /// rule Х3). The drifting lilac glows, the intro bloom, the top light and the particle field are gone:
    /// radial glows and star dust read as AI slop and cost the weakest machines frames during the install.
    /// Their fields stay so the scenes that set them compile; with <see cref="DarkHall"/> nothing of it is drawn.
    /// </summary>
    sealed class Backdrop
    {
        /// <summary>The dark hall (ВЗ.30). False brings back the old animated backdrop (comparisons only).</summary>
        public static readonly bool DarkHall = true;

        public readonly Canvas Root;
        readonly double w, h;
        readonly Ellipse glowA, glowB, bloom;
        readonly TranslateTransform aPos = new TranslateTransform(), bPos = new TranslateTransform(), bloomPos = new TranslateTransform();
        readonly ScaleTransform aScale = new ScaleTransform(1, 1), bloomScale = new ScaleTransform(1, 1);
        readonly Particles particles;

        /// <summary>Where the main glow sits (card coordinates) and how strong it is.</summary>
        public Point Focus;
        public double Intensity = 1;
        public double Spread = 1;
        /// <summary>The intro bloom behind the mark (app §5.1 gb-bloom).</summary>
        public Point BloomAt;
        public double Bloom;
        public double BloomSize = 1;
        /// <summary>0 = drift up, 1 = orbit the ring at <see cref="SwirlCenter"/>.</summary>
        public double Swirl;
        public Point SwirlCenter;
        public double SwirlRadius = 110;
        public double ParticleOpacity = 1;
        /// <summary>Particles dim inside this rectangle (the text column) by <see cref="Quiet"/>.</summary>
        public Rect QuietRect = new Rect(24, 60, 470, 380);
        public double Quiet;
        public Point Parallax;

        public Backdrop(double width, double height, int seed = 7)
        {
            w = width;
            h = height;
            Root = new Canvas { Width = width, Height = height, Background = Theme.B(Theme.Void), IsHitTestVisible = false, ClipToBounds = true };

            // deep counter-glow, lower left
            glowB = new Ellipse { Width = 760, Height = 760, Fill = Radial(Theme.AgentDeep, .30), RenderTransform = bPos };
            if (!DarkHall) Root.Children.Add(glowB);

            // main lilac glow
            glowA = new Ellipse { Width = 860, Height = 660, Fill = Radial(Theme.AgentCore, .27) };
            var ga = new TransformGroup();
            ga.Children.Add(aScale);
            ga.Children.Add(aPos);
            glowA.RenderTransform = ga;
            aScale.CenterX = 430;
            aScale.CenterY = 330;
            if (!DarkHall) Root.Children.Add(glowA);

            // light from above
            var top = new Ellipse { Width = 980, Height = 320, Fill = Radial(Colors.White, .05), RenderTransform = new TranslateTransform(width / 2 - 490, -200) };
            if (!DarkHall) Root.Children.Add(top);

            // intro bloom
            bloom = new Ellipse { Width = 560, Height = 560, Fill = BloomBrush(), Opacity = 0 };
            var gb = new TransformGroup();
            gb.Children.Add(bloomScale);
            gb.Children.Add(bloomPos);
            bloomScale.CenterX = bloomScale.CenterY = 280;
            bloom.RenderTransform = gb;
            if (!DarkHall) Root.Children.Add(bloom);

            particles = new Particles(width, height, seed);
            if (!DarkHall) Root.Children.Add(particles);

            // vignette
            var vig = new RadialGradientBrush { Center = new Point(.5, .46), GradientOrigin = new Point(.5, .46), RadiusX = .78, RadiusY = .9 };
            vig.GradientStops.Add(new GradientStop(Theme.A(Colors.Black, 0), .5));
            vig.GradientStops.Add(new GradientStop(Theme.A(Colors.Black, .38), 1));
            vig.Freeze();
            Root.Children.Add(new Rectangle { Width = width, Height = height, Fill = vig });

            // grain
            Root.Children.Add(new Rectangle { Width = width, Height = height, Fill = Grain(seed), Opacity = .6 });

            Focus = new Point(width / 2, height / 2);
            SwirlCenter = Focus;
        }

        static RadialGradientBrush Radial(Color c, double a)
        {
            var g = new RadialGradientBrush();
            g.GradientStops.Add(new GradientStop(Theme.A(c, a), 0));
            g.GradientStops.Add(new GradientStop(Theme.A(c, a * .42), .3));
            g.GradientStops.Add(new GradientStop(Theme.A(c, a * .12), .62));
            g.GradientStops.Add(new GradientStop(Theme.A(c, 0), 1));
            g.Freeze();
            return g;
        }

        static RadialGradientBrush BloomBrush()
        {
            // boot.ts gb-bloom: glow 70% → 22% at 34% → 6% at 62% → transparent
            var c = Theme.AgentCore;
            var g = new RadialGradientBrush();
            g.GradientStops.Add(new GradientStop(Theme.A(c, .42 * .7), 0));
            g.GradientStops.Add(new GradientStop(Theme.A(c, .42 * .22), .34));
            g.GradientStops.Add(new GradientStop(Theme.A(c, .42 * .06), .62));
            g.GradientStops.Add(new GradientStop(Theme.A(c, 0), 1));
            g.Freeze();
            return g;
        }

        static Brush Grain(int seed)
        {
            const int N = 192;
            var rnd = new Random(seed * 31 + 5);
            var px = new byte[N * N * 4];
            for (int i = 0; i < N * N; i++)
            {
                int a = rnd.Next(0, 15);
                int v = rnd.Next(150, 256);
                byte c = (byte)(v * a / 255);
                px[i * 4] = c;
                px[i * 4 + 1] = c;
                px[i * 4 + 2] = c;
                px[i * 4 + 3] = (byte)a;
            }
            var bmp = BitmapSource.Create(N, N, 96, 96, PixelFormats.Pbgra32, null, px, N * 4);
            bmp.Freeze();
            var b = new ImageBrush(bmp) { TileMode = TileMode.Tile, ViewportUnits = BrushMappingMode.Absolute, Viewport = new Rect(0, 0, N, N), Stretch = Stretch.None };
            RenderOptions.SetBitmapScalingMode(b, BitmapScalingMode.NearestNeighbor);
            b.Freeze();
            return b;
        }

        /// <summary>Applies drift and the current state; cheap enough for every frame.</summary>
        public void Update(double now, double dtMs)
        {
            if (DarkHall) return; // nothing drifts in the dark hall
            double ax = Math.Sin(now / 7300.0) * 26 + Math.Sin(now / 3100.0) * 6;
            double ay = Math.Cos(now / 9100.0) * 18;
            if (Motion.Reduced) { ax = 0; ay = 0; }
            aPos.X = Focus.X - 430 + ax + Parallax.X * 10;
            aPos.Y = Focus.Y - 330 + ay + Parallax.Y * 8;
            double breathe = Motion.Reduced ? 1 : 1 + 0.035 * Math.Sin(now / 2600.0);
            aScale.ScaleX = aScale.ScaleY = Spread * breathe;
            glowA.Opacity = Math.Max(0, Math.Min(1.4, Intensity));

            double bx = Motion.Reduced ? 0 : Math.Sin(now / 11000.0 + 1.3) * 30;
            double by = Motion.Reduced ? 0 : Math.Cos(now / 13000.0) * 20;
            bPos.X = -260 + bx - Parallax.X * 6;
            bPos.Y = h - 420 + by - Parallax.Y * 5;

            bloom.Opacity = Ease.Clamp01(Bloom);
            bloomPos.X = BloomAt.X - 280;
            bloomPos.Y = BloomAt.Y - 280;
            bloomScale.ScaleX = bloomScale.ScaleY = BloomSize;

            particles.Opacity = ParticleOpacity;
            particles.Quiet = Quiet;
            particles.QuietRect = QuietRect;
            particles.Step(now, Motion.Reduced ? 0 : dtMs, Swirl, SwirlCenter, SwirlRadius);
        }

        sealed class Particles : FrameworkElement
        {
            struct Pt
            {
                public double X, Y, Vy, Size, Alpha, Phase, Depth;
                public bool Lilac;
            }

            readonly Pt[] pts;
            readonly Random rnd;
            readonly double w, h;
            double t;
            static readonly Brush[] White = new Brush[10], Lilac = new Brush[10];

            static Particles()
            {
                for (int i = 0; i < 10; i++)
                {
                    White[i] = Theme.B(Theme.A(Theme.Text1, 0.05 + 0.5 * i / 9.0));
                    Lilac[i] = Theme.B(Theme.A(Theme.Agent, 0.06 + 0.6 * i / 9.0));
                }
            }

            public Particles(double w, double h, int seed)
            {
                this.w = w;
                this.h = h;
                IsHitTestVisible = false;
                rnd = new Random(seed);
                pts = new Pt[46];
                for (int i = 0; i < pts.Length; i++)
                {
                    double depth = 0.45 + rnd.NextDouble() * 0.55;
                    pts[i] = new Pt
                    {
                        X = rnd.NextDouble() * w,
                        Y = rnd.NextDouble() * h,
                        Vy = -(4 + rnd.NextDouble() * 9) * depth,
                        Size = (0.5 + rnd.NextDouble() * 0.9) * depth,
                        Alpha = 0.25 + rnd.NextDouble() * 0.75,
                        Phase = rnd.NextDouble() * Math.PI * 2,
                        Depth = depth,
                        Lilac = rnd.NextDouble() < 0.45,
                    };
                }
            }

            public double Quiet;
            public Rect QuietRect;

            public void Step(double now, double dtMs, double swirl, Point c, double ringR)
            {
                t = now;
                double dt = Math.Min(0.05, dtMs / 1000);
                if (dt > 0)
                {
                    for (int i = 0; i < pts.Length; i++)
                    {
                        ref Pt p = ref pts[i];
                        double sway = Math.Sin(now / 1700.0 + p.Phase) * 3.5 * p.Depth;
                        double vx = sway;
                        double vy = p.Vy * (1 - 0.7 * swirl);
                        if (swirl > 0.001)
                        {
                            double dx = p.X - c.X, dy = p.Y - c.Y;
                            double r = Math.Max(20, Math.Sqrt(dx * dx + dy * dy));
                            double tang = swirl * 34 * p.Depth * Math.Min(1.6, (ringR + 60) / r);
                            vx += -dy / r * tang;
                            vy += dx / r * tang;
                            double pull = -(r - (ringR + 40 + 70 * p.Depth)) * 0.22 * swirl;
                            vx += dx / r * pull;
                            vy += dy / r * pull;
                        }
                        p.X += vx * dt;
                        p.Y += vy * dt;
                        if (p.Y < -8) { p.Y = h + 6; p.X = rnd.NextDouble() * w; }
                        if (p.Y > h + 8) p.Y = -6;
                        if (p.X < -8) p.X = w + 6;
                        if (p.X > w + 8) p.X = -6;
                    }
                }
                InvalidateVisual();
            }

            protected override void OnRender(DrawingContext dc)
            {
                for (int i = 0; i < pts.Length; i++)
                {
                    var p = pts[i];
                    double tw = 0.55 + 0.45 * Math.Sin(t / 900.0 * (0.6 + p.Depth) + p.Phase);
                    // fade out near the edges so nothing pops at the border
                    double edge = Math.Min(Math.Min(p.X, w - p.X), Math.Min(p.Y, h - p.Y));
                    double ef = Ease.Clamp01(edge / 40);
                    double a = p.Alpha * tw * ef;
                    if (Quiet > 0.001)
                    {
                        double dx = Math.Max(0, Math.Max(QuietRect.Left - p.X, p.X - QuietRect.Right));
                        double dy = Math.Max(0, Math.Max(QuietRect.Top - p.Y, p.Y - QuietRect.Bottom));
                        double inside = 1 - Ease.Clamp01(Math.Sqrt(dx * dx + dy * dy) / 40);
                        a *= 1 - 0.8 * Quiet * inside;
                    }
                    int k = (int)Math.Round(Ease.Clamp01(a) * 9);
                    if (k <= 0) continue;
                    dc.DrawEllipse(p.Lilac ? Lilac[k] : White[k], null, new Point(p.X, p.Y), p.Size, p.Size);
                }
            }
        }
    }
}
