using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Shapes;
using Gargona.Setup.Anim;

namespace Gargona.Setup.Ui
{
    enum Phase { Intro, Welcome, Installing, Done, Error, Handoff }

    enum Variant { Fresh, Update, Reinstall, Newer, Running }

    /// <summary>What the view needs from its window (absent when rendering offscreen).</summary>
    interface ISetupHost
    {
        IntPtr Hwnd { get; }
        bool IsForeground { get; }
        void DragMove();
        void Minimize();
        void Close(int exitCode);
        void SetTaskbar(double progress, int state); // state: 0 none, 1 normal, 2 error
        void HandOff(Process app, int exitCode);
        void SetTitle(string title);
    }

    /// <summary>
    /// The whole Setup window: a 760×480 card on a transparent margin with a soft shadow, the void backdrop,
    /// the G-coil hero inside the Ouroboros ring, and five scenes (intro → welcome → installing → done / error).
    /// Every movement is a tween or a pure function of the shared clock, so the same code renders live, as
    /// snapshots and as frame sequences.
    /// </summary>
    sealed class SetupView : Grid
    {
        public const double CW = 760, CH = 480, M = 28;
        const double MarkPx = 120, RingR = 86;
        const double IntroMarkPx = 64;
        static readonly Point HeroWelcome = new Point(592, 236);
        static readonly Point HeroInstall = new Point(380, 202);
        static readonly Point HeroEnd = new Point(380, 146);
        const double HeroEndScale = .74;
        const double ColLeft = 48, ColWidth = 404, ColCenterY = 246;

        public readonly BuildInfo Info;
        public ISetupHost Host;
        public Phase Phase { get; private set; } = Phase.Intro;
        public Variant Variant { get; private set; } = Variant.Fresh;
        Variant baseVariant = Variant.Fresh;
        public Installed Existing_;
        public bool Demo;
        public double Autopilot = -1;
        public Fail DemoFail = Fail.None;
        public double DemoInstallMs = 5200;
        bool instant;
        double lastTick = -1;

        // options
        public string Dir;
        public bool DesktopShortcut, LaunchAfter = true;
        bool optionsOpen;

        // layers
        readonly Grid frame;
        readonly ScaleTransform frameScale = new ScaleTransform(1, 1);
        readonly Grid card;
        readonly Backdrop bg;
        readonly Canvas heroLayer, textLayer, chrome;

        // hero
        readonly Canvas hero;
        readonly ScaleTransform heroScale = new ScaleTransform(1, 1);
        readonly TranslateTransform heroPos = new TranslateTransform();
        readonly ScaleTransform breathe = new ScaleTransform(1, 1);
        readonly MarkView mark;
        readonly RingView ring;
        Point heroAt;
        double heroS = 1;
        Point parallax, parallaxTarget;

        // intro lockup
        readonly Canvas word;
        readonly ScaleTransform wordScale = new ScaleTransform(1, 1);
        readonly TranslateTransform wordPos = new TranslateTransform();
        readonly TextBlock[] letters = new TextBlock[7];
        readonly TranslateTransform[] letterRise = new TranslateTransform[7];
        readonly BlurEffect[] letterBlur = new BlurEffect[7];
        readonly Grid tagline;
        readonly TextBlock taglineText;
        Point introMarkAt, introWordAt, titleWordAt;
        double titleWordScale;
        readonly MarkView mini;
        readonly ScaleTransform miniScale = new ScaleTransform(1, 1);
        readonly Canvas miniHolder;
        double introStart;
        bool introRunning;
        public const double IntroFlight = 1500, IntroEnd = 2800, IntroEndCalm = 2000;
        /// <summary>The welcome column starts rising here (the mark has cleared it by then).</summary>
        const double ColIn = IntroFlight + 560;
        /// <summary>An update / reinstall / running variant skips the coil drawing: its intro starts here.</summary>
        const double QuickStart = IntroFlight - 200;

        // calm mode (Windows «Show animations» off): cross-fades instead of flights
        readonly Canvas ghostLayer;
        readonly Canvas ghostMarkHolder;
        readonly MarkView ghostMark;
        readonly Image ghostImg;
        /// <summary>Pixel density of hero snapshots for calm cross-fades (the renderer sets its --scale).</summary>
        public double SnapshotScale = 1;

        // titlebar
        readonly LangSwitch lang;
        readonly IconBtn minBtn, closeBtn;
        readonly StackPanel winBtns;

        // welcome column
        readonly StackPanel col;
        readonly Border pill;
        readonly TextBlock pillText;
        readonly TextBlock headline, sub;
        readonly Border chipsHolder;
        readonly Chip chipClaude, chip4k;
        /// <summary>Claude's MCP bridges run from the install folder (they do not block; the Core closes them).</summary>
        bool bridgesRunning;
        readonly StackPanel btnRow;
        readonly Btn primary, secondary;
        readonly TextBlock status;
        readonly Border optionsHolder;
        readonly StackPanel optionsPanel;
        readonly TextBlock optCaption, optNote;
        readonly FolderField folder;
        readonly Check chkDesktop, chkLaunch;
        double chipsH = 56, optsH = 150;

        // installing
        readonly Grid pctRow;
        readonly TextBlock pctNum, pctSign;
        readonly Grid stageA, stageB;
        readonly TextBlock stageAText, stageBText;
        bool stageAActive = true;
        int stageIdx = -1;
        readonly Grid hintRow;
        readonly TextBlock hint;
        readonly Follower follower = new Follower();
        IInstallJob job;
        int shownPct = -1;
        double busyUntil;

        // done / error
        readonly StackPanel endCol;
        readonly TextBlock endTitle, endSub;
        readonly StackPanel endBtns;
        readonly Btn endPrimary, endSecondary;
        readonly Link support;
        InstallResult result;

        // footer
        readonly TextBlock footVersion;
        readonly StackPanel footLinks;
        readonly Link footBrand, footTerms;
        readonly TextBlock footDot;

        // running app
        double waitStart = -1, nextPoll;
        bool closeRequested;

        // countdown to launch
        bool countdown;

        public SetupView(BuildInfo info, string langCode)
        {
            Info = info;
            Strings.Lang = langCode;
            Strings.Product = info.Product;
            Width = CW + 2 * M;
            Height = CH + 2 * M;
            TextOptions.SetTextFormattingMode(this, TextFormattingMode.Ideal);
            TextOptions.SetTextRenderingMode(this, TextRenderingMode.Grayscale);
            TextOptions.SetTextHintingMode(this, TextHintingMode.Animated);
            Background = Brushes.Transparent;
            Dir = info.DefaultDir;
            DesktopShortcut = info.DesktopShortcutDefault;

            // ---------- frame: shadow, card, rim ----------
            frame = new Grid { RenderTransformOrigin = new Point(.5, .5), RenderTransform = frameScale };
            Children.Add(frame);
            frame.Children.Add(new Border
            {
                Margin = new Thickness(M + 6, M + 10, M + 6, M + 2),
                CornerRadius = new CornerRadius(18),
                Background = Theme.B(Colors.Black),
                Effect = new DropShadowEffect { BlurRadius = 44, ShadowDepth = 6, Direction = 270, Opacity = .62, Color = Colors.Black, RenderingBias = RenderingBias.Quality },
            });
            card = new Grid { Margin = new Thickness(M), Width = CW, Height = CH, ClipToBounds = true };
            var clip = new RectangleGeometry(new Rect(0, 0, CW, CH), 16, 16);
            clip.Freeze();
            card.Clip = clip;
            frame.Children.Add(card);
            var rimBrush = new LinearGradientBrush { StartPoint = new Point(0, 0), EndPoint = new Point(0, 1) };
            rimBrush.GradientStops.Add(new GradientStop(Theme.A(Colors.White, .16), 0));
            rimBrush.GradientStops.Add(new GradientStop(Theme.A(Colors.White, .07), .35));
            rimBrush.GradientStops.Add(new GradientStop(Theme.A(Colors.White, .05), 1));
            rimBrush.Freeze();
            frame.Children.Add(new Border { Margin = new Thickness(M), CornerRadius = new CornerRadius(16), BorderBrush = rimBrush, BorderThickness = new Thickness(1), IsHitTestVisible = false });

            bg = new Backdrop(CW, CH);
            card.Children.Add(bg.Root);
            ghostLayer = new Canvas { Width = CW, Height = CH, IsHitTestVisible = false };
            card.Children.Add(ghostLayer);
            heroLayer = new Canvas { Width = CW, Height = CH, IsHitTestVisible = false };
            textLayer = new Canvas { Width = CW, Height = CH };
            chrome = new Canvas { Width = CW, Height = CH };
            card.Children.Add(heroLayer);
            card.Children.Add(textLayer);
            card.Children.Add(chrome);

            // ---------- hero: ring + mark ----------
            hero = new Canvas();
            var hg = new TransformGroup();
            hg.Children.Add(heroScale);
            hg.Children.Add(heroPos);
            hero.RenderTransform = hg;
            ring = new RingView(RingR);
            hero.Children.Add(ring.Root);
            var markHolder = new Canvas { RenderTransform = breathe };
            mark = new MarkView(MarkPx);
            Canvas.SetLeft(mark.Root, -MarkPx * 12.1 / 24);
            Canvas.SetTop(mark.Root, -MarkPx * 11.9 / 24);
            markHolder.Children.Add(mark.Root);
            hero.Children.Add(markHolder);
            heroLayer.Children.Add(hero);

            // calm cross-fades: a settled copy of the lock-up mark, and a snapshot of the hero
            ghostMark = new MarkView(MarkPx);
            ghostMark.Settle();
            ghostMarkHolder = new Canvas { Opacity = 0, Visibility = Visibility.Hidden };
            Canvas.SetLeft(ghostMark.Root, -MarkPx * 12.1 / 24);
            Canvas.SetTop(ghostMark.Root, -MarkPx * 11.9 / 24);
            ghostMarkHolder.Children.Add(ghostMark.Root);
            ghostLayer.Children.Add(ghostMarkHolder);
            ghostImg = new Image { Width = CW, Height = CH, Opacity = 0, Visibility = Visibility.Hidden, Stretch = Stretch.Fill };
            ghostLayer.Children.Add(ghostImg);

            // ---------- intro lockup ----------
            double wordPx = IntroMarkPx * 0.62;
            var face = new Typeface(Theme.Display, FontStyles.Normal, Theme.W(500), FontStretches.Normal);
            var ft = new FormattedText("gargona", CultureInfo.InvariantCulture, FlowDirection.LeftToRight, face, wordPx, Brushes.White, 1.0);
            double track = -0.01 * wordPx;
            word = new Canvas();
            var wg = new TransformGroup();
            wg.Children.Add(wordScale);
            wg.Children.Add(wordPos);
            word.RenderTransform = wg;
            for (int i = 0; i < 7; i++)
            {
                double x = ft.BuildHighlightGeometry(new Point(0, 0), i, 1).Bounds.Left + i * track;
                letterRise[i] = new TranslateTransform();
                letterBlur[i] = new BlurEffect { Radius = 0, KernelType = KernelType.Gaussian, RenderingBias = RenderingBias.Performance };
                letters[i] = new TextBlock
                {
                    Text = "gargona"[i].ToString(),
                    FontFamily = Theme.Display,
                    FontWeight = Theme.W(500),
                    FontSize = wordPx,
                    Foreground = Theme.B(Theme.Text1),
                    RenderTransform = letterRise[i],
                };
                Canvas.SetLeft(letters[i], x);
                Canvas.SetTop(letters[i], -ft.Baseline);
                word.Children.Add(letters[i]);
            }
            double wordW = ft.WidthIncludingTrailingWhitespace + 6 * track;
            textLayer.Children.Add(word);

            // lock-up geometry (Wordmark.tsx: gap 0.4 × mark, the ring's optical centre on the x-height middle)
            const double xh = 0.67;
            double total = IntroMarkPx + IntroMarkPx * 0.4 + wordW;
            double left = CW / 2 - total / 2;
            double mid = 214;
            introMarkAt = new Point(left + IntroMarkPx * 12.1 / 24, mid);
            introWordAt = new Point(left + IntroMarkPx * 1.4, mid + xh * wordPx / 2);
            // titlebar lock-up: an 18 px mark + 11.2 px wordmark
            double miniPx = 18;
            titleWordScale = miniPx * 0.62 / wordPx;
            double tMid = 24;
            titleWordAt = new Point(22 + miniPx * 1.4, tMid + xh * miniPx * 0.62 / 2);
            mini = new MarkView(miniPx, small: true, color: Theme.Text1);
            miniHolder = new Canvas { RenderTransform = miniScale };
            Canvas.SetLeft(mini.Root, -miniPx * 12.1 / 24);
            Canvas.SetTop(mini.Root, -miniPx * 11.9 / 24);
            miniHolder.Children.Add(mini.Root);
            Canvas.SetLeft(miniHolder, 22 + miniPx * 12.1 / 24);
            Canvas.SetTop(miniHolder, tMid);
            chrome.Children.Add(miniHolder);

            taglineText = Theme.Text(Strings.T("brand.line"), 14, Theme.Text2, Theme.W(420), lineHeight: 22);
            taglineText.HorizontalAlignment = HorizontalAlignment.Center;
            tagline = Centered(taglineText, mid + 58);
            textLayer.Children.Add(tagline);

            // ---------- titlebar ----------
            lang = new LangSwitch(langCode);
            lang.Changed += SetLang;
            Canvas.SetLeft(lang, CW - 16 - 68 - 14 - lang.Width);
            Canvas.SetTop(lang, 11);
            chrome.Children.Add(lang);
            winBtns = new StackPanel { Orientation = Orientation.Horizontal };
            minBtn = new IconBtn(Icons.Minus, Strings.T("win.min")) { RenderTransform = new TranslateTransform() };
            minBtn.Click += () => Host?.Minimize();
            closeBtn = new IconBtn(Icons.Close, Strings.T("win.close"), danger: true) { Margin = new Thickness(4, 0, 0, 0) };
            closeBtn.Click += RequestClose;
            winBtns.Children.Add(minBtn);
            winBtns.Children.Add(closeBtn);
            Canvas.SetLeft(winBtns, CW - 14 - 68);
            Canvas.SetTop(winBtns, 10);
            chrome.Children.Add(winBtns);

            // ---------- welcome column ----------
            col = new StackPanel { Width = ColWidth, RenderTransform = new TranslateTransform() };
            Canvas.SetLeft(col, ColLeft);
            textLayer.Children.Add(col);

            pill = new Border
            {
                Height = 26,
                CornerRadius = new CornerRadius(13),
                Background = Theme.B(Theme.A(Theme.Warn, .12)),
                BorderBrush = Theme.B(Theme.A(Theme.Warn, .28)),
                BorderThickness = new Thickness(1),
                Padding = new Thickness(10, 0, 12, 0),
                HorizontalAlignment = HorizontalAlignment.Left,
                Margin = new Thickness(0, 0, 0, 18),
                RenderTransform = new TranslateTransform(),
            };
            var pillRow = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
            pillRow.Children.Add(new Ellipse { Width = 6, Height = 6, Fill = Theme.B(Theme.Warn), Margin = new Thickness(0, 0, 8, 0), VerticalAlignment = VerticalAlignment.Center });
            pillText = Theme.Text("", 12, Theme.Warn, Theme.W(600));
            pillText.VerticalAlignment = VerticalAlignment.Center;
            pillRow.Children.Add(pillText);
            pill.Child = pillRow;
            col.Children.Add(pill);

            headline = Theme.Text("", 28, Theme.Text1, Theme.W(400), Theme.Display, 36);
            headline.RenderTransform = new TranslateTransform();
            col.Children.Add(headline);
            sub = Theme.Text("", 14, Theme.Text2, Theme.W(420), lineHeight: 22);
            sub.Margin = new Thickness(0, 14, 0, 0);
            sub.TextWrapping = TextWrapping.Wrap;
            sub.RenderTransform = new TranslateTransform();
            col.Children.Add(sub);

            chipsHolder = new Border { ClipToBounds = true, Height = chipsH, RenderTransform = new TranslateTransform() };
            var chips = new WrapPanel { Margin = new Thickness(0, 24, 0, 0) };
            chipClaude = new Chip(Icons.Sparkle, "");
            chip4k = new Chip(Icons.Export, "") { Margin = new Thickness(8, 0, 0, 0) };
            chips.Children.Add(chipClaude);
            chips.Children.Add(chip4k);
            chipsHolder.Child = chips;
            col.Children.Add(chipsHolder);

            btnRow = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 28, 0, 0), RenderTransform = new TranslateTransform() };
            primary = new Btn(BtnKind.Primary, "", 44, enterHint: true) { MinWidth = 168 };
            primary.Click += OnPrimary;
            secondary = new Btn(BtnKind.Ghost, "", 44, iconAfter: Icons.ChevronDown) { Margin = new Thickness(8, 0, 0, 0) };
            secondary.Click += OnSecondary;
            btnRow.Children.Add(primary);
            btnRow.Children.Add(secondary);
            col.Children.Add(btnRow);

            status = Theme.Text("", 12, Theme.Text3, Theme.W(450), lineHeight: 18);
            status.Margin = new Thickness(0, 14, 0, 0);
            status.TextWrapping = TextWrapping.Wrap;
            status.Visibility = Visibility.Collapsed;
            col.Children.Add(status);

            optionsHolder = new Border { ClipToBounds = true, Height = 0 };
            optionsPanel = new StackPanel { Margin = new Thickness(0, 22, 0, 2), RenderTransform = new TranslateTransform() };
            optCaption = Theme.Text("", 12, Theme.Text3, Theme.W(550));
            optCaption.Margin = new Thickness(0, 0, 0, 8);
            optionsPanel.Children.Add(optCaption);
            folder = new FolderField(Strings.T("btn.change"));
            folder.Change.Click += PickFolder;
            optionsPanel.Children.Add(folder);
            optNote = Theme.Text("", 12, Theme.Text3, Theme.W(450));
            optNote.Margin = new Thickness(2, 7, 0, 0);
            optNote.Visibility = Visibility.Collapsed;
            optionsPanel.Children.Add(optNote);
            chkDesktop = new Check("", DesktopShortcut) { Margin = new Thickness(0, 16, 0, 0) };
            chkDesktop.Changed += v => DesktopShortcut = v;
            optionsPanel.Children.Add(chkDesktop);
            chkLaunch = new Check("", LaunchAfter) { Margin = new Thickness(0, 12, 0, 0) };
            chkLaunch.Changed += v => LaunchAfter = v;
            optionsPanel.Children.Add(chkLaunch);
            optionsHolder.Child = optionsPanel;
            col.Children.Add(optionsHolder);

            // ---------- installing ----------
            pctNum = Theme.Text("0", 40, Theme.Text1, Theme.W(600), Theme.UiDisplay);
            Typography.SetNumeralAlignment(pctNum, FontNumeralAlignment.Tabular);
            pctSign = Theme.Text("%", 18, Theme.Text3, Theme.W(500), Theme.UiDisplay);
            pctSign.Margin = new Thickness(1, 0, 0, 5);
            pctSign.VerticalAlignment = VerticalAlignment.Bottom;
            var pr = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center };
            pr.Children.Add(pctNum);
            pr.Children.Add(pctSign);
            pctRow = Centered(pr, 316);
            textLayer.Children.Add(pctRow);
            stageAText = Theme.Text("", 14, Theme.Text2, Theme.W(450));
            stageBText = Theme.Text("", 14, Theme.Text2, Theme.W(450));
            stageA = Centered(stageAText, 372);
            stageB = Centered(stageBText, 372);
            textLayer.Children.Add(stageA);
            textLayer.Children.Add(stageB);
            hint = Theme.Text("", 12, Theme.Text3, Theme.W(450));
            hintRow = Centered(hint, 438);
            textLayer.Children.Add(hintRow);

            // ---------- done / error ----------
            endCol = new StackPanel { Width = CW, HorizontalAlignment = HorizontalAlignment.Center };
            Canvas.SetTop(endCol, 252);
            endTitle = Theme.Text("", 26, Theme.Text1, Theme.W(400), Theme.Display, 34);
            endTitle.HorizontalAlignment = HorizontalAlignment.Center;
            endTitle.TextAlignment = TextAlignment.Center;
            endTitle.RenderTransform = new TranslateTransform();
            endCol.Children.Add(endTitle);
            endSub = Theme.Text("", 14, Theme.Text2, Theme.W(420), lineHeight: 22);
            endSub.HorizontalAlignment = HorizontalAlignment.Center;
            endSub.TextAlignment = TextAlignment.Center;
            endSub.TextWrapping = TextWrapping.Wrap;
            endSub.MaxWidth = 520;
            endSub.Margin = new Thickness(0, 10, 0, 0);
            endSub.RenderTransform = new TranslateTransform();
            endCol.Children.Add(endSub);
            endBtns = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 26, 0, 0), RenderTransform = new TranslateTransform() };
            endPrimary = new Btn(BtnKind.Primary, "", 44, enterHint: true) { MinWidth = 196 };
            endPrimary.Click += OnEndPrimary;
            endSecondary = new Btn(BtnKind.Secondary, "", 44) { Margin = new Thickness(10, 0, 0, 0), MinWidth = 120 };
            endSecondary.Click += OnEndSecondary;
            endBtns.Children.Add(endPrimary);
            endBtns.Children.Add(endSecondary);
            endCol.Children.Add(endBtns);
            support = new Link("", 12) { HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 16, 0, 0), RenderTransform = new TranslateTransform() };
            support.Click += () => OpenUrl(Info.SupportUrl);
            endCol.Children.Add(support);
            textLayer.Children.Add(endCol);

            // ---------- footer ----------
            footVersion = Theme.Text("", 12, Theme.Text3, Theme.W(450));
            Typography.SetNumeralAlignment(footVersion, FontNumeralAlignment.Tabular);
            footVersion.RenderTransform = new TranslateTransform();
            Canvas.SetLeft(footVersion, ColLeft);
            Canvas.SetTop(footVersion, 444);
            chrome.Children.Add(footVersion);
            footLinks = new StackPanel { Orientation = Orientation.Horizontal, RenderTransform = new TranslateTransform() };
            footBrand = new Link("");
            footBrand.Click += () => OpenUrl(Info.SiteUrl);
            if (Info.SiteUrl == null) footBrand.Cursor = Cursors.Arrow;
            footDot = Theme.Text("  ·  ", 12, Theme.Text4, Theme.W(450));
            footTerms = new Link("");
            footTerms.Click += () => OpenUrl(Info.LegalUrl);
            footLinks.Children.Add(footBrand);
            footLinks.Children.Add(footDot);
            footLinks.Children.Add(footTerms);
            Canvas.SetTop(footLinks, 444);
            chrome.Children.Add(footLinks);

            // input
            MouseLeftButtonDown += (s, e) =>
            {
                Fx.SetKeyboardMode(false);
                if (Phase == Phase.Intro && introRunning && Clock.Now - introStart < IntroFlight - 50) { SkipIntro(); return; }
                CancelCountdown();
                Host?.DragMove();
            };
            MouseMove += (s, e) =>
            {
                var p = e.GetPosition(card);
                parallaxTarget = new Point((p.X - CW / 2) / (CW / 2), (p.Y - CH / 2) / (CH / 2));
            };
            MouseLeave += (s, e) => parallaxTarget = new Point(0, 0);
            PreviewKeyDown += OnKey;

            ApplyVariantLayout();
            ApplyTexts();
            HideAll();
        }

        static Grid Centered(UIElement child, double top)
        {
            var g = new Grid { Width = CW, RenderTransform = new TranslateTransform(), IsHitTestVisible = false };
            if (child is FrameworkElement fe) fe.HorizontalAlignment = HorizontalAlignment.Center;
            g.Children.Add(child);
            Canvas.SetLeft(g, 0);
            Canvas.SetTop(g, top);
            return g;
        }

        // ================= texts =================

        static string Versioned(string key, string v, string old) => Strings.T(key, ("v", v), ("old", old ?? "?"));

        void SetHeadline(TextBlock tb, string text)
        {
            // «Claude» is the only lilac word (DESIGN §2.2: lilac means Claude)
            tb.Inlines.Clear();
            int i = text.IndexOf("Claude", StringComparison.Ordinal);
            if (i < 0)
            {
                tb.Inlines.Add(new Run(text));
                return;
            }
            if (i > 0) tb.Inlines.Add(new Run(text.Substring(0, i)));
            tb.Inlines.Add(new Run("Claude") { Foreground = Theme.B(Theme.Agent) });
            if (i + 6 < text.Length) tb.Inlines.Add(new Run(text.Substring(i + 6)));
        }

        void ApplyTexts()
        {
            Host?.SetTitle(Strings.WindowTitle(Info));
            string v = Info.Version, old = Existing_?.Version;
            taglineText.Text = Strings.T("brand.line");
            chipClaude.Label.Text = Strings.T("chip.claude");
            chip4k.Label.Text = Strings.T("chip.4k");
            optCaption.Text = Strings.T("opt.folder");
            folder.Change.Text = Strings.T("btn.change");
            chkDesktop.Text = Strings.T("opt.desktop");
            chkLaunch.Text = Strings.T("opt.launch");
            minBtn.Name_ = Strings.T("win.min");
            closeBtn.Name_ = Strings.T("win.close");
            hint.Text = Clock.Now < busyUntil ? Strings.T("install.busy") : Strings.T("install.hint");
            pctSign.Text = Strings.PercentSign.Trim(' ');
            pctSign.Margin = new Thickness(Strings.Lang == "ru" ? 5 : 0, 0, 0, 5);
            folder.Path_ = Dir;

            switch (Variant)
            {
                case Variant.Update:
                    SetHeadline(headline, Versioned("update.title", v, old));
                    sub.Text = Versioned("update.sub", v, old);
                    primary.Text = Strings.T("btn.update");
                    secondary.Text = Strings.T("btn.options");
                    break;
                case Variant.Reinstall:
                    SetHeadline(headline, Versioned("reinstall.title", v, old));
                    sub.Text = Versioned("reinstall.sub", v, old);
                    primary.Text = Strings.T("btn.reinstall");
                    secondary.Text = Strings.T("btn.open");
                    break;
                case Variant.Newer:
                    // the newer install stays the default: Enter opens it, a downgrade is a deliberate second choice
                    SetHeadline(headline, Versioned("newer.title", v, old));
                    sub.Text = Versioned("newer.sub", v, old);
                    primary.Text = Strings.T("btn.openShort"); // the title already names the product; room for the second button
                    secondary.Text = Versioned("btn.installV", v, old);
                    break;
                case Variant.Running:
                    SetHeadline(headline, Strings.T("running.title"));
                    sub.Text = Strings.T("running.sub");
                    primary.Text = Strings.T("btn.closeApp");
                    pillText.Text = Strings.T("running.badge");
                    status.Text = waitStart >= 0 ? (Clock.Now - waitStart > 12000 ? Strings.T("running.stuck") : Strings.T("running.wait")) : "";
                    break;
                default:
                    SetHeadline(headline, Strings.T("welcome.title"));
                    sub.Text = Strings.T("welcome.sub");
                    primary.Text = Strings.T("btn.install");
                    secondary.Text = Strings.T("btn.options");
                    break;
            }
            if (Variant != Variant.Running) status.Text = bridgesRunning ? Strings.T("running.bridges") : "";
            bool fixedDir = Variant == Variant.Update || Variant == Variant.Reinstall || Variant == Variant.Newer;
            folder.Change.Enabled = !fixedDir;
            UpdateFolderNote();
            secondary.IconAfter.Visibility = Variant == Variant.Reinstall || Variant == Variant.Newer ? Visibility.Collapsed : Visibility.Visible;

            footVersion.Text = Strings.T("footer.version", ("v", Info.Version), ("size", Strings.Size(Info.UnpackedSize)));
            footBrand.Text = Strings.T("footer.brand");
            footTerms.Text = Strings.T("footer.terms");
            bool terms = Info.LegalUrl != null;
            footTerms.Visibility = terms ? Visibility.Visible : Visibility.Collapsed;
            footDot.Visibility = terms ? Visibility.Visible : Visibility.Collapsed;
            footLinks.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
            Canvas.SetLeft(footLinks, CW - 48 - footLinks.DesiredSize.Width);

            if (stageIdx >= 0) (stageAActive ? stageAText : stageBText).Text = Strings.T("stage." + stageIdx);
            ApplyEndTexts();

            // option heights depend on the language
            optionsPanel.Measure(new Size(ColWidth, double.PositiveInfinity));
            optsH = optionsPanel.DesiredSize.Height;
            if (optionsOpen && !Fx.Tw.Active("opts.h")) optionsHolder.Height = optsH;
        }

        void ApplyEndTexts()
        {
            if (Phase == Phase.Done || Phase == Phase.Handoff)
            {
                bool fresh = baseVariant == Variant.Fresh;
                endTitle.Text = Strings.T(Variant == Variant.Update || baseVariant == Variant.Update ? "done.titleUpdated" : "done.title");
                // a fresh install still has to fetch its tools (the app starts that itself); an update has them
                endSub.Text = Strings.T(fresh ? "done.sub" : "done.subUpdated");
                endPrimary.Text = Strings.T("btn.launch");
                endPrimary.Visibility = Visibility.Visible;
                endSecondary.Text = Strings.T("btn.close");
                endSecondary.Margin = new Thickness(10, 0, 0, 0);
                support.Visibility = Visibility.Collapsed;
            }
            else if (Phase == Phase.Error && result != null)
            {
                endTitle.Text = Strings.T("error.title").Replace("\n", " ");
                endSub.Text = ErrorText(result);
                switch (result.Code)
                {
                    case Fail.Payload:
                        // the same damaged file would fail again: download it anew (or, without a site, only the log)
                        endPrimary.Text = Strings.T("btn.redownload");
                        endPrimary.Visibility = Info.DownloadUrl != null ? Visibility.Visible : Visibility.Collapsed;
                        break;
                    case Fail.Disk:
                    case Fail.NotWritable:
                        endPrimary.Text = Strings.T("btn.pickFolder");
                        endPrimary.Visibility = Visibility.Visible;
                        break;
                    default:
                        endPrimary.Text = Strings.T("btn.retry");
                        endPrimary.Visibility = Visibility.Visible;
                        break;
                }
                endSecondary.Text = Strings.T("btn.log");
                endSecondary.Margin = new Thickness(endPrimary.Visibility == Visibility.Visible ? 10 : 0, 0, 0, 0);
                support.Text = Strings.T("btn.support") + "  ↗";
                support.Visibility = Info.SupportUrl != null ? Visibility.Visible : Visibility.Collapsed;
            }
        }

        string ErrorText(InstallResult r)
        {
            // a path gets a line of its own, shortened in the middle, never broken mid-way
            string dir = Strings.ShortPath(r.Dir ?? Dir);
            switch (r.Code)
            {
                case Fail.Disk: return Strings.T("error.disk", ("drive", r.Drive ?? "C:"), ("need", Strings.Size(r.Need)), ("free", Strings.Size(r.Free)));
                case Fail.NotWritable: return Strings.T(r.UserFolder ? "error.folderUser" : "error.folder", ("dir", dir));
                case Fail.CoreFailed: return r.CoreExit == 2 ? Strings.T("error.core2") : Strings.T("error.core", ("code", r.CoreExit.ToString(CultureInfo.InvariantCulture)));
                case Fail.AppRunning: return Strings.T("error.running");
                case Fail.Payload: return Strings.T("error.payload");
                case Fail.ExeMissing: return Strings.T("error.missing", ("dir", dir));
                case Fail.Launch: return Strings.T("error.launch");
                case Fail.Busy: return Strings.T("error.busy");
                default: return Strings.T("error.unexpected");
            }
        }

        void UpdateFolderNote()
        {
            bool fixedDir = Variant == Variant.Update || Variant == Variant.Reinstall || Variant == Variant.Newer;
            if (fixedDir)
            {
                optNote.Text = Strings.T("opt.folderFixed");
                optNote.Foreground = Theme.B(Theme.Text3);
                optNote.Visibility = Visibility.Visible;
            }
            else if (!instant && Host != null && Installer.IsUserFolder(Installer.NormalizeDir(Dir)))
            {
                optNote.Text = Strings.T("opt.folderUser");
                optNote.Foreground = Theme.B(Theme.Danger);
                optNote.Visibility = Visibility.Visible;
            }
            else if (!instant && Host != null && !Installer.CanWrite(Dir, false))
            {
                optNote.Text = Strings.T("opt.folderBad");
                optNote.Foreground = Theme.B(Theme.Danger);
                optNote.Visibility = Visibility.Visible;
            }
            else
            {
                optNote.Visibility = Visibility.Collapsed;
            }
        }

        void SetLang(string code)
        {
            Strings.Lang = code;
            Log.Info("language → " + code);
            Fx.Tw.To("lang.dip", 0, Motion.Fade(90), Ease.In, v => textLayer.Opacity = v, 0, textLayer.Opacity, () =>
            {
                ApplyTexts();
                Fx.Tw.To("lang.dip", 1, Motion.Fade(180), Ease.Out, v => textLayer.Opacity = v, 0, 0);
            });
        }

        // ================= animation helpers =================

        double D(double ms) => instant ? 0 : Motion.D(ms);
        double F(double ms) => instant ? 0 : Motion.Fade(ms);
        double Dl(double ms) => instant ? 0 : Motion.Reduced ? Math.Min(ms, 120) : ms;
        /// <summary>The soft backdrop glow: it drifts to its new place in calm mode too (no vestibular motion), just quicker.</summary>
        double Soft(double ms) => instant ? 0 : Motion.Reduced ? Math.Min(ms, 420) : ms;

        readonly Dictionary<object, string> keys = new Dictionary<object, string>();
        string K(object o)
        {
            if (!keys.TryGetValue(o, out var k)) keys[o] = k = "e" + keys.Count;
            return k;
        }

        static TranslateTransform TT(UIElement e)
        {
            if (e.RenderTransform is TranslateTransform t) return t;
            t = new TranslateTransform();
            e.RenderTransform = t;
            return t;
        }

        static void SetOp(UIElement e, double v)
        {
            e.Opacity = v;
            e.Visibility = v < 0.002 ? Visibility.Hidden : Visibility.Visible;
            e.IsHitTestVisible = v > 0.6;
        }

        void Op(UIElement e, double to, double dur, double delay = 0, Func<double, double> ease = null, Action done = null)
        {
            Fx.Tw.To("op." + K(e), to, F(dur), ease ?? Ease.Out, v => SetOp(e, v), Dl(delay), e.Visibility == Visibility.Visible ? e.Opacity : 0, done);
        }

        /// <summary>
        /// Enter: fade up from <paramref name="dy"/> px. Exit: fade and drift up a little. Calm mode keeps the
        /// fades and a small rise (≤ 8 px: not vestibular motion), so screens still cross-fade instead of blinking.
        /// </summary>
        void Rise(UIElement e, bool show, double delay = 0, double dy = 14, double dur = 560)
        {
            var t = TT(e);
            bool calm = Motion.Reduced;
            double rise = calm ? Math.Min(dy, 8) : dy;
            double moveDur = instant ? 0 : dur;
            if (show)
            {
                bool hidden = e.Visibility != Visibility.Visible || e.Opacity < 0.01;
                if (hidden && !instant) t.Y = rise;
                Op(e, 1, dur * .85, delay);
                Fx.Tw.To("ty." + K(e), 0, moveDur, Ease.Out, v => t.Y = v, Dl(delay), t.Y);
            }
            else
            {
                Op(e, 0, dur * .45, delay, Ease.In);
                Fx.Tw.To("ty." + K(e), -rise * .5, moveDur * .45, Ease.In, v => t.Y = v, Dl(delay), t.Y);
            }
        }

        /// <summary>Calm mode: the hero as it looks now, left behind as a picture that fades out (a cross-fade with its new place).</summary>
        void GhostHero()
        {
            try
            {
                int pw = (int)Math.Ceiling(CW * SnapshotScale), ph = (int)Math.Ceiling(CH * SnapshotScale);
                var rtb = new System.Windows.Media.Imaging.RenderTargetBitmap(pw, ph, 96 * SnapshotScale, 96 * SnapshotScale, PixelFormats.Pbgra32);
                rtb.Render(heroLayer);
                rtb.Freeze();
                ghostImg.Source = rtb;
                SetOp(ghostImg, hero.Opacity);
                Fx.Tw.To("hero.ghost", 0, 220, Ease.In, v => SetOp(ghostImg, v), 0, hero.Opacity, () => ghostImg.Source = null);
            }
            catch (Exception e)
            {
                Log.Error("calm cross-fade", e);
            }
        }

        void MoveHero(Point to, double scale, double dur, double delay = 0, Func<double, double> ease = null)
        {
            if (Motion.Reduced && !instant)
            {
                // calm: no travel. The hero's picture fades out where it was while the hero fades in at its
                // new place, growing from 92 % (the two overlap: nothing ever blinks to black).
                Fx.Tw.Set("hero", 1, _ => { });
                GhostHero();
                heroAt = to;
                Fx.Tw.To("hero.fade", 1, 360, Ease.Out, v => hero.Opacity = v, 60, 0);
                Fx.Tw.To("hero.calmS", 1, 320, Ease.Out, k => heroS = scale * (0.92 + 0.08 * k), 60, 0);
                heroS = scale * 0.92;
                hero.Opacity = 0;
                return;
            }
            var from = heroAt;
            double s0 = heroS;
            Fx.Tw.To("hero", 1, D(dur), ease ?? Ease.InOut, k =>
            {
                heroAt = new Point(Ease.Lerp(from.X, to.X, k), Ease.Lerp(from.Y, to.Y, k));
                heroS = Ease.Lerp(s0, scale, k);
            }, Dl(delay), 0);
        }

        /// <summary>The close button hides while installing; minimise slides into its place.</summary>
        void CloseVisible(bool on, double delay = 0)
        {
            Op(closeBtn, on ? 1 : 0, on ? 300 : 200, delay);
            var t = (TranslateTransform)minBtn.RenderTransform;
            Num("min.x", on ? 0 : 36, 360, v => t.X = v, t.X, on ? delay : 120, Ease.InOut);
        }

        void Num(string key, double to, double dur, Action<double> set, double from, double delay = 0, Func<double, double> ease = null) =>
            Fx.Tw.To(key, to, D(dur), ease ?? Ease.Out, set, Dl(delay), from);

        /// <summary>A backdrop value (glow position, intensity): it glides in calm mode too, only quicker.</summary>
        void Glow(string key, double to, double dur, Action<double> set, double from, double delay = 0, Func<double, double> ease = null) =>
            Fx.Tw.To(key, to, Soft(dur), ease ?? Ease.Out, set, Dl(delay), from);

        void HideAll()
        {
            foreach (var e in new UIElement[] { word, tagline, col, footVersion, footLinks, lang, winBtns, miniHolder, pctRow, stageA, stageB, hintRow, endCol })
                SetOp(e, 0);
            foreach (var l in letters) l.Opacity = 0;
            ring.Root.Opacity = 0;
            ring.Badge(0, 0, false);
            ring.TrackReveal = 0;
            ring.OrbitOpacity = 0;
            ring.Mode = 0;
            ring.Progress = 0;
        }

        // ================= scenes =================

        /// <summary>Starts the live intro (or a static one when animations are off).</summary>
        public void StartIntro()
        {
            Phase = Phase.Intro;
            // an update / reinstall / «close Gargona first» opens on the drawn lock-up: the brand moment once is enough
            introStart = Clock.Now - (Variant != Variant.Fresh ? QuickStart : 0);
            introRunning = true;
            IntroAt(Clock.Now - introStart);
        }

        void SkipIntro()
        {
            if (Phase != Phase.Intro) return;
            double t = Clock.Now - introStart;
            if (t < IntroFlight - 50) introStart = Clock.Now - (IntroFlight - 50);
        }

        /// <summary>
        /// Intro + flight + welcome entrance as one pure function of time: the coil draws itself (app boot,
        /// §5.1), «gargona» rises letter by letter, the line fades in. Then the two part ways without ever
        /// crossing: the mark leaves first, dipping below the word's baseline on its way to the ring on the
        /// right; the word first lifts towards the titlebar (shrinking) and only then slides left. The welcome
        /// column rises once the mark has cleared it (<see cref="ColIn"/>).
        /// Calm mode (Windows «Show animations» off): the coil still draws itself; then the lock-up and the
        /// welcome cross-fade with an overlap (the lock-up's mark fades out where it is while the ring and the
        /// mark fade in at their place, growing from 92 %) — no flights, nothing blinks to black.
        /// </summary>
        public void IntroAt(double t)
        {
            bool calm = Motion.Reduced;
            MarkView.Calm = calm;
            const double F = IntroFlight;
            // --- draw ---
            mark.Intro(t);
            for (int i = 0; i < 7; i++)
            {
                double k = Ease.Seg(t, MarkView.TWord + i * 28, calm ? 320 : 480);
                double e = Ease.Out(k);
                letters[i].Opacity = calm ? e : k <= 0 ? 0 : Math.Min(1, k * 1.6);
                letterRise[i].Y = calm ? 0 : 8 * (1 - e);
                double blur = calm ? 0 : 3 * (1 - e);
                letters[i].Effect = blur > 0.05 && blur < 2.99 ? letterBlur[i] : null;
                letterBlur[i].Radius = blur;
            }
            double lk = Ease.Seg(t, MarkView.TLine, 380);
            SetOp(tagline, Ease.Out(lk) * (1 - Ease.Seg(t, F, calm ? 200 : 180)));
            TT(tagline).Y = calm ? 0 : 4 * (1 - Ease.Out(lk));

            // bloom behind the mark (gb-bloom keyframes), then it hands over to the ring glow
            double bloom = t < MarkView.TSpark ? 0.18 * t / MarkView.TSpark
                : t < MarkView.THead ? Ease.Lerp(.18, .85, (t - MarkView.TSpark) / (MarkView.THead - MarkView.TSpark))
                : t < F ? Ease.Lerp(.85, .45, (t - MarkView.THead) / (F - MarkView.THead))
                : .45 * (1 - Ease.Seg(t, F, calm ? 360 : 700));
            bg.Bloom = bloom;
            double s0 = IntroMarkPx / MarkPx;
            bg.Intensity = Ease.Lerp(.55, 1, Ease.Seg(t, 300, 1800));

            if (calm)
            {
                double outK = Ease.Seg(t, F, 220);                       // the lock-up leaves…
                double inK = Ease.Out(Ease.Seg(t, F + 80, 360));         // …while the welcome arrives (overlap)
                bool moved = t >= F;
                heroAt = moved ? HeroWelcome : introMarkAt;
                heroS = moved ? 0.92 + 0.08 * Ease.Out(Ease.Seg(t, F + 80, 320)) : s0;
                hero.Opacity = moved ? inK : 1;
                SetOp(ghostMarkHolder, moved ? 1 - outK : 0);
                ghostMarkHolder.RenderTransform = new MatrixTransform(s0, 0, 0, s0, introMarkAt.X, introMarkAt.Y);
                bg.BloomAt = moved ? HeroWelcome : introMarkAt;
                bg.BloomSize = 1;
                bg.Focus = new Point(Ease.Lerp(CW / 2, HeroWelcome.X, inK), Ease.Lerp(CH / 2 - 10, HeroWelcome.Y, inK));
                bg.Quiet = inK;
                // the word: fades out at the lock-up, back in at the titlebar once it is gone
                bool wordMoved = t >= F + 200;
                double wk = wordMoved ? Ease.Out(Ease.Seg(t, F + 200, 300)) : 1 - Ease.Seg(t, F, 200);
                SetOp(word, wk);
                double ws = wordMoved ? titleWordScale : 1;
                wordScale.ScaleX = wordScale.ScaleY = ws;
                wordPos.X = wordMoved ? titleWordAt.X : introWordAt.X;
                wordPos.Y = wordMoved ? titleWordAt.Y : introWordAt.Y;
                SetOp(miniHolder, wordMoved ? wk : 0);
                miniScale.ScaleX = miniScale.ScaleY = 1;
                ring.Root.Opacity = inK;
                ring.TrackReveal = moved ? 1 : 0;
                ring.OrbitOpacity = Ease.Seg(t, F + 200, 500);
                ring.CometOpacity = RestComet;
                foreach (var e in new UIElement[] { col, lang, winBtns, footVersion, footLinks })
                {
                    SetOp(e, inK);
                    TT(e).Y = 6 * (1 - inK);
                }
                foreach (UIElement child in col.Children)
                {
                    if (child.Visibility == Visibility.Collapsed || child == optionsHolder) continue;
                    child.Opacity = 1;
                    TT(child).Y = 0;
                }
                return;
            }

            // --- flight: the mark first, below the word's baseline; the word lifts, then slides ---
            SetOp(ghostMarkHolder, 0);
            double mx = Ease.InOut(Ease.Seg(t, F, 760));
            double dip = 36 * Ease.Out(Ease.Seg(t, F, 260)) * (1 - Ease.InOut(Ease.Seg(t, F + 260, 500)));
            heroAt = new Point(Ease.Lerp(introMarkAt.X, HeroWelcome.X, mx), Ease.Lerp(introMarkAt.Y, HeroWelcome.Y, mx) + dip);
            heroS = Ease.Lerp(s0, 1, Ease.Smooth(mx));
            hero.Opacity = 1;
            bg.BloomAt = heroAt;
            bg.BloomSize = Ease.Lerp(1, 1.25, mx);
            bg.Focus = new Point(Ease.Lerp(CW / 2, HeroWelcome.X, mx), Ease.Lerp(CH / 2 - 10, HeroWelcome.Y, mx));
            bg.Quiet = Ease.Seg(t, F, 700);

            double wy = Ease.Out(Ease.Seg(t, F + 40, 380));
            double wx = Ease.InOut(Ease.Seg(t, F + 120, 560));
            double wsK = Ease.Out(Ease.Seg(t, F + 40, 520));  // it shrinks while it lifts, then slides small
            SetOp(word, 1);
            wordScale.ScaleX = wordScale.ScaleY = Ease.Lerp(1, titleWordScale, wsK);
            wordPos.X = Ease.Lerp(introWordAt.X, titleWordAt.X, wx);
            wordPos.Y = Ease.Lerp(introWordAt.Y, titleWordAt.Y, wy);

            double mk = Ease.Seg(t, F + 560, 260);
            SetOp(miniHolder, mk);
            miniScale.ScaleX = miniScale.ScaleY = 0.6 + 0.4 * Ease.Out(mk);

            // the ring draws around the arriving mark
            ring.Root.Opacity = Ease.Seg(t, F + 420, 300);
            ring.TrackReveal = Ease.Out(Ease.Seg(t, F + 460, 900));
            ring.OrbitOpacity = Ease.Seg(t, F + 940, 600);
            ring.CometOpacity = RestComet;

            // welcome entrance (the only stagger: 45 ms), after the mark has left the column
            Stagger(col, t, ColIn);
            Stagger(lang, t, ColIn + 100, 6);
            Stagger(winBtns, t, ColIn + 100, 6);
            Stagger(footVersion, t, ColIn + 200, 8);
            Stagger(footLinks, t, ColIn + 200, 8);
            int idx = 0;
            foreach (UIElement child in col.Children)
            {
                if (child.Visibility == Visibility.Collapsed || child == optionsHolder || child == status) continue;
                double ck = Ease.Out(Ease.Seg(t, ColIn + idx * 45, 560));
                child.Opacity = Math.Min(1, ck * 1.2);
                TT(child).Y = 14 * (1 - ck);
                idx++;
            }
            if (status.Visibility == Visibility.Visible)
            {
                double ck = Ease.Out(Ease.Seg(t, ColIn + idx * 45, 560));
                status.Opacity = Math.Min(1, ck * 1.2);
                TT(status).Y = 14 * (1 - ck);
            }
        }

        /// <summary>The idle comet on the ring is a quiet glint (on a still screenshot it must not read as progress).</summary>
        const double RestComet = .35;

        static void Stagger(UIElement e, double t, double start, double dy = 0)
        {
            double k = Ease.Out(Ease.Seg(t, start, 560));
            SetOp(e, k);
            if (dy > 0) TT(e).Y = dy * (1 - k);
        }

        /// <summary>
        /// Test hook (--frames intro --check-overlap): the bounding boxes of the mark, the wordmark and every
        /// visible welcome element at this moment; a non-empty result names what overlaps the mark.
        /// </summary>
        public string IntroOverlaps(double t)
        {
            IntroAt(t);
            PlaceColumn();
            UpdateLayout();
            // the coil fills ~80 % of its 24-unit box
            double half = MarkPx * heroS * 0.4;
            var markBox = new Rect(heroAt.X - half, heroAt.Y - half, 2 * half, 2 * half);
            var hits = new List<string>();
            double wordPx = IntroMarkPx * 0.62, ws = wordScale.ScaleX;
            if (word.Opacity > 0.05)
            {
                var wb = new Rect(wordPos.X, wordPos.Y - 0.62 * wordPx * ws, letters[6].ActualWidth > 0 ? (Canvas.GetLeft(letters[6]) + letters[6].ActualWidth) * ws : 200 * ws, (0.62 + 0.24) * wordPx * ws);
                if (wb.IntersectsWith(markBox)) hits.Add("word");
            }
            if (col.Opacity > 0.05)
            {
                foreach (UIElement child in col.Children)
                {
                    if (!(child is FrameworkElement fe) || child.Visibility != Visibility.Visible || child.Opacity <= 0.05 || fe.ActualHeight <= 0) continue;
                    var b = fe.TransformToAncestor(card).TransformBounds(new Rect(0, 0, ContentWidth(fe), fe.ActualHeight));
                    if (b.IntersectsWith(markBox)) hits.Add(child == headline ? "headline" : child == sub ? "subtitle" : child == chipsHolder ? "chips" : child == btnRow ? "buttons" : "column");
                }
            }
            return hits.Count == 0 ? null : string.Join(",", hits) + $" (mark {markBox.Left:0},{markBox.Top:0} {markBox.Width:0}px)";
        }

        static double ContentWidth(FrameworkElement fe)
        {
            if (fe is TextBlock tb)
            {
                tb.Measure(new Size(ColWidth, double.PositiveInfinity));
                return Math.Min(fe.ActualWidth, tb.DesiredSize.Width);
            }
            if (fe is Border b && b.Child is FrameworkElement inner)
            {
                inner.Measure(new Size(ColWidth, double.PositiveInfinity));
                return Math.Min(fe.ActualWidth, inner.DesiredSize.Width + b.Padding.Left + b.Padding.Right);
            }
            if (fe is Panel p)
            {
                p.Measure(new Size(ColWidth, double.PositiveInfinity));
                return Math.Min(fe.ActualWidth, p.DesiredSize.Width);
            }
            return fe.ActualWidth;
        }

        void EndIntro()
        {
            Log.Info("intro → welcome");
            IntroAt(IntroEnd + 1000);
            introRunning = false;
            foreach (var l in letters) l.Effect = null;
            Phase = Phase.Welcome;
            mark.Settle();
            bg.Bloom = 0;
            if (Variant == Variant.Running) StartRunningPoll();
            if (Host != null) Keyboard.Focus(primary);
            if (Autopilot >= 0 && Host != null)
            {
                Log.Info("autopilot: primary in " + Autopilot + " ms");
                Fx.Tw.To("autopilot", 1, 0, null, _ => { }, Autopilot, 0, () => { primary.Pulse(); OnPrimary(); });
            }
        }

        /// <summary>Picks the welcome variant from the machine state (existing install, running app).</summary>
        public void DetectVariant()
        {
            Existing_ = Existing.Detect(Info);
            baseVariant = Variant.Fresh;
            if (Existing_ != null)
            {
                int c = Existing.CompareVersions(Info.Version, Existing_.Version);
                baseVariant = c > 0 ? Variant.Update : c == 0 ? Variant.Reinstall : Variant.Newer;
                Dir = Existing_.Dir;
                Log.Info($"existing install: {Existing_.Version} in {Existing_.Dir} ({Existing_.Source}) → {baseVariant}");
            }
            Variant = baseVariant;
            var running = Existing.Running(Info, Existing_?.Dir ?? Dir);
            bridgesRunning = running.Bridges.Count > 0;
            if (running.Blocking || bridgesRunning) Log.Info($"{Info.Exe} runs from the install folder: {running}");
            if (running.Blocking) Variant = Variant.Running;
            ApplyVariantLayout();
            ApplyTexts();
        }

        /// <summary>Presets from the command line (--dir, --no-desktop-shortcut, --no-launch).</summary>
        public void ApplyOptions(string dir, bool? desktop, bool? launch)
        {
            if (!string.IsNullOrWhiteSpace(dir) && Variant != Variant.Update && Variant != Variant.Reinstall && Variant != Variant.Newer)
            {
                try { Dir = Installer.SafeTarget(Info, dir); } catch { }
            }
            if (desktop.HasValue) { DesktopShortcut = desktop.Value; chkDesktop.Value = desktop.Value; }
            if (launch.HasValue) { LaunchAfter = launch.Value; chkLaunch.Value = launch.Value; }
            folder.Path_ = Dir;
            UpdateFolderNote();
        }

        /// <summary>For snapshots and the demo: force a variant.</summary>
        public void ForceVariant(Variant v, string oldVersion = null)
        {
            if (oldVersion != null) Existing_ = new Installed { Dir = Info.DefaultDir, Version = oldVersion, ExeName = Info.Exe, Source = "demo" };
            baseVariant = v == Variant.Running ? Variant.Fresh : v;
            Variant = v;
            ApplyVariantLayout();
            ApplyTexts();
        }

        void ApplyVariantLayout()
        {
            bool running = Variant == Variant.Running;
            pill.Visibility = running ? Visibility.Visible : Visibility.Collapsed;
            chipsHolder.Visibility = running ? Visibility.Collapsed : Visibility.Visible;
            secondary.Visibility = running ? Visibility.Collapsed : Visibility.Visible;
            status.Visibility = running || bridgesRunning ? Visibility.Visible : Visibility.Collapsed;
            if (running && optionsOpen) SetOptions(false);
            // «Открыть» + «Всё равно установить 0.2.0» share the column: the short primary gives way
            primary.MinWidth = Variant == Variant.Newer ? 112 : 168;
            primary.Enabled = true;
            primary.Slit = 0;
        }

        /// <summary>Welcome (fresh / update / reinstall / newer / running), from any scene.</summary>
        public void ShowWelcome(bool openOptions = false)
        {
            var prev = Phase;
            Phase = Phase.Welcome;
            CancelCountdown();
            ApplyVariantLayout();
            ApplyTexts();
            ring.ArcColor = Theme.Text1; // a system process: white (ВЗ.28)
            if (prev != Phase.Welcome)
            {
                Rise(endCol, false);
                Rise(pctRow, false);
                Op(stageA, 0, 200);
                Op(stageB, 0, 200);
                Op(hintRow, 0, 200);
                Num("ring.mode", 0, 500, v => ring.Mode = v, ring.Mode);
                Num("ring.badge", 0, 260, v => ring.Badge(v, 1, result != null && !result.Ok), Fx.Tw.Get("ring.badge", 0), 0, Ease.In);
                Num("ring.comet", RestComet, 400, v => ring.CometOpacity = v, ring.CometOpacity);
                Num("ring.orbit", 1, 600, v => ring.OrbitOpacity = v, ring.OrbitOpacity, 300);
                Num("ring.track", 1, 10, v => ring.TrackReveal = v, ring.TrackReveal);
                Num("ring.op", 1, 300, v => ring.Root.Opacity = v, ring.Root.Opacity);
                MoveHero(HeroWelcome, 1, 720, 80);
                Glow("bg.focusX", HeroWelcome.X, 900, v => bg.Focus = new Point(v, bg.Focus.Y), bg.Focus.X, 0, Ease.InOut);
                Glow("bg.focusY", HeroWelcome.Y, 900, v => bg.Focus = new Point(bg.Focus.X, v), bg.Focus.Y, 0, Ease.InOut);
                Glow("bg.int", 1, 900, v => bg.Intensity = v, bg.Intensity);
                Num("bg.swirl", 0, 900, v => bg.Swirl = v, bg.Swirl);
                Glow("bg.quiet", 1, 700, v => bg.Quiet = v, bg.Quiet);
                Rise(col, true, 260);
                foreach (UIElement child in col.Children) { child.Opacity = 1; TT(child).Y = 0; }
                Rise(footVersion, true, 360, 8);
                Rise(footLinks, true, 360, 8);
                Op(lang, 1, 300, 300);
                Op(winBtns, 1, 300, 300);
                CloseVisible(true, 300);
                Op(miniHolder, 1, 300);
                SetOp(word, 1);
                Host?.SetTaskbar(0, 0);
            }
            if (openOptions && !optionsOpen && Variant != Variant.Running) SetOptions(true);
            if (Variant == Variant.Running) StartRunningPoll();
            if (!instant && Host != null) Keyboard.Focus(primary);
        }

        void SetOptions(bool open)
        {
            optionsOpen = open;
            optionsPanel.Measure(new Size(ColWidth, double.PositiveInfinity));
            optsH = optionsPanel.DesiredSize.Height;
            double dur = 420;
            Num("opts.h", open ? optsH : 0, dur, v => optionsHolder.Height = Math.Max(0, v), optionsHolder.ActualHeight > 0 || optionsHolder.Height > 0 ? optionsHolder.Height : 0, 0, Ease.Out);
            Num("chips.h", open ? 0 : chipsH, dur, v => chipsHolder.Height = Math.Max(0, v), chipsHolder.Height, 0, Ease.Out);
            Op(chipsHolder, open ? 0 : 1, open ? 160 : 320, open ? 0 : 120);
            var pt = TT(optionsPanel);
            if (open && !instant) pt.Y = -8;
            Num("opts.y", open ? 0 : -8, dur, v => pt.Y = v, pt.Y);
            Op(optionsPanel, open ? 1 : 0, open ? 360 : 160, open ? 80 : 0);
            Num("chev", open ? 180 : 0, 260, v => ((RotateTransform)secondary.IconAfter.RenderTransform).Angle = v, ((RotateTransform)secondary.IconAfter.RenderTransform).Angle, 0, Ease.Out);
            if (open) UpdateFolderNote();
        }

        void PickFolder()
        {
            if (Host == null) return;
            string start = Directory.Exists(Dir) ? Dir : System.IO.Path.GetDirectoryName(Dir);
            string picked = Native.PickFolder(Host.Hwnd, start, Strings.T("picker.title"), Strings.T("picker.ok"));
            if (picked == null) return;
            // a folder with other files in it gets a «<Product>» subfolder (an uninstall must never touch them)
            Dir = Installer.SafeTarget(Info, picked);
            Log.Info("install folder → " + Dir);
            folder.Path_ = Dir;
            UpdateFolderNote();
            optionsPanel.Measure(new Size(ColWidth, double.PositiveInfinity));
            optsH = optionsPanel.DesiredSize.Height;
            if (optionsOpen) Num("opts.h", optsH, 200, v => optionsHolder.Height = v, optionsHolder.Height);
        }

        void OnPrimary()
        {
            if (Phase != Phase.Welcome) return;
            if (Variant == Variant.Running) { RequestCloseApp(); return; }
            if (Variant == Variant.Newer) { LaunchExisting(); return; }
            StartInstall();
        }

        void OnSecondary()
        {
            if (Phase != Phase.Welcome) return;
            if (Variant == Variant.Reinstall) { LaunchExisting(); return; }
            if (Variant == Variant.Newer) { StartInstall(); return; }
            SetOptions(!optionsOpen);
        }

        // ---------- installing ----------

        public void StartInstall(IInstallJob forced = null)
        {
            if (Phase == Phase.Installing) return;
            if (forced == null && !Demo)
            {
                if (Existing.Running(Info, Dir).Blocking)
                {
                    Variant = Variant.Running;
                    ShowWelcome();
                    return;
                }
            }
            var opts = new InstallOptions { Dir = Dir, DesktopShortcut = DesktopShortcut, Launch = LaunchAfter };
            job = forced ?? (Demo ? (IInstallJob)new FakeInstallJob(Info, DemoInstallMs, DemoFail) : new InstallJob(Info, opts));
            Log.Info("install started" + (Demo ? " (demo)" : ""));
            job.Start();
            ShowInstalling();
        }

        public void ShowInstalling(double fixedProgress = -1)
        {
            Phase = Phase.Installing;
            CancelCountdown();
            follower.X = Math.Max(0, fixedProgress);
            follower.V = 0;
            shownPct = -1;
            stageIdx = -1;
            result = null;
            ring.ArcColor = Theme.Text1; // a system process: white (ВЗ.28)
            ring.Progress = follower.X;

            // the welcome column leaves (staggered), chrome quiets down
            int i = 0;
            foreach (UIElement child in col.Children)
            {
                if (child.Visibility != Visibility.Visible) continue;
                Rise(child, false, i++ * 35, 16, 420);
            }
            Op(col, 0, 300, 220, Ease.In);
            Rise(endCol, false, 0, 10, 360);
            Rise(footVersion, false, 0, 6, 300);
            Rise(footLinks, false, 0, 6, 300);
            Op(lang, 0, 200);
            CloseVisible(false);
            Num("ring.badge", 0, 200, v => ring.Badge(v, v, false), 0);
            ring.Badge(0, 0, false);
            ring.Flash(0);
            Num("ring.op", 1, 200, v => ring.Root.Opacity = v, ring.Root.Opacity);
            Num("ring.track", 1, 10, v => ring.TrackReveal = v, ring.TrackReveal);
            Num("ring.mode", 1, 560, v => ring.Mode = v, ring.Mode, 120, Ease.InOut);
            Num("ring.comet", 1, 300, v => ring.CometOpacity = v, ring.CometOpacity);
            MoveHero(HeroInstall, 1.04, 760, 60);
            Glow("bg.focusX", HeroInstall.X, 1000, v => bg.Focus = new Point(v, bg.Focus.Y), bg.Focus.X, 0, Ease.InOut);
            Glow("bg.focusY", HeroInstall.Y, 1000, v => bg.Focus = new Point(bg.Focus.X, v), bg.Focus.Y, 0, Ease.InOut);
            Glow("bg.int", 1.12, 1000, v => bg.Intensity = v, bg.Intensity);
            Num("bg.swirl", 1, 1800, v => bg.Swirl = v, bg.Swirl, 200, Ease.InOut);
            Glow("bg.quiet", 0, 800, v => bg.Quiet = v, bg.Quiet);
            Num("ring.bezel", 1, 300, v => ring.BezelLit = v, ring.BezelLit);
            bg.SwirlCenter = HeroInstall;
            bg.SwirlRadius = RingR * 1.04;

            pctNum.Text = ((int)Math.Floor(follower.X * 100)).ToString(CultureInfo.InvariantCulture);
            // the counter appears once the ring has arrived around the mark
            Rise(pctRow, true, 560, 12, 620);
            SetStage(StageOf(follower.X), true);
            hint.Text = Strings.T("install.hint");
            Rise(hintRow, true, 800, 6, 600);
            Host?.SetTaskbar(follower.X, 1);
        }

        /// <summary>The real phases of <see cref="InstallJob"/>: 0–12 % verify the Core, 12–92 % the Core copies, 93–96 % check, then shortcuts.</summary>
        static int StageOf(double p) => p < .12 ? 0 : p < .93 ? 1 : p < .96 ? 2 : 3;

        /// <summary>The caption under the percent: the old one leaves (160 ms) before the new one rises (150 ms later) — never two at once.</summary>
        void SetStage(int idx, bool first = false)
        {
            if (idx == stageIdx) return;
            stageIdx = idx;
            var outEl = stageAActive ? stageA : stageB;
            var inEl = stageAActive ? stageB : stageA;
            var inText = stageAActive ? stageBText : stageAText;
            stageAActive = !stageAActive;
            inText.Text = Strings.T("stage." + idx);
            var to = TT(outEl);
            var ti = TT(inEl);
            if (!first)
            {
                Fx.Tw.To("op." + K(outEl), 0, F(160), Ease.In, v => SetOp(outEl, v), 0, outEl.Opacity);
                Fx.Tw.To("ty." + K(outEl), -6, instant ? 0 : 160, Ease.In, v => to.Y = v, 0, to.Y);
            }
            else SetOp(outEl, 0);
            SetOp(inEl, 0);
            if (!instant) ti.Y = 6;
            double delay = instant ? 0 : first ? 620 : 150;
            Fx.Tw.To("op." + K(inEl), 1, F(260), Ease.Out, v => SetOp(inEl, v), delay, 0);
            Fx.Tw.To("ty." + K(inEl), 0, instant ? 0 : 260, Ease.Out, v => ti.Y = v, delay, ti.Y);
        }

        void TickInstalling(double dt)
        {
            if (job == null) return;
            bool finished = job.Finished;
            var r = finished ? job.Result : null;
            double target = job.Progress;
            if (finished && r != null && r.Ok) target = 1;
            // the ring fills smoothly in both modes: progress is information, not decoration
            {
                double before = follower.X;
                follower.Step(target, dt, target >= 1 ? 9 : 5.5);
                // once the Core is done, glide the last percents in instead of crawling
                if (target >= 1) follower.X = Math.Min(1, Math.Max(follower.X, before + 0.3 * dt / 1000));
            }
            ring.Progress = follower.X;
            int pct = (int)Math.Floor(follower.X * 100 + 1e-6);
            if (pct != shownPct)
            {
                shownPct = pct;
                pctNum.Text = pct.ToString(CultureInfo.InvariantCulture);
                Host?.SetTaskbar(follower.X, 1);
            }
            // once the Core is done the counter only glides to 100 % and the done scene follows: no new caption
            if (!(finished && r != null && r.Ok)) SetStage(StageOf(follower.X));
            bg.Intensity = 1.0 + 0.25 * follower.X;
            if (busyUntil > 0 && Clock.Now > busyUntil)
            {
                busyUntil = 0;
                hint.Text = Strings.T("install.hint");
            }
            if (finished && r != null)
            {
                if (!r.Ok) ShowError(r);
                else if (follower.X >= 0.9995) ShowDone(r);
            }
        }

        /// <summary>Alt+F4 during the install: say why the window stays.</summary>
        public void NudgeBusy()
        {
            busyUntil = Clock.Now + 2600;
            hint.Text = Strings.T("install.busy");
            Num("hint.pulse", 1, 600, v => hintRow.Opacity = 0.55 + 0.45 * Math.Abs(Math.Sin(v * Math.PI * 2)), 0);
        }

        // ---------- done ----------

        public void ShowDone(InstallResult r)
        {
            Phase = Phase.Done;
            result = r;
            ring.Progress = 1;
            follower.X = 1;
            pctNum.Text = "100";
            Host?.SetTaskbar(1, 0);
            if (Host != null && !Host.IsForeground) Native.Flash(Host.Hwnd);

            // the ouroboros closes: flash, the head dissolves, the badge pops with a drawn check
            Num("ring.flash", 1, 1000, v => ring.Flash(v), 0, 0, Ease.Linear);
            Num("ring.comet", 0, 520, v => ring.CometOpacity = v, ring.CometOpacity, 120);
            Glow("bg.int", 1.45, 260, v => bg.Intensity = v, bg.Intensity, 0, Ease.Out);
            Glow("bg.int2", 1, 1100, v => bg.Intensity = 1.45 - 0.5 * v, 0, 280, Ease.Std);
            Num("ring.badge", 1, 560, v => ring.Badge(v, Fx.Tw.Get("ring.check", 0), false), 0, 200, Ease.Linear);
            // the check draws while the badge is still popping (an empty green disc reads as nothing)
            Num("ring.check", 1, 380, v => ring.Badge(Fx.Tw.Get("ring.badge", 1), v, false), 0, 220, Ease.Out);
            Rise(pctRow, false, 160, 10, 320);
            Op(stageA, 0, 200, 120);
            Op(stageB, 0, 200, 120);
            Op(hintRow, 0, 200, 120);
            MoveHero(HeroEnd, HeroEndScale, 720, 300);
            Glow("bg.focusY", HeroEnd.Y, 900, v => bg.Focus = new Point(bg.Focus.X, v), bg.Focus.Y, 300, Ease.InOut);
            Num("bg.swirl", 0.25, 1400, v => bg.Swirl = v, bg.Swirl, 300);
            Glow("bg.swirlY", HeroEnd.Y, 900, v => bg.SwirlCenter = new Point(HeroEnd.X, v), bg.SwirlCenter.Y, 300, Ease.InOut);
            bg.SwirlRadius = RingR * HeroEndScale;

            ApplyEndTexts();
            endSecondary.Visibility = Visibility.Visible;
            ShowEnd(720);
            CloseVisible(true, 720);
            Op(lang, 0, 10);
            if (!instant) Fx.Tw.To("done.focus", 1, 0, null, _ => { }, 900, 0, () => Keyboard.Focus(endPrimary));
            if (LaunchAfter && !instant)
            {
                countdown = true;
                Fx.Tw.To("countdown", 1, Motion.Reduced ? 2200 : 2800, Ease.Linear, v => { if (countdown) endPrimary.Slit = v; }, 1150, 0, () =>
                {
                    if (countdown && Phase == Phase.Done) Launch();
                });
            }
            Log.Info("done");
        }

        void ShowEnd(double delay)
        {
            if (!instant)
                foreach (UIElement e in new UIElement[] { endTitle, endSub, endBtns, support }) SetOp(e, 0);
            SetOp(endCol, 1);
            Rise(endTitle, true, delay, 14, 620);
            Rise(endSub, true, delay + 60, 14, 620);
            Rise(endBtns, true, delay + 120, 14, 620);
            if (support.Visibility == Visibility.Visible) Rise(support, true, delay + 180, 10, 620);
        }

        void CancelCountdown()
        {
            if (!countdown) return;
            countdown = false;
            Fx.Tw.Set("countdown", 0, _ => { });
            Num("countdown.out", 0, 200, v => endPrimary.Slit = v, endPrimary.Slit);
        }

        // ---------- error ----------

        public void ShowError(InstallResult r)
        {
            Phase = Phase.Error;
            result = r;
            CancelCountdown();
            Log.Info($"error: {r.Code} {r.Detail} (core exit {r.CoreExit})");
            Host?.SetTaskbar(Math.Max(0.05, follower.X), 2);
            var from = ring.ArcColor;
            Num("ring.color", 1, 360, v => ring.ArcColor = MarkView.Mix(from, Theme.Danger, v), 0);
            Num("ring.comet", 0, 300, v => ring.CometOpacity = v, ring.CometOpacity);
            Num("ring.bezel", 0, 500, v => ring.BezelLit = v, ring.BezelLit);
            Num("ring.badge", 1, 520, v => ring.Badge(v, 1, true), 0, 140, Ease.Linear);
            Glow("bg.int", .5, 700, v => bg.Intensity = v, bg.Intensity);
            Num("bg.swirl", 0, 900, v => bg.Swirl = v, bg.Swirl);
            Rise(pctRow, false, 120, 10, 360);
            Op(stageA, 0, 220, 100);
            Op(stageB, 0, 220, 100);
            Op(hintRow, 0, 220, 100);
            MoveHero(HeroEnd, HeroEndScale, 720, 200);
            Glow("bg.focusY", HeroEnd.Y, 900, v => bg.Focus = new Point(bg.Focus.X, v), bg.Focus.Y, 300, Ease.InOut);
            ApplyEndTexts();
            endSecondary.Visibility = Visibility.Visible;
            SetOp(word, 1);
            ShowEnd(620);
            CloseVisible(true, 620);
            if (!instant) Fx.Tw.To("err.focus", 1, 0, null, _ => { }, 700, 0, () => Keyboard.Focus(endPrimary));
        }

        void Retry()
        {
            if (result == null) return;
            Log.Info("retry after " + result.Code);
            var code = result.Code;
            if (code == Fail.Payload)
            {
                // the same damaged file would fail again: «Скачать заново» opens the download page
                OpenUrl(Info.DownloadUrl);
                return;
            }
            Num("ring.badge", 0, 220, v => ring.Badge(v, 1, true), 1, 0, Ease.In);
            if (code == Fail.Disk || code == Fail.NotWritable)
            {
                // «Выбрать другую папку»: back to the options with the folder field
                ShowWelcome(openOptions: true);
                return;
            }
            if (code == Fail.AppRunning)
            {
                Variant = Variant.Running;
                ShowWelcome();
                return;
            }
            job = null;
            Phase = Phase.Welcome;
            ring.Progress = 0;
            follower.X = 0;
            ring.ArcColor = Theme.Text1; // a system process: white (ВЗ.28)
            StartInstall();
        }

        void OnEndPrimary()
        {
            if (Phase == Phase.Done) Launch();
            else if (Phase == Phase.Error) Retry();
        }

        void OnEndSecondary()
        {
            if (Phase == Phase.Done) { CancelCountdown(); Host?.Close(0); }
            else if (Phase == Phase.Error) OpenLog();
        }

        // ---------- launch hand-off ----------

        /// <summary>Starts Gargona with --from-installer and lets the window dissolve into the app's intro.</summary>
        public void Launch()
        {
            if (Phase != Phase.Done) return;
            countdown = false;
            Process app = null;
            if (Host != null && !Demo)
            {
                try
                {
                    string exe = result?.Exe ?? System.IO.Path.Combine(Dir, Info.Exe);
                    app = Installer.Launch(exe);
                }
                catch (Exception e)
                {
                    Log.Error("launch", e);
                    ShowError(new InstallResult { Code = Fail.Launch, Dir = Dir });
                    return;
                }
            }
            HandOffVisual();
            Host?.HandOff(app, 0);
        }

        void LaunchExisting()
        {
            if (Existing_?.Exe == null || Host == null) return;
            try
            {
                Log.Info("open the installed app");
                var p = Process.Start(new ProcessStartInfo(Existing_.Exe) { UseShellExecute = false, WorkingDirectory = Existing_.Dir });
                Phase = Phase.Done;
                HandOffVisual();
                Host.HandOff(p, 0);
            }
            catch (Exception e)
            {
                Log.Error("open existing", e);
            }
        }

        /// <summary>Everything but the coil fades; the mark settles at the centre at the app intro's size.</summary>
        public void HandOffVisual()
        {
            Phase = Phase.Handoff;
            endPrimary.Slit = 0;
            Rise(endCol, false, 0, 10, 320);
            Rise(col, false, 0, 10, 320);
            Op(footVersion, 0, 200);
            Op(footLinks, 0, 200);
            Num("ring.op", 0, 360, v => ring.Root.Opacity = v, ring.Root.Opacity, 80, Ease.In);
            Op(word, 0, 260, 60, Ease.In);
            Op(miniHolder, 0, 260, 60, Ease.In);
            Op(lang, 0, 200);
            Op(winBtns, 0, 200);
            MoveHero(new Point(CW / 2, CH / 2 - 4), IntroMarkPx / MarkPx, 720, 120);
            Glow("bg.focusX", CW / 2, 800, v => bg.Focus = new Point(v, bg.Focus.Y), bg.Focus.X, 120, Ease.InOut);
            Glow("bg.focusY", CH / 2, 800, v => bg.Focus = new Point(bg.Focus.X, v), bg.Focus.Y, 120, Ease.InOut);
            Glow("bg.int", .55, 800, v => bg.Intensity = v, bg.Intensity, 120);
            Num("bg.parts", 0, 600, v => bg.ParticleOpacity = v, bg.ParticleOpacity);
            Num("bg.swirl", 0, 600, v => bg.Swirl = v, bg.Swirl);
            Num("bg.bloom", .4, 700, v => { bg.Bloom = v; bg.BloomAt = heroAt; bg.BloomSize = 1; }, 0, 300);
        }

        // ---------- running app ----------

        void StartRunningPoll() => nextPoll = Clock.Now + 400;

        void RequestCloseApp()
        {
            // the editor's windows only: Claude's MCP bridges have none (the Core closes them)
            var pids = Existing.Running(Info, Existing_?.Dir ?? Dir).Editors;
            int n = Native.RequestClose(pids);
            Log.Info($"asked {n} window(s) of {pids.Count} editor process(es) to close (WM_CLOSE)");
            closeRequested = true;
            waitStart = Clock.Now;
            primary.Enabled = false;
            status.Text = Strings.T("running.wait");
            StartRunningPoll();
        }

        void TickRunning()
        {
            if (Phase != Phase.Welcome || Variant != Variant.Running || Host == null || Demo) return;
            double now = Clock.Now;
            if (closeRequested)
            {
                primary.Slit = 0.5 + 0.5 * Math.Sin((now - waitStart) / 380.0);
                if (now - waitStart > 12000 && status.Text != Strings.T("running.stuck"))
                {
                    status.Text = Strings.T("running.stuck");
                    primary.Enabled = true;
                    closeRequested = false;
                    primary.Slit = 0;
                }
            }
            if (now < nextPoll) return;
            nextPoll = now + 450;
            var running = Existing.Running(Info, Existing_?.Dir ?? Dir);
            if (running.Blocking) return;
            bridgesRunning = running.Bridges.Count > 0;
            Log.Info("the app has closed");
            closeRequested = false;
            waitStart = -1;
            Variant = baseVariant;
            Fx.Tw.To("var.dip", 0, F(140), Ease.In, v => col.Opacity = v, 0, col.Opacity, () =>
            {
                ApplyVariantLayout();
                ApplyTexts();
                Fx.Tw.To("var.dip", 1, F(260), Ease.Out, v => col.Opacity = v, 0, 0);
                Keyboard.Focus(primary);
            });
        }

        // ---------- misc ----------

        void RequestClose()
        {
            if (Phase == Phase.Installing) { NudgeBusy(); return; }
            CancelCountdown();
            Host?.Close(Phase == Phase.Done || Phase == Phase.Handoff ? 0 : Phase == Phase.Error ? (int)(result?.Code ?? Fail.Unexpected) : 1);
        }

        public bool CanClose => Phase != Phase.Installing;

        void OpenLog()
        {
            try
            {
                if (Log.FilePath == null || !File.Exists(Log.FilePath)) return;
                Process.Start(new ProcessStartInfo(System.IO.Path.Combine(Environment.SystemDirectory, "notepad.exe"), "\"" + Log.FilePath + "\"") { UseShellExecute = false });
            }
            catch (Exception e)
            {
                Log.Error("open log", e);
            }
        }

        static void OpenUrl(string url)
        {
            if (url == null) return;
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch (Exception e)
            {
                Log.Error("open url", e);
            }
        }

        void OnKey(object s, KeyEventArgs e)
        {
            if (e.Key == Key.Tab || e.Key == Key.Left || e.Key == Key.Right || e.Key == Key.Up || e.Key == Key.Down) Fx.SetKeyboardMode(true);
            if (Phase == Phase.Intro && introRunning && Clock.Now - introStart < IntroFlight - 50) { SkipIntro(); e.Handled = true; return; }
            if (e.Key != Key.Tab) CancelCountdown();
            if (e.Key == Key.Escape)
            {
                if (Phase == Phase.Welcome && optionsOpen) SetOptions(false);
                else RequestClose();
                e.Handled = true;
                return;
            }
            if (e.Key == Key.Enter && !(Keyboard.FocusedElement is Btn) && !(Keyboard.FocusedElement is Check))
            {
                if (Phase == Phase.Welcome && primary.Enabled) { primary.Pulse(); OnPrimary(); e.Handled = true; }
                else if (Phase == Phase.Done || Phase == Phase.Error) { endPrimary.Pulse(); OnEndPrimary(); e.Handled = true; }
            }
        }

        // ================= frame tick =================

        /// <summary>Advances everything to Clock.Now. Called on every vsync live, or per frame offscreen.</summary>
        public void Tick()
        {
            double now = Clock.Now;
            double dt = lastTick < 0 ? 16.7 : Math.Max(0, now - lastTick);
            lastTick = now;

            if (Phase == Phase.Intro && introRunning)
            {
                double t = now - introStart;
                IntroAt(t);
                if (t >= (Motion.Reduced ? IntroEndCalm : IntroEnd)) EndIntro();
            }
            Fx.Tw.Tick();
            if (Phase == Phase.Installing) TickInstalling(dt);
            TickRunning();

            // parallax (follows the pointer a little), breathing of the mark
            double pk = Motion.Reduced ? 1 : 1 - Math.Exp(-dt / 220);
            if (Motion.Reduced) parallaxTarget = new Point(0, 0);
            parallax = new Point(parallax.X + (parallaxTarget.X - parallax.X) * pk, parallax.Y + (parallaxTarget.Y - parallax.Y) * pk);
            bool idle = Phase == Phase.Welcome;
            heroPos.X = heroAt.X + (idle ? parallax.X * 5 : 0);
            heroPos.Y = heroAt.Y + (idle ? parallax.Y * 4 : 0);
            heroScale.ScaleX = heroScale.ScaleY = heroS;
            double br = Motion.Reduced || Phase == Phase.Intro ? 1 : 1 + 0.022 * (0.5 - 0.5 * Math.Cos(now / 4000.0 * Math.PI * 2));
            breathe.ScaleX = breathe.ScaleY = br;
            ring.Update(now);
            bg.Parallax = idle ? parallax : new Point(0, 0);
            if (Phase == Phase.Installing || Phase == Phase.Done) bg.SwirlCenter = new Point(heroAt.X, heroAt.Y);
            bg.Update(now, dt);

            PlaceColumn();
        }

        /// <summary>The column stays centred while panels open and close.</summary>
        void PlaceColumn()
        {
            if (col.Visibility != Visibility.Visible) return;
            col.Measure(new Size(ColWidth, double.PositiveInfinity));
            double top = Math.Max(64, Math.Round(ColCenterY - col.DesiredSize.Height / 2));
            Canvas.SetTop(col, top);
        }

        /// <summary>Something moves on its own (intro, install, hand-off, a running tween): the window renders at full rate.</summary>
        public bool Animating => Phase == Phase.Intro || Phase == Phase.Installing || Phase == Phase.Handoff || Fx.Tw.Count > 0 || countdown;

        /// <summary>Window-open entrance: the card scales up from .965 while the window fades in.</summary>
        public void Entrance(double k)
        {
            double e = Ease.Out(k);
            frameScale.ScaleX = frameScale.ScaleY = 0.965 + 0.035 * e;
        }

        // ================= offscreen states =================

        /// <summary>Puts the view into a named state instantly (snapshots, the start of frame sequences).</summary>
        public void ApplyState(string state)
        {
            instant = true;
            string name = state, arg = null;
            int c = state.IndexOf(':');
            if (c > 0) { name = state.Substring(0, c); arg = state.Substring(c + 1); }
            try
            {
                switch (name)
                {
                    case "intro":
                        Phase = Phase.Intro;
                        IntroAt(arg != null ? double.Parse(arg, CultureInfo.InvariantCulture) : 1450);
                        break;
                    case "bridges":
                        // an update while Claude's MCP bridges run from the install folder (not blocking)
                        ForceVariant(Variant.Update, PrevVersion());
                        bridgesRunning = true;
                        ApplyVariantLayout();
                        ApplyTexts();
                        IntroAt(IntroEnd + 1000);
                        mark.Settle();
                        Phase = Phase.Welcome;
                        break;
                    case "welcome":
                    case "options":
                    case "update":
                    case "reinstall":
                    case "newer":
                    case "running-app":
                        if (name == "update") ForceVariant(Variant.Update, PrevVersion());
                        else if (name == "reinstall") ForceVariant(Variant.Reinstall, Info.Version);
                        else if (name == "newer") ForceVariant(Variant.Newer, NextVersion());
                        else if (name == "running-app") ForceVariant(Variant.Running);
                        else ForceVariant(Variant.Fresh);
                        IntroAt(IntroEnd + 1000);
                        mark.Settle();
                        Phase = Phase.Welcome;
                        if (name == "options") SetOptions(true);
                        break;
                    case "installing":
                        ForceVariant(Variant.Fresh);
                        IntroAt(IntroEnd + 1000);
                        mark.Settle();
                        double p = arg != null ? double.Parse(arg, CultureInfo.InvariantCulture) : 0.42;
                        job = null;
                        ShowInstalling(p);
                        ring.Progress = p;
                        SetStage(StageOf(p));
                        break;
                    case "done":
                        ForceVariant(Variant.Fresh);
                        IntroAt(IntroEnd + 1000);
                        mark.Settle();
                        ShowInstalling(0.99);
                        LaunchAfter = false;
                        ShowDone(new InstallResult { Code = Fail.None, Dir = Dir, Exe = System.IO.Path.Combine(Dir, Info.Exe) });
                        break;
                    case "error":
                        ForceVariant(Variant.Fresh);
                        IntroAt(IntroEnd + 1000);
                        mark.Settle();
                        ShowInstalling(0.63);
                        ShowError(Installer.Sample(Installer.ParseFail(arg ?? "core"), Info));
                        break;
                    case "handoff":
                        ForceVariant(Variant.Fresh);
                        IntroAt(IntroEnd + 1000);
                        mark.Settle();
                        ShowInstalling(0.99);
                        LaunchAfter = false;
                        ShowDone(new InstallResult { Code = Fail.None, Dir = Dir });
                        Fx.Tw.Finish();
                        HandOffVisual();
                        break;
                    default:
                        throw new ArgumentException("unknown state " + state);
                }
                Fx.Tw.Finish();
                ring.Badge(Fx.Tw.Get("ring.badge", Phase == Phase.Done || Phase == Phase.Error ? 1 : 0), 1, Phase == Phase.Error);
                if (Phase == Phase.Done || Phase == Phase.Error) ring.Flash(0);
            }
            finally
            {
                instant = false;
            }
        }

        string PrevVersion()
        {
            var parts = Info.Version.Split('-')[0].Split('.').Select(x => int.TryParse(x, out int n) ? n : 0).ToArray();
            if (parts.Length >= 2 && parts[1] > 0) return parts[0] + "." + (parts[1] - 1) + ".0";
            if (parts.Length >= 1 && parts[0] > 0) return (parts[0] - 1) + ".9.0";
            return "0.0.1";
        }

        string NextVersion()
        {
            var parts = Info.Version.Split('-')[0].Split('.').Select(x => int.TryParse(x, out int n) ? n : 0).ToArray();
            return (parts.Length > 0 ? parts[0] : 0) + "." + ((parts.Length > 1 ? parts[1] : 0) + 1) + ".0";
        }

        // ---- showcase helpers ----
        public Btn PrimaryButton => primary;
        public Btn EndPrimaryButton => endPrimary;
        public void Settle() => Fx.Tw.Finish();
        /// <summary>Runs the particle field for a while so a snapshot shows a settled field.</summary>
        public void Warm(double ms, double step = 33)
        {
            double t0 = Clock.Now;
            bool manual = Clock.Manual;
            Clock.Manual = true;
            for (double t = 0; t < ms; t += step)
            {
                Clock.ManualMs = t0 + t;
                bg.Update(Clock.ManualMs, step);
            }
            Clock.ManualMs = t0 + ms;
            Clock.Manual = manual;
        }
    }
}
