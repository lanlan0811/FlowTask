using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;
using System.Windows.Media.Media3D;
using System.Windows.Shapes;
using System.Windows.Threading;

namespace FlowTaskInstaller
{
    internal sealed class MainWindow : Window
    {
        private enum ShellState
        {
            Preparing,
            Installing,
            Complete,
            Failed
        }

        private sealed class StepVisual
        {
            public InstallStage Stage;
            public Grid Marker;
            public TextBlock Label;
            public TextBlock State;
        }

        private sealed class AmbientOrb
        {
            public TranslateTransform Transform;
            public double RangeX;
            public double RangeY;
            public double Seconds;
        }

        private const double TiltParallaxX = 8.0;
        private const double TiltParallaxY = 6.0;

        private readonly InstallerArguments _arguments;
        private readonly InstallerLog _log;
        private readonly InstallerEngine _engine;
        private readonly DropShadowEffect _windowShadowEffect;
        private readonly DropShadowEffect _plateShadowEffect;

        private ShellState _state = ShellState.Preparing;
        private InstallMode _selectedMode;
        private InstallerRequest _request;
        private InstallerOutcome _outcome;
        private int _finalExitCode;
        private bool _highContrast;
        private bool _motionEnabled;
        private bool _use3D;
        private bool _tiltEnabled;

        private Border _contentBorder;
        private Border _leftPane;
        private FrameworkElement _leftDecor;
        private Canvas _ambientCanvas;
        private readonly List<AmbientOrb> _ambientOrbs = new List<AmbientOrb>();
        private TranslateTransform _ambientParallax;
        private ContentControl _statusBadgeHost;
        private Button _closeButton;
        private Grid _tiltSurface;
        private ContentControl _flatHost;
        private Viewport3D _tiltViewport;
        private Viewport2DVisual3D _tiltVisual;
        private MeshGeometry3D _tiltMesh;
        private PerspectiveCamera _tiltCamera;
        private AxisAngleRotation3D _axisX;
        private AxisAngleRotation3D _axisY;
        private Grid _tiltContent;
        private Border _plate;
        private TextBlock _mainTitle;
        private TextBlock _mainSubtitle;
        private Grid _stageHost;
        private Border _stageCard;

        private DispatcherTimer _tiltTimer;
        private double _targetRx;
        private double _targetRy;
        private double _currentRx;
        private double _currentRy;
        private double _targetParallaxX;
        private double _targetParallaxY;
        private double _currentParallaxX;
        private double _currentParallaxY;

        private Button _defaultButton;

        private TextBlock _progressMessage;
        private Border _progressTrack;
        private Border _progressBar;
        private TranslateTransform _progressBarTransform;
        private readonly List<StepVisual> _progressSteps = new List<StepVisual>();

        private CheckBox _completeLaunchCheck;
        private TextBlock _completeNotice;
        private string _lastStageMessage;

        public int FinalExitCode
        {
            get { return _finalExitCode; }
        }

        public MainWindow(InstallerArguments arguments, InstallerLog log)
        {
            _arguments = arguments;
            _log = log;
            _engine = new InstallerEngine(log);
            _selectedMode = arguments.InitialMode;
            _highContrast = SystemParameters.HighContrast;
            _motionEnabled = SystemParameters.ClientAreaAnimation && !_highContrast;
            _windowShadowEffect = Ui.Shadow(38, 12, 0.28);
            _plateShadowEffect = Ui.Shadow(26, 8, 0.18);

            Title = "简程 FlowTask 安装程序";
            Width = 940;
            Height = 650;
            MinWidth = 940;
            MaxWidth = 940;
            MinHeight = 650;
            MaxHeight = 650;
            WindowStyle = WindowStyle.None;
            AllowsTransparency = true;
            Background = Brushes.Transparent;
            ResizeMode = ResizeMode.NoResize;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            ShowInTaskbar = true;
            UseLayoutRounding = true;
            SnapsToDevicePixels = true;
            FontFamily = Ui.UiFont;
            AutomationProperties.SetName(this, "简程 FlowTask 安装程序");

            Ui.ApplyTheme(Resources, _highContrast);
            BuildWindow();
            _state = ShellState.Preparing;
            RenderState();

            Loaded += OnWindowLoaded;
            Deactivated += OnWindowDeactivated;
            StateChanged += OnWindowStateChanged;
            Closing += OnWindowClosing;
            Closed += OnWindowClosed;
            PreviewKeyDown += OnWindowPreviewKeyDown;
            SystemParameters.StaticPropertyChanged += OnSystemParametersChanged;

            UpdateSystemPreferences(true);
        }

        private void BuildWindow()
        {
            Grid root = new Grid();
            root.Margin = new Thickness(18);

            _contentBorder = new Border();
            _contentBorder.CornerRadius = new CornerRadius(26);
            _contentBorder.BorderThickness = new Thickness(1);
            _contentBorder.ClipToBounds = true;
            _contentBorder.SetResourceReference(Border.BackgroundProperty, Ui.KeyWindowBackground);
            _contentBorder.SetResourceReference(Border.BorderBrushProperty, Ui.KeyGlassBorder);
            _contentBorder.Effect = _windowShadowEffect;
            _contentBorder.SizeChanged += delegate(object sender, SizeChangedEventArgs eventArgs)
            {
                double width = _contentBorder.ActualWidth;
                double height = _contentBorder.ActualHeight;
                _contentBorder.Clip =
                    width > 0 && height > 0
                        ? new RectangleGeometry(new Rect(0, 0, width, height), 26, 26)
                        : null;
            };
            root.Children.Add(_contentBorder);
            Content = root;

            Grid inner = new Grid();
            _contentBorder.Child = inner;
            ColumnDefinition leftColumn = new ColumnDefinition();
            leftColumn.Width = new GridLength(270);
            ColumnDefinition rightColumn = new ColumnDefinition();
            rightColumn.Width = new GridLength(1, GridUnitType.Star);
            inner.ColumnDefinitions.Add(leftColumn);
            inner.ColumnDefinitions.Add(rightColumn);
            RowDefinition singleRow = new RowDefinition();
            singleRow.Height = new GridLength(1, GridUnitType.Star);
            inner.RowDefinitions.Add(singleRow);

            _ambientCanvas = BuildAmbientLayer();
            Grid.SetColumnSpan(_ambientCanvas, 2);
            inner.Children.Add(_ambientCanvas);

            _leftPane = BuildLeftPane();
            Grid.SetColumn(_leftPane, 0);
            inner.Children.Add(_leftPane);

            Grid right = new Grid();
            right.Margin = new Thickness(30, 20, 24, 22);
            RowDefinition topRow = new RowDefinition();
            topRow.Height = GridLength.Auto;
            RowDefinition contentRow = new RowDefinition();
            contentRow.Height = new GridLength(1, GridUnitType.Star);
            right.RowDefinitions.Add(topRow);
            right.RowDefinitions.Add(contentRow);

            Grid topbar = BuildTopbar();
            Grid.SetRow(topbar, 0);
            right.Children.Add(topbar);

            _tiltSurface = new Grid();
            _tiltSurface.Margin = new Thickness(0, 14, 0, 0);
            _tiltSurface.ClipToBounds = true;
            _tiltSurface.SizeChanged += delegate
            {
                ConfigureTiltSize();
            };
            Grid.SetRow(_tiltSurface, 1);

            _flatHost = new ContentControl();
            _flatHost.Focusable = false;
            _flatHost.IsTabStop = false;
            _flatHost.HorizontalContentAlignment = HorizontalAlignment.Stretch;
            _flatHost.VerticalContentAlignment = VerticalAlignment.Stretch;
            _tiltSurface.Children.Add(_flatHost);

            _tiltViewport = BuildTiltViewport();
            _tiltSurface.Children.Add(_tiltViewport);
            right.Children.Add(_tiltSurface);

            _tiltContent = BuildTiltContent();
            _tiltContent.MouseMove += OnTiltMouseMove;
            _tiltContent.MouseLeave += OnTiltMouseLeave;
            Grid.SetColumn(right, 1);
            inner.Children.Add(right);

            _tiltTimer = new DispatcherTimer(DispatcherPriority.Render);
            _tiltTimer.Interval = TimeSpan.FromMilliseconds(16);
            _tiltTimer.Tick += OnTiltTick;

            _leftPane.MouseLeftButtonDown += OnChromeMouseLeftButtonDown;
        }

        private Canvas BuildAmbientLayer()
        {
            Canvas canvas = new Canvas();
            canvas.IsHitTestVisible = false;
            canvas.ClipToBounds = true;
            _ambientParallax = new TranslateTransform();
            canvas.RenderTransform = _ambientParallax;
            AddAmbientOrb(canvas, 520, -175, 430, Color.FromArgb(0x86, 116, 186, 255), 26, 18, 16);
            AddAmbientOrb(canvas, 285, 350, 350, Color.FromArgb(0x70, 92, 224, 208), 22, 14, 20);
            AddAmbientOrb(canvas, 690, 260, 320, Color.FromArgb(0x66, 154, 166, 255), 18, 24, 18);
            return canvas;
        }

        private void AddAmbientOrb(
            Canvas canvas,
            double left,
            double top,
            double size,
            Color color,
            double rangeX,
            double rangeY,
            double seconds
        )
        {
            Ellipse orb = new Ellipse();
            orb.Width = size;
            orb.Height = size;
            orb.IsHitTestVisible = false;
            RadialGradientBrush brush = new RadialGradientBrush();
            brush.Center = new Point(0.5, 0.5);
            brush.GradientOrigin = new Point(0.5, 0.5);
            brush.RadiusX = 0.5;
            brush.RadiusY = 0.5;
            brush.GradientStops.Add(new GradientStop(color, 0));
            brush.GradientStops.Add(new GradientStop(Color.FromArgb((byte)(color.A * 0.45), color.R, color.G, color.B), 0.55));
            brush.GradientStops.Add(new GradientStop(Color.FromArgb(0, color.R, color.G, color.B), 1));
            brush.Freeze();
            orb.Fill = brush;
            Canvas.SetLeft(orb, left);
            Canvas.SetTop(orb, top);
            TranslateTransform transform = new TranslateTransform();
            orb.RenderTransform = transform;
            canvas.Children.Add(orb);
            AmbientOrb info = new AmbientOrb();
            info.Transform = transform;
            info.RangeX = rangeX;
            info.RangeY = rangeY;
            info.Seconds = seconds;
            _ambientOrbs.Add(info);
        }

        private Border BuildLeftPane()
        {
            Border pane = new Border();
            pane.Margin = new Thickness(10, 10, 0, 10);
            pane.CornerRadius = new CornerRadius(20);
            pane.ClipToBounds = true;
            pane.SetResourceReference(Border.BackgroundProperty, Ui.KeyLeftPane);
            pane.SizeChanged += delegate
            {
                double width = pane.ActualWidth;
                double height = pane.ActualHeight;
                pane.Clip =
                    width > 0 && height > 0
                        ? new RectangleGeometry(new Rect(0, 0, width, height), 20, 20)
                        : null;
            };
            pane.MouseLeftButtonDown += OnChromeMouseLeftButtonDown;

            Grid root = new Grid();
            pane.Child = root;

            Grid decor = new Grid();
            decor.IsHitTestVisible = false;
            decor.SetResourceReference(Border.BackgroundProperty, Ui.KeyLeftPane);
            Ellipse glowTop = new Ellipse();
            glowTop.Width = 250;
            glowTop.Height = 250;
            glowTop.HorizontalAlignment = HorizontalAlignment.Left;
            glowTop.VerticalAlignment = VerticalAlignment.Top;
            glowTop.Margin = new Thickness(-120, -100, 0, 0);
            glowTop.Fill = MakeRadialGlow(Color.FromArgb(0x5A, 55, 150, 255));
            decor.Children.Add(glowTop);
            Ellipse glowBottom = new Ellipse();
            glowBottom.Width = 240;
            glowBottom.Height = 240;
            glowBottom.HorizontalAlignment = HorizontalAlignment.Right;
            glowBottom.VerticalAlignment = VerticalAlignment.Bottom;
            glowBottom.Margin = new Thickness(0, 0, -100, -110);
            glowBottom.Fill = MakeRadialGlow(Color.FromArgb(0x4A, 55, 220, 208));
            decor.Children.Add(glowBottom);
            _leftDecor = decor;
            root.Children.Add(decor);

            Grid content = new Grid();
            content.Margin = new Thickness(24, 26, 22, 22);
            RowDefinition brandRow = new RowDefinition();
            brandRow.Height = GridLength.Auto;
            RowDefinition middleRow = new RowDefinition();
            middleRow.Height = new GridLength(1, GridUnitType.Star);
            RowDefinition factsRow = new RowDefinition();
            factsRow.Height = GridLength.Auto;
            content.RowDefinitions.Add(brandRow);
            content.RowDefinitions.Add(middleRow);
            content.RowDefinitions.Add(factsRow);
            root.Children.Add(content);

            StackPanel brand = new StackPanel();
            Viewbox mark = Ui.BrandMark(62);
            mark.HorizontalAlignment = HorizontalAlignment.Left;
            brand.Children.Add(mark);
            TextBlock name = Ui.Text("简程 FlowTask", 22, Ui.KeyLeftText, FontWeights.SemiBold, false, 0);
            name.Margin = new Thickness(0, 14, 0, 0);
            brand.Children.Add(name);
            TextBlock setup = Ui.Text("INSTALLER  ·  SETUP", 10.5, Ui.KeyLeftMuted, FontWeights.Medium, false, 0);
            setup.Margin = new Thickness(1, 5, 0, 0);
            brand.Children.Add(setup);
            Border versionPill = new Border();
            versionPill.HorizontalAlignment = HorizontalAlignment.Left;
            versionPill.CornerRadius = new CornerRadius(999);
            versionPill.BorderThickness = new Thickness(1);
            versionPill.Padding = new Thickness(10, 5, 12, 5);
            versionPill.Margin = new Thickness(0, 16, 0, 0);
            versionPill.SetResourceReference(Border.BackgroundProperty, Ui.KeyLeftPillBg);
            versionPill.SetResourceReference(Border.BorderBrushProperty, Ui.KeyLeftPillBorder);
            StackPanel pillContent = new StackPanel();
            pillContent.Orientation = Orientation.Horizontal;
            Viewbox pillIcon = Ui.Icon(Ui.IconShield, 13, Ui.KeyLeftText, 1.8, false);
            pillIcon.Margin = new Thickness(0, 0, 6, 0);
            pillContent.Children.Add(pillIcon);
            pillContent.Children.Add(Ui.Text("版本 v" + BuildInfo.Version, 11.5, Ui.KeyLeftText, FontWeights.Medium, false, 0));
            versionPill.Child = pillContent;
            brand.Children.Add(versionPill);
            Grid.SetRow(brand, 0);
            content.Children.Add(brand);

            StackPanel pitch = new StackPanel();
            pitch.VerticalAlignment = VerticalAlignment.Center;
            pitch.Margin = new Thickness(0, 8, 0, 18);
            pitch.Children.Add(Ui.Text("把想法变成任务，", 17.5, Ui.KeyLeftText, FontWeights.Medium, false, 0));
            TextBlock secondLine = Ui.Text("把每次交付留在本机。", 17.5, Ui.KeyLeftText, FontWeights.Medium, false, 0);
            secondLine.Margin = new Thickness(0, 4, 0, 0);
            pitch.Children.Add(secondLine);
            TextBlock pitchCopy = Ui.Text(
                "本地优先的任务调度与交付工作台。安装过程不会上传或删除你的任务、设置与本地数据库。",
                11.5,
                Ui.KeyLeftMuted,
                FontWeights.Normal,
                true,
                19
            );
            pitchCopy.Margin = new Thickness(0, 16, 0, 0);
            pitch.Children.Add(pitchCopy);
            Grid.SetRow(pitch, 1);
            content.Children.Add(pitch);

            StackPanel facts = new StackPanel();
            Border divider = new Border();
            divider.Height = 1;
            divider.Margin = new Thickness(0, 0, 0, 14);
            divider.SetResourceReference(Border.BackgroundProperty, Ui.KeyLeftPillBorder);
            facts.Children.Add(divider);
            facts.Children.Add(BuildLeftFact(Ui.IconShield, "仅本机数据与本地服务"));
            facts.Children.Add(BuildLeftFact(Ui.IconLock, "升级保留任务、设置与插件"));
            facts.Children.Add(BuildLeftFact(Ui.IconPackage, "可通过系统正常卸载"));
            Grid.SetRow(facts, 2);
            content.Children.Add(facts);

            return pane;
        }

        private static Border BuildLeftFact(string iconData, string text)
        {
            Border row = new Border();
            row.Margin = new Thickness(0, 0, 0, 9);
            StackPanel panel = new StackPanel();
            panel.Orientation = Orientation.Horizontal;
            Viewbox icon = Ui.Icon(iconData, 14, Ui.KeyLeftMuted, 1.7, false);
            icon.Margin = new Thickness(0, 0, 8, 0);
            panel.Children.Add(icon);
            panel.Children.Add(Ui.Text(text, 11.5, Ui.KeyLeftMuted, FontWeights.Normal, false, 0));
            row.Child = panel;
            return row;
        }

        private static Brush MakeRadialGlow(Color color)
        {
            RadialGradientBrush brush = new RadialGradientBrush();
            brush.Center = new Point(0.5, 0.5);
            brush.GradientOrigin = new Point(0.5, 0.5);
            brush.RadiusX = 0.5;
            brush.RadiusY = 0.5;
            brush.GradientStops.Add(new GradientStop(color, 0));
            brush.GradientStops.Add(new GradientStop(Color.FromArgb((byte)(color.A * 0.45), color.R, color.G, color.B), 0.55));
            brush.GradientStops.Add(new GradientStop(Color.FromArgb(0, color.R, color.G, color.B), 1));
            brush.Freeze();
            return brush;
        }

        private Grid BuildTopbar()
        {
            Grid topbar = new Grid();
            topbar.Background = Brushes.Transparent;
            topbar.MouseLeftButtonDown += OnChromeMouseLeftButtonDown;
            ColumnDefinition spacer = new ColumnDefinition();
            spacer.Width = new GridLength(1, GridUnitType.Star);
            ColumnDefinition buttonsColumn = new ColumnDefinition();
            buttonsColumn.Width = GridLength.Auto;
            topbar.ColumnDefinitions.Add(spacer);
            topbar.ColumnDefinitions.Add(buttonsColumn);

            _statusBadgeHost = new ContentControl();
            _statusBadgeHost.HorizontalAlignment = HorizontalAlignment.Left;
            _statusBadgeHost.VerticalAlignment = VerticalAlignment.Center;
            _statusBadgeHost.IsTabStop = false;
            _statusBadgeHost.Focusable = false;
            Grid.SetColumn(_statusBadgeHost, 0);
            topbar.Children.Add(_statusBadgeHost);

            StackPanel windowButtons = new StackPanel();
            windowButtons.Orientation = Orientation.Horizontal;
            windowButtons.HorizontalAlignment = HorizontalAlignment.Right;
            windowButtons.VerticalAlignment = VerticalAlignment.Top;
            Button minimizeButton = Ui.CreateIconButton(Ui.IconMinimize, Ui.KeyOptionBg, Ui.KeyText, 16, "window-minimize", "最小化");
            minimizeButton.Margin = new Thickness(0, 0, 8, 0);
            minimizeButton.Click += OnMinimizeClick;
            _closeButton = Ui.CreateIconButton(Ui.IconClose, Ui.KeyDangerSoft, Ui.KeyDanger, 15, "window-close", "关闭安装程序");
            _closeButton.Click += OnCloseClick;
            windowButtons.Children.Add(minimizeButton);
            windowButtons.Children.Add(_closeButton);
            Grid.SetColumn(windowButtons, 1);
            topbar.Children.Add(windowButtons);
            return topbar;
        }

        private Viewport3D BuildTiltViewport()
        {
            _tiltViewport = new Viewport3D();
            _tiltViewport.Visibility = Visibility.Collapsed;
            _tiltViewport.ClipToBounds = true;

            _tiltCamera = new PerspectiveCamera();
            _tiltCamera.FieldOfView = 32;
            _tiltCamera.NearPlaneDistance = 0.1;
            _tiltCamera.FarPlaneDistance = 10000;
            _tiltCamera.Position = new Point3D(0, 0, 900);
            _tiltCamera.LookDirection = new Vector3D(0, 0, -1);
            _tiltCamera.UpDirection = new Vector3D(0, 1, 0);
            _tiltViewport.Camera = _tiltCamera;

            _tiltVisual = new Viewport2DVisual3D();
            _tiltMesh = new MeshGeometry3D();
            // Viewed from the +Z camera, front faces wind counter-clockwise in WPF's
            // right-handed 3D space; keep the winding aligned or the visual host is culled.
            _tiltMesh.TriangleIndices = new Int32Collection(new int[] { 0, 2, 1, 0, 3, 2 });
            PointCollection textureCoordinates = new PointCollection();
            textureCoordinates.Add(new Point(0, 0));
            textureCoordinates.Add(new Point(1, 0));
            textureCoordinates.Add(new Point(1, 1));
            textureCoordinates.Add(new Point(0, 1));
            _tiltMesh.TextureCoordinates = textureCoordinates;
            _tiltVisual.Geometry = _tiltMesh;
            DiffuseMaterial material = new DiffuseMaterial(Brushes.White);
            Viewport2DVisual3D.SetIsVisualHostMaterial(material, true);
            _tiltVisual.Material = material;

            _axisX = new AxisAngleRotation3D(new Vector3D(1, 0, 0), 0);
            _axisY = new AxisAngleRotation3D(new Vector3D(0, 1, 0), 0);
            RotateTransform3D rotateX = new RotateTransform3D(_axisX);
            RotateTransform3D rotateY = new RotateTransform3D(_axisY);
            Transform3DGroup group = new Transform3DGroup();
            group.Children.Add(rotateY);
            group.Children.Add(rotateX);
            _tiltVisual.Transform = group;
            _tiltViewport.Children.Add(_tiltVisual);

            AmbientLight light = new AmbientLight(Colors.White);
            ModelVisual3D lightVisual = new ModelVisual3D();
            lightVisual.Content = light;
            _tiltViewport.Children.Add(lightVisual);
            return _tiltViewport;
        }

        private Grid BuildTiltContent()
        {
            Grid outer = new Grid();
            outer.Background = Brushes.Transparent;
            outer.ClipToBounds = false;

            _plate = new Border();
            _plate.Margin = new Thickness(16, 12, 16, 14);
            _plate.CornerRadius = new CornerRadius(22);
            _plate.BorderThickness = new Thickness(1);
            _plate.Padding = new Thickness(22, 18, 22, 14);
            _plate.SetResourceReference(Border.BackgroundProperty, Ui.KeyGlassPlate);
            _plate.SetResourceReference(Border.BorderBrushProperty, Ui.KeyGlassBorder);
            _plate.Effect = _plateShadowEffect;
            outer.Children.Add(_plate);

            Grid layout = new Grid();
            _plate.Child = layout;
            RowDefinition titleRow = new RowDefinition();
            titleRow.Height = GridLength.Auto;
            RowDefinition stageRow = new RowDefinition();
            stageRow.Height = new GridLength(1, GridUnitType.Star);
            RowDefinition footerRow = new RowDefinition();
            footerRow.Height = GridLength.Auto;
            layout.RowDefinitions.Add(titleRow);
            layout.RowDefinitions.Add(stageRow);
            layout.RowDefinitions.Add(footerRow);

            StackPanel headingStack = new StackPanel();
            _mainTitle = Ui.Text(string.Empty, 26, Ui.KeyText, FontWeights.SemiBold, false, 33);
            AutomationProperties.SetAutomationId(_mainTitle, "state-title");
            headingStack.Children.Add(_mainTitle);
            _mainSubtitle = Ui.Text(string.Empty, 12.5, Ui.KeyMuted, FontWeights.Normal, true, 20);
            _mainSubtitle.Margin = new Thickness(0, 6, 0, 0);
            headingStack.Children.Add(_mainSubtitle);
            Grid.SetRow(headingStack, 0);
            layout.Children.Add(headingStack);

            _stageHost = new Grid();
            _stageHost.Margin = new Thickness(0, 16, 0, 12);
            AutomationProperties.SetAutomationId(_stageHost, "stage-content");
            _stageCard = new Border();
            _stageCard.CornerRadius = new CornerRadius(18);
            _stageCard.BorderThickness = new Thickness(1);
            _stageCard.Padding = new Thickness(22, 20, 22, 20);
            _stageCard.VerticalAlignment = VerticalAlignment.Top;
            _stageCard.SetResourceReference(Border.BackgroundProperty, Ui.KeyStageCard);
            _stageCard.SetResourceReference(Border.BorderBrushProperty, Ui.KeyStageBorder);
            _stageHost.Children.Add(_stageCard);
            Grid.SetRow(_stageHost, 1);
            layout.Children.Add(_stageHost);

            Grid footer = new Grid();
            ColumnDefinition footerSpacer = new ColumnDefinition();
            footerSpacer.Width = new GridLength(1, GridUnitType.Star);
            ColumnDefinition footerBrandColumn = new ColumnDefinition();
            footerBrandColumn.Width = GridLength.Auto;
            footer.ColumnDefinitions.Add(footerSpacer);
            footer.ColumnDefinitions.Add(footerBrandColumn);
            StackPanel footerCopy = new StackPanel();
            footerCopy.Orientation = Orientation.Horizontal;
            Viewbox footerIcon = Ui.Icon(Ui.IconLock, 12.5, Ui.KeyMuted, 1.7, false);
            footerIcon.Margin = new Thickness(0, 0, 6, 0);
            footerCopy.Children.Add(footerIcon);
            footerCopy.Children.Add(Ui.Text("安装不会删除本地数据库；任务、设置和插件将保留。", 11, Ui.KeyMuted, FontWeights.Normal, false, 0));
            footer.Children.Add(footerCopy);
            TextBlock brand = Ui.Text("FlowTask Setup · v" + BuildInfo.Version, 10.5, Ui.KeyMuted, FontWeights.Normal, false, 0);
            brand.HorizontalAlignment = HorizontalAlignment.Right;
            Grid.SetColumn(brand, 1);
            footer.Children.Add(brand);
            Grid.SetRow(footer, 2);
            layout.Children.Add(footer);
            return outer;
        }

        private void RenderState()
        {
            if (_progressBarTransform != null)
            {
                _progressBarTransform.BeginAnimation(TranslateTransform.XProperty, null);
                _progressBarTransform = null;
            }
            _progressMessage = null;
            _progressTrack = null;
            _progressBar = null;
            _completeLaunchCheck = null;
            _completeNotice = null;
            _progressSteps.Clear();

            if (_state == ShellState.Installing)
            {
                _tiltEnabled = false;
                StopTiltImmediately();
            }
            else if (_state == ShellState.Failed)
            {
                _tiltEnabled = false;
                StopTiltImmediately();
            }
            else
            {
                _tiltEnabled = true;
            }

            UpdateHeader();
            UpdateStatusBadge();

            FrameworkElement view;
            if (_state == ShellState.Preparing) view = BuildPrepareView();
            else if (_state == ShellState.Installing) view = BuildInstallingView();
            else if (_state == ShellState.Complete) view = BuildCompleteView();
            else view = BuildFailedView();

            _stageCard.Child = view;
            _closeButton.IsEnabled = _state != ShellState.Installing;
            AnimateStageView(view);
        }

        private void UpdateHeader()
        {
            bool existing = _arguments.ExistingMode.HasValue;
            if (_state == ShellState.Preparing)
            {
                _mainTitle.Text = existing ? "升级简程 FlowTask" : "安装简程 FlowTask";
                _mainSubtitle.Text = existing
                    ? "检测到已有 FlowTask 安装。升级会沿用现有安装类型与位置，本地任务、设置和插件保持不变。"
                    : "把 FlowTask 安装到这台电脑。安装过程保留本地数据，不会上传任何任务或设置。";
            }
            else if (_state == ShellState.Installing)
            {
                _mainTitle.Text = "正在安装 FlowTask";
                _mainSubtitle.Text = "窗口会在内层安装引擎返回真实退出码后切换状态。安装期间不能关闭窗口，避免留下半安装状态。";
            }
            else if (_state == ShellState.Complete)
            {
                _mainTitle.Text = existing ? "升级已完成" : "安装已完成";
                _mainSubtitle.Text = "简程 FlowTask 已可以使用。你可以选择立即启动；本地任务、设置和插件保持不变。";
            }
            else
            {
                _mainTitle.Text = "安装没有完成";
                _mainSubtitle.Text = "内层安装引擎返回了真实退出码。请查看日志与错误信息，修复后可以重试。";
            }
        }

        private void UpdateStatusBadge()
        {
            string label;
            string softKey;
            string strongKey;
            if (_state == ShellState.Preparing)
            {
                label = _arguments.ExistingMode.HasValue ? "准备升级" : "准备就绪";
                softKey = Ui.KeyAccentSoft;
                strongKey = Ui.KeyAccent;
            }
            else if (_state == ShellState.Installing)
            {
                label = "正在安装";
                softKey = Ui.KeyWarningSoft;
                strongKey = Ui.KeyWarning;
            }
            else if (_state == ShellState.Complete)
            {
                label = "安装完成";
                softKey = Ui.KeySuccessSoft;
                strongKey = Ui.KeySuccess;
            }
            else
            {
                label = "安装失败";
                softKey = Ui.KeyDangerSoft;
                strongKey = Ui.KeyDanger;
            }

            Border pill = new Border();
            pill.CornerRadius = new CornerRadius(999);
            pill.Padding = new Thickness(11, 6, 13, 6);
            pill.VerticalAlignment = VerticalAlignment.Center;
            pill.SetResourceReference(Border.BackgroundProperty, softKey);
            AutomationProperties.SetAutomationId(pill, "status-badge");
            StackPanel content = new StackPanel();
            content.Orientation = Orientation.Horizontal;
            Ellipse dot = new Ellipse();
            dot.Width = 7;
            dot.Height = 7;
            dot.Margin = new Thickness(0, 0, 7, 0);
            dot.VerticalAlignment = VerticalAlignment.Center;
            dot.SetResourceReference(Shape.FillProperty, strongKey);
            content.Children.Add(dot);
            TextBlock text = Ui.Text(label, 11.5, strongKey, FontWeights.SemiBold, false, 0);
            content.Children.Add(text);
            pill.Child = content;
            _statusBadgeHost.Content = pill;
        }

        private FrameworkElement BuildPrepareView()
        {
            StackPanel root = new StackPanel();
            if (_arguments.ExplicitMode.HasValue)
            {
                root.Children.Add(
                    BuildModeCard(
                        _arguments.ExplicitMode.Value == InstallMode.AllUsers ? "为这台电脑上的所有用户安装" : "仅为我安装",
                        _arguments.ExplicitMode.Value == InstallMode.AllUsers
                            ? "安装类型由启动参数 /allusers 指定，将按原参数转发给安装引擎。"
                            : "安装类型由启动参数 /currentuser 指定，将按原参数转发给安装引擎。"
                    )
                );
            }
            else
            {
                RadioButton currentRadio = CreateModeRadio(
                    "仅为我安装",
                    "安装到当前用户，不需要管理员权限（推荐）。",
                    InstallMode.CurrentUser,
                    _selectedMode == InstallMode.CurrentUser,
                    "mode-current"
                );
                RadioButton allRadio = CreateModeRadio(
                    "为这台电脑上的所有用户安装",
                    "安装到系统范围，会出现 Windows 管理员确认。",
                    InstallMode.AllUsers,
                    _selectedMode == InstallMode.AllUsers,
                    "mode-all"
                );
                currentRadio.Checked += delegate
                {
                    _selectedMode = InstallMode.CurrentUser;
                };
                allRadio.Checked += delegate
                {
                    _selectedMode = InstallMode.AllUsers;
                };
                root.Children.Add(currentRadio);
                root.Children.Add(allRadio);
            }

            Border note = new Border();
            note.CornerRadius = new CornerRadius(12);
            note.BorderThickness = new Thickness(1);
            note.Padding = new Thickness(14, 11, 14, 11);
            note.Margin = new Thickness(0, 2, 0, 0);
            note.SetResourceReference(Border.BackgroundProperty, Ui.KeyOptionBg);
            note.SetResourceReference(Border.BorderBrushProperty, Ui.KeyOptionBorder);
            StackPanel noteCopy = new StackPanel();
            string noteText;
            if (_arguments.ExplicitMode.HasValue)
            {
                noteText = _arguments.ExistingMode.HasValue
                    ? "已有安装将被升级，本地任务、设置与插件保持不变。安装类型由启动参数指定，本窗口不会修改它。"
                    : "安装类型由启动参数指定，本窗口不会修改它；其余参数会原样转发给安装引擎。";
            }
            else if (_arguments.ExistingMode.HasValue)
            {
                noteText =
                    "已检测到" +
                    ModeLabel(_arguments.ExistingMode.Value) +
                    "安装，已继承该安装类型。升级会保留本地任务与设置。";
            }
            else
            {
                noteText = "未检测到已有安装。新安装默认仅为你安装，也可以选择为这台电脑上的所有用户安装。";
            }
            noteCopy.Children.Add(Ui.Text(noteText, 11.5, Ui.KeyMuted, FontWeights.Normal, true, 18.5));
            note.Child = noteCopy;
            root.Children.Add(note);

            Grid actions = new Grid();
            actions.Margin = new Thickness(0, 18, 0, 0);
            ColumnDefinition leftAction = new ColumnDefinition();
            leftAction.Width = GridLength.Auto;
            ColumnDefinition actionSpacer = new ColumnDefinition();
            actionSpacer.Width = new GridLength(1, GridUnitType.Star);
            ColumnDefinition rightAction = new ColumnDefinition();
            rightAction.Width = GridLength.Auto;
            actions.ColumnDefinitions.Add(leftAction);
            actions.ColumnDefinitions.Add(actionSpacer);
            actions.ColumnDefinitions.Add(rightAction);

            Button cancel = Ui.CreateButton("取消", null, false, false, "cancel-button", _motionEnabled);
            cancel.Click += delegate { Close(); };
            cancel.HorizontalAlignment = HorizontalAlignment.Left;
            Grid.SetColumn(cancel, 0);
            actions.Children.Add(cancel);

            string primaryLabel = _arguments.ExistingMode.HasValue ? "升级 FlowTask" : "安装 FlowTask";
            Button install = Ui.CreateButton(primaryLabel, Ui.IconDownload, true, false, "install-button", _motionEnabled);
            install.Click += OnInstallClick;
            install.HorizontalAlignment = HorizontalAlignment.Right;
            Grid.SetColumn(install, 2);
            actions.Children.Add(install);
            RegisterDefaultButton(install);
            root.Children.Add(actions);
            return root;
        }

        private Border BuildModeCard(string title, string description)
        {
            Border card = new Border();
            card.CornerRadius = new CornerRadius(14);
            card.BorderThickness = new Thickness(2);
            card.Padding = new Thickness(16, 13, 14, 13);
            card.Margin = new Thickness(0, 0, 0, 10);
            card.SetResourceReference(Border.BackgroundProperty, Ui.KeyOptionBg);
            card.SetResourceReference(Border.BorderBrushProperty, Ui.KeyAccent);
            Grid grid = new Grid();
            ColumnDefinition dotColumn = new ColumnDefinition();
            dotColumn.Width = GridLength.Auto;
            ColumnDefinition textColumn = new ColumnDefinition();
            textColumn.Width = new GridLength(1, GridUnitType.Star);
            grid.ColumnDefinitions.Add(dotColumn);
            grid.ColumnDefinitions.Add(textColumn);
            Grid dotHost = new Grid();
            dotHost.Width = 20;
            dotHost.Height = 20;
            dotHost.VerticalAlignment = VerticalAlignment.Top;
            dotHost.Margin = new Thickness(0, 2, 12, 0);
            Ellipse ring = new Ellipse();
            ring.Width = 20;
            ring.Height = 20;
            ring.StrokeThickness = 1.5;
            ring.SetResourceReference(Shape.StrokeProperty, Ui.KeyAccent);
            dotHost.Children.Add(ring);
            Ellipse dot = new Ellipse();
            dot.Width = 9;
            dot.Height = 9;
            dot.SetResourceReference(Shape.FillProperty, Ui.KeyAccent);
            dotHost.Children.Add(dot);
            grid.Children.Add(dotHost);
            StackPanel copy = new StackPanel();
            copy.Children.Add(Ui.Text(title, 13.5, Ui.KeyText, FontWeights.SemiBold, false, 0));
            TextBlock desc = Ui.Text(description, 11.5, Ui.KeyMuted, FontWeights.Normal, true, 18);
            desc.Margin = new Thickness(0, 3, 0, 0);
            copy.Children.Add(desc);
            Grid.SetColumn(copy, 1);
            grid.Children.Add(copy);
            card.Child = grid;
            return card;
        }

        private RadioButton CreateModeRadio(
            string title,
            string description,
            InstallMode mode,
            bool selected,
            string automationId
        )
        {
            RadioButton radio = new RadioButton();
            radio.Style = Ui.RadioCardStyle();
            radio.GroupName = "flowtask-install-mode";
            radio.IsChecked = selected;
            radio.HorizontalContentAlignment = HorizontalAlignment.Stretch;
            StackPanel copy = new StackPanel();
            copy.Children.Add(Ui.Text(title, 13.5, Ui.KeyText, FontWeights.SemiBold, false, 0));
            TextBlock desc = Ui.Text(description, 11.5, Ui.KeyMuted, FontWeights.Normal, true, 18);
            desc.Margin = new Thickness(0, 3, 0, 0);
            copy.Children.Add(desc);
            radio.Content = copy;
            AutomationProperties.SetAutomationId(radio, automationId);
            AutomationProperties.SetName(radio, title);
            radio.Tag = mode;
            return radio;
        }

        private FrameworkElement BuildInstallingView()
        {
            StackPanel root = new StackPanel();
            _progressMessage = Ui.Text(_lastStageMessage ?? "正在准备临时目录…", 14, Ui.KeyText, FontWeights.SemiBold, false, 0);
            AutomationProperties.SetAutomationId(_progressMessage, "install-phase");
            root.Children.Add(_progressMessage);

            _progressTrack = new Border();
            _progressTrack.Height = 8;
            _progressTrack.CornerRadius = new CornerRadius(5);
            _progressTrack.ClipToBounds = true;
            _progressTrack.Margin = new Thickness(0, 14, 0, 0);
            _progressTrack.SetResourceReference(Border.BackgroundProperty, Ui.KeyTrack);
            _progressBar = new Border();
            _progressBar.Height = 8;
            _progressBar.Width = 156;
            _progressBar.CornerRadius = new CornerRadius(5);
            _progressBar.HorizontalAlignment = HorizontalAlignment.Left;
            _progressBar.SetResourceReference(Border.BackgroundProperty, Ui.KeyProgress);
            _progressBarTransform = new TranslateTransform();
            _progressBar.RenderTransform = _progressBarTransform;
            _progressTrack.Child = _progressBar;
            _progressTrack.SizeChanged += delegate
            {
                StartProgressAnimation();
            };
            root.Children.Add(_progressTrack);

            StackPanel steps = new StackPanel();
            steps.Margin = new Thickness(0, 20, 0, 0);
            AddProgressStep(steps, InstallStage.PreparingTemp, "准备临时目录");
            AddProgressStep(steps, InstallStage.Verifying, "校验内层安装器");
            AddProgressStep(steps, InstallStage.Installing, "运行内层 NSIS 安装引擎");
            AddProgressStep(steps, InstallStage.Cleaning, "清理临时文件");
            root.Children.Add(steps);

            TextBlock note = Ui.Text(
                "进度条为不确定进度，不显示虚假百分比。安装中的窗口不可关闭或取消；完成后会显示真实退出码或可选的启动入口。",
                11.5,
                Ui.KeyMuted,
                FontWeights.Normal,
                true,
                18.5
            );
            note.Margin = new Thickness(0, 14, 0, 0);
            root.Children.Add(note);

            UpdateProgressSteps(InstallStage.PreparingTemp);
            return root;
        }

        private void AddProgressStep(StackPanel host, InstallStage stage, string label)
        {
            Grid row = new Grid();
            row.Margin = new Thickness(0, 0, 0, 11);
            ColumnDefinition markerColumn = new ColumnDefinition();
            markerColumn.Width = new GridLength(28);
            ColumnDefinition labelColumn = new ColumnDefinition();
            labelColumn.Width = new GridLength(1, GridUnitType.Star);
            ColumnDefinition stateColumn = new ColumnDefinition();
            stateColumn.Width = GridLength.Auto;
            row.ColumnDefinitions.Add(markerColumn);
            row.ColumnDefinitions.Add(labelColumn);
            row.ColumnDefinitions.Add(stateColumn);

            Grid marker = new Grid();
            marker.Width = 18;
            marker.Height = 18;
            marker.HorizontalAlignment = HorizontalAlignment.Left;
            marker.VerticalAlignment = VerticalAlignment.Center;
            row.Children.Add(marker);

            TextBlock labelBlock = Ui.Text(label, 12.5, Ui.KeyMuted, FontWeights.Normal, false, 0);
            Grid.SetColumn(labelBlock, 1);
            row.Children.Add(labelBlock);

            TextBlock stateBlock = Ui.Text("等待", 11.5, Ui.KeyMuted, FontWeights.Normal, false, 0);
            stateBlock.HorizontalAlignment = HorizontalAlignment.Right;
            Grid.SetColumn(stateBlock, 2);
            row.Children.Add(stateBlock);

            StepVisual visual = new StepVisual();
            visual.Stage = stage;
            visual.Marker = marker;
            visual.Label = labelBlock;
            visual.State = stateBlock;
            _progressSteps.Add(visual);
            host.Children.Add(row);
        }

        private void UpdateProgressSteps(InstallStage activeStage)
        {
            for (int index = 0; index < _progressSteps.Count; index++)
            {
                StepVisual step = _progressSteps[index];
                int compare = ((int)step.Stage).CompareTo((int)activeStage);
                step.Marker.Children.Clear();
                if (compare < 0)
                {
                    step.Marker.Children.Add(Ui.Icon(Ui.IconCheck, 14, Ui.KeySuccess, 2.3, false));
                    step.Label.FontWeight = FontWeights.Normal;
                    step.Label.SetResourceReference(TextBlock.ForegroundProperty, Ui.KeyMuted);
                    step.State.Text = "已完成";
                    step.State.SetResourceReference(TextBlock.ForegroundProperty, Ui.KeySuccess);
                }
                else if (compare == 0)
                {
                    Ellipse ring = new Ellipse();
                    ring.Width = 16;
                    ring.Height = 16;
                    ring.StrokeThickness = 1.6;
                    ring.HorizontalAlignment = HorizontalAlignment.Center;
                    ring.VerticalAlignment = VerticalAlignment.Center;
                    ring.SetResourceReference(Shape.StrokeProperty, Ui.KeyAccent);
                    step.Marker.Children.Add(ring);
                    Ellipse dot = new Ellipse();
                    dot.Width = 7;
                    dot.Height = 7;
                    dot.HorizontalAlignment = HorizontalAlignment.Center;
                    dot.VerticalAlignment = VerticalAlignment.Center;
                    dot.SetResourceReference(Shape.FillProperty, Ui.KeyAccent);
                    step.Marker.Children.Add(dot);
                    step.Label.FontWeight = FontWeights.SemiBold;
                    step.Label.SetResourceReference(TextBlock.ForegroundProperty, Ui.KeyText);
                    step.State.Text = "进行中";
                    step.State.SetResourceReference(TextBlock.ForegroundProperty, Ui.KeyAccent);
                }
                else
                {
                    Ellipse ring = new Ellipse();
                    ring.Width = 14;
                    ring.Height = 14;
                    ring.StrokeThickness = 1.4;
                    ring.HorizontalAlignment = HorizontalAlignment.Center;
                    ring.VerticalAlignment = VerticalAlignment.Center;
                    ring.Opacity = 0.7;
                    ring.SetResourceReference(Shape.StrokeProperty, Ui.KeyMuted);
                    step.Marker.Children.Add(ring);
                    step.Label.FontWeight = FontWeights.Normal;
                    step.Label.SetResourceReference(TextBlock.ForegroundProperty, Ui.KeyMuted);
                    step.State.Text = "等待";
                    step.State.SetResourceReference(TextBlock.ForegroundProperty, Ui.KeyMuted);
                }
            }
        }

        private void OnInstallProgress(InstallerProgress progress)
        {
            if (_state != ShellState.Installing || progress == null) return;
            _lastStageMessage = progress.Message;
            if (_progressMessage != null)
            {
                _progressMessage.Text = progress.Message;
                UpdateProgressSteps(progress.Stage);
            }
        }

        private FrameworkElement BuildCompleteView()
        {
            StackPanel root = new StackPanel();
            Grid summary = new Grid();
            ColumnDefinition iconColumn = new ColumnDefinition();
            iconColumn.Width = GridLength.Auto;
            ColumnDefinition copyColumn = new ColumnDefinition();
            copyColumn.Width = new GridLength(1, GridUnitType.Star);
            summary.ColumnDefinitions.Add(iconColumn);
            summary.ColumnDefinitions.Add(copyColumn);

            Border badge = new Border();
            badge.Width = 54;
            badge.Height = 54;
            badge.CornerRadius = new CornerRadius(27);
            badge.VerticalAlignment = VerticalAlignment.Top;
            badge.Margin = new Thickness(0, 0, 14, 0);
            badge.SetResourceReference(Border.BackgroundProperty, Ui.KeySuccessSoft);
            Viewbox check = Ui.Icon(Ui.IconCheckCircle, 28, Ui.KeySuccess, 2, false);
            badge.Child = check;
            summary.Children.Add(badge);

            StackPanel copy = new StackPanel();
            copy.Children.Add(Ui.Text("FlowTask v" + BuildInfo.Version + " 已可以使用", 14, Ui.KeyText, FontWeights.SemiBold, false, 0));
            string location = _outcome != null && !string.IsNullOrEmpty(_outcome.InstallLocation)
                ? _outcome.InstallLocation
                : "开始菜单与桌面快捷方式已创建。";
            TextBlock locationText = Ui.Text(
                _outcome != null && !string.IsNullOrEmpty(_outcome.InstallLocation)
                    ? "安装位置：" + location
                    : location,
                11.5,
                Ui.KeyMuted,
                FontWeights.Normal,
                true,
                18.5
            );
            locationText.Margin = new Thickness(0, 4, 0, 0);
            copy.Children.Add(locationText);
            Grid.SetColumn(copy, 1);
            summary.Children.Add(copy);
            root.Children.Add(summary);

            _completeLaunchCheck = new CheckBox();
            _completeLaunchCheck.IsChecked = true;
            _completeLaunchCheck.Margin = new Thickness(0, 18, 0, 0);
            _completeLaunchCheck.FontFamily = Ui.UiFont;
            _completeLaunchCheck.SetResourceReference(Control.ForegroundProperty, Ui.KeyText);
            _completeLaunchCheck.Content = Ui.Text("完成后启动 FlowTask", 12.5, Ui.KeyText, FontWeights.Normal, false, 0);
            AutomationProperties.SetAutomationId(_completeLaunchCheck, "launch-checkbox");
            AutomationProperties.SetName(_completeLaunchCheck, "完成后启动 FlowTask");
            root.Children.Add(_completeLaunchCheck);

            _completeNotice = Ui.Text(string.Empty, 11.5, Ui.KeyDanger, FontWeights.Normal, true, 18);
            _completeNotice.Margin = new Thickness(0, 8, 0, 0);
            _completeNotice.Visibility = Visibility.Collapsed;
            root.Children.Add(_completeNotice);

            Grid actions = new Grid();
            actions.Margin = new Thickness(0, 18, 0, 0);
            ColumnDefinition spacer = new ColumnDefinition();
            spacer.Width = new GridLength(1, GridUnitType.Star);
            ColumnDefinition actionColumn = new ColumnDefinition();
            actionColumn.Width = GridLength.Auto;
            actions.ColumnDefinitions.Add(spacer);
            actions.ColumnDefinitions.Add(actionColumn);
            Button finish = Ui.CreateButton("完成", Ui.IconCheck, true, false, "finish-button", _motionEnabled);
            finish.HorizontalAlignment = HorizontalAlignment.Right;
            finish.Click += OnFinishClick;
            Grid.SetColumn(finish, 1);
            actions.Children.Add(finish);
            RegisterDefaultButton(finish);
            root.Children.Add(actions);
            return root;
        }

        private FrameworkElement BuildFailedView()
        {
            StackPanel root = new StackPanel();
            Grid summary = new Grid();
            ColumnDefinition iconColumn = new ColumnDefinition();
            iconColumn.Width = GridLength.Auto;
            ColumnDefinition copyColumn = new ColumnDefinition();
            copyColumn.Width = new GridLength(1, GridUnitType.Star);
            summary.ColumnDefinitions.Add(iconColumn);
            summary.ColumnDefinitions.Add(copyColumn);

            Border badge = new Border();
            badge.Width = 52;
            badge.Height = 52;
            badge.CornerRadius = new CornerRadius(26);
            badge.VerticalAlignment = VerticalAlignment.Top;
            badge.Margin = new Thickness(0, 0, 14, 0);
            badge.SetResourceReference(Border.BackgroundProperty, Ui.KeyDangerSoft);
            badge.Child = Ui.Icon(Ui.IconWarning, 27, Ui.KeyDanger, 2, false);
            summary.Children.Add(badge);

            StackPanel copy = new StackPanel();
            copy.Children.Add(Ui.Text("安装未完成", 15, Ui.KeyText, FontWeights.SemiBold, false, 0));
            TextBlock error = Ui.Text(
                _outcome != null && !string.IsNullOrEmpty(_outcome.ErrorMessage)
                    ? _outcome.ErrorMessage
                    : "安装程序遇到了未知错误。",
                12.5,
                Ui.KeyMuted,
                FontWeights.Normal,
                true,
                19
            );
            error.Margin = new Thickness(0, 4, 0, 0);
            copy.Children.Add(error);
            Grid.SetColumn(copy, 1);
            summary.Children.Add(copy);
            root.Children.Add(summary);

            Border facts = new Border();
            facts.CornerRadius = new CornerRadius(12);
            facts.BorderThickness = new Thickness(1);
            facts.Padding = new Thickness(14, 12, 14, 12);
            facts.Margin = new Thickness(0, 16, 0, 0);
            facts.SetResourceReference(Border.BackgroundProperty, Ui.KeyOptionBg);
            facts.SetResourceReference(Border.BorderBrushProperty, Ui.KeyOptionBorder);
            Grid factGrid = new Grid();
            ColumnDefinition labelColumn = new ColumnDefinition();
            labelColumn.Width = new GridLength(76);
            ColumnDefinition valueColumn = new ColumnDefinition();
            valueColumn.Width = new GridLength(1, GridUnitType.Star);
            RowDefinition exitRow = new RowDefinition();
            exitRow.Height = GridLength.Auto;
            RowDefinition logRow = new RowDefinition();
            logRow.Height = GridLength.Auto;
            factGrid.ColumnDefinitions.Add(labelColumn);
            factGrid.ColumnDefinitions.Add(valueColumn);
            factGrid.RowDefinitions.Add(exitRow);
            factGrid.RowDefinitions.Add(logRow);

            TextBlock exitLabel = Ui.Text("退出码", 11.5, Ui.KeyMuted, FontWeights.Normal, false, 0);
            exitLabel.VerticalAlignment = VerticalAlignment.Top;
            exitLabel.Margin = new Thickness(0, 2, 0, 0);
            factGrid.Children.Add(exitLabel);
            int code = _outcome != null ? _outcome.ExitCode : 1;
            TextBlock exitValue = Ui.Text(FormatExitCode(code), 13, Ui.KeyDanger, FontWeights.SemiBold, false, 0);
            exitValue.Margin = new Thickness(0, 0, 0, 12);
            Grid.SetColumn(exitValue, 1);
            AutomationProperties.SetAutomationId(exitValue, "failure-exit-code");
            factGrid.Children.Add(exitValue);

            TextBlock logLabel = Ui.Text("日志位置", 11.5, Ui.KeyMuted, FontWeights.Normal, false, 0);
            logLabel.VerticalAlignment = VerticalAlignment.Top;
            logLabel.Margin = new Thickness(0, 2, 0, 0);
            Grid.SetRow(logLabel, 1);
            factGrid.Children.Add(logLabel);

            StackPanel logPanel = new StackPanel();
            Grid.SetColumn(logPanel, 1);
            Grid.SetRow(logPanel, 1);
            string logPath = _outcome != null && !string.IsNullOrEmpty(_outcome.LogPath) ? _outcome.LogPath : _log.FilePath;
            TextBlock failureLogText = Ui.Text(logPath ?? "日志文件不可用", 11, Ui.KeyMuted, FontWeights.Normal, true, 17);
            failureLogText.FontFamily = Ui.MonoFont;
            AutomationProperties.SetAutomationId(failureLogText, "failure-log-path");
            logPanel.Children.Add(failureLogText);
            Button openLog = Ui.CreateButton("打开日志目录", Ui.IconFolder, false, false, "open-log-button", _motionEnabled);
            openLog.Height = 32;
            openLog.MinWidth = 112;
            openLog.Padding = new Thickness(11, 0, 11, 0);
            openLog.FontSize = 11.5;
            openLog.HorizontalAlignment = HorizontalAlignment.Left;
            openLog.Margin = new Thickness(0, 8, 0, 0);
            openLog.IsEnabled = !string.IsNullOrEmpty(logPath);
            openLog.Click += delegate { OpenLogFolder(); };
            logPanel.Children.Add(openLog);
            factGrid.Children.Add(logPanel);
            facts.Child = factGrid;
            root.Children.Add(facts);

            Grid actions = new Grid();
            actions.Margin = new Thickness(0, 18, 0, 0);
            ColumnDefinition leftAction = new ColumnDefinition();
            leftAction.Width = GridLength.Auto;
            ColumnDefinition spacer = new ColumnDefinition();
            spacer.Width = new GridLength(1, GridUnitType.Star);
            ColumnDefinition rightAction = new ColumnDefinition();
            rightAction.Width = GridLength.Auto;
            actions.ColumnDefinitions.Add(leftAction);
            actions.ColumnDefinitions.Add(spacer);
            actions.ColumnDefinitions.Add(rightAction);
            Button close = Ui.CreateButton("关闭", null, false, false, "failure-close-button", _motionEnabled);
            close.Click += delegate { Close(); };
            Grid.SetColumn(close, 0);
            actions.Children.Add(close);
            Button retry = Ui.CreateButton("重试安装", Ui.IconRefresh, true, false, "retry-button", _motionEnabled);
            retry.Click += OnRetryClick;
            retry.HorizontalAlignment = HorizontalAlignment.Right;
            Grid.SetColumn(retry, 2);
            actions.Children.Add(retry);
            RegisterDefaultButton(retry);
            root.Children.Add(actions);
            return root;
        }

        private void RegisterDefaultButton(Button button)
        {
            if (_defaultButton != null && !ReferenceEquals(_defaultButton, button))
            {
                _defaultButton.IsDefault = false;
            }
            _defaultButton = button;
            if (button != null)
            {
                button.IsDefault = true;
                FocusWhenReady(button);
            }
        }

        private void FocusWhenReady(Control control)
        {
            Dispatcher.BeginInvoke(
                new Action(delegate
                {
                    if (IsVisible && control.IsVisible && control.IsEnabled)
                    {
                        control.Focus();
                    }
                }),
                DispatcherPriority.Input
            );
        }

        private void AnimateStageView(FrameworkElement view)
        {
            if (view == null) return;
            if (!_motionEnabled)
            {
                view.Opacity = 1;
                view.RenderTransform = new TranslateTransform(0, 0);
                return;
            }
            view.Opacity = 0;
            TranslateTransform translate = new TranslateTransform(0, 10);
            view.RenderTransform = translate;
            Duration duration = new Duration(TimeSpan.FromMilliseconds(260));
            CubicEase ease = new CubicEase();
            ease.EasingMode = EasingMode.EaseOut;
            DoubleAnimation fade = new DoubleAnimation(0, 1, duration);
            fade.EasingFunction = ease;
            view.BeginAnimation(UIElement.OpacityProperty, fade);
            DoubleAnimation slide = new DoubleAnimation(10, 0, duration);
            slide.EasingFunction = ease;
            translate.BeginAnimation(TranslateTransform.YProperty, slide);
        }

        private async void StartInstall()
        {
            if (_state == ShellState.Installing) return;
            _selectedMode = _arguments.ExplicitMode.HasValue
                ? _arguments.ExplicitMode.Value
                : _selectedMode;
            _request = _arguments.CreateRequest(_selectedMode);
            _lastStageMessage = "正在准备临时目录…";
            _state = ShellState.Installing;
            RenderState();
            _log.Info(
                "User started interactive install. Selected mode=" +
                _selectedMode +
                ", existingMode=" +
                (_arguments.ExistingMode.HasValue ? _arguments.ExistingMode.Value.ToString() : "none")
            );

            InstallerOutcome outcome = null;
            try
            {
                Action<InstallerProgress> progress = delegate(InstallerProgress value)
                {
                    Dispatcher.BeginInvoke(
                        new Action(delegate { OnInstallProgress(value); })
                    );
                };
                outcome = await Task.Run(
                    () => _engine.Run(_request, progress)
                );
            }
            catch (Exception error)
            {
                _log.Error("Installer task failed unexpectedly: " + error);
                outcome = new InstallerOutcome();
                outcome.Success = false;
                outcome.ExitCode = 1;
                outcome.ErrorMessage = "安装过程发生未预期错误：" + error.Message;
                outcome.LogPath = _log.FilePath;
            }

            _outcome = outcome;
            if (outcome.Success)
            {
                _finalExitCode = 0;
                _state = ShellState.Complete;
            }
            else
            {
                _finalExitCode = outcome.ExitCode;
                _state = ShellState.Failed;
            }
            RenderState();
        }

        private void OnInstallClick(object sender, RoutedEventArgs eventArgs)
        {
            StartInstall();
        }

        private void OnRetryClick(object sender, RoutedEventArgs eventArgs)
        {
            StartInstall();
        }

        private void OnFinishClick(object sender, RoutedEventArgs eventArgs)
        {
            if (_completeLaunchCheck != null && _completeLaunchCheck.IsChecked == true)
            {
                string error;
                string location = _outcome != null ? _outcome.InstallLocation : null;
                if (!InstallerEngine.TryLaunchInstalledApp(location, out error))
                {
                    _log.Warn("Could not launch installed application: " + error);
                    if (_completeNotice != null)
                    {
                        _completeNotice.Text = error;
                        _completeNotice.Visibility = Visibility.Visible;
                    }
                    return;
                }
                _log.Info("Launched installed FlowTask application.");
            }
            Close();
        }

        private void OpenLogFolder()
        {
            string logPath = _outcome != null && !string.IsNullOrEmpty(_outcome.LogPath) ? _outcome.LogPath : _log.FilePath;
            if (string.IsNullOrEmpty(logPath)) return;
            try
            {
                if (File.Exists(logPath))
                {
                    Process.Start("explorer.exe", "/select,\"" + logPath + "\"");
                }
                else
                {
                    string directory = System.IO.Path.GetDirectoryName(logPath);
                    if (!string.IsNullOrEmpty(directory)) Process.Start("explorer.exe", "\"" + directory + "\"");
                }
            }
            catch (Exception error)
            {
                _log.Warn("Could not open log folder: " + error.Message);
            }
        }

        private static string FormatExitCode(int code)
        {
            uint unsigned = unchecked((uint)code);
            return code.ToString(CultureInfo.InvariantCulture) + "  (0x" + unsigned.ToString("X8", CultureInfo.InvariantCulture) + ")";
        }

        private static string ModeLabel(InstallMode mode)
        {
            return mode == InstallMode.AllUsers ? "所有用户" : "当前用户";
        }

        private void OnCloseClick(object sender, RoutedEventArgs eventArgs)
        {
            Close();
        }

        private void OnMinimizeClick(object sender, RoutedEventArgs eventArgs)
        {
            WindowState = WindowState.Minimized;
        }

        private void OnChromeMouseLeftButtonDown(object sender, MouseButtonEventArgs eventArgs)
        {
            if (eventArgs.ButtonState != MouseButtonState.Pressed) return;
            try
            {
                DragMove();
            }
            catch (InvalidOperationException)
            {
                // The mouse may have been released between the event and DragMove.
            }
        }

        private void OnWindowPreviewKeyDown(object sender, KeyEventArgs eventArgs)
        {
            if (eventArgs.Key == Key.Escape && _state != ShellState.Installing)
            {
                eventArgs.Handled = true;
                Close();
            }
        }

        private void OnWindowClosing(object sender, CancelEventArgs eventArgs)
        {
            if (_state == ShellState.Installing)
            {
                eventArgs.Cancel = true;
                return;
            }
            _log.Info("Installer window closing. FinalExitCode=" + _finalExitCode.ToString(CultureInfo.InvariantCulture));
        }

        private void OnWindowClosed(object sender, EventArgs eventArgs)
        {
            SystemParameters.StaticPropertyChanged -= OnSystemParametersChanged;
            if (_tiltTimer != null)
            {
                _tiltTimer.Stop();
                _tiltTimer.Tick -= OnTiltTick;
            }
            if (_progressBarTransform != null)
            {
                _progressBarTransform.BeginAnimation(TranslateTransform.XProperty, null);
            }
            for (int index = 0; index < _ambientOrbs.Count; index++)
            {
                _ambientOrbs[index].Transform.BeginAnimation(TranslateTransform.XProperty, null);
                _ambientOrbs[index].Transform.BeginAnimation(TranslateTransform.YProperty, null);
            }
        }

        private void OnWindowDeactivated(object sender, EventArgs eventArgs)
        {
            ResetTiltTarget();
        }

        private void OnWindowStateChanged(object sender, EventArgs eventArgs)
        {
            if (WindowState == WindowState.Minimized)
            {
                StopTiltImmediately();
            }
        }

        private void OnWindowLoaded(object sender, RoutedEventArgs eventArgs)
        {
            ConfigureTiltSize();
            if (_state == ShellState.Preparing && _defaultButton != null)
            {
                FocusWhenReady(_defaultButton);
            }
        }

        private void OnSystemParametersChanged(object sender, PropertyChangedEventArgs eventArgs)
        {
            if (!Dispatcher.CheckAccess())
            {
                Dispatcher.BeginInvoke(new Action(delegate { UpdateSystemPreferences(false); }));
                return;
            }
            UpdateSystemPreferences(false);
        }

        private void UpdateSystemPreferences(bool force)
        {
            bool highContrast = SystemParameters.HighContrast;
            bool motion = SystemParameters.ClientAreaAnimation && !highContrast;
            bool highChanged = highContrast != _highContrast;
            bool motionChanged = motion != _motionEnabled;
            if (!force && !highChanged && !motionChanged) return;

            _highContrast = highContrast;
            _motionEnabled = motion;
            Ui.ApplyTheme(Resources, _highContrast);
            _contentBorder.Effect = _highContrast ? null : _windowShadowEffect;
            _plate.Effect = _highContrast ? null : _plateShadowEffect;
            _ambientCanvas.Visibility = _highContrast ? Visibility.Collapsed : Visibility.Visible;
            _leftDecor.Visibility = _highContrast ? Visibility.Collapsed : Visibility.Visible;

            UpdateAmbientAnimations();
            SetTiltMode3D(_motionEnabled);
            if (_state == ShellState.Installing)
            {
                StartProgressAnimation();
            }

            if (!force && (highChanged || motionChanged) && _state != ShellState.Installing && IsLoaded)
            {
                RenderState();
            }
            else if (!force && _state == ShellState.Preparing && _defaultButton != null)
            {
                _defaultButton.Focus();
            }
        }

        private void UpdateAmbientAnimations()
        {
            for (int index = 0; index < _ambientOrbs.Count; index++)
            {
                AmbientOrb orb = _ambientOrbs[index];
                if (_motionEnabled)
                {
                    DoubleAnimation x = new DoubleAnimation(-orb.RangeX, orb.RangeX, new Duration(TimeSpan.FromSeconds(orb.Seconds)));
                    x.AutoReverse = true;
                    x.RepeatBehavior = RepeatBehavior.Forever;
                    SineEase easeX = new SineEase();
                    easeX.EasingMode = EasingMode.EaseInOut;
                    x.EasingFunction = easeX;
                    orb.Transform.BeginAnimation(TranslateTransform.XProperty, x);
                    DoubleAnimation y = new DoubleAnimation(-orb.RangeY, orb.RangeY, new Duration(TimeSpan.FromSeconds(orb.Seconds * 1.18)));
                    y.AutoReverse = true;
                    y.RepeatBehavior = RepeatBehavior.Forever;
                    SineEase easeY = new SineEase();
                    easeY.EasingMode = EasingMode.EaseInOut;
                    y.EasingFunction = easeY;
                    orb.Transform.BeginAnimation(TranslateTransform.YProperty, y);
                }
                else
                {
                    orb.Transform.BeginAnimation(TranslateTransform.XProperty, null);
                    orb.Transform.BeginAnimation(TranslateTransform.YProperty, null);
                    orb.Transform.X = 0;
                    orb.Transform.Y = 0;
                }
            }
        }

        private void SetTiltMode3D(bool use3D)
        {
            if (!use3D)
            {
                if (_use3D)
                {
                    _tiltVisual.Visual = null;
                }
                _tiltViewport.Visibility = Visibility.Collapsed;
                if (!ReferenceEquals(_flatHost.Content, _tiltContent))
                {
                    _flatHost.Content = _tiltContent;
                }
                _use3D = false;
                StopTiltImmediately();
                ConfigureTiltSize();
                return;
            }

            if (_use3D)
            {
                ConfigureTiltSize();
                return;
            }
            _flatHost.Content = null;
            _tiltViewport.Visibility = Visibility.Visible;
            _tiltVisual.Visual = _tiltContent;
            _use3D = true;
            ConfigureTiltSize();
        }

        private void ConfigureTiltSize()
        {
            if (_tiltContent == null || _tiltSurface == null) return;
            double width = _tiltSurface.ActualWidth;
            double height = _tiltSurface.ActualHeight;
            if (width <= 0 || height <= 0) return;
            _tiltContent.Width = width;
            _tiltContent.Height = height;
            if (!_use3D) return;

            double halfWidth = width / 2.0;
            double halfHeight = height / 2.0;
            Point3DCollection positions = new Point3DCollection();
            positions.Add(new Point3D(-halfWidth, halfHeight, 0));
            positions.Add(new Point3D(halfWidth, halfHeight, 0));
            positions.Add(new Point3D(halfWidth, -halfHeight, 0));
            positions.Add(new Point3D(-halfWidth, -halfHeight, 0));
            _tiltMesh.Positions = positions;

            double fov = 32.0;
            double radians = fov * Math.PI / 180.0;
            double distance = (halfHeight / Math.Tan(radians / 2.0)) * 1.02 + 1.0;
            _tiltCamera.FieldOfView = fov;
            _tiltCamera.Position = new Point3D(0, 0, distance);
        }

        private void OnTiltMouseMove(object sender, MouseEventArgs eventArgs)
        {
            if (!_tiltEnabled || !_use3D || !_motionEnabled) return;
            double width = _tiltContent.ActualWidth;
            double height = _tiltContent.ActualHeight;
            if (width <= 0 || height <= 0) return;
            Point point = eventArgs.GetPosition(_tiltContent);
            double normalizedX = InstallerTilt.ClampUnit((point.X / width) * 2.0 - 1.0);
            double normalizedY = InstallerTilt.ClampUnit((point.Y / height) * 2.0 - 1.0);
            double rotateX;
            double rotateY;
            InstallerTilt.Compute(normalizedX, normalizedY, out rotateX, out rotateY);
            _targetRx = rotateX;
            _targetRy = rotateY;
            _targetParallaxX = -normalizedX * TiltParallaxX;
            _targetParallaxY = -normalizedY * TiltParallaxY;
            EnsureTiltTimer();
        }

        private void OnTiltMouseLeave(object sender, MouseEventArgs eventArgs)
        {
            ResetTiltTarget();
        }

        private void ResetTiltTarget()
        {
            _targetRx = 0;
            _targetRy = 0;
            _targetParallaxX = 0;
            _targetParallaxY = 0;
            if (!_use3D || !_motionEnabled)
            {
                StopTiltImmediately();
                return;
            }
            EnsureTiltTimer();
        }

        private void EnsureTiltTimer()
        {
            if (_tiltTimer == null) return;
            if (_tiltTimer.IsEnabled) return;
            _tiltTimer.Start();
        }

        private void StopTiltImmediately()
        {
            if (_tiltTimer != null)
            {
                _tiltTimer.Stop();
            }
            _targetRx = 0;
            _targetRy = 0;
            _currentRx = 0;
            _currentRy = 0;
            _targetParallaxX = 0;
            _targetParallaxY = 0;
            _currentParallaxX = 0;
            _currentParallaxY = 0;
            ApplyTiltVisuals();
        }

        private void OnTiltTick(object sender, EventArgs eventArgs)
        {
            double ease = 0.2;
            _currentRx += (_targetRx - _currentRx) * ease;
            _currentRy += (_targetRy - _currentRy) * ease;
            _currentParallaxX += (_targetParallaxX - _currentParallaxX) * ease;
            _currentParallaxY += (_targetParallaxY - _currentParallaxY) * ease;
            bool settled =
                Math.Abs(_currentRx) < 0.002 &&
                Math.Abs(_currentRy) < 0.002 &&
                Math.Abs(_currentParallaxX) < 0.002 &&
                Math.Abs(_currentParallaxY) < 0.002 &&
                Math.Abs(_targetRx) < 0.002 &&
                Math.Abs(_targetRy) < 0.002 &&
                Math.Abs(_targetParallaxX) < 0.002 &&
                Math.Abs(_targetParallaxY) < 0.002;
            if (settled)
            {
                _currentRx = 0;
                _currentRy = 0;
                _currentParallaxX = 0;
                _currentParallaxY = 0;
                ApplyTiltVisuals();
                if (_tiltTimer != null) _tiltTimer.Stop();
                return;
            }
            ApplyTiltVisuals();
        }

        private void ApplyTiltVisuals()
        {
            if (_axisX != null) _axisX.Angle = _currentRx;
            if (_axisY != null) _axisY.Angle = _currentRy;
            if (_ambientParallax != null)
            {
                _ambientParallax.X = _currentParallaxX;
                _ambientParallax.Y = _currentParallaxY;
            }
        }

        private void StartProgressAnimation()
        {
            if (_progressBarTransform == null || _progressTrack == null) return;
            _progressBarTransform.BeginAnimation(TranslateTransform.XProperty, null);
            double trackWidth = _progressTrack.ActualWidth;
            double barWidth = _progressBar != null ? _progressBar.Width : 156;
            if (trackWidth <= 0) return;
            if (_motionEnabled)
            {
                DoubleAnimation flow = new DoubleAnimation(
                    -barWidth - 8,
                    trackWidth + 8,
                    new Duration(TimeSpan.FromSeconds(1.55))
                );
                flow.RepeatBehavior = RepeatBehavior.Forever;
                SineEase ease = new SineEase();
                ease.EasingMode = EasingMode.EaseInOut;
                flow.EasingFunction = ease;
                _progressBarTransform.BeginAnimation(TranslateTransform.XProperty, flow);
            }
            else
            {
                _progressBarTransform.X = Math.Max(0, (trackWidth - barWidth) / 2.0);
            }
        }
    }
}
