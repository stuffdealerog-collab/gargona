using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Shapes;
using Gargona.Setup.Anim;

namespace Gargona.Setup.Ui
{
    /// <summary>
    /// The Ouroboros ring around the mark (DESIGN §2.3): idle, a comet orbits the track; while installing, the
    /// body grows clockwise from 12 o'clock with real progress and its glowing head travels along it; at 100 %
    /// the head reaches its tail, the ring closes with a soft flash and a check badge pops. Centred on (0,0).
    /// </summary>
    sealed class RingView
    {
        public readonly Canvas Root = new Canvas { IsHitTestVisible = false };
        public readonly double R;
        readonly Path track, arc, arcGlow;
        readonly Path[] comet = new Path[5];
        readonly Canvas headGroup;
        readonly RotateTransform headRot = new RotateTransform();
        readonly TranslateTransform headPos = new TranslateTransform();
        readonly Path almond;
        readonly Ellipse halo, core, flash, flashFill;
        readonly SolidColorBrush arcBrush = new SolidColorBrush(Theme.Agent);
        readonly SolidColorBrush cometBrush = new SolidColorBrush(Theme.Agent);
        readonly Bezel bezel;
        readonly Canvas badge;
        readonly ScaleTransform badgeScale = new ScaleTransform(0, 0);
        readonly Ellipse badgeDisc;
        readonly Path badgeCheck, badgeBang;
        readonly Poly checkPoly;

        static readonly double[] CometSpan = { 64, 44, 28, 15, 6 };
        static readonly double[] CometW = { 1.1, 1.5, 1.9, 2.3, 2.7 };
        static readonly double[] CometOp = { .07, .13, .22, .38, .7 };

        /// <summary>0 = idle orbit, 1 = progress ring.</summary>
        public double Mode;
        /// <summary>Displayed progress 0…1.</summary>
        public double Progress;
        /// <summary>The track draws itself in (welcome entrance), 0…1.</summary>
        public double TrackReveal = 1;
        /// <summary>Idle comet visibility.</summary>
        public double OrbitOpacity = 1;
        public double CometOpacity = 1;
        /// <summary>Scales the lit bezel dots (0 in the error state, so only the danger arc speaks).</summary>
        public double BezelLit = 1;
        double lastArcP = -1;

        public RingView(double r)
        {
            R = r;
            bezel = new Bezel(r + 13);
            Root.Children.Add(bezel);

            flashFill = new Ellipse { Fill = Glow(Theme.Agent, .45), Opacity = 0, Width = r * 3, Height = r * 3, RenderTransform = new TranslateTransform(-r * 1.5, -r * 1.5) };
            Root.Children.Add(flashFill);

            track = new Path { Stroke = Theme.B(Theme.A(Theme.Text1, .075)), StrokeThickness = 2, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round };
            Root.Children.Add(track);
            arcGlow = new Path { Stroke = Theme.B(Theme.A(Theme.AgentCore, .16)), StrokeThickness = 10, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round };
            Root.Children.Add(arcGlow);
            arc = new Path { Stroke = arcBrush, StrokeThickness = 3, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round };
            Root.Children.Add(arc);
            for (int i = 0; i < comet.Length; i++)
            {
                comet[i] = new Path { Stroke = cometBrush, StrokeThickness = CometW[i], Opacity = CometOp[i], StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round };
                Root.Children.Add(comet[i]);
            }

            headGroup = new Canvas();
            var tg = new TransformGroup();
            tg.Children.Add(headRot);
            tg.Children.Add(headPos);
            headGroup.RenderTransform = tg;
            halo = new Ellipse { Width = 34, Height = 34, Fill = Glow(Theme.AgentCore, .62), RenderTransform = new TranslateTransform(-17, -17) };
            headGroup.Children.Add(halo);
            // Ouroboros.tsx head (back at −2.7, snout at +2.5), scaled to the 3 px body
            almond = new Path
            {
                Data = Geo.Path(Geo.OuroborosHead),
                Fill = Theme.B(Theme.Spark),
                RenderTransform = new ScaleTransform(1.55, 1.55),
            };
            headGroup.Children.Add(almond);
            core = new Ellipse { Width = 3.2, Height = 3.2, Fill = Theme.B(Colors.White), RenderTransform = new TranslateTransform(1.2, -1.6) };
            headGroup.Children.Add(core);
            Root.Children.Add(headGroup);

            flash = new Ellipse { Stroke = Theme.B(Theme.Agent), StrokeThickness = 2, Opacity = 0 };
            Root.Children.Add(flash);

            // badge at 4:30 on the ring (a "verified" mark on the ouroboros)
            badge = new Canvas { RenderTransform = badgeScale };
            double ba = Math.PI / 4;
            var bt = new TranslateTransform(Math.Cos(ba) * r, Math.Sin(ba) * r);
            var bgrp = new TransformGroup();
            bgrp.Children.Add(badgeScale);
            bgrp.Children.Add(bt);
            badge.RenderTransform = bgrp;
            badge.Children.Add(new Ellipse { Width = 36, Height = 36, Fill = Theme.B(Theme.Void), RenderTransform = new TranslateTransform(-18, -18) });
            badgeDisc = new Ellipse { Width = 28, Height = 28, Fill = new SolidColorBrush(Theme.Ok), RenderTransform = new TranslateTransform(-14, -14) };
            badge.Children.Add(badgeDisc);
            checkPoly = new Poly(Geometry.Parse("M-5.6 0.4L-1.9 4.1L5.6 -3.9"), 0.05);
            badgeCheck = new Path { Stroke = Theme.B(Theme.OnAccent), StrokeThickness = 2.6, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round, StrokeLineJoin = PenLineJoin.Round };
            badge.Children.Add(badgeCheck);
            badgeBang = new Path
            {
                Data = Geometry.Parse("M0 -6.2L0 1.4M0 5.2L0 5.3"),
                Stroke = Theme.B(Theme.OnAccent),
                StrokeThickness = 2.8,
                StrokeStartLineCap = PenLineCap.Round,
                StrokeEndLineCap = PenLineCap.Round,
                Visibility = Visibility.Collapsed,
            };
            badge.Children.Add(badgeBang);
            Root.Children.Add(badge);
        }

        public static RadialGradientBrush Glow(Color c, double a)
        {
            var g = new RadialGradientBrush();
            g.GradientStops.Add(new GradientStop(Theme.A(c, a), 0));
            g.GradientStops.Add(new GradientStop(Theme.A(c, a * .38), .32));
            g.GradientStops.Add(new GradientStop(Theme.A(c, a * .1), .62));
            g.GradientStops.Add(new GradientStop(Theme.A(c, 0), 1));
            g.Freeze();
            return g;
        }

        static Point P(double r, double deg)
        {
            double a = deg * Math.PI / 180;
            return new Point(Math.Cos(a) * r, Math.Sin(a) * r);
        }

        /// <summary>Clockwise arc from angle a0 (degrees, 0 = 3 o'clock) sweeping <paramref name="sweep"/> degrees.</summary>
        public static Geometry Arc(double r, double a0, double sweep)
        {
            if (sweep <= 0.01) return null;
            var g = new StreamGeometry();
            using (var c = g.Open())
            {
                if (sweep >= 359.99)
                {
                    c.BeginFigure(P(r, a0), false, true);
                    c.ArcTo(P(r, a0 + 180), new Size(r, r), 0, false, SweepDirection.Clockwise, true, true);
                    c.ArcTo(P(r, a0 + 359.999), new Size(r, r), 0, false, SweepDirection.Clockwise, true, true);
                }
                else
                {
                    c.BeginFigure(P(r, a0), false, false);
                    c.ArcTo(P(r, a0 + sweep), new Size(r, r), 0, sweep > 180, SweepDirection.Clockwise, true, true);
                }
            }
            g.Freeze();
            return g;
        }

        public Color ArcColor
        {
            get => arcBrush.Color;
            set { arcBrush.Color = value; cometBrush.Color = value; }
        }

        /// <summary>Redraws the ring for the current state; <paramref name="now"/> drives the idle orbit.</summary>
        public void Update(double now)
        {
            track.Data = Arc(R, -90, 360 * Ease.Clamp01(TrackReveal));

            double p = Ease.Clamp01(Progress);
            double m = Ease.Clamp01(Mode);
            // idle orbit: one revolution in 7.2 s, slowing a little at the top (feels like breathing)
            double orbitDeg = -90 + (now / 7200.0 * 360) % 360;
            double headDeg = m >= 0.999 ? -90 + 360 * p : orbitDeg;

            if (m > 0.001 && p > 0.0005)
            {
                if (Math.Abs(p - lastArcP) > 0.00005)
                {
                    var a = Arc(R, -90, 360 * p);
                    arc.Data = a;
                    arcGlow.Data = a;
                    lastArcP = p;
                }
                arc.Opacity = m * .92;
                arcGlow.Opacity = m;
            }
            else
            {
                arc.Data = arcGlow.Data = null;
                lastArcP = -1;
            }

            // comet: in idle it is the whole orbiting body; in progress it brightens the last degrees
            double cometOp = (m >= 0.999 ? 1 : OrbitOpacity * (1 - m)) * CometOpacity;
            double maxSpan = m >= 0.999 ? 360 * p : 360;
            for (int i = 0; i < comet.Length; i++)
            {
                double span = Math.Min(CometSpan[i] * (m >= 0.999 ? 0.55 : 1), maxSpan);
                comet[i].Data = cometOp > 0.001 && span > 0.2 ? Arc(R, headDeg - span, span) : null;
                comet[i].Opacity = CometOp[i] * cometOp * (m >= 0.999 ? 1.25 : 1);
            }
            double headOp = cometOp * (m >= 0.999 && p < 0.002 ? 0 : 1);
            headGroup.Opacity = headOp;
            if (headOp > 0.001)
            {
                var hp = P(R, headDeg);
                headPos.X = hp.X;
                headPos.Y = hp.Y;
                headRot.Angle = headDeg + 90; // tangent of a clockwise circle
                almond.Opacity = m;
                core.Opacity = 1 - m * 0.6;
                halo.Opacity = .55 + .45 * m;
            }

            bezel.Lit = m * p * BezelLit;
            bezel.OrbitDeg = m >= 0.999 ? double.NaN : orbitDeg;
            bezel.Strength = (1 - m) * OrbitOpacity * CometOpacity;
            bezel.Refresh();
        }

        /// <summary>Flash ring when the ouroboros closes: k = 0…1 over the flash.</summary>
        public void Flash(double k)
        {
            if (k <= 0 || k >= 1)
            {
                flash.Opacity = 0;
                flashFill.Opacity = 0;
                return;
            }
            double e = Ease.Out(k);
            double r = R + 46 * e;
            flash.Width = flash.Height = r * 2;
            flash.RenderTransform = new TranslateTransform(-r, -r);
            flash.StrokeThickness = 2.4 * (1 - e) + 0.4;
            flash.Opacity = 0.7 * (1 - Ease.Std(k));
            flashFill.Opacity = 0.9 * (1 - Ease.Std(Math.Min(1, k * 1.4)));
        }

        /// <summary>The badge at 4:30: k = pop progress, draw = check stroke progress; error shows «!».</summary>
        public void Badge(double k, double draw, bool error)
        {
            badge.Visibility = k <= 0.001 ? Visibility.Collapsed : Visibility.Visible;
            // the spring's overshoot is kept small on a 28 px badge (peak ≈ 1.06): a big bounce reads as a blob
            double pop = Ease.Pop(k);
            if (pop > 1) pop = 1 + (pop - 1) * 0.375;
            double s = k <= 0 ? 0 : 0.2 + 0.8 * pop;
            badgeScale.ScaleX = badgeScale.ScaleY = s;
            badgeDisc.Fill = Theme.B(error ? Theme.Danger : Theme.Ok);
            badgeBang.Visibility = error ? Visibility.Visible : Visibility.Collapsed;
            badgeCheck.Visibility = error ? Visibility.Collapsed : Visibility.Visible;
            if (!error) badgeCheck.Data = checkPoly.Sub(0, checkPoly.Length * Ease.Out(draw));
        }

        /// <summary>72 bezel dots around the ring: lit with progress; in idle they glint under the orbiting comet.</summary>
        sealed class Bezel : FrameworkElement
        {
            readonly double r;
            const int N = 72;
            public double Lit, OrbitDeg = double.NaN, Strength = 1;
            double drawnLit = -1, drawnOrbit = double.NaN, drawnStrength = -1;
            static readonly Brush[] Dim = new Brush[12];
            static readonly Brush[] On = new Brush[12];

            static Bezel()
            {
                for (int i = 0; i < 12; i++)
                {
                    Dim[i] = Theme.B(Theme.A(Theme.Text1, 0.07 + 0.33 * i / 11.0));
                    On[i] = Theme.B(Theme.A(Theme.Agent, 0.25 + 0.6 * i / 11.0));
                }
            }

            public Bezel(double radius)
            {
                r = radius;
                IsHitTestVisible = false;
            }

            public void Refresh()
            {
                bool orbitChanged = !(double.IsNaN(OrbitDeg) && double.IsNaN(drawnOrbit)) && Math.Abs(OrbitDeg - drawnOrbit) > 0.4;
                if (Math.Abs(Lit - drawnLit) > 0.0005 || orbitChanged || Math.Abs(Strength - drawnStrength) > 0.01) InvalidateVisual();
            }

            protected override void OnRender(DrawingContext dc)
            {
                drawnLit = Lit;
                drawnOrbit = OrbitDeg;
                drawnStrength = Strength;
                double litDeg = 360 * Lit;
                for (int i = 0; i < N; i++)
                {
                    double deg = -90 + i * 360.0 / N;
                    var p = P(r, deg);
                    double rel = i * 360.0 / N;
                    Brush b;
                    double size = 0.85;
                    if (Lit > 0 && rel <= litDeg + 0.01)
                    {
                        double near = Math.Max(0, 1 - (litDeg - rel) / 40);
                        b = On[(int)Math.Round(4 + 7 * near)];
                        size = 0.95 + 0.5 * near;
                    }
                    else if (!double.IsNaN(OrbitDeg) && Strength > 0.01)
                    {
                        double behind = ((OrbitDeg - deg) % 360 + 360) % 360; // degrees behind the comet head
                        double glint = behind < 50 ? (1 - behind / 50) * Strength : 0;
                        b = Dim[(int)Math.Round(11 * glint)];
                        size = 0.85 + 0.5 * glint;
                    }
                    else b = Dim[0];
                    dc.DrawEllipse(b, null, p, size, size);
                }
            }
        }
    }
}
