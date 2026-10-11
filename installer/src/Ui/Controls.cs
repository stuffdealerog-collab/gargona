using System;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Shapes;
using Gargona.Setup.Anim;

namespace Gargona.Setup.Ui
{
    /// <summary>Shared tween engine and keyboard-focus mode for the controls.</summary>
    static class Fx
    {
        public static readonly Tweens Tw = new Tweens();
        static int ids;
        public static string Id(string kind) => kind + (++ids);
        /// <summary>True after Tab/arrow navigation, false after a mouse press (focus rings only for keyboard users).</summary>
        public static bool KeyboardMode;
        public static event Action KeyboardModeChanged;
        public static void SetKeyboardMode(bool on)
        {
            if (KeyboardMode == on) return;
            KeyboardMode = on;
            KeyboardModeChanged?.Invoke();
        }
    }

    enum BtnKind { Primary, Secondary, Ghost }

    /// <summary>
    /// Button per DESIGN §4.1: primary = paper fill (hover lift, soft glow, a light sheen sweeps across),
    /// secondary = graphite with a hairline, ghost = text. Press scales to .97. Optional ⏎ hint and a 2 px
    /// slit bar along the bottom for countdowns and waits.
    /// </summary>
    sealed class Btn : Grid
    {
        readonly BtnKind kind;
        readonly Border face;
        readonly Border focusRing;
        readonly TextBlock label;
        readonly StackPanel row;
        readonly Rectangle sheen, slit;
        readonly TranslateTransform lift = new TranslateTransform();
        readonly ScaleTransform press = new ScaleTransform(1, 1);
        readonly TranslateTransform sheenPos = new TranslateTransform(-80, 0);
        readonly SolidColorBrush bg, fg, border;
        readonly DropShadowEffect glow;
        readonly string id = Fx.Id("btn");
        bool pressed, enabled = true;
        public event Action Click;

        public Btn(BtnKind kind, string text, double height = 44, string icon = null, bool enterHint = false, string iconAfter = null)
        {
            this.kind = kind;
            Height = height;
            Focusable = true;
            FocusVisualStyle = null;
            Cursor = Cursors.Hand;
            HorizontalAlignment = HorizontalAlignment.Left;
            var tg = new TransformGroup();
            tg.Children.Add(press);
            tg.Children.Add(lift);
            RenderTransform = tg;
            RenderTransformOrigin = new Point(.5, .5);

            Color bgc = kind == BtnKind.Primary ? Theme.Accent : kind == BtnKind.Secondary ? Theme.A(Theme.Text1, .06) : Theme.A(Theme.Text1, 0);
            Color fgc = kind == BtnKind.Primary ? Theme.OnAccent : kind == BtnKind.Secondary ? Theme.Text1 : Theme.Text2;
            bg = new SolidColorBrush(bgc);
            fg = new SolidColorBrush(fgc);
            border = new SolidColorBrush(kind == BtnKind.Secondary ? Theme.Line2 : Theme.A(Theme.Text1, 0));

            focusRing = new Border
            {
                CornerRadius = new CornerRadius(12),
                BorderBrush = Theme.B(Theme.Text1),
                BorderThickness = new Thickness(1.5),
                Margin = new Thickness(-4),
                Opacity = 0,
                IsHitTestVisible = false,
            };
            Children.Add(focusRing);

            face = new Border
            {
                CornerRadius = new CornerRadius(9),
                Background = bg,
                BorderBrush = border,
                BorderThickness = new Thickness(kind == BtnKind.Secondary ? 1 : 0),
                Padding = new Thickness(kind == BtnKind.Ghost ? 12 : 18, 0, kind == BtnKind.Ghost ? 12 : 18, 0),
                SnapsToDevicePixels = true,
            };
            if (kind == BtnKind.Primary)
            {
                glow = new DropShadowEffect { Color = Colors.White, BlurRadius = 24, ShadowDepth = 0, Opacity = 0, RenderingBias = RenderingBias.Performance };
                face.Effect = glow;
            }
            Children.Add(face);

            var inner = new Grid { ClipToBounds = false };
            face.Child = inner;
            row = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Center };
            if (icon != null)
            {
                var ic = Icons.Box(icon, height >= 40 ? 18 : 16, fg);
                ic.Margin = new Thickness(0, 0, 8, 0);
                row.Children.Add(ic);
            }
            label = Theme.Text(text, height >= 40 ? 14 : 13, fgc, Theme.W(height >= 40 ? 600 : 550));
            label.Foreground = fg;
            label.VerticalAlignment = VerticalAlignment.Center;
            row.Children.Add(label);
            if (iconAfter != null)
            {
                var ic = Icons.Box(iconAfter, 16, fg);
                ic.Margin = new Thickness(6, 1, -4, 0);
                ic.RenderTransformOrigin = new Point(.5, .5);
                ic.RenderTransform = new RotateTransform(0);
                IconAfter = ic;
                row.Children.Add(ic);
            }
            if (enterHint)
            {
                var kbd = new Border
                {
                    Width = 20,
                    Height = 20,
                    CornerRadius = new CornerRadius(5),
                    BorderBrush = Theme.B(Theme.A(Theme.OnAccent, kind == BtnKind.Primary ? .28 : 0)),
                    BorderThickness = new Thickness(1),
                    Background = Theme.B(Theme.A(Theme.OnAccent, kind == BtnKind.Primary ? .06 : 0)),
                    Margin = new Thickness(10, 0, -6, 0),
                    Opacity = .7,
                    VerticalAlignment = VerticalAlignment.Center,
                };
                var ic = Icons.Box(Icons.Enter, 12, fg, 1.7);
                ic.HorizontalAlignment = HorizontalAlignment.Center;
                ic.VerticalAlignment = VerticalAlignment.Center;
                kbd.Child = ic;
                row.Children.Add(kbd);
            }
            inner.Children.Add(row);

            // sheen + slit live in a clipped overlay so they follow the rounded corners
            var overlay = new Grid { IsHitTestVisible = false };
            sheen = new Rectangle
            {
                Width = 70,
                HorizontalAlignment = HorizontalAlignment.Left,
                Opacity = 0,
                RenderTransform = sheenPos,
                Fill = SheenBrush(kind == BtnKind.Primary),
            };
            overlay.Children.Add(sheen);
            slit = new Rectangle
            {
                Height = 2,
                VerticalAlignment = VerticalAlignment.Bottom,
                HorizontalAlignment = HorizontalAlignment.Left,
                Width = 0,
                Fill = Theme.B(kind == BtnKind.Primary ? Theme.A(Theme.AgentDeep, .9) : Theme.Agent),
            };
            overlay.Children.Add(slit);
            Children.Add(overlay);
            SizeChanged += (s, e) =>
            {
                var clip = new RectangleGeometry(new Rect(0, 0, ActualWidth, ActualHeight), 9, 9);
                clip.Freeze();
                overlay.Clip = clip;
                UpdateSlit();
            };

            AutomationProperties.SetName(this, text);
            MouseEnter += (s, e) => Hover(true);
            MouseLeave += (s, e) => { Hover(false); Press(false); };
            MouseLeftButtonDown += (s, e) =>
            {
                e.Handled = true;
                if (!enabled) return;
                Fx.SetKeyboardMode(false);
                pressed = true;
                Press(true);
                CaptureMouse();
            };
            MouseLeftButtonUp += (s, e) =>
            {
                e.Handled = true;
                bool was = pressed;
                pressed = false;
                ReleaseMouseCapture();
                Press(false);
                if (was && enabled && IsMouseOver) Click?.Invoke();
            };
            KeyDown += (s, e) =>
            {
                if (!enabled) return;
                if (e.Key == Key.Space || e.Key == Key.Enter)
                {
                    e.Handled = true;
                    Pulse();
                    Click?.Invoke();
                }
            };
            GotKeyboardFocus += (s, e) => UpdateFocus();
            LostKeyboardFocus += (s, e) => UpdateFocus();
            Fx.KeyboardModeChanged += UpdateFocus;
        }

        public Border IconAfter { get; }

        static Brush SheenBrush(bool primary)
        {
            var g = new LinearGradientBrush { StartPoint = new Point(0, 0), EndPoint = new Point(1, 0) };
            var c = primary ? Colors.White : Theme.Text1;
            double a = primary ? .9 : .10;
            g.GradientStops.Add(new GradientStop(Theme.A(c, 0), 0));
            g.GradientStops.Add(new GradientStop(Theme.A(c, a), .5));
            g.GradientStops.Add(new GradientStop(Theme.A(c, 0), 1));
            g.Freeze();
            return g;
        }

        public string Text
        {
            get => label.Text;
            set { label.Text = value; AutomationProperties.SetName(this, value); }
        }

        public bool Enabled
        {
            get => enabled;
            set
            {
                enabled = value;
                Opacity = value ? 1 : .4;
                Cursor = value ? Cursors.Hand : Cursors.Arrow;
                KeyboardNavigation.SetIsTabStop(this, value);
            }
        }

        double slitValue;
        /// <summary>0…1 progress of the slit bar along the bottom edge (countdown, waiting).</summary>
        public double Slit
        {
            get => slitValue;
            set { slitValue = value; UpdateSlit(); }
        }

        void UpdateSlit() => slit.Width = Math.Max(0, ActualWidth * Ease.Clamp01(slitValue));

        void UpdateFocus()
        {
            bool on = IsKeyboardFocused && Fx.KeyboardMode;
            Fx.Tw.To(id + ".focus", on ? 1 : 0, Motion.Fade(140), Ease.Out, v => focusRing.Opacity = v);
        }

        void Hover(bool on)
        {
            if (!enabled) on = false;
            double d = Motion.D(140);
            if (kind == BtnKind.Primary)
            {
                Fx.Tw.To(id + ".bg", on ? 1 : 0, d, Ease.Out, v => bg.Color = MarkView.Mix(Theme.Accent, Theme.AccentHover, v));
                Fx.Tw.To(id + ".glow", on ? .22 : 0, Motion.Fade(220), Ease.Out, v => glow.Opacity = v);
                if (on && !Motion.Reduced)
                {
                    sheen.Opacity = 1;
                    Fx.Tw.To(id + ".sheen", 1, 720, Ease.Out, v =>
                    {
                        sheenPos.X = -90 + (ActualWidth + 120) * v;
                        sheen.Opacity = v < .85 ? .55 : .55 * (1 - (v - .85) / .15);
                    }, 0, 0);
                }
            }
            else if (kind == BtnKind.Secondary)
            {
                Fx.Tw.To(id + ".bg", on ? 1 : 0, d, Ease.Out, v =>
                {
                    bg.Color = MarkView.Mix(Theme.A(Theme.Text1, .06), Theme.A(Theme.Text1, .11), v);
                    border.Color = MarkView.Mix(Theme.Line2, Theme.Line3, v);
                });
            }
            else
            {
                Fx.Tw.To(id + ".bg", on ? 1 : 0, d, Ease.Out, v =>
                {
                    bg.Color = MarkView.Mix(Theme.A(Theme.Text1, 0), Theme.A(Theme.Text1, .07), v);
                    fg.Color = MarkView.Mix(Theme.Text2, Theme.Text1, v);
                });
            }
            Fx.Tw.To(id + ".lift", on ? -1.5 : 0, Motion.D(180), Ease.Out, v => lift.Y = v);
        }

        void Press(bool on)
        {
            if (on) Fx.Tw.To(id + ".press", .97, Motion.D(80), Ease.Out, v => press.ScaleX = press.ScaleY = v);
            else Fx.Tw.To(id + ".press", 1, Motion.D(260), Ease.Soft, v => press.ScaleX = press.ScaleY = v);
        }

        /// <summary>A press-and-release for keyboard activation (and the showcase).</summary>
        public void Pulse()
        {
            Fx.Tw.To(id + ".press", .97, Motion.D(80), Ease.Out, v => press.ScaleX = press.ScaleY = v, 0, null, () => Press(false));
        }

        /// <summary>Hover look without a mouse (showcase rendering).</summary>
        public void FakeHover(bool on) => Hover(on);
    }

    /// <summary>Window buttons (minimise, close): 32×28, glyph 16, close hovers in danger.</summary>
    sealed class IconBtn : Border
    {
        readonly SolidColorBrush bg = new SolidColorBrush(Colors.Transparent);
        readonly SolidColorBrush fg = new SolidColorBrush(Theme.Text3);
        readonly string id = Fx.Id("ib");
        public event Action Click;

        public IconBtn(string glyph, string name, bool danger = false)
        {
            Width = 32;
            Height = 28;
            CornerRadius = new CornerRadius(8);
            Background = bg;
            Cursor = Cursors.Hand;
            var ic = Icons.Box(glyph, 16, fg, 1.6);
            ic.HorizontalAlignment = HorizontalAlignment.Center;
            ic.VerticalAlignment = VerticalAlignment.Center;
            Child = ic;
            AutomationProperties.SetName(this, name);
            ToolTip = name;
            MouseEnter += (s, e) => Fx.Tw.To(id, 1, Motion.D(140), Ease.Out, v =>
            {
                bg.Color = danger ? Theme.A(Theme.Danger, .18 * v) : Theme.A(Theme.Text1, .08 * v);
                fg.Color = MarkView.Mix(Theme.Text3, danger ? Theme.Danger : Theme.Text1, v);
            });
            MouseLeave += (s, e) => Fx.Tw.To(id, 0, Motion.D(140), Ease.Out, v =>
            {
                bg.Color = danger ? Theme.A(Theme.Danger, .18 * v) : Theme.A(Theme.Text1, .08 * v);
                fg.Color = MarkView.Mix(Theme.Text3, danger ? Theme.Danger : Theme.Text1, v);
            });
            MouseLeftButtonDown += (s, e) => { e.Handled = true; CaptureMouse(); };
            MouseLeftButtonUp += (s, e) =>
            {
                e.Handled = true;
                bool over = IsMouseOver;
                ReleaseMouseCapture();
                if (over) Click?.Invoke();
            };
        }

        public string Name_
        {
            set { AutomationProperties.SetName(this, value); ToolTip = value; }
        }
    }

    /// <summary>Checkbox: 18 px rounded box, paper fill with a drawn check when on.</summary>
    sealed class Check : StackPanel
    {
        readonly Border box;
        readonly Path tick;
        readonly Poly tickPoly;
        readonly TextBlock label;
        readonly SolidColorBrush boxBg = new SolidColorBrush(Theme.A(Theme.Text1, 0));
        readonly SolidColorBrush boxLine = new SolidColorBrush(Theme.Line3);
        readonly Border ring;
        readonly string id = Fx.Id("chk");
        bool value;
        public event Action<bool> Changed;

        public Check(string text, bool on)
        {
            Orientation = Orientation.Horizontal;
            Cursor = Cursors.Hand;
            Focusable = true;
            FocusVisualStyle = null;
            Background = Brushes.Transparent;
            var holder = new Grid { Width = 18, Height = 18, VerticalAlignment = VerticalAlignment.Center };
            ring = new Border { CornerRadius = new CornerRadius(8), BorderBrush = Theme.B(Theme.Text1), BorderThickness = new Thickness(1.5), Margin = new Thickness(-4), Opacity = 0 };
            holder.Children.Add(ring);
            box = new Border { CornerRadius = new CornerRadius(5), Background = boxBg, BorderBrush = boxLine, BorderThickness = new Thickness(1.25) };
            holder.Children.Add(box);
            tickPoly = new Poly(Geometry.Parse("M4.6 9.4 7.6 12.3 13.4 6"), 0.05);
            tick = new Path { Stroke = Theme.B(Theme.OnAccent), StrokeThickness = 1.9, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round, StrokeLineJoin = PenLineJoin.Round };
            holder.Children.Add(new Canvas { Children = { tick } });
            Children.Add(holder);
            label = Theme.Text(text, 13, Theme.Text1, Theme.W(450));
            label.Margin = new Thickness(10, 0, 0, 0);
            label.VerticalAlignment = VerticalAlignment.Center;
            Children.Add(label);
            value = on;
            Apply(on ? 1 : 0);
            AutomationProperties.SetName(this, text);

            MouseLeftButtonDown += (s, e) => { e.Handled = true; Fx.SetKeyboardMode(false); };
            MouseLeftButtonUp += (s, e) => { e.Handled = true; Toggle(); };
            MouseEnter += (s, e) => { if (!value) boxLine.Color = Theme.A(Theme.Text1, .4); };
            MouseLeave += (s, e) => { if (!value) boxLine.Color = Theme.Line3; };
            KeyDown += (s, e) =>
            {
                if (e.Key == Key.Space || e.Key == Key.Enter) { e.Handled = true; Toggle(); }
            };
            GotKeyboardFocus += (s, e) => ring.Opacity = Fx.KeyboardMode ? 1 : 0;
            LostKeyboardFocus += (s, e) => ring.Opacity = 0;
        }

        public string Text
        {
            set { label.Text = value; AutomationProperties.SetName(this, value); }
        }

        public bool Value
        {
            get => value;
            set
            {
                this.value = value;
                Apply(value ? 1 : 0);
            }
        }

        void Toggle()
        {
            value = !value;
            Fx.Tw.To(id, value ? 1 : 0, Motion.D(180), Ease.Out, Apply);
            Changed?.Invoke(value);
        }

        void Apply(double v)
        {
            boxBg.Color = Theme.A(Theme.Accent, v);
            boxLine.Color = MarkView.Mix(Theme.Line3, Theme.Accent, v);
            tick.Data = v > 0.01 ? tickPoly.Sub(0, tickPoly.Length * v) : null;
        }
    }

    /// <summary>Feature chip: pill with a lilac glyph (Claude's work) and a label.</summary>
    sealed class Chip : Border
    {
        public readonly TextBlock Label;

        public Chip(string glyph, string text)
        {
            Height = 32;
            CornerRadius = new CornerRadius(16);
            Background = Theme.B(Theme.A(Theme.Text1, .035));
            BorderBrush = Theme.B(Theme.A(Theme.Text1, .08));
            BorderThickness = new Thickness(1);
            Padding = new Thickness(10, 0, 14, 0);
            var row = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
            var ic = Icons.Box(glyph, 16, Theme.B(Theme.Agent));
            ic.Margin = new Thickness(0, 0, 8, 0);
            row.Children.Add(ic);
            Label = Theme.Text(text, 13, Theme.Text1, Theme.W(500));
            Label.VerticalAlignment = VerticalAlignment.Center;
            row.Children.Add(Label);
            Child = row;
        }
    }

    /// <summary>Text link (footer, support): --text-3, brightens on hover.</summary>
    sealed class Link : TextBlock
    {
        readonly string id = Fx.Id("ln");
        readonly SolidColorBrush fg;
        public event Action Click;

        public Link(string text, double size = 12, Color? color = null)
        {
            Text = text;
            FontFamily = Theme.Ui;
            FontSize = size;
            FontWeight = Theme.W(500);
            var c = color ?? Theme.Text3;
            fg = new SolidColorBrush(c);
            Foreground = fg;
            Cursor = Cursors.Hand;
            System.Windows.Documents.Typography.SetStylisticSet1(this, true);
            MouseEnter += (s, e) => { Fx.Tw.To(id, 1, Motion.D(140), Ease.Out, v => fg.Color = MarkView.Mix(c, Theme.Text1, v)); TextDecorations = System.Windows.TextDecorations.Underline; };
            MouseLeave += (s, e) => { Fx.Tw.To(id, 0, Motion.D(140), Ease.Out, v => fg.Color = MarkView.Mix(c, Theme.Text1, v)); TextDecorations = null; };
            MouseLeftButtonDown += (s, e) => e.Handled = true;
            MouseLeftButtonUp += (s, e) => { e.Handled = true; Click?.Invoke(); };
        }
    }

    /// <summary>RU · UZ · EN with a sliding pill under the active language.</summary>
    sealed class LangSwitch : Grid
    {
        static readonly string[] Codes = { "ru", "uz", "en" };
        readonly Border pill;
        readonly TranslateTransform pillPos = new TranslateTransform();
        readonly TextBlock[] items = new TextBlock[3];
        readonly SolidColorBrush[] brushes = new SolidColorBrush[3];
        public event Action<string> Changed;
        const double W = 30;

        public LangSwitch(string current)
        {
            Height = 26;
            Width = W * 3 + 4;
            var bgb = new Border { CornerRadius = new CornerRadius(13), Background = Theme.B(Theme.A(Theme.Text1, .04)), BorderBrush = Theme.B(Theme.A(Theme.Text1, .06)), BorderThickness = new Thickness(1) };
            Children.Add(bgb);
            pill = new Border { Width = W, Height = 20, CornerRadius = new CornerRadius(10), Background = Theme.B(Theme.A(Theme.Text1, .10)), HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(2, 0, 0, 0), RenderTransform = pillPos };
            Children.Add(pill);
            var row = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(2, 0, 2, 0) };
            for (int i = 0; i < 3; i++)
            {
                int k = i;
                brushes[i] = new SolidColorBrush(Theme.Text3);
                var cell = new Border { Width = W, Height = 26, Background = Brushes.Transparent, Cursor = Cursors.Hand };
                items[i] = new TextBlock
                {
                    Text = Codes[i].ToUpperInvariant(),
                    FontFamily = Theme.Ui,
                    FontSize = 11,
                    FontWeight = Theme.W(600),
                    Foreground = brushes[i],
                    HorizontalAlignment = HorizontalAlignment.Center,
                    VerticalAlignment = VerticalAlignment.Center,
                };
                cell.Child = items[i];
                AutomationProperties.SetName(cell, Codes[i] == "ru" ? "Русский" : Codes[i] == "uz" ? "Oʻzbekcha" : "English");
                cell.MouseLeftButtonDown += (s, e) => e.Handled = true;
                cell.MouseLeftButtonUp += (s, e) => { e.Handled = true; Select(Codes[k], true); };
                cell.MouseEnter += (s, e) => { if (Codes[k] != Current) brushes[k].Color = Theme.Text1; };
                cell.MouseLeave += (s, e) => { if (Codes[k] != Current) brushes[k].Color = Theme.Text3; };
                row.Children.Add(cell);
            }
            Children.Add(row);
            Select(current, false);
        }

        public string Current { get; private set; }

        public void Select(string code, bool notify)
        {
            int i = Array.IndexOf(Codes, code);
            if (i < 0) i = 0;
            bool changed = Current != Codes[i];
            Current = Codes[i];
            for (int k = 0; k < 3; k++) brushes[k].Color = k == i ? Theme.Text1 : Theme.Text3;
            Fx.Tw.To("lang.pill", i * W, notify ? Motion.D(220) : 0, Ease.Out, v => pillPos.X = v);
            if (notify && changed) Changed?.Invoke(Current);
        }
    }

    /// <summary>Install folder field: folder glyph, the path (ellipsised in the middle) and «Изменить».</summary>
    sealed class FolderField : Border
    {
        readonly TextBlock path;
        public readonly Btn Change;
        string full = "";

        public FolderField(string changeText)
        {
            Height = 40;
            CornerRadius = new CornerRadius(9);
            Background = Theme.B(Theme.A(Theme.Text1, .04));
            BorderBrush = Theme.B(Theme.Line2);
            BorderThickness = new Thickness(1);
            Padding = new Thickness(12, 0, 4, 0);
            var g = new Grid();
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var ic = Icons.Box(Icons.Folder, 16, Theme.B(Theme.Text3));
            ic.VerticalAlignment = VerticalAlignment.Center;
            g.Children.Add(ic);
            path = Theme.Text("", 13, Theme.Text1, Theme.W(450));
            path.VerticalAlignment = VerticalAlignment.Center;
            path.Margin = new Thickness(10, 0, 10, 0);
            Grid.SetColumn(path, 1);
            g.Children.Add(path);
            Change = new Btn(BtnKind.Secondary, changeText, 30) { VerticalAlignment = VerticalAlignment.Center };
            Grid.SetColumn(Change, 2);
            g.Children.Add(Change);
            Child = g;
            path.TextTrimming = TextTrimming.CharacterEllipsis;
            SizeChanged += (s, e) => Fit();
            Change.SizeChanged += (s, e) => Fit();
        }

        public string Path_
        {
            get => full;
            set
            {
                full = value ?? "";
                path.ToolTip = full;
                Fit();
            }
        }

        void Fit()
        {
            // the space between the glyph and the button (the star column), from the field's own width
            double max = ActualWidth > 0 && Change.ActualWidth > 0
                ? ActualWidth - Padding.Left - Padding.Right - 2 - 16 - path.Margin.Left - path.Margin.Right - Change.ActualWidth
                : 250;
            path.Text = MiddleEllipsis(full, Math.Max(40, max - 2), path);
        }

        static string MiddleEllipsis(string s, double max, TextBlock tb)
        {
            if (string.IsNullOrEmpty(s) || Measure(s, tb) <= max) return s;
            // keep the last two folders ("\Programs\Gargona") and as much of the start as fits
            int cut = s.LastIndexOf('\\');
            if (cut > 0) cut = s.LastIndexOf('\\', cut - 1);
            string tail = cut > 0 ? s.Substring(cut) : s.Substring(s.Length / 2);
            for (int h = s.Length - tail.Length - 1; h >= 3; h--)
            {
                string t = s.Substring(0, h) + "…" + tail;
                if (Measure(t, tb) <= max) return t;
            }
            for (int k = tail.Length - 1; k > 4; k--)
            {
                string t = "…" + tail.Substring(tail.Length - k);
                if (Measure(t, tb) <= max) return t;
            }
            return "…" + tail;
        }

        static double Measure(string s, TextBlock tb)
        {
            var ft = new FormattedText(s, System.Globalization.CultureInfo.CurrentUICulture, FlowDirection.LeftToRight,
                new Typeface(tb.FontFamily, tb.FontStyle, tb.FontWeight, tb.FontStretch), tb.FontSize, Brushes.White, 1.0);
            return ft.WidthIncludingTrailingWhitespace;
        }
    }
}
