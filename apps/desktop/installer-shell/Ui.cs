using System;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Shapes;

namespace FlowTaskInstaller
{
    /// <summary>
    /// Small code-only WPF toolkit. The installer shell deliberately avoids XAML build tasks
    /// and third-party packages so it can be compiled by the in-box .NET Framework csc.exe.
    /// </summary>
    internal static class Ui
    {
        public const string KeyWindowBackground = "Installer.WindowBackground";
        public const string KeyLeftPane = "Installer.LeftPane";
        public const string KeyGlassPlate = "Installer.GlassPlate";
        public const string KeyGlassBorder = "Installer.GlassBorder";
        public const string KeyStageCard = "Installer.StageCard";
        public const string KeyStageBorder = "Installer.StageBorder";
        public const string KeyText = "Installer.Text";
        public const string KeyMuted = "Installer.Muted";
        public const string KeyAccent = "Installer.Accent";
        public const string KeyAccentGradient = "Installer.AccentGradient";
        public const string KeyAccentText = "Installer.AccentText";
        public const string KeyAccentSoft = "Installer.AccentSoft";
        public const string KeySecondaryBg = "Installer.SecondaryBg";
        public const string KeySecondaryBorder = "Installer.SecondaryBorder";
        public const string KeySecondaryText = "Installer.SecondaryText";
        public const string KeySuccess = "Installer.Success";
        public const string KeySuccessSoft = "Installer.SuccessSoft";
        public const string KeyWarning = "Installer.Warning";
        public const string KeyWarningSoft = "Installer.WarningSoft";
        public const string KeyDanger = "Installer.Danger";
        public const string KeyDangerSoft = "Installer.DangerSoft";
        public const string KeyTrack = "Installer.Track";
        public const string KeyProgress = "Installer.Progress";
        public const string KeyOptionBg = "Installer.OptionBg";
        public const string KeyOptionBorder = "Installer.OptionBorder";
        public const string KeyLeftText = "Installer.LeftText";
        public const string KeyLeftMuted = "Installer.LeftMuted";
        public const string KeyLeftPillBg = "Installer.LeftPillBg";
        public const string KeyLeftPillBorder = "Installer.LeftPillBorder";
        public const string KeyDivider = "Installer.Divider";

        public const string IconCheck = "M20 6 9 17l-5-5";
        public const string IconCheckCircle = "M22 11.08V12a10 10 0 1 1-5.93-9.14 M22 4 12 14.01l-3-3";
        public const string IconWarning = "M21.73 18l-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z M12 9v4 M12 17h.01";
        public const string IconLock = "M5 11h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2Z M7 11V7a5 5 0 0 1 10 0v4";
        public const string IconShield = "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1Z M9 12l2 2 4-4";
        public const string IconPackage = "M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z M3.3 7l8.7 5 8.7-5 M12 22V12";
        public const string IconArrowRight = "M5 12h14 M12 5l7 7-7 7";
        public const string IconDownload = "M12 3v12 M7 10l5 5 5-5 M5 21h14";
        public const string IconClose = "M18 6 6 18 M6 6l12 12";
        public const string IconMinimize = "M5 12h14";
        public const string IconRefresh = "M3 12a9 9 0 0 1 15-6.7L21 8 M21 3v5h-5 M21 12a9 9 0 0 1-15 6.7L3 16 M3 21v-5h5";
        public const string IconFolder = "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H3Z M3 9h18l-2 9a2 2 0 0 1-1.9 1.5H4a2 2 0 0 1-1.9-2.5Z";
        public const string IconPlay = "M8 5v14l11-7Z";
        public const string IconServer = "M4 5h16a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z M4 13h16a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1Z M7 8h.01 M7 16h.01";

        public static readonly FontFamily UiFont = new FontFamily("Microsoft YaHei UI, Segoe UI");
        public static readonly FontFamily MonoFont = new FontFamily("Cascadia Mono, Consolas, Courier New");

        private static SolidColorBrush Solid(byte alpha, byte red, byte green, byte blue)
        {
            SolidColorBrush brush = new SolidColorBrush(Color.FromArgb(alpha, red, green, blue));
            brush.Freeze();
            return brush;
        }

        private static LinearGradientBrush Gradient(
            Color from,
            Color to,
            double startX,
            double startY,
            double endX,
            double endY
        )
        {
            LinearGradientBrush brush = new LinearGradientBrush();
            brush.StartPoint = new Point(startX, startY);
            brush.EndPoint = new Point(endX, endY);
            brush.GradientStops.Add(new GradientStop(from, 0));
            brush.GradientStops.Add(new GradientStop(to, 1));
            brush.Freeze();
            return brush;
        }

        public static void ApplyTheme(ResourceDictionary resources, bool highContrast)
        {
            if (highContrast)
            {
                resources[KeyWindowBackground] = SystemColors.WindowBrush;
                resources[KeyLeftPane] = SystemColors.ControlBrush;
                resources[KeyGlassPlate] = SystemColors.WindowBrush;
                resources[KeyGlassBorder] = SystemColors.WindowTextBrush;
                resources[KeyStageCard] = SystemColors.WindowBrush;
                resources[KeyStageBorder] = SystemColors.WindowTextBrush;
                resources[KeyText] = SystemColors.WindowTextBrush;
                resources[KeyMuted] = SystemColors.WindowTextBrush;
                resources[KeyAccent] = SystemColors.HighlightBrush;
                resources[KeyAccentGradient] = SystemColors.HighlightBrush;
                resources[KeyAccentText] = SystemColors.HighlightTextBrush;
                resources[KeyAccentSoft] = SystemColors.ControlBrush;
                resources[KeySecondaryBg] = SystemColors.ControlBrush;
                resources[KeySecondaryBorder] = SystemColors.WindowTextBrush;
                resources[KeySecondaryText] = SystemColors.WindowTextBrush;
                resources[KeySuccess] = SystemColors.WindowTextBrush;
                resources[KeySuccessSoft] = SystemColors.ControlBrush;
                resources[KeyWarning] = SystemColors.WindowTextBrush;
                resources[KeyWarningSoft] = SystemColors.ControlBrush;
                resources[KeyDanger] = SystemColors.WindowTextBrush;
                resources[KeyDangerSoft] = SystemColors.ControlBrush;
                resources[KeyTrack] = SystemColors.ControlDarkBrush;
                resources[KeyProgress] = SystemColors.HighlightBrush;
                resources[KeyOptionBg] = SystemColors.WindowBrush;
                resources[KeyOptionBorder] = SystemColors.WindowTextBrush;
                resources[KeyLeftText] = SystemColors.WindowTextBrush;
                resources[KeyLeftMuted] = SystemColors.WindowTextBrush;
                resources[KeyLeftPillBg] = SystemColors.WindowBrush;
                resources[KeyLeftPillBorder] = SystemColors.WindowTextBrush;
                resources[KeyDivider] = SystemColors.WindowTextBrush;
                return;
            }

            resources[KeyWindowBackground] = new LinearGradientBrush(
                new GradientStopCollection
                {
                    new GradientStop(Color.FromRgb(245, 249, 255), 0),
                    new GradientStop(Color.FromRgb(231, 241, 254), 0.52),
                    new GradientStop(Color.FromRgb(237, 248, 247), 1)
                },
                new Point(0, 0),
                new Point(1, 1)
            );
            resources[KeyLeftPane] = Gradient(
                Color.FromRgb(12, 31, 64),
                Color.FromRgb(6, 15, 34),
                0,
                0,
                1,
                1
            );
            resources[KeyGlassPlate] = Solid(0x8A, 255, 255, 255);
            resources[KeyGlassBorder] = Solid(0x9C, 190, 215, 244);
            resources[KeyStageCard] = Solid(0xF2, 255, 255, 255);
            resources[KeyStageBorder] = Solid(0xD9, 224, 238, 250);
            resources[KeyText] = Solid(0xFF, 20, 35, 58);
            resources[KeyMuted] = Solid(0xFF, 84, 104, 132);
            resources[KeyAccent] = Solid(0xFF, 26, 115, 232);
            resources[KeyAccentGradient] = Gradient(
                Color.FromRgb(47, 151, 255),
                Color.FromRgb(21, 105, 220),
                0,
                0,
                0,
                1
            );
            resources[KeyAccentText] = Solid(0xFF, 255, 255, 255);
            resources[KeyAccentSoft] = Solid(0xFF, 231, 242, 255);
            resources[KeySecondaryBg] = Solid(0xD9, 250, 252, 255);
            resources[KeySecondaryBorder] = Solid(0xFF, 201, 219, 241);
            resources[KeySecondaryText] = Solid(0xFF, 32, 67, 109);
            resources[KeySuccess] = Solid(0xFF, 23, 126, 86);
            resources[KeySuccessSoft] = Solid(0xFF, 226, 245, 236);
            resources[KeyWarning] = Solid(0xFF, 168, 99, 0);
            resources[KeyWarningSoft] = Solid(0xFF, 255, 241, 218);
            resources[KeyDanger] = Solid(0xFF, 190, 54, 44);
            resources[KeyDangerSoft] = Solid(0xFF, 252, 232, 230);
            resources[KeyTrack] = Solid(0xFF, 216, 229, 244);
            resources[KeyProgress] = Gradient(
                Color.FromArgb(0x00, 100, 188, 255),
                Color.FromRgb(44, 150, 255),
                0,
                0,
                1,
                0
            );
            resources[KeyOptionBg] = Solid(0xD9, 248, 252, 255);
            resources[KeyOptionBorder] = Solid(0xFF, 213, 228, 245);
            resources[KeyLeftText] = Solid(0xFF, 244, 248, 255);
            resources[KeyLeftMuted] = Solid(0xFF, 167, 190, 218);
            resources[KeyLeftPillBg] = Solid(0x24, 255, 255, 255);
            resources[KeyLeftPillBorder] = Solid(0x3D, 255, 255, 255);
            resources[KeyDivider] = Solid(0xFF, 220, 233, 247);
        }

        public static TextBlock Text(
            string text,
            double fontSize,
            string brushKey,
            FontWeight weight,
            bool wrap,
            double lineHeight
        )
        {
            TextBlock block = new TextBlock();
            block.Text = text;
            block.FontSize = fontSize;
            block.FontWeight = weight;
            block.FontFamily = UiFont;
            block.TextWrapping = wrap ? TextWrapping.Wrap : TextWrapping.NoWrap;
            block.VerticalAlignment = VerticalAlignment.Center;
            if (lineHeight > 0)
            {
                block.LineHeight = lineHeight;
                block.LineStackingStrategy = LineStackingStrategy.BlockLineHeight;
            }
            block.SetResourceReference(TextBlock.ForegroundProperty, brushKey);
            return block;
        }

        public static TextBlock Text(
            string text,
            double fontSize,
            string brushKey,
            FontWeight weight
        )
        {
            return Text(text, fontSize, brushKey, weight, true, 0);
        }

        public static TextBox SelectablePath(string text, string automationId)
        {
            TextBox box = new TextBox();
            box.Text = text ?? string.Empty;
            box.IsReadOnly = true;
            box.IsReadOnlyCaretVisible = true;
            box.IsTabStop = true;
            box.AcceptsReturn = false;
            box.TextWrapping = TextWrapping.Wrap;
            box.BorderThickness = new Thickness(0);
            box.Padding = new Thickness(0);
            box.Margin = new Thickness(0);
            box.Background = Brushes.Transparent;
            box.FontFamily = MonoFont;
            box.FontSize = 11;
            box.MaxHeight = 70;
            box.VerticalScrollBarVisibility = ScrollBarVisibility.Auto;
            box.HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled;
            box.SetResourceReference(Control.ForegroundProperty, KeyMuted);
            box.SetResourceReference(Control.BorderBrushProperty, KeyMuted);
            if (!string.IsNullOrEmpty(automationId))
            {
                AutomationProperties.SetAutomationId(box, automationId);
            }
            return box;
        }

        public static TextBox InstallPathInput(string automationId)
        {
            TextBox box = new TextBox();
            box.FontFamily = UiFont;
            box.FontSize = 12;
            box.Height = 32;
            box.Padding = new Thickness(8, 0, 8, 0);
            box.VerticalContentAlignment = VerticalAlignment.Center;
            box.TextWrapping = TextWrapping.NoWrap;
            box.BorderThickness = new Thickness(1);
            box.SetResourceReference(Control.ForegroundProperty, KeyText);
            box.SetResourceReference(Control.BackgroundProperty, KeyOptionBg);
            box.SetResourceReference(Control.BorderBrushProperty, KeyOptionBorder);
            if (!string.IsNullOrEmpty(automationId))
            {
                AutomationProperties.SetAutomationId(box, automationId);
            }
            return box;
        }

        public static Viewbox Icon(
            string geometry,
            double size,
            string brushKey,
            double strokeThickness,
            bool filled
        )
        {
            Canvas canvas = new Canvas();
            canvas.Width = 24;
            canvas.Height = 24;
            Path path = new Path();
            path.Data = Geometry.Parse(geometry);
            if (filled)
            {
                path.SetResourceReference(Shape.FillProperty, brushKey);
            }
            else
            {
                path.StrokeThickness = strokeThickness;
                path.StrokeStartLineCap = PenLineCap.Round;
                path.StrokeEndLineCap = PenLineCap.Round;
                path.StrokeLineJoin = PenLineJoin.Round;
                path.SetResourceReference(Shape.StrokeProperty, brushKey);
            }
            canvas.Children.Add(path);
            Viewbox view = new Viewbox();
            view.Width = size;
            view.Height = size;
            view.Stretch = Stretch.Uniform;
            view.Child = canvas;
            view.HorizontalAlignment = HorizontalAlignment.Center;
            view.VerticalAlignment = VerticalAlignment.Center;
            return view;
        }

        public static Viewbox Icon(string geometry, double size, string brushKey)
        {
            return Icon(geometry, size, brushKey, 1.75, false);
        }

        public static Viewbox BrandMark(double size)
        {
            Canvas canvas = new Canvas();
            canvas.Width = 256;
            canvas.Height = 256;

            LinearGradientBrush topFill = Gradient(
                Color.FromRgb(56, 189, 248),
                Color.FromRgb(14, 165, 233),
                0,
                0,
                1,
                0.8
            );
            LinearGradientBrush leftFill = Gradient(
                Color.FromRgb(29, 78, 216),
                Color.FromRgb(11, 24, 56),
                0,
                0,
                1,
                1
            );
            LinearGradientBrush rightFill = Gradient(
                Color.FromRgb(11, 24, 56),
                Color.FromRgb(5, 10, 22),
                0,
                0,
                1,
                1
            );
            LinearGradientBrush checkFill = new LinearGradientBrush();
            checkFill.StartPoint = new Point(0, 1);
            checkFill.EndPoint = new Point(1, 0);
            checkFill.GradientStops.Add(new GradientStop(Color.FromRgb(94, 234, 212), 0));
            checkFill.GradientStops.Add(new GradientStop(Color.FromRgb(125, 211, 252), 0.5));
            checkFill.GradientStops.Add(new GradientStop(Color.FromRgb(196, 181, 253), 1));
            checkFill.Freeze();

            AddBrandFace(canvas, "M128 30 L214 80 L128 130 L42 80 Z", topFill, Color.FromArgb(0x4D, 255, 255, 255));
            AddBrandFace(canvas, "M42 80 L128 130 L128 224 L42 174 Z", leftFill, Color.FromArgb(0x59, 255, 255, 255));
            AddBrandFace(canvas, "M214 80 L214 174 L128 224 L128 130 Z", rightFill, Color.FromArgb(0x59, 255, 255, 255));

            Path edge = new Path();
            edge.Data = Geometry.Parse("M42 80 L128 130 L214 80");
            edge.Stroke = Solid(0xB3, 125, 211, 252);
            edge.StrokeThickness = 2.5;
            edge.StrokeLineJoin = PenLineJoin.Round;
            canvas.Children.Add(edge);

            Path check = new Path();
            check.Data = Geometry.Parse("M166 140 L182 158 L204 126");
            check.Stroke = checkFill;
            check.StrokeThickness = 13;
            check.StrokeStartLineCap = PenLineCap.Round;
            check.StrokeEndLineCap = PenLineCap.Round;
            check.StrokeLineJoin = PenLineJoin.Round;
            canvas.Children.Add(check);

            Viewbox view = new Viewbox();
            view.Width = size;
            view.Height = size;
            view.Stretch = Stretch.Uniform;
            view.Child = canvas;
            view.HorizontalAlignment = HorizontalAlignment.Center;
            view.VerticalAlignment = VerticalAlignment.Center;
            return view;
        }

        private static void AddBrandFace(
            Canvas canvas,
            string geometry,
            Brush fill,
            Color strokeColor
        )
        {
            Path face = new Path();
            face.Data = Geometry.Parse(geometry);
            face.Fill = fill;
            face.Stroke = new SolidColorBrush(strokeColor);
            face.StrokeThickness = 2;
            face.StrokeLineJoin = PenLineJoin.Round;
            canvas.Children.Add(face);
        }

        public static DropShadowEffect Shadow(double blurRadius, double shadowDepth, double opacity)
        {
            DropShadowEffect shadow = new DropShadowEffect();
            shadow.BlurRadius = blurRadius;
            shadow.ShadowDepth = shadowDepth;
            shadow.Opacity = opacity;
            shadow.Direction = 270;
            shadow.Color = Color.FromRgb(10, 35, 78);
            shadow.RenderingBias = RenderingBias.Performance;
            return shadow;
        }

        public static Style ButtonStyle(bool primary, bool motionEnabled)
        {
            Style style = new Style(typeof(Button));
            style.Setters.Add(new Setter(Control.HeightProperty, 44.0));
            style.Setters.Add(new Setter(FrameworkElement.MinWidthProperty, primary ? 148.0 : 112.0));
            style.Setters.Add(new Setter(Control.PaddingProperty, new Thickness(18, 0, 18, 0)));
            style.Setters.Add(new Setter(Control.BorderThicknessProperty, new Thickness(1)));
            style.Setters.Add(new Setter(Control.FontFamilyProperty, UiFont));
            style.Setters.Add(new Setter(Control.FontSizeProperty, 13.0));
            style.Setters.Add(new Setter(Control.FontWeightProperty, FontWeights.SemiBold));
            style.Setters.Add(new Setter(FrameworkElement.CursorProperty, System.Windows.Input.Cursors.Hand));
            style.Setters.Add(new Setter(FrameworkElement.SnapsToDevicePixelsProperty, true));
            style.Setters.Add(new Setter(UIElement.RenderTransformOriginProperty, new Point(0.5, 0.5)));
            if (motionEnabled)
            {
                ScaleTransform scale = new ScaleTransform(1, 1);
                style.Setters.Add(new Setter(UIElement.RenderTransformProperty, scale));
            }

            ControlTemplate template = new ControlTemplate(typeof(Button));
            FrameworkElementFactory border = new FrameworkElementFactory(typeof(Border), "ButtonBorder");
            border.SetValue(Border.CornerRadiusProperty, new CornerRadius(13));
            border.SetBinding(Border.BackgroundProperty, new System.Windows.Data.Binding("Background") { RelativeSource = System.Windows.Data.RelativeSource.TemplatedParent });
            border.SetBinding(Border.BorderBrushProperty, new System.Windows.Data.Binding("BorderBrush") { RelativeSource = System.Windows.Data.RelativeSource.TemplatedParent });
            border.SetBinding(Border.BorderThicknessProperty, new System.Windows.Data.Binding("BorderThickness") { RelativeSource = System.Windows.Data.RelativeSource.TemplatedParent });
            border.SetBinding(Border.PaddingProperty, new System.Windows.Data.Binding("Padding") { RelativeSource = System.Windows.Data.RelativeSource.TemplatedParent });
            border.SetValue(FrameworkElement.SnapsToDevicePixelsProperty, true);
            FrameworkElementFactory presenter = new FrameworkElementFactory(typeof(ContentPresenter));
            presenter.SetValue(ContentPresenter.HorizontalAlignmentProperty, HorizontalAlignment.Center);
            presenter.SetValue(ContentPresenter.VerticalAlignmentProperty, VerticalAlignment.Center);
            presenter.SetValue(ContentPresenter.RecognizesAccessKeyProperty, false);
            border.AppendChild(presenter);
            template.VisualTree = border;
            style.Setters.Add(new Setter(Control.TemplateProperty, template));

            if (motionEnabled)
            {
                Trigger hover = new Trigger();
                hover.Property = UIElement.IsMouseOverProperty;
                hover.Value = true;
                hover.Setters.Add(new Setter(UIElement.RenderTransformProperty, new ScaleTransform(1.015, 1.015)));
                style.Triggers.Add(hover);
                Trigger pressed = new Trigger();
                pressed.Property = Button.IsPressedProperty;
                pressed.Value = true;
                pressed.Setters.Add(new Setter(UIElement.RenderTransformProperty, new ScaleTransform(0.985, 0.985)));
                style.Triggers.Add(pressed);
            }

            Trigger hoverOpacity = new Trigger();
            hoverOpacity.Property = UIElement.IsMouseOverProperty;
            hoverOpacity.Value = true;
            hoverOpacity.Setters.Add(new Setter(UIElement.OpacityProperty, 0.94));
            style.Triggers.Add(hoverOpacity);
            Trigger pressedOpacity = new Trigger();
            pressedOpacity.Property = Button.IsPressedProperty;
            pressedOpacity.Value = true;
            pressedOpacity.Setters.Add(new Setter(UIElement.OpacityProperty, 0.84));
            style.Triggers.Add(pressedOpacity);
            Trigger disabled = new Trigger();
            disabled.Property = UIElement.IsEnabledProperty;
            disabled.Value = false;
            disabled.Setters.Add(new Setter(UIElement.OpacityProperty, 0.42));
            style.Triggers.Add(disabled);
            return style;
        }

        public static Button CreateButton(
            string label,
            string iconData,
            bool primary,
            bool isDefault,
            string automationId,
            bool motionEnabled
        )
        {
            Button button = new Button();
            button.Style = ButtonStyle(primary, motionEnabled);
            button.IsDefault = isDefault;
            button.SetResourceReference(Control.BackgroundProperty, primary ? KeyAccentGradient : KeySecondaryBg);
            button.SetResourceReference(Control.BorderBrushProperty, primary ? KeyAccent : KeySecondaryBorder);
            button.SetResourceReference(Control.ForegroundProperty, primary ? KeyAccentText : KeySecondaryText);

            StackPanel content = new StackPanel();
            content.Orientation = Orientation.Horizontal;
            content.VerticalAlignment = VerticalAlignment.Center;
            string textBrush = primary ? KeyAccentText : KeySecondaryText;
            if (!string.IsNullOrEmpty(iconData))
            {
                Viewbox icon = Icon(iconData, 16, textBrush, 2, false);
                icon.Margin = new Thickness(0, 0, 8, 0);
                content.Children.Add(icon);
            }
            TextBlock text = Text(label, 13, textBrush, FontWeights.SemiBold, false, 0);
            content.Children.Add(text);
            button.Content = content;
            if (!string.IsNullOrEmpty(automationId))
            {
                AutomationProperties.SetAutomationId(button, automationId);
                AutomationProperties.SetName(button, label);
            }
            return button;
        }

        public static Button CreateIconButton(
            string iconData,
            string backgroundKey,
            string foregroundKey,
            double iconSize,
            string automationId,
            string name
        )
        {
            Button button = new Button();
            Style style = new Style(typeof(Button));
            style.Setters.Add(new Setter(Control.WidthProperty, 34.0));
            style.Setters.Add(new Setter(Control.HeightProperty, 34.0));
            style.Setters.Add(new Setter(Control.PaddingProperty, new Thickness(0)));
            style.Setters.Add(new Setter(Control.BorderThicknessProperty, new Thickness(1)));
            style.Setters.Add(new Setter(FrameworkElement.CursorProperty, System.Windows.Input.Cursors.Hand));
            ControlTemplate template = new ControlTemplate(typeof(Button));
            FrameworkElementFactory border = new FrameworkElementFactory(typeof(Border));
            border.SetValue(Border.CornerRadiusProperty, new CornerRadius(10));
            border.SetBinding(Border.BackgroundProperty, new System.Windows.Data.Binding("Background") { RelativeSource = System.Windows.Data.RelativeSource.TemplatedParent });
            border.SetBinding(Border.BorderBrushProperty, new System.Windows.Data.Binding("BorderBrush") { RelativeSource = System.Windows.Data.RelativeSource.TemplatedParent });
            border.SetBinding(Border.BorderThicknessProperty, new System.Windows.Data.Binding("BorderThickness") { RelativeSource = System.Windows.Data.RelativeSource.TemplatedParent });
            FrameworkElementFactory presenter = new FrameworkElementFactory(typeof(ContentPresenter));
            presenter.SetValue(ContentPresenter.HorizontalAlignmentProperty, HorizontalAlignment.Center);
            presenter.SetValue(ContentPresenter.VerticalAlignmentProperty, VerticalAlignment.Center);
            border.AppendChild(presenter);
            template.VisualTree = border;
            style.Setters.Add(new Setter(Control.TemplateProperty, template));
            Trigger hover = new Trigger();
            hover.Property = UIElement.IsMouseOverProperty;
            hover.Value = true;
            hover.Setters.Add(new Setter(UIElement.OpacityProperty, 0.8));
            style.Triggers.Add(hover);
            Trigger pressed = new Trigger();
            pressed.Property = Button.IsPressedProperty;
            pressed.Value = true;
            pressed.Setters.Add(new Setter(UIElement.OpacityProperty, 0.62));
            style.Triggers.Add(pressed);
            Trigger disabled = new Trigger();
            disabled.Property = UIElement.IsEnabledProperty;
            disabled.Value = false;
            disabled.Setters.Add(new Setter(UIElement.OpacityProperty, 0.35));
            style.Triggers.Add(disabled);
            button.Style = style;
            button.SetResourceReference(Control.BackgroundProperty, backgroundKey);
            button.SetResourceReference(Control.BorderBrushProperty, backgroundKey);
            button.SetResourceReference(Control.ForegroundProperty, foregroundKey);
            button.Content = Icon(iconData, iconSize, foregroundKey, 2, false);
            AutomationProperties.SetAutomationId(button, automationId);
            AutomationProperties.SetName(button, name);
            button.ToolTip = name;
            return button;
        }

        public static Style RadioCardStyle()
        {
            Style style = new Style(typeof(RadioButton));
            style.Setters.Add(new Setter(FrameworkElement.MarginProperty, new Thickness(0, 0, 0, 10)));
            style.Setters.Add(new Setter(Control.HorizontalContentAlignmentProperty, HorizontalAlignment.Stretch));
            style.Setters.Add(new Setter(FrameworkElement.CursorProperty, System.Windows.Input.Cursors.Hand));
            style.Setters.Add(new Setter(FrameworkElement.SnapsToDevicePixelsProperty, true));

            ControlTemplate template = new ControlTemplate(typeof(RadioButton));
            FrameworkElementFactory root = new FrameworkElementFactory(typeof(Grid));

            FrameworkElementFactory card = new FrameworkElementFactory(typeof(Border), "Card");
            card.SetResourceReference(Border.BackgroundProperty, KeyOptionBg);
            card.SetResourceReference(Border.BorderBrushProperty, KeyOptionBorder);
            card.SetValue(Border.BorderThicknessProperty, new Thickness(1));
            card.SetValue(Border.CornerRadiusProperty, new CornerRadius(14));
            card.SetValue(Border.PaddingProperty, new Thickness(16, 12, 14, 12));
            FrameworkElementFactory grid = new FrameworkElementFactory(typeof(Grid));
            FrameworkElementFactory col0 = new FrameworkElementFactory(typeof(ColumnDefinition));
            col0.SetValue(ColumnDefinition.WidthProperty, new GridLength(0, GridUnitType.Auto));
            FrameworkElementFactory col1 = new FrameworkElementFactory(typeof(ColumnDefinition));
            col1.SetValue(ColumnDefinition.WidthProperty, new GridLength(1, GridUnitType.Star));
            grid.AppendChild(col0);
            grid.AppendChild(col1);

            FrameworkElementFactory radioHost = new FrameworkElementFactory(typeof(Grid));
            radioHost.SetValue(FrameworkElement.WidthProperty, 20.0);
            radioHost.SetValue(FrameworkElement.HeightProperty, 20.0);
            radioHost.SetValue(FrameworkElement.VerticalAlignmentProperty, VerticalAlignment.Top);
            radioHost.SetValue(FrameworkElement.MarginProperty, new Thickness(0, 2, 12, 0));
            radioHost.SetValue(Grid.ColumnProperty, 0);
            FrameworkElementFactory outerDot = new FrameworkElementFactory(typeof(Ellipse));
            outerDot.SetValue(FrameworkElement.WidthProperty, 20.0);
            outerDot.SetValue(FrameworkElement.HeightProperty, 20.0);
            outerDot.SetValue(Shape.StrokeThicknessProperty, 1.5);
            outerDot.SetResourceReference(Shape.StrokeProperty, KeyMuted);
            radioHost.AppendChild(outerDot);
            FrameworkElementFactory innerDot = new FrameworkElementFactory(typeof(Ellipse), "Dot");
            innerDot.SetValue(FrameworkElement.WidthProperty, 9.0);
            innerDot.SetValue(FrameworkElement.HeightProperty, 9.0);
            innerDot.SetValue(UIElement.VisibilityProperty, Visibility.Collapsed);
            innerDot.SetValue(FrameworkElement.HorizontalAlignmentProperty, HorizontalAlignment.Center);
            innerDot.SetValue(FrameworkElement.VerticalAlignmentProperty, VerticalAlignment.Center);
            innerDot.SetResourceReference(Shape.FillProperty, KeyAccent);
            radioHost.AppendChild(innerDot);
            grid.AppendChild(radioHost);

            FrameworkElementFactory presenter = new FrameworkElementFactory(typeof(ContentPresenter));
            presenter.SetValue(Grid.ColumnProperty, 1);
            presenter.SetValue(ContentPresenter.VerticalAlignmentProperty, VerticalAlignment.Center);
            grid.AppendChild(presenter);
            card.AppendChild(grid);
            root.AppendChild(card);

            FrameworkElementFactory selected = new FrameworkElementFactory(typeof(Border), "Selected");
            selected.SetValue(Border.CornerRadiusProperty, new CornerRadius(14));
            selected.SetValue(Border.BorderThicknessProperty, new Thickness(2));
            selected.SetValue(UIElement.VisibilityProperty, Visibility.Collapsed);
            selected.SetResourceReference(Border.BorderBrushProperty, KeyAccent);
            root.AppendChild(selected);
            template.VisualTree = root;

            Trigger checkedTrigger = new Trigger();
            checkedTrigger.Property = System.Windows.Controls.Primitives.ToggleButton.IsCheckedProperty;
            checkedTrigger.Value = true;
            Setter dotVisibility = new Setter(UIElement.VisibilityProperty, Visibility.Visible);
            dotVisibility.TargetName = "Dot";
            Setter selectedVisibility = new Setter(UIElement.VisibilityProperty, Visibility.Visible);
            selectedVisibility.TargetName = "Selected";
            checkedTrigger.Setters.Add(dotVisibility);
            checkedTrigger.Setters.Add(selectedVisibility);
            template.Triggers.Add(checkedTrigger);
            style.Setters.Add(new Setter(Control.TemplateProperty, template));

            Trigger hover = new Trigger();
            hover.Property = UIElement.IsMouseOverProperty;
            hover.Value = true;
            hover.Setters.Add(new Setter(UIElement.OpacityProperty, 0.92));
            style.Triggers.Add(hover);
            Trigger pressed = new Trigger();
            pressed.Property = System.Windows.Controls.Primitives.ButtonBase.IsPressedProperty;
            pressed.Value = true;
            pressed.Setters.Add(new Setter(UIElement.OpacityProperty, 0.84));
            style.Triggers.Add(pressed);
            return style;
        }
    }
}
