using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;

namespace Gargona.Setup.Ui
{
    /// <summary>«Взгляд» tokens (docs/DESIGN.md §3.2, dark theme) for the Setup window.</summary>
    static class Theme
    {
        public static Color C(uint argb) => Color.FromArgb((byte)(argb >> 24), (byte)(argb >> 16), (byte)(argb >> 8), (byte)argb);
        public static Color Rgb(uint rgb) => C(0xFF000000 | rgb);
        public static Color A(Color c, double a) => Color.FromArgb((byte)Math.Round(Math.Max(0, Math.Min(1, a)) * 255), c.R, c.G, c.B);

        public static readonly Color Void = Rgb(0x08080A);
        public static readonly Color Bg1 = Rgb(0x0F0F12);
        public static readonly Color Bg2 = Rgb(0x16161A);
        public static readonly Color Bg3 = Rgb(0x1D1D22);
        public static readonly Color Bg4 = Rgb(0x26262C);
        public static readonly Color Bg5 = Rgb(0x303037);
        public static readonly Color Line1 = C(0x0FFFFFFF);  // .06
        public static readonly Color Line2 = C(0x1AFFFFFF);  // .10
        public static readonly Color Line3 = C(0x2EFFFFFF);  // .18
        public static readonly Color Text1 = Rgb(0xEDEDF0);
        public static readonly Color Text2 = Rgb(0xA6A6B0);
        public static readonly Color Text3 = Rgb(0x8F8F9A);
        public static readonly Color Text4 = Rgb(0x50505A);
        public static readonly Color Accent = Rgb(0xEDEDF0);
        public static readonly Color AccentHover = Rgb(0xFFFFFF);
        public static readonly Color OnAccent = Rgb(0x0B0B0C);
        public static readonly Color Agent = Rgb(0xB6A8FF);
        public static readonly Color AgentCore = Rgb(0x8E74FF);
        public static readonly Color AgentDeep = Rgb(0x4B3BB0);
        public static readonly Color Spark = Rgb(0xECE8FF);
        public static readonly Color Note = Rgb(0xFF5F45);
        public static readonly Color Ok = Rgb(0x3DD68C);
        public static readonly Color Warn = Rgb(0xFFA24A);
        public static readonly Color Danger = Rgb(0xFF4D6A);

        public static SolidColorBrush B(Color c)
        {
            var b = new SolidColorBrush(c);
            b.Freeze();
            return b;
        }

        public static SolidColorBrush Live(Color c) => new SolidColorBrush(c);

        // ---- fonts (bundled OFL TTFs, see build/setup/fonts) ----
        static FontFamily display, ui, uiDisplay;
        static readonly Uri Base = new Uri("pack://application:,,,/");
        public static FontFamily Display => display ?? (display = new FontFamily(Base, "./fonts/#Unbounded"));
        public static FontFamily Ui => ui ?? (ui = new FontFamily(Base, "./fonts/#Inter"));
        public static FontFamily UiDisplay => uiDisplay ?? (uiDisplay = new FontFamily(Base, "./fonts/#Inter Display"));

        public static TextBlock Text(string text, double size, Color color, FontWeight weight, FontFamily family = null, double lineHeight = 0)
        {
            var t = new TextBlock
            {
                Text = text,
                FontFamily = family ?? Ui,
                FontSize = size,
                FontWeight = weight,
                Foreground = B(color),
                TextWrapping = TextWrapping.NoWrap,
                SnapsToDevicePixels = false,
            };
            if (lineHeight > 0)
            {
                t.LineHeight = lineHeight;
                t.LineStackingStrategy = LineStackingStrategy.BlockLineHeight;
            }
            if (family == null || family == Ui || family == UiDisplay) Typography.SetStylisticSet1(t, true); // Inter ss01 (open digits), as in the app
            return t;
        }

        public static FontWeight W(int w) => FontWeight.FromOpenTypeWeight(w);
    }
}
