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
using System.Windows.Shapes;
using System.Windows.Threading;

namespace FlowTaskInstaller
{
    internal sealed class UninstallWindow : Window
    {
        private enum ShellState
        {
            Confirm,
            Uninstalling,
            Complete,
            Failed
        }

        private sealed class StepVisual
        {
            public int Index;
            public Grid Marker;
            public TextBlock Label;
            public TextBlock State;
        }

        private readonly UninstallArguments _arguments;
        private readonly InstallerLog _log;
        private readonly UninstallEngine _engine;
        private readonly DispatcherTimer _elapsedTimer;
        private readonly List<StepVisual> _steps = new List<StepVisual>();
        private ShellState _state = ShellState.Confirm;
        private UninstallOutcome _outcome;
        private int _finalExitCode;
        private bool _highContrast;
        private bool _motionEnabled;
        private DateTime _operationStartedAt;
        private DateTime _lastProgressAt;
        private string _currentPhaseId = "prepare";
        private bool _changeStarted;
        private bool _cancelRequested;
        private bool _closeAfterCancel;
        private bool _awaitingElevation;

        private Border _contentBorder;
        private ContentControl _statusBadgeHost;
        private Button _closeButton;
        private TextBlock _titleText;
        private TextBlock _subtitleText;
        private ContentControl _stageHost;
        private TextBlock _progressMessage;
        private TextBlock _elapsedText;
        private TextBlock _progressCountText;
        private TextBlock _waitHintText;
        private TextBlock _waitDetailText;
        private StackPanel _waitActions;
        private Button _cancelButton;
        private Border _progressBar;
        private TranslateTransform _progressBarTransform;
        private Border _progressTrack;
        private Button _defaultButton;

        public int FinalExitCode
        {
            get { return _finalExitCode; }
        }

        public UninstallWindow(UninstallArguments arguments, InstallerLog log)
        {
            _arguments = arguments;
            _log = log;
            _engine = new UninstallEngine(log);
            _highContrast = SystemParameters.HighContrast;
            _motionEnabled = SystemParameters.ClientAreaAnimation && !_highContrast;
            Title = "简程 FlowTask 卸载程序";
            Width = 900;
            Height = 620;
            MinWidth = 900;
            MaxWidth = 900;
            MinHeight = 620;
            MaxHeight = 620;
            WindowStyle = WindowStyle.None;
            AllowsTransparency = true;
            Background = Brushes.Transparent;
            ResizeMode = ResizeMode.NoResize;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            ShowInTaskbar = true;
            UseLayoutRounding = true;
            SnapsToDevicePixels = true;
            FontFamily = Ui.UiFont;
            AutomationProperties.SetName(this, "简程 FlowTask 卸载程序");
            Ui.ApplyTheme(Resources, _highContrast);
            _elapsedTimer = new DispatcherTimer(DispatcherPriority.Background);
            _elapsedTimer.Interval = TimeSpan.FromSeconds(1);
            _elapsedTimer.Tick += OnElapsedTick;
            BuildWindow();
            Loaded += OnLoaded;
            Closing += OnClosing;
            Closed += OnClosed;
            PreviewKeyDown += OnPreviewKeyDown;
            RenderState();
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
            _contentBorder.Effect = Ui.Shadow(38, 12, 0.28);
            _contentBorder.SizeChanged += delegate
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
            leftColumn.Width = new GridLength(252);
            ColumnDefinition rightColumn = new ColumnDefinition();
            rightColumn.Width = new GridLength(1, GridUnitType.Star);
            inner.ColumnDefinitions.Add(leftColumn);
            inner.ColumnDefinitions.Add(rightColumn);

            Border left = BuildLeftPane();
            Grid.SetColumn(left, 0);
            inner.Children.Add(left);

            Grid right = new Grid();
            right.Margin = new Thickness(28, 20, 24, 20);
            RowDefinition topRow = new RowDefinition();
            topRow.Height = GridLength.Auto;
            RowDefinition titleRow = new RowDefinition();
            titleRow.Height = GridLength.Auto;
            RowDefinition stageRow = new RowDefinition();
            stageRow.Height = new GridLength(1, GridUnitType.Star);
            RowDefinition footerRow = new RowDefinition();
            footerRow.Height = GridLength.Auto;
            right.RowDefinitions.Add(topRow);
            right.RowDefinitions.Add(titleRow);
            right.RowDefinitions.Add(stageRow);
            right.RowDefinitions.Add(footerRow);

            Grid topbar = new Grid();
            ColumnDefinition spacer = new ColumnDefinition();
            spacer.Width = new GridLength(1, GridUnitType.Star);
            ColumnDefinition closeColumn = new ColumnDefinition();
            closeColumn.Width = GridLength.Auto;
            topbar.ColumnDefinitions.Add(spacer);
            topbar.ColumnDefinitions.Add(closeColumn);
            _statusBadgeHost = new ContentControl();
            _statusBadgeHost.HorizontalAlignment = HorizontalAlignment.Left;
            topbar.Children.Add(_statusBadgeHost);
            _closeButton = Ui.CreateIconButton(Ui.IconClose, Ui.KeyDangerSoft, Ui.KeyDanger, 15, "window-close", "关闭卸载程序");
            _closeButton.Click += OnCloseClick;
            Grid.SetColumn(_closeButton, 1);
            topbar.Children.Add(_closeButton);
            Grid.SetRow(topbar, 0);
            right.Children.Add(topbar);

            StackPanel heading = new StackPanel();
            heading.Margin = new Thickness(0, 12, 0, 0);
            _titleText = Ui.Text(string.Empty, 25, Ui.KeyText, FontWeights.SemiBold, false, 32);
            AutomationProperties.SetAutomationId(_titleText, "state-title");
            heading.Children.Add(_titleText);
            _subtitleText = Ui.Text(string.Empty, 12.5, Ui.KeyMuted, FontWeights.Normal, true, 20);
            _subtitleText.Margin = new Thickness(0, 5, 0, 0);
            heading.Children.Add(_subtitleText);
            Grid.SetRow(heading, 1);
            right.Children.Add(heading);

            Border stageCard = new Border();
            stageCard.CornerRadius = new CornerRadius(18);
            stageCard.BorderThickness = new Thickness(1);
            stageCard.Padding = new Thickness(22, 20, 22, 20);
            stageCard.Margin = new Thickness(0, 14, 0, 12);
            stageCard.VerticalAlignment = VerticalAlignment.Top;
            stageCard.SetResourceReference(Border.BackgroundProperty, Ui.KeyStageCard);
            stageCard.SetResourceReference(Border.BorderBrushProperty, Ui.KeyStageBorder);
            _stageHost = new ContentControl();
            _stageHost.HorizontalContentAlignment = HorizontalAlignment.Stretch;
            _stageHost.VerticalContentAlignment = VerticalAlignment.Stretch;
            AutomationProperties.SetAutomationId(_stageHost, "stage-content");
            stageCard.Child = _stageHost;
            Grid.SetRow(stageCard, 2);
            right.Children.Add(stageCard);

            Grid footer = new Grid();
            ColumnDefinition footerSpacer = new ColumnDefinition();
            footerSpacer.Width = new GridLength(1, GridUnitType.Star);
            ColumnDefinition footerBrand = new ColumnDefinition();
            footerBrand.Width = GridLength.Auto;
            footer.ColumnDefinitions.Add(footerSpacer);
            footer.ColumnDefinitions.Add(footerBrand);
            StackPanel footerCopy = new StackPanel();
            footerCopy.Orientation = Orientation.Horizontal;
            Viewbox footerIcon = Ui.Icon(Ui.IconLock, 12.5, Ui.KeyMuted, 1.7, false);
            footerIcon.Margin = new Thickness(0, 0, 6, 0);
            footerCopy.Children.Add(footerIcon);
            footerCopy.Children.Add(Ui.Text("任务、设置、插件和本机数据会保留。", 11, Ui.KeyMuted, FontWeights.Normal, false, 0));
            footer.Children.Add(footerCopy);
            TextBlock brand = Ui.Text("FlowTask Uninstall · v" + BuildInfo.Version, 10.5, Ui.KeyMuted, FontWeights.Normal, false, 0);
            Grid.SetColumn(brand, 1);
            footer.Children.Add(brand);
            Grid.SetRow(footer, 3);
            right.Children.Add(footer);

            Grid.SetColumn(right, 1);
            inner.Children.Add(right);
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
            pane.MouseLeftButtonDown += delegate(object sender, MouseButtonEventArgs eventArgs)
            {
                if (eventArgs.ButtonState != MouseButtonState.Pressed) return;
                try { DragMove(); }
                catch (InvalidOperationException) { }
            };

            StackPanel content = new StackPanel();
            content.Margin = new Thickness(24, 26, 22, 22);
            Viewbox mark = Ui.BrandMark(58);
            mark.HorizontalAlignment = HorizontalAlignment.Left;
            content.Children.Add(mark);
            TextBlock name = Ui.Text("简程 FlowTask", 22, Ui.KeyLeftText, FontWeights.SemiBold, false, 0);
            name.Margin = new Thickness(0, 14, 0, 0);
            content.Children.Add(name);
            TextBlock caption = Ui.Text("UNINSTALL  ·  CLEANUP", 10.5, Ui.KeyLeftMuted, FontWeights.Medium, false, 0);
            caption.Margin = new Thickness(1, 5, 0, 0);
            content.Children.Add(caption);
            Border pill = new Border();
            pill.HorizontalAlignment = HorizontalAlignment.Left;
            pill.CornerRadius = new CornerRadius(999);
            pill.BorderThickness = new Thickness(1);
            pill.Padding = new Thickness(10, 5, 12, 5);
            pill.Margin = new Thickness(0, 16, 0, 0);
            pill.SetResourceReference(Border.BackgroundProperty, Ui.KeyLeftPillBg);
            pill.SetResourceReference(Border.BorderBrushProperty, Ui.KeyLeftPillBorder);
            StackPanel pillContent = new StackPanel();
            pillContent.Orientation = Orientation.Horizontal;
            Viewbox pillIcon = Ui.Icon(Ui.IconShield, 13, Ui.KeyLeftText, 1.8, false);
            pillIcon.Margin = new Thickness(0, 0, 6, 0);
            pillContent.Children.Add(pillIcon);
            pillContent.Children.Add(Ui.Text("版本 v" + BuildInfo.Version, 11.5, Ui.KeyLeftText, FontWeights.Medium, false, 0));
            pill.Child = pillContent;
            content.Children.Add(pill);

            TextBlock pitch = Ui.Text("只移除程序，", 18, Ui.KeyLeftText, FontWeights.Medium, false, 0);
            pitch.Margin = new Thickness(0, 36, 0, 0);
            content.Children.Add(pitch);
            TextBlock pitch2 = Ui.Text("保留你的数据。", 18, Ui.KeyLeftText, FontWeights.Medium, false, 0);
            pitch2.Margin = new Thickness(0, 4, 0, 0);
            content.Children.Add(pitch2);
            TextBlock pitchCopy = Ui.Text(
                "卸载只清理程序文件、快捷方式和卸载登记。任务、设置、插件和本机数据不会被删除。",
                11.5,
                Ui.KeyLeftMuted,
                FontWeights.Normal,
                true,
                19
            );
            pitchCopy.Margin = new Thickness(0, 14, 0, 0);
            content.Children.Add(pitchCopy);
            pane.Child = content;
            return pane;
        }

        private void RenderState()
        {
            UpdateHeaderAndBadge();
            if (_state == ShellState.Confirm) _stageHost.Content = BuildConfirmView();
            else if (_state == ShellState.Uninstalling) _stageHost.Content = BuildUninstallingView();
            else if (_state == ShellState.Complete) _stageHost.Content = BuildCompleteView();
            else _stageHost.Content = BuildFailedView();
            _closeButton.IsEnabled = _state != ShellState.Uninstalling || !_changeStarted;
        }

        private void UpdateHeaderAndBadge()
        {
            string label;
            string softKey;
            string strongKey;
            if (_state == ShellState.Confirm)
            {
                _titleText.Text = "卸载简程 FlowTask";
                _subtitleText.Text = "确认后将移除程序文件、快捷方式和卸载登记；任务、设置、插件和本机数据保持不变。";
                label = "等待确认";
                softKey = Ui.KeyAccentSoft;
                strongKey = Ui.KeyAccent;
            }
            else if (_state == ShellState.Uninstalling)
            {
                _titleText.Text = "正在卸载 FlowTask";
                _subtitleText.Text = "正在停止占用并移除程序文件。进入文件移除阶段后不能关闭窗口；完成后会核对清理结果。";
                label = "正在卸载";
                softKey = Ui.KeyWarningSoft;
                strongKey = Ui.KeyWarning;
            }
            else if (_state == ShellState.Complete)
            {
                _titleText.Text = "卸载已完成";
                _subtitleText.Text = "程序文件、快捷方式和卸载登记已移除；任务、设置、插件和本机数据已保留。";
                label = "卸载完成";
                softKey = Ui.KeySuccessSoft;
                strongKey = Ui.KeySuccess;
            }
            else
            {
                _titleText.Text = "卸载没有完成";
                _subtitleText.Text = "卸载引擎返回了真实退出码，或清理核对未通过。请查看错误与日志后重试。";
                label = "卸载失败";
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
            content.Children.Add(Ui.Text(label, 11.5, strongKey, FontWeights.SemiBold, false, 0));
            pill.Child = content;
            _statusBadgeHost.Content = pill;
        }

        private FrameworkElement BuildConfirmView()
        {
            StackPanel root = new StackPanel();
            Border facts = new Border();
            facts.CornerRadius = new CornerRadius(12);
            facts.BorderThickness = new Thickness(1);
            facts.Padding = new Thickness(14, 12, 14, 12);
            facts.SetResourceReference(Border.BackgroundProperty, Ui.KeyOptionBg);
            facts.SetResourceReference(Border.BorderBrushProperty, Ui.KeyOptionBorder);
            Grid grid = new Grid();
            ColumnDefinition labels = new ColumnDefinition();
            labels.Width = new GridLength(82);
            ColumnDefinition values = new ColumnDefinition();
            values.Width = new GridLength(1, GridUnitType.Star);
            grid.ColumnDefinitions.Add(labels);
            grid.ColumnDefinitions.Add(values);
            for (int index = 0; index < 3; index++)
            {
                RowDefinition row = new RowDefinition();
                row.Height = GridLength.Auto;
                grid.RowDefinitions.Add(row);
            }
            AddFact(grid, 0, "版本", string.IsNullOrEmpty(_arguments.Version) ? "未知" : "v" + _arguments.Version);
            AddFact(grid, 1, "安装位置", _arguments.InstallLocation ?? "未知");
            AddFact(grid, 2, "安装类型", _arguments.Mode == InstallMode.AllUsers ? "所有用户" : "当前用户");
            facts.Child = grid;
            root.Children.Add(facts);

            Border note = new Border();
            note.CornerRadius = new CornerRadius(12);
            note.BorderThickness = new Thickness(1);
            note.Padding = new Thickness(14, 11, 14, 11);
            note.Margin = new Thickness(0, 12, 0, 0);
            note.SetResourceReference(Border.BackgroundProperty, Ui.KeyOptionBg);
            note.SetResourceReference(Border.BorderBrushProperty, Ui.KeyOptionBorder);
            StackPanel copy = new StackPanel();
            copy.Children.Add(
                Ui.Text(
                    "本机数据会保留",
                    13,
                    Ui.KeyText,
                    FontWeights.SemiBold,
                    false,
                    0
                )
            );
            TextBlock noteText = Ui.Text(
                "不会删除任务、SQLite 数据库、设置、用户插件、DSH profile、日志或工作区。卸载只处理程序目录、快捷方式和 Windows 卸载登记。开始后可能因文件占用、磁盘删除或安全软件扫描而较慢，请保持窗口开启。",
                11.5,
                Ui.KeyMuted,
                FontWeights.Normal,
                true,
                18.5
            );
            noteText.Margin = new Thickness(0, 4, 0, 0);
            copy.Children.Add(noteText);
            if (_arguments.Mode == InstallMode.AllUsers)
            {
                TextBlock uac = Ui.Text(
                    "这是所有用户安装，开始后会出现 Windows 管理员授权（UAC）；取消授权不会移除任何文件。",
                    11.5,
                    Ui.KeyWarning,
                    FontWeights.Normal,
                    true,
                    18.5
                );
                uac.Margin = new Thickness(0, 6, 0, 0);
                copy.Children.Add(uac);
            }
            note.Child = copy;
            root.Children.Add(note);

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
            Button cancel = Ui.CreateButton("取消", null, false, false, "cancel-button", _motionEnabled);
            cancel.Click += delegate { Close(); };
            actions.Children.Add(cancel);
            Button uninstall = Ui.CreateButton("卸载 FlowTask", Ui.IconWarning, true, false, "uninstall-button", _motionEnabled);
            uninstall.Click += delegate { StartUninstall(); };
            Grid.SetColumn(uninstall, 2);
            actions.Children.Add(uninstall);
            RegisterDefaultButton(uninstall);
            root.Children.Add(actions);
            return root;
        }

        private static void AddFact(Grid grid, int row, string label, string value)
        {
            TextBlock labelBlock = Ui.Text(label, 11.5, Ui.KeyMuted, FontWeights.Normal, false, 0);
            labelBlock.VerticalAlignment = VerticalAlignment.Top;
            labelBlock.Margin = new Thickness(0, 1, 0, 8);
            Grid.SetRow(labelBlock, row);
            grid.Children.Add(labelBlock);
            TextBlock valueBlock = Ui.Text(value, 12, Ui.KeyText, FontWeights.Normal, true, 18);
            valueBlock.Margin = new Thickness(0, 0, 0, 8);
            Grid.SetRow(valueBlock, row);
            Grid.SetColumn(valueBlock, 1);
            grid.Children.Add(valueBlock);
        }

        private FrameworkElement BuildUninstallingView()
        {
            Grid root = new Grid();
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

            Grid summary = new Grid();
            AutomationProperties.SetAutomationId(summary, "progress-summary");
            summary.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            summary.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            summary.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            summary.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            summary.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            _progressMessage = Ui.Text(
                _lastProgressMessage(),
                13.5,
                Ui.KeyText,
                FontWeights.SemiBold,
                true,
                18
            );
            _progressMessage.VerticalAlignment = VerticalAlignment.Top;
            AutomationProperties.SetAutomationId(_progressMessage, "uninstall-phase");
            summary.Children.Add(_progressMessage);
            _elapsedText = Ui.Text("已耗时 00:00", 11, Ui.KeyMuted, FontWeights.Normal, false, 0);
            _elapsedText.Margin = new Thickness(12, 2, 0, 0);
            _elapsedText.HorizontalAlignment = HorizontalAlignment.Right;
            _elapsedText.VerticalAlignment = VerticalAlignment.Top;
            Grid.SetColumn(_elapsedText, 1);
            summary.Children.Add(_elapsedText);

            _progressCountText = Ui.Text(string.Empty, 11, Ui.KeyMuted, FontWeights.Normal, false, 0);
            _progressCountText.Margin = new Thickness(0, 3, 0, 0);
            _progressCountText.Visibility = Visibility.Collapsed;
            Grid.SetRow(_progressCountText, 1);
            Grid.SetColumnSpan(_progressCountText, 2);
            summary.Children.Add(_progressCountText);

            _progressTrack = new Border();
            _progressTrack.Height = 6;
            _progressTrack.CornerRadius = new CornerRadius(4);
            _progressTrack.ClipToBounds = true;
            _progressTrack.Margin = new Thickness(0, 8, 0, 0);
            _progressTrack.SetResourceReference(Border.BackgroundProperty, Ui.KeyTrack);
            _progressBar = new Border();
            _progressBar.Height = 6;
            _progressBar.Width = 148;
            _progressBar.CornerRadius = new CornerRadius(4);
            _progressBar.HorizontalAlignment = HorizontalAlignment.Left;
            _progressBar.SetResourceReference(Border.BackgroundProperty, Ui.KeyProgress);
            _progressBarTransform = new TranslateTransform();
            _progressBar.RenderTransform = _progressBarTransform;
            _progressTrack.Child = _progressBar;
            _progressTrack.SizeChanged += delegate { StartProgressAnimation(); };
            Grid.SetRow(_progressTrack, 2);
            Grid.SetColumnSpan(_progressTrack, 2);
            summary.Children.Add(_progressTrack);
            root.Children.Add(summary);

            ScrollViewer phaseScroll = new ScrollViewer();
            phaseScroll.VerticalScrollBarVisibility = ScrollBarVisibility.Auto;
            phaseScroll.HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled;
            phaseScroll.CanContentScroll = false;
            phaseScroll.Focusable = false;
            phaseScroll.Margin = new Thickness(0, 10, 0, 0);
            AutomationProperties.SetAutomationId(phaseScroll, "phase-scroll");
            Grid steps = new Grid();
            steps.Margin = new Thickness(0, 0, 6, 0);
            steps.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            steps.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            _steps.Clear();
            string[] phases = ProgressText.UninstallPhases;
            for (int index = 0; index < phases.Length; index++)
            {
                AddStep(steps, phases[index], index, ProgressText.PhaseLabel(phases[index]));
            }
            phaseScroll.Content = steps;
            Grid.SetRow(phaseScroll, 1);
            root.Children.Add(phaseScroll);

            StackPanel bottom = new StackPanel();
            AutomationProperties.SetAutomationId(bottom, "wait-feedback");
            Grid.SetRow(bottom, 2);
            root.Children.Add(bottom);
            _waitHintText = Ui.Text(string.Empty, 12, Ui.KeyText, FontWeights.SemiBold, true, 18);
            _waitHintText.Visibility = Visibility.Collapsed;
            AutomationProperties.SetAutomationId(_waitHintText, "wait-hint");
            bottom.Children.Add(_waitHintText);
            _waitDetailText = Ui.Text(string.Empty, 10.5, Ui.KeyMuted, FontWeights.Normal, true, 16);
            _waitDetailText.Margin = new Thickness(0, 3, 0, 0);
            _waitDetailText.Visibility = Visibility.Collapsed;
            AutomationProperties.SetAutomationId(_waitDetailText, "wait-detail");
            bottom.Children.Add(_waitDetailText);
            Grid actionRow = new Grid();
            actionRow.Margin = new Thickness(0, 6, 0, 0);
            actionRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            actionRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            actionRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            bottom.Children.Add(actionRow);
            _waitActions = new StackPanel();
            _waitActions.Orientation = Orientation.Horizontal;
            _waitActions.Visibility = Visibility.Collapsed;
            Button viewLog = Ui.CreateButton("查看最近日志", Ui.IconFolder, false, false, "view-log-button", _motionEnabled);
            viewLog.Height = 30;
            viewLog.FontSize = 11;
            viewLog.Margin = new Thickness(0, 0, 6, 0);
            viewLog.Click += delegate { OpenLogFile(); };
            _waitActions.Children.Add(viewLog);
            Button copyDiag = Ui.CreateButton("复制诊断信息", null, false, false, "copy-diagnostics-button", _motionEnabled);
            copyDiag.Height = 30;
            copyDiag.FontSize = 11;
            copyDiag.Click += delegate { CopyDiagnostics(); };
            _waitActions.Children.Add(copyDiag);
            actionRow.Children.Add(_waitActions);
            _cancelButton = Ui.CreateButton("取消", null, false, false, "cancel-running-button", _motionEnabled);
            _cancelButton.Height = 30;
            _cancelButton.FontSize = 11;
            _cancelButton.HorizontalAlignment = HorizontalAlignment.Right;
            _cancelButton.Click += OnCancelClick;
            _cancelButton.Visibility = _changeStarted ? Visibility.Collapsed : Visibility.Visible;
            _cancelButton.IsEnabled = !_changeStarted && !_cancelRequested;
            Grid.SetColumn(_cancelButton, 2);
            actionRow.Children.Add(_cancelButton);
            UpdateSteps(_currentPhaseId);
            UpdateElapsedText();
            UpdateWaitFeedback();
            return root;
        }

        private string _lastMessage;

        private string _lastProgressMessage()
        {
            return _lastMessage ?? "正在准备临时卸载引擎并核对安装信息…";
        }

        private void AddStep(Grid host, string phaseId, int index, string label)
        {
            int columnIndex = index % 2;
            int rowIndex = index / 2;
            while (host.RowDefinitions.Count <= rowIndex)
            {
                host.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            }
            Grid row = new Grid();
            row.Margin = new Thickness(0, 0, columnIndex == 0 ? 12 : 0, 6);
            AutomationProperties.SetAutomationId(
                row,
                "phase-step-" + index.ToString(CultureInfo.InvariantCulture)
            );
            ColumnDefinition markerColumn = new ColumnDefinition();
            markerColumn.Width = new GridLength(22);
            ColumnDefinition labelColumn = new ColumnDefinition();
            labelColumn.Width = new GridLength(1, GridUnitType.Star);
            ColumnDefinition stateColumn = new ColumnDefinition();
            stateColumn.Width = GridLength.Auto;
            row.ColumnDefinitions.Add(markerColumn);
            row.ColumnDefinitions.Add(labelColumn);
            row.ColumnDefinitions.Add(stateColumn);
            Grid marker = new Grid();
            marker.Width = 16;
            marker.Height = 16;
            marker.HorizontalAlignment = HorizontalAlignment.Left;
            marker.VerticalAlignment = VerticalAlignment.Center;
            row.Children.Add(marker);
            TextBlock labelBlock = Ui.Text(label, 11.5, Ui.KeyMuted, FontWeights.Normal, false, 0);
            labelBlock.VerticalAlignment = VerticalAlignment.Center;
            Grid.SetColumn(labelBlock, 1);
            row.Children.Add(labelBlock);
            TextBlock stateBlock = Ui.Text("等待", 10.5, Ui.KeyMuted, FontWeights.Normal, false, 0);
            stateBlock.VerticalAlignment = VerticalAlignment.Center;
            stateBlock.HorizontalAlignment = HorizontalAlignment.Right;
            Grid.SetColumn(stateBlock, 2);
            row.Children.Add(stateBlock);
            StepVisual visual = new StepVisual();
            visual.Index = index;
            visual.Marker = marker;
            visual.Label = labelBlock;
            visual.State = stateBlock;
            _steps.Add(visual);
            Grid.SetRow(row, rowIndex);
            Grid.SetColumn(row, columnIndex);
            host.Children.Add(row);
        }

        private void UpdateSteps(string activePhase)
        {
            int activeIndex = 0;
            for (int index = 0; index < ProgressText.UninstallPhases.Length; index++)
            {
                if (ProgressText.UninstallPhases[index] == activePhase)
                {
                    activeIndex = index;
                    break;
                }
            }
            for (int index = 0; index < _steps.Count; index++)
            {
                StepVisual step = _steps[index];
                step.Marker.Children.Clear();
                if (step.Index < activeIndex)
                {
                    step.Marker.Children.Add(Ui.Icon(Ui.IconCheck, 14, Ui.KeySuccess, 2.3, false));
                    step.Label.FontWeight = FontWeights.Normal;
                    step.Label.SetResourceReference(TextBlock.ForegroundProperty, Ui.KeyMuted);
                    step.State.Text = "已完成";
                    step.State.SetResourceReference(TextBlock.ForegroundProperty, Ui.KeySuccess);
                }
                else if (step.Index == activeIndex)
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

        private FrameworkElement BuildCompleteView()
        {
            StackPanel root = new StackPanel();
            StackPanel summary = new StackPanel();
            summary.Orientation = Orientation.Horizontal;
            Border badge = new Border();
            badge.Width = 52;
            badge.Height = 52;
            badge.CornerRadius = new CornerRadius(26);
            badge.Margin = new Thickness(0, 0, 14, 0);
            badge.SetResourceReference(Border.BackgroundProperty, Ui.KeySuccessSoft);
            badge.Child = Ui.Icon(Ui.IconCheckCircle, 28, Ui.KeySuccess, 2, false);
            summary.Children.Add(badge);
            StackPanel copy = new StackPanel();
            copy.Children.Add(Ui.Text("程序文件、快捷方式和卸载登记已移除", 14, Ui.KeyText, FontWeights.SemiBold, false, 0));
            TextBlock detail = Ui.Text(
                "任务、设置、插件和本机数据已保留。你可以安全关闭此窗口。",
                11.5,
                Ui.KeyMuted,
                FontWeights.Normal,
                true,
                18.5
            );
            detail.Margin = new Thickness(0, 4, 0, 0);
            copy.Children.Add(detail);
            summary.Children.Add(copy);
            root.Children.Add(summary);
            Grid actions = new Grid();
            actions.Margin = new Thickness(0, 18, 0, 0);
            ColumnDefinition spacer = new ColumnDefinition();
            spacer.Width = new GridLength(1, GridUnitType.Star);
            ColumnDefinition action = new ColumnDefinition();
            action.Width = GridLength.Auto;
            actions.ColumnDefinitions.Add(spacer);
            actions.ColumnDefinitions.Add(action);
            Button finish = Ui.CreateButton("完成", Ui.IconCheck, true, false, "finish-button", _motionEnabled);
            finish.Click += delegate { Close(); };
            Grid.SetColumn(finish, 1);
            actions.Children.Add(finish);
            RegisterDefaultButton(finish);
            root.Children.Add(actions);
            return root;
        }

        private FrameworkElement BuildFailedView()
        {
            Grid root = new Grid();
            root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            ScrollViewer bodyScroll = new ScrollViewer();
            bodyScroll.VerticalScrollBarVisibility = ScrollBarVisibility.Auto;
            bodyScroll.HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled;
            bodyScroll.CanContentScroll = false;
            bodyScroll.Focusable = false;
            AutomationProperties.SetAutomationId(bodyScroll, "failure-body-scroll");
            StackPanel body = new StackPanel();
            bodyScroll.Content = body;
            root.Children.Add(bodyScroll);

            StackPanel summary = new StackPanel();
            summary.Orientation = Orientation.Horizontal;
            Border badge = new Border();
            badge.Width = 50;
            badge.Height = 50;
            badge.CornerRadius = new CornerRadius(25);
            badge.Margin = new Thickness(0, 0, 14, 0);
            badge.SetResourceReference(Border.BackgroundProperty, Ui.KeyDangerSoft);
            badge.Child = Ui.Icon(Ui.IconWarning, 26, Ui.KeyDanger, 2, false);
            summary.Children.Add(badge);
            StackPanel copy = new StackPanel();
            copy.Children.Add(Ui.Text("卸载未完成", 15, Ui.KeyText, FontWeights.SemiBold, false, 0));
            TextBlock error = Ui.Text(
                _outcome != null && !string.IsNullOrEmpty(_outcome.ErrorMessage)
                    ? _outcome.ErrorMessage
                    : "卸载程序遇到了未知错误。",
                12.5,
                Ui.KeyMuted,
                FontWeights.Normal,
                true,
                19
            );
            error.Margin = new Thickness(0, 4, 0, 0);
            copy.Children.Add(error);
            summary.Children.Add(copy);
            body.Children.Add(summary);
            Border facts = new Border();
            facts.CornerRadius = new CornerRadius(12);
            facts.BorderThickness = new Thickness(1);
            facts.Padding = new Thickness(14, 12, 14, 12);
            facts.Margin = new Thickness(0, 14, 0, 0);
            facts.SetResourceReference(Border.BackgroundProperty, Ui.KeyOptionBg);
            facts.SetResourceReference(Border.BorderBrushProperty, Ui.KeyOptionBorder);
            StackPanel factCopy = new StackPanel();
            int code = _outcome != null ? _outcome.ExitCode : 1;
            factCopy.Children.Add(Ui.Text("退出码", 11.5, Ui.KeyMuted, FontWeights.Normal, false, 0));
            TextBlock exitValue = Ui.Text(FormatExitCode(code), 13, Ui.KeyDanger, FontWeights.SemiBold, false, 0);
            exitValue.Margin = new Thickness(0, 3, 0, 10);
            factCopy.Children.Add(exitValue);
            factCopy.Children.Add(Ui.Text("日志位置", 11.5, Ui.KeyMuted, FontWeights.Normal, false, 0));
            string logPath = _outcome != null && !string.IsNullOrEmpty(_outcome.LogPath) ? _outcome.LogPath : _log.FilePath;
            TextBox logText = Ui.SelectablePath(logPath ?? "日志文件不可用", "failure-log-path");
            logText.ToolTip = logPath;
            logText.Margin = new Thickness(0, 3, 0, 8);
            factCopy.Children.Add(logText);
            Button openLog = Ui.CreateButton("打开日志目录", Ui.IconFolder, false, false, "open-log-button", _motionEnabled);
            openLog.Height = 32;
            openLog.FontSize = 11.5;
            openLog.HorizontalAlignment = HorizontalAlignment.Left;
            openLog.Click += delegate { OpenLogFolder(); };
            factCopy.Children.Add(openLog);
            facts.Child = factCopy;
            body.Children.Add(facts);
            Grid actions = new Grid();
            actions.Margin = new Thickness(0, 12, 0, 0);
            ColumnDefinition left = new ColumnDefinition();
            left.Width = GridLength.Auto;
            ColumnDefinition spacer = new ColumnDefinition();
            spacer.Width = new GridLength(1, GridUnitType.Star);
            ColumnDefinition right = new ColumnDefinition();
            right.Width = GridLength.Auto;
            actions.ColumnDefinitions.Add(left);
            actions.ColumnDefinitions.Add(spacer);
            actions.ColumnDefinitions.Add(right);
            Button close = Ui.CreateButton("关闭", null, false, false, "failure-close-button", _motionEnabled);
            close.Click += delegate { Close(); };
            actions.Children.Add(close);
            Button retry = Ui.CreateButton("重试卸载", Ui.IconRefresh, true, false, "retry-button", _motionEnabled);
            retry.Click += delegate { StartUninstall(); };
            Grid.SetColumn(retry, 2);
            actions.Children.Add(retry);
            RegisterDefaultButton(retry);
            Grid.SetRow(actions, 1);
            root.Children.Add(actions);
            return root;
        }

        private void RegisterDefaultButton(Button button)
        {
            if (_defaultButton != null && !ReferenceEquals(_defaultButton, button)) _defaultButton.IsDefault = false;
            _defaultButton = button;
            if (button != null)
            {
                button.IsDefault = true;
                Dispatcher.BeginInvoke(
                    new Action(delegate
                    {
                        if (IsVisible && button.IsVisible && button.IsEnabled) button.Focus();
                    }),
                    DispatcherPriority.Input
                );
            }
        }

        private async void StartUninstall()
        {
            if (_state == ShellState.Uninstalling) return;
            _lastMessage = "正在准备临时卸载引擎并核对安装信息…";
            _operationStartedAt = DateTime.UtcNow;
            _lastProgressAt = _operationStartedAt;
            _changeStarted = false;
            _cancelRequested = false;
            _closeAfterCancel = false;
            _currentPhaseId = "prepare";
            _awaitingElevation = _arguments.Mode == InstallMode.AllUsers;
            _state = ShellState.Uninstalling;
            _elapsedTimer.Start();
            RenderState();
            _log.Info("User started interactive uninstall. Mode=" + _arguments.Mode);
            UninstallOutcome outcome = null;
            try
            {
                Action<UninstallProgress> progress = delegate(UninstallProgress value)
                {
                    Dispatcher.BeginInvoke(new Action(delegate { OnUninstallProgress(value); }));
                };
                outcome = await Task.Run(() => _engine.Run(_arguments, progress));
            }
            catch (Exception error)
            {
                _log.Error("Uninstall task failed unexpectedly: " + error);
                outcome = new UninstallOutcome();
                outcome.Success = false;
                outcome.ExitCode = 1;
                outcome.ErrorMessage = "卸载过程发生未预期错误：" + error.Message;
                outcome.LogPath = _log.FilePath;
            }
            _outcome = outcome;
            _elapsedTimer.Stop();
            if (outcome.Cancelled)
            {
                _finalExitCode = 0;
                _lastMessage = "操作已取消，尚未移除程序文件。";
                _state = ShellState.Confirm;
                if (_closeAfterCancel)
                {
                    Close();
                    return;
                }
                RenderState();
                return;
            }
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

        private void OnUninstallProgress(UninstallProgress progress)
        {
            if (_state != ShellState.Uninstalling || progress == null) return;
            _lastMessage = progress.Message;
            _lastProgressAt = DateTime.UtcNow;
            if (!string.IsNullOrEmpty(progress.PhaseId)) _currentPhaseId = progress.PhaseId;
            if (ProgressText.StartsMutation(progress.PhaseId)) _changeStarted = true;
            if (
                progress.ActionId != "validate-install" &&
                progress.ActionId != "cleanup-temp"
            )
            {
                _awaitingElevation = false;
            }
            if (_progressMessage != null)
            {
                _progressMessage.Text = progress.Message;
                UpdateSteps(_currentPhaseId);
            }
            if (_progressCountText != null)
            {
                if (progress.Done.HasValue && progress.Total.HasValue && progress.Total.Value > 0)
                {
                    int percent = (int)Math.Floor((double)progress.Done.Value * 100.0 / progress.Total.Value);
                    _progressCountText.Text =
                        "已处理 " +
                        progress.Done.Value.ToString(CultureInfo.InvariantCulture) +
                        " / " +
                        progress.Total.Value.ToString(CultureInfo.InvariantCulture) +
                        "（" +
                        percent.ToString(CultureInfo.InvariantCulture) +
                        "%）";
                    _progressCountText.Visibility = Visibility.Visible;
                }
                else
                {
                    _progressCountText.Visibility = Visibility.Collapsed;
                }
            }
            UpdateElapsedText();
            UpdateWaitFeedback();
        }

        private void UpdateElapsedText()
        {
            if (_elapsedText == null) return;
            TimeSpan elapsed = DateTime.UtcNow - _operationStartedAt;
            if (elapsed < TimeSpan.Zero) elapsed = TimeSpan.Zero;
            _elapsedText.Text = "已耗时 " + FormatElapsed(elapsed);
        }

        private static string FormatElapsed(TimeSpan elapsed)
        {
            if (elapsed.TotalHours >= 1)
            {
                return ((int)elapsed.TotalHours).ToString("00", CultureInfo.InvariantCulture) +
                    ":" + elapsed.Minutes.ToString("00", CultureInfo.InvariantCulture) +
                    ":" + elapsed.Seconds.ToString("00", CultureInfo.InvariantCulture);
            }
            return elapsed.Minutes.ToString("00", CultureInfo.InvariantCulture) +
                ":" + elapsed.Seconds.ToString("00", CultureInfo.InvariantCulture);
        }

        private void UpdateWaitFeedback()
        {
            if (_state != ShellState.Uninstalling) return;
            if (_cancelButton != null)
            {
                _cancelButton.Visibility = _changeStarted ? Visibility.Collapsed : Visibility.Visible;
                _cancelButton.IsEnabled = !_changeStarted && !_cancelRequested;
            }
            double idleSeconds = Math.Max(0.0, (DateTime.UtcNow - _lastProgressAt).TotalSeconds);
            if (_waitHintText != null)
            {
                if (_awaitingElevation && !_changeStarted)
                {
                    _waitHintText.Text = "正在等待系统授权（如已弹出 UAC，请确认）。";
                    _waitHintText.Visibility = Visibility.Visible;
                }
                else if (idleSeconds >= 8.0)
                {
                    _waitHintText.Text = "卸载引擎仍在运行，正在等待当前系统步骤完成。";
                    _waitHintText.Visibility = Visibility.Visible;
                }
                else
                {
                    _waitHintText.Visibility = Visibility.Collapsed;
                }
            }
            if (_waitDetailText != null)
            {
                if (idleSeconds >= 25.0)
                {
                    _waitDetailText.Text = "请检查 UAC 授权、关闭占用应用、磁盘空间或安全软件；程序不会自动判定失败，也不会强杀进程。";
                    _waitDetailText.Visibility = Visibility.Visible;
                }
                else if (idleSeconds < 8.0)
                {
                    _waitDetailText.Visibility = Visibility.Collapsed;
                }
            }
            if (_waitActions != null)
            {
                _waitActions.Visibility = idleSeconds >= 8.0 ? Visibility.Visible : Visibility.Collapsed;
            }
        }

        private void OnElapsedTick(object sender, EventArgs eventArgs)
        {
            UpdateElapsedText();
            UpdateWaitFeedback();
        }

        private void OnCancelClick(object sender, RoutedEventArgs eventArgs)
        {
            if (_state != ShellState.Uninstalling || _changeStarted || _cancelRequested) return;
            _cancelRequested = true;
            _engine.RequestCancel();
            _lastMessage = "正在取消，尚未移除程序文件…";
            if (_progressMessage != null) _progressMessage.Text = _lastMessage;
            UpdateWaitFeedback();
        }

        private void OpenLogFile()
        {
            string logPath = _outcome != null && !string.IsNullOrEmpty(_outcome.LogPath) ? _outcome.LogPath : _log.FilePath;
            if (string.IsNullOrEmpty(logPath) || !File.Exists(logPath))
            {
                OpenLogFolder();
                return;
            }
            try
            {
                ProcessStartInfo startInfo = new ProcessStartInfo();
                startInfo.FileName = logPath;
                startInfo.UseShellExecute = true;
                Process.Start(startInfo);
            }
            catch
            {
                OpenLogFolder();
            }
        }

        private void OpenLogFolder()
        {
            string logPath = _outcome != null && !string.IsNullOrEmpty(_outcome.LogPath) ? _outcome.LogPath : _log.FilePath;
            if (string.IsNullOrEmpty(logPath)) return;
            try
            {
                if (File.Exists(logPath)) Process.Start("explorer.exe", "/select,\"" + logPath + "\"");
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

        private void CopyDiagnostics()
        {
            try
            {
                string diagnostics =
                    "FlowTask 卸载诊断信息" + Environment.NewLine +
                    "版本：" + BuildInfo.Version + Environment.NewLine +
                    "安装位置：" + (_arguments.InstallLocation ?? string.Empty) + Environment.NewLine +
                    "安装类型：" + (_arguments.Mode == InstallMode.AllUsers ? "所有用户" : "当前用户") + Environment.NewLine +
                    "阶段：" + ProgressText.PhaseLabel(_currentPhaseId) + Environment.NewLine +
                    "当前动作：" + (_lastMessage ?? string.Empty) + Environment.NewLine +
                    "已耗时：" + FormatElapsed(DateTime.UtcNow - _operationStartedAt) + Environment.NewLine +
                    "退出码：" + (_outcome != null ? _outcome.ExitCode.ToString(CultureInfo.InvariantCulture) : "尚未结束") + Environment.NewLine +
                    "日志：" + (_outcome != null && !string.IsNullOrEmpty(_outcome.LogPath) ? _outcome.LogPath : _log.FilePath);
                Clipboard.SetText(diagnostics);
                if (_waitDetailText != null)
                {
                    _waitDetailText.Text = "诊断信息已复制到剪贴板。";
                    _waitDetailText.Visibility = Visibility.Visible;
                }
            }
            catch (Exception error)
            {
                _log.Warn("Could not copy diagnostics: " + error.Message);
            }
        }

        private static string FormatExitCode(int code)
        {
            uint unsigned = unchecked((uint)code);
            return code.ToString(CultureInfo.InvariantCulture) + "  (0x" + unsigned.ToString("X8", CultureInfo.InvariantCulture) + ")";
        }

        private void StartProgressAnimation()
        {
            if (_progressBar == null || _progressTrack == null || _progressBarTransform == null) return;
            if (!_motionEnabled)
            {
                _progressBarTransform.BeginAnimation(TranslateTransform.XProperty, null);
                _progressBarTransform.X = 0;
                return;
            }
            double travel = Math.Max(0, _progressTrack.ActualWidth - _progressBar.Width);
            DoubleAnimation animation = new DoubleAnimation(-_progressBar.Width, travel, new Duration(TimeSpan.FromSeconds(1.6)));
            animation.RepeatBehavior = RepeatBehavior.Forever;
            _progressBarTransform.BeginAnimation(TranslateTransform.XProperty, animation);
        }

        private void OnCloseClick(object sender, RoutedEventArgs eventArgs)
        {
            if (_state == ShellState.Uninstalling)
            {
                if (_changeStarted) return;
                _closeAfterCancel = true;
                _cancelRequested = true;
                _engine.RequestCancel();
                return;
            }
            Close();
        }

        private void OnPreviewKeyDown(object sender, KeyEventArgs eventArgs)
        {
            if (eventArgs.Key != Key.Escape) return;
            if (_state != ShellState.Uninstalling)
            {
                eventArgs.Handled = true;
                Close();
            }
            else if (!_changeStarted)
            {
                eventArgs.Handled = true;
                _closeAfterCancel = true;
                _cancelRequested = true;
                _engine.RequestCancel();
            }
        }

        private void OnClosing(object sender, CancelEventArgs eventArgs)
        {
            if (_state == ShellState.Uninstalling)
            {
                eventArgs.Cancel = true;
                if (!_changeStarted)
                {
                    _closeAfterCancel = true;
                    _cancelRequested = true;
                    _engine.RequestCancel();
                }
                return;
            }
            _log.Info("Uninstall window closing. FinalExitCode=" + _finalExitCode.ToString(CultureInfo.InvariantCulture));
        }

        private void OnClosed(object sender, EventArgs eventArgs)
        {
            _elapsedTimer.Stop();
            _elapsedTimer.Tick -= OnElapsedTick;
            if (_progressBarTransform != null)
            {
                _progressBarTransform.BeginAnimation(TranslateTransform.XProperty, null);
            }
        }

        private void OnLoaded(object sender, RoutedEventArgs eventArgs)
        {
            if (_state == ShellState.Confirm && _defaultButton != null)
            {
                _defaultButton.Focus();
            }
        }
    }
}
