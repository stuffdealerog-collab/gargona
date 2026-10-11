using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Shapes;

namespace Gargona.Setup.Ui
{
    /// <summary>Glyphs from src/renderer-next/icons/glyphs.tsx (20-unit grid, 1.5 stroke, round caps and joins).</summary>
    static class Icons
    {
        public const string Edit = "M7.35 6.9 16.5 15M7.35 13.1 16.5 5M7.75 5.5a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 1 1 4.5 0zM7.75 14.5a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 1 1 4.5 0z";
        public const string Motion = "M3.25 15.5C8 15.5 8.5 4.5 16.75 4.5M3.25 13.25 5.5 15.5l-2.25 2.25L1 15.5zM16.75 2.25 19 4.5l-2.25 2.25L14.5 4.5z";
        public const string Sparkle = "M10 3c.55 3.6 1.4 4.45 5 5-3.6.55-4.45 1.4-5 5-.55-3.6-1.4-4.45-5-5 3.6-.55 4.45-1.4 5-5zM15.5 13.25v3M14 14.75h3";
        public const string Export = "M10 3v8.5M6.5 8 10 11.5 13.5 8M3.5 12.5v2.75c0 .69.56 1.25 1.25 1.25h10.5c.69 0 1.25-.56 1.25-1.25V12.5";
        public const string Folder ="M2.75 5.5a1.5 1.5 0 0 1 1.5-1.5h3.5l1.75 2h6.25a1.5 1.5 0 0 1 1.5 1.5v7.75a1.5 1.5 0 0 1-1.5 1.5H4.25a1.5 1.5 0 0 1-1.5-1.5z";
        public const string Minus = "M4.5 10h11";
        public const string Close = "M5.5 5.5l9 9M14.5 5.5l-9 9";
        public const string Check = "M4.25 10.5 8 14.25l7.75-8.5";
        public const string ChevronDown = "M5.5 7.75 10 12.25l4.5-4.5";
        public const string Enter = "M16.5 4.5v5.25a3.25 3.25 0 0 1-3.25 3.25H4M7.75 9.25 4 13l3.75 3.75";
        public const string External = "M11.5 3.5h5v5M16.5 3.5l-7 7M14.25 11.25v4a1.25 1.25 0 0 1-1.25 1.25H4.75a1.25 1.25 0 0 1-1.25-1.25V7A1.25 1.25 0 0 1 4.75 5.75h4";
        public const string Refresh = "M16.25 10a6.25 6.25 0 1 1-1.9-4.5M16.25 3.25v3.5h-3.5";
        public const string File = "M5.5 2.75h6l3.75 3.75v9.75a1 1 0 0 1-1 1h-8.75a1 1 0 0 1-1-1V3.75a1 1 0 0 1 1-1zM11.5 2.75V6.5h3.75";
        public const string Help = "M17.25 10a7.25 7.25 0 1 1-14.5 0 7.25 7.25 0 1 1 14.5 0zM7.85 7.9a2.25 2.25 0 0 1 4.37.75c0 1.5-2.22 1.85-2.22 3.2M10 14.25h.01";
        public const string Warning = "M8.7 3.75a1.5 1.5 0 0 1 2.6 0l6 10.5a1.5 1.5 0 0 1-1.3 2.25H4a1.5 1.5 0 0 1-1.3-2.25zM10 8v3.5M10 14h.01";

        /// <summary>An outline glyph at <paramref name="px"/> pixels.</summary>
        public static Path Make(string d, double px, Brush stroke, double strokeW = 1.5)
        {
            var path = new Path
            {
                Data = Geo.Path(d),
                Stroke = stroke,
                StrokeThickness = strokeW,
                StrokeStartLineCap = PenLineCap.Round,
                StrokeEndLineCap = PenLineCap.Round,
                StrokeLineJoin = PenLineJoin.Round,
                Width = 20,
                Height = 20,
                Stretch = Stretch.None,
                RenderTransform = new ScaleTransform(px / 20, px / 20),
                IsHitTestVisible = false,
            };
            return path;
        }

        /// <summary>The glyph wrapped in a box of the right layout size.</summary>
        public static Border Box(string d, double px, Brush stroke, double strokeW = 1.5)
        {
            var b = new Border { Width = px, Height = px, IsHitTestVisible = false };
            var c = new Canvas();
            c.Children.Add(Make(d, px, stroke, strokeW));
            b.Child = c;
            return b;
        }
    }
}
