using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.Serialization;
using System.Threading;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace FlowTaskInstaller
{
    internal static class RenderScreens
    {
        private static readonly int[] InstallerSizes = new int[] { 940, 650, 900, 620 };
        private static readonly List<string> Failures = new List<string>();
        private static readonly List<string> ReportLines = new List<string>();

        [STAThread]
        private static int Main(string[] args)
        {
            if (args.Length < 1)
            {
                Console.Error.WriteLine("usage: RenderScreens.exe <output-directory>");
                return 2;
            }
            string outputDirectory = Path.GetFullPath(args[0]);
            Directory.CreateDirectory(outputDirectory);
            string logRoot = Path.Combine(outputDirectory, ".logs");
            Directory.CreateDirectory(logRoot);
            Environment.SetEnvironmentVariable("LOCALAPPDATA", logRoot);
            Environment.SetEnvironmentVariable("FLOWTASK_RENDER_INNER_EXIT", "0");
            Environment.SetEnvironmentVariable("FLOWTASK_RENDER_INNER_SLEEP_MS", "0");

            Application application = new Application();
            application.ShutdownMode = ShutdownMode.OnExplicitShutdown;
            SynchronizationContext.SetSynchronizationContext(
                new DispatcherSynchronizationContext(Dispatcher.CurrentDispatcher)
            );
            application.DispatcherUnhandledException += delegate(
                object sender,
                DispatcherUnhandledExceptionEventArgs eventArgs
            )
            {
                Fail("UI exception: " + eventArgs.Exception);
                eventArgs.Handled = true;
            };
            InstallerLog log = InstallerLog.Create();
            try
            {
                RunFreshInstallPrepare(outputDirectory, log);
                RunUpdatePrepare(outputDirectory, log);
                RunInstallerWaiting(outputDirectory, log, 8.0, "8s");
                RunInstallerWaiting(outputDirectory, log, 26.0, "25s");
                RunInstallerFailure(outputDirectory, log);
                RunUninstallerConfirm(outputDirectory, log);
                RunUninstallerWaiting(outputDirectory, log, 8.0, "8s");
                RunUninstallerWaiting(outputDirectory, log, 26.0, "25s");
                RunUninstallerFailure(outputDirectory, log);
            }
            finally
            {
                log.Dispose();
                application.Shutdown();
            }
            ReportLines.Add(Failures.Count == 0 ? "RESULT: PASS" : "RESULT: FAIL (" + Failures.Count + ")");
            File.WriteAllLines(Path.Combine(outputDirectory, "render-report.txt"), ReportLines.ToArray());
            for (int index = 0; index < Failures.Count; index++)
            {
                Console.Error.WriteLine("FAIL: " + Failures[index]);
            }
            Console.WriteLine(
                Failures.Count == 0
                    ? "Rendered and verified all installer/uninstaller screens."
                    : "Screen verification failed with " + Failures.Count + " issue(s)."
            );
            return Failures.Count == 0 ? 0 : 1;
        }

        private static void RunFreshInstallPrepare(string outputDirectory, InstallerLog log)
        {
            for (int sizeIndex = 0; sizeIndex < InstallerSizes.Length; sizeIndex += 2)
            {
                int width = InstallerSizes[sizeIndex];
                int height = InstallerSizes[sizeIndex + 1];
                MainWindow window = null;
                try
                {
                    window = CreateFreshInstallerWindow(log, null, null);
                    SetField(window, "_motionEnabled", false);
                    Invoke(window, "RenderState");
                    ShowWindow(window, width, height);
                    Pump(80);
                    window.UpdateLayout();
                    string caseName = "installer-fresh-default-" + width + "x" + height;
                    AssertPrepareLayout(window, caseName);
                    RadioButton defaultRadio = FindById(window, "location-default") as RadioButton;
                    RadioButton customRadio = FindById(window, "location-custom") as RadioButton;
                    TextBox locationInput = FindById(window, "install-location-input") as TextBox;
                    Button browse = FindById(window, "browse-install-location") as Button;
                    Button install = FindById(window, "install-button") as Button;
                    Check(defaultRadio != null && defaultRadio.IsChecked == true, caseName + " default location selected");
                    Check(customRadio != null && customRadio.IsChecked != true, caseName + " custom location not selected");
                    Check(locationInput != null && locationInput.IsReadOnly, caseName + " default path is read-only");
                    Check(
                        locationInput != null &&
                            locationInput.Text == InstallerArguments.GetDefaultInstallLocation(InstallMode.CurrentUser),
                        caseName + " default path matches current-user default"
                    );
                    Check(browse != null && !browse.IsEnabled, caseName + " browse disabled in default mode");
                    Check(install != null && install.IsEnabled, caseName + " install enabled for valid default path");
                    Capture(window, outputDirectory, caseName + ".png");
                    Pass(caseName + " rendered and bounded");
                }
                catch (Exception error)
                {
                    Fail("fresh default prepare " + width + "x" + height + ": " + error.Message);
                }
                finally
                {
                    CloseWindow(window);
                }

                window = null;
                try
                {
                    window = CreateFreshInstallerWindow(log, null, null);
                    SetField(window, "_motionEnabled", false);
                    Invoke(window, "RenderState");
                    ShowWindow(window, width, height);
                    Pump(80);
                    RadioButton customRadio = FindById(window, "location-custom") as RadioButton;
                    TextBox locationInput = FindById(window, "install-location-input") as TextBox;
                    Check(customRadio != null, "fresh custom radio exists");
                    if (customRadio != null) customRadio.IsChecked = true;
                    if (locationInput != null) locationInput.Text = "D:\\FlowTask Custom Install\\2.7.5";
                    window.UpdateLayout();
                    Pump(40);
                    string caseName = "installer-fresh-custom-" + width + "x" + height;
                    AssertPrepareLayout(window, caseName);
                    Button browse = FindById(window, "browse-install-location") as Button;
                    Button install = FindById(window, "install-button") as Button;
                    FrameworkElement error = FindById(window, "install-location-error");
                    Check(locationInput != null && !locationInput.IsReadOnly, caseName + " custom path is editable");
                    Check(browse != null && browse.IsEnabled, caseName + " browse enabled in custom mode");
                    Check(install != null && install.IsEnabled, caseName + " install enabled for valid custom path");
                    Check(error != null && error.Visibility != Visibility.Visible, caseName + " no error for valid custom path");
                    Capture(window, outputDirectory, caseName + ".png");
                    Pass(caseName + " rendered and bounded");

                    if (locationInput != null) locationInput.Text = "C:\\Windows";
                    window.UpdateLayout();
                    Pump(40);
                    string invalidCaseName = "installer-fresh-invalid-" + width + "x" + height;
                    AssertPrepareLayout(window, invalidCaseName);
                    error = FindById(window, "install-location-error");
                    install = FindById(window, "install-button") as Button;
                    Check(error != null && error.IsVisible, invalidCaseName + " error is visible");
                    Check(
                        error != null && error is TextBlock && !string.IsNullOrWhiteSpace(((TextBlock)error).Text),
                        invalidCaseName + " error has explanatory text"
                    );
                    Check(install != null && !install.IsEnabled, invalidCaseName + " install disabled for invalid path");
                    AssertInside(window, error, FindById(window, "stage-content"), invalidCaseName + " error text");
                    Capture(window, outputDirectory, invalidCaseName + ".png");
                    Pass(invalidCaseName + " rendered and bounded");
                }
                catch (Exception error)
                {
                    Fail("fresh custom prepare " + width + "x" + height + ": " + error.Message);
                }
                finally
                {
                    CloseWindow(window);
                }
            }
        }

        private static void RunUpdatePrepare(string outputDirectory, InstallerLog log)
        {
            MainWindow window = null;
            try
            {
                window = CreateInstallerWindow(log, false);
                SetField(window, "_motionEnabled", false);
                Invoke(window, "RenderState");
                ShowWindow(window, 940, 650);
                Pump(80);
                Check(FindById(window, "location-custom") == null, "update prepare has no custom location controls");
                Check(FindById(window, "location-default") == null, "update prepare has no default location controls");
                Check(FindById(window, "install-button") != null, "update prepare has install action");
                Capture(window, outputDirectory, "installer-update-preparing.png");
                Pass("installer update preparing rendered without location override");
            }
            catch (Exception error)
            {
                Fail("installer update preparing: " + error.Message);
            }
            finally
            {
                CloseWindow(window);
            }
        }

        private static void AssertPrepareLayout(Window window, string caseName)
        {
            FrameworkElement stage = FindById(window, "stage-content");
            FrameworkElement scroll = FindById(window, "prepare-scroll");
            Check(stage != null, caseName + " stage-content exists");
            Check(scroll != null, caseName + " prepare-scroll exists");
            AssertInside(window, scroll, stage, caseName + " prepare scroll");
            FrameworkElement defaultRadio = FindById(window, "location-default");
            FrameworkElement customRadio = FindById(window, "location-custom");
            FrameworkElement modeCurrent = FindById(window, "mode-current");
            FrameworkElement modeAll = FindById(window, "mode-all");
            FrameworkElement input = FindById(window, "install-location-input");
            FrameworkElement browse = FindById(window, "browse-install-location");
            FrameworkElement install = FindById(window, "install-button");
            Check(defaultRadio != null && defaultRadio.IsVisible, caseName + " default location radio visible");
            Check(customRadio != null && customRadio.IsVisible, caseName + " custom location radio visible");
            Check(modeCurrent != null && modeCurrent.IsVisible, caseName + " current-user mode radio visible");
            Check(modeAll != null && modeAll.IsVisible, caseName + " all-users mode radio visible");
            Check(input != null && input.IsVisible, caseName + " location input visible");
            Check(browse != null && browse.IsVisible, caseName + " browse button visible");
            Check(install != null && install.IsVisible, caseName + " install button visible");
            AssertInside(window, defaultRadio, stage, caseName + " default location radio");
            AssertInside(window, customRadio, stage, caseName + " custom location radio");
            AssertInside(window, modeCurrent, stage, caseName + " current-user mode radio");
            AssertInside(window, modeAll, stage, caseName + " all-users mode radio");
            AssertInside(window, input, stage, caseName + " location input");
            AssertInside(window, browse, stage, caseName + " browse button");
            AssertInside(window, install, stage, caseName + " install button");
        }

        private static void RunInstallerWaiting(
            string outputDirectory,
            InstallerLog log,
            double idleSeconds,
            string label
        )
        {
            for (int sizeIndex = 0; sizeIndex < InstallerSizes.Length; sizeIndex += 2)
            {
                int width = InstallerSizes[sizeIndex];
                int height = InstallerSizes[sizeIndex + 1];
                string caseName = "installer-update-" + label + "-" + width + "x" + height;
                MainWindow window = null;
                try
                {
                    window = CreateInstallerWindow(log, false);
                    SetField(window, "_motionEnabled", false);
                    SetField(window, "_state", Enum.Parse(StateField(window).FieldType, "Installing"));
                    SetField(window, "_operationStartedAt", DateTime.UtcNow.AddSeconds(-42));
                    SetField(window, "_lastProgressAt", DateTime.UtcNow.AddSeconds(-idleSeconds));
                    SetField(window, "_lastStageMessage", "正在把新版本直接解压到同卷暂存目录…");
                    SetField(window, "_currentPhaseId", "stage");
                    SetField(window, "_changeStarted", true);
                    SetField(window, "_cancelRequested", false);
                    SetField(window, "_awaitingElevation", false);
                    HashSet<string> reached = (HashSet<string>)GetField(window, "_reachedPhases");
                    reached.Clear();
                    reached.Add("prepare");
                    reached.Add("verify");
                    reached.Add("wait_exit");
                    reached.Add("stop");
                    reached.Add("stage");
                    Invoke(window, "RenderState");
                    ShowWindow(window, width, height);
                    Pump(80);
                    Invoke(window, "UpdateWaitFeedback");
                    window.UpdateLayout();
                    AssertWindowSize(window, width, height, caseName);
                    AssertWaitingLayout(window, 8, caseName);
                    if (idleSeconds >= 25.0)
                    {
                        AssertVisibleText(window, "wait-detail", caseName);
                        AssertInside(window, FindById(window, "wait-detail"), FindById(window, "wait-feedback"), caseName + " wait-detail");
                    }
                    else
                    {
                        FrameworkElement detail = FindById(window, "wait-detail");
                        Check(detail != null && detail.Visibility != Visibility.Visible, caseName + " detail stays hidden at 8s");
                    }
                    Capture(window, outputDirectory, caseName + ".png");
                    Pass(caseName + " rendered and bounded");
                }
                catch (Exception error)
                {
                    Fail(caseName + ": " + error.Message);
                }
                finally
                {
                    CloseWindow(window);
                }
            }
        }

        private static void RunInstallerFailure(string outputDirectory, InstallerLog log)
        {
            string longPath = BuildLongLogPath();
            for (int sizeIndex = 0; sizeIndex < InstallerSizes.Length; sizeIndex += 2)
            {
                int width = InstallerSizes[sizeIndex];
                int height = InstallerSizes[sizeIndex + 1];
                string caseName = "installer-failed-long-log-" + width + "x" + height;
                MainWindow window = null;
                try
                {
                    window = CreateInstallerWindow(log, false);
                    SetField(window, "_motionEnabled", false);
                    SetField(window, "_state", Enum.Parse(StateField(window).FieldType, "Failed"));
                    SetField(
                        window,
                        "_outcome",
                        new InstallerOutcome
                        {
                            Success = false,
                            ExitCode = 23,
                            ErrorMessage = "内层安装引擎返回了真实退出码。请查看日志与错误信息；修复原因后可以重试。",
                            LogPath = longPath
                        }
                    );
                    Invoke(window, "RenderState");
                    ShowWindow(window, width, height);
                    Pump(80);
                    window.UpdateLayout();
                    AssertWindowSize(window, width, height, caseName);
                    AssertFailureLayout(window, longPath, caseName);
                    Capture(window, outputDirectory, caseName + ".png");
                    Pass(caseName + " rendered and bounded");
                }
                catch (Exception error)
                {
                    Fail(caseName + ": " + error.Message);
                }
                finally
                {
                    CloseWindow(window);
                }
            }
        }

        private static void RunUninstallerConfirm(string outputDirectory, InstallerLog log)
        {
            UninstallWindow window = null;
            try
            {
                window = CreateUninstallWindow(log);
                SetField(window, "_motionEnabled", false);
                Invoke(window, "RenderState");
                ShowWindow(window, 900, 620);
                Pump(80);
                Capture(window, outputDirectory, "uninstaller-confirm.png");
                Pass("uninstaller confirm rendered");
            }
            catch (Exception error)
            {
                Fail("uninstaller confirm: " + error.Message);
            }
            finally
            {
                CloseWindow(window);
            }
        }

        private static void RunUninstallerWaiting(
            string outputDirectory,
            InstallerLog log,
            double idleSeconds,
            string label
        )
        {
            for (int sizeIndex = 0; sizeIndex < InstallerSizes.Length; sizeIndex += 2)
            {
                int width = InstallerSizes[sizeIndex];
                int height = InstallerSizes[sizeIndex + 1];
                string caseName = "uninstaller-waiting-" + label + "-" + width + "x" + height;
                UninstallWindow window = null;
                try
                {
                    window = CreateUninstallWindow(log);
                    SetField(window, "_motionEnabled", false);
                    SetField(window, "_state", Enum.Parse(StateField(window).FieldType, "Uninstalling"));
                    SetField(window, "_operationStartedAt", DateTime.UtcNow.AddSeconds(-31));
                    SetField(window, "_lastProgressAt", DateTime.UtcNow.AddSeconds(-idleSeconds));
                    SetField(window, "_lastMessage", "正在移除 FlowTask 程序文件…");
                    SetField(window, "_currentPhaseId", "remove");
                    SetField(window, "_changeStarted", true);
                    SetField(window, "_cancelRequested", false);
                    SetField(window, "_awaitingElevation", false);
                    Invoke(window, "RenderState");
                    ShowWindow(window, width, height);
                    Pump(80);
                    Invoke(window, "UpdateWaitFeedback");
                    window.UpdateLayout();
                    AssertWindowSize(window, width, height, caseName);
                    AssertWaitingLayout(window, 5, caseName);
                    if (idleSeconds >= 25.0)
                    {
                        AssertVisibleText(window, "wait-detail", caseName);
                        AssertInside(window, FindById(window, "wait-detail"), FindById(window, "wait-feedback"), caseName + " wait-detail");
                    }
                    else
                    {
                        FrameworkElement detail = FindById(window, "wait-detail");
                        Check(detail != null && detail.Visibility != Visibility.Visible, caseName + " detail stays hidden at 8s");
                    }
                    Capture(window, outputDirectory, caseName + ".png");
                    Pass(caseName + " rendered and bounded");
                }
                catch (Exception error)
                {
                    Fail(caseName + ": " + error.Message);
                }
                finally
                {
                    CloseWindow(window);
                }
            }
        }

        private static void RunUninstallerFailure(string outputDirectory, InstallerLog log)
        {
            string longPath = BuildLongLogPath();
            for (int sizeIndex = 0; sizeIndex < InstallerSizes.Length; sizeIndex += 2)
            {
                int width = InstallerSizes[sizeIndex];
                int height = InstallerSizes[sizeIndex + 1];
                string caseName = "uninstaller-failed-long-log-" + width + "x" + height;
                UninstallWindow window = null;
                try
                {
                    window = CreateUninstallWindow(log);
                    SetField(window, "_motionEnabled", false);
                    SetField(window, "_state", Enum.Parse(StateField(window).FieldType, "Failed"));
                    SetField(
                        window,
                        "_outcome",
                        new UninstallOutcome
                        {
                            Success = false,
                            ExitCode = 6,
                            ErrorMessage = "卸载引擎返回了真实退出码，或清理核对未通过。请查看错误与日志后重试。",
                            LogPath = longPath
                        }
                    );
                    Invoke(window, "RenderState");
                    ShowWindow(window, width, height);
                    Pump(80);
                    window.UpdateLayout();
                    AssertWindowSize(window, width, height, caseName);
                    AssertFailureLayout(window, longPath, caseName);
                    Capture(window, outputDirectory, caseName + ".png");
                    Pass(caseName + " rendered and bounded");
                }
                catch (Exception error)
                {
                    Fail(caseName + ": " + error.Message);
                }
                finally
                {
                    CloseWindow(window);
                }
            }
        }

        private static MainWindow CreateFreshInstallerWindow(
            InstallerLog log,
            InstallMode? explicitMode,
            string requestedLocation
        )
        {
            InstallerArguments arguments = (InstallerArguments)FormatterServices.GetUninitializedObject(
                typeof(InstallerArguments)
            );
            SetProperty(arguments, "RawArguments", string.Empty);
            SetProperty(arguments, "Silent", false);
            SetProperty(arguments, "HasSilentSwitch", false);
            SetProperty(arguments, "ExplicitMode", explicitMode);
            SetProperty(arguments, "ExistingMode", null);
            SetProperty(arguments, "ExistingLocation", null);
            SetProperty(arguments, "ExistingVersion", null);
            SetProperty(arguments, "ExplicitUpdate", false);
            SetProperty(arguments, "ExpectedVersion", null);
            SetProperty(arguments, "RequestedLocation", requestedLocation);
            SetProperty(arguments, "IsUpdate", false);
            SetProperty(arguments, "IsRepair", false);
            SetProperty(arguments, "InstallationDamaged", false);
            SetProperty(arguments, "AutoStartUpdate", false);
            SetProperty(arguments, "UpdateValidationError", null);
            SetProperty(arguments, "AppProcessId", null);
            SetProperty(arguments, "ReadyToken", null);
            return new MainWindow(arguments, log);
        }

        private static MainWindow CreateInstallerWindow(InstallerLog log, bool damaged)
        {
            InstallerArguments arguments = InstallerArguments.Parse("\"C:\\FlowTaskSetup.exe\"", new string[0]);
            MainWindow window = new MainWindow(arguments, log);
            InstallerRequest request = new InstallerRequest();
            request.RawArguments = string.Empty;
            request.Silent = false;
            request.HasSilentSwitch = false;
            request.ExplicitMode = null;
            request.RequestedMode = InstallMode.CurrentUser;
            request.UpdateIntent = true;
            request.ExpectedVersion = BuildInfo.Version;
            request.ExistingVersion = "2.7.2";
            request.ExistingLocation = "D:\\Apps\\FlowTask";
            request.ExistingMode = InstallMode.CurrentUser;
            request.InstallationDamaged = damaged;
            SetField(window, "_request", request);
            return window;
        }

        private static UninstallWindow CreateUninstallWindow(InstallerLog log)
        {
            UninstallArguments arguments = new UninstallArguments();
            SetProperty(arguments, "InstallLocation", "D:\\Apps\\FlowTask");
            SetProperty(arguments, "Version", BuildInfo.Version);
            SetProperty(arguments, "Mode", InstallMode.CurrentUser);
            SetProperty(arguments, "Silent", false);
            SetProperty(arguments, "ShortcutName", BuildInfo.ProductName);
            SetProperty(
                arguments,
                "FrontendPath",
                "D:\\Apps\\FlowTask\\resources\\FlowTaskUninstall.exe"
            );
            SetProperty(
                arguments,
                "UninstallerPath",
                "D:\\Apps\\FlowTask\\resources\\FlowTaskUninstallEngine.exe"
            );
            return new UninstallWindow(arguments, log);
        }

        private static string BuildLongLogPath()
        {
            return "C:\\Users\\FlowTask\\AppData\\Local\\FlowTaskInstaller\\logs\\" +
                new string('x', 150) +
                "\\install-2026-12-30.log";
        }

        private static void AssertWaitingLayout(Window window, int expectedSteps, string caseName)
        {
            FrameworkElement stage = FindById(window, "stage-content");
            FrameworkElement summary = FindById(window, "progress-summary");
            FrameworkElement scroll = FindById(window, "phase-scroll");
            FrameworkElement feedback = FindById(window, "wait-feedback");
            Check(stage != null, caseName + " stage-content exists");
            Check(summary != null, caseName + " progress-summary exists");
            Check(scroll != null, caseName + " phase-scroll exists");
            Check(feedback != null, caseName + " wait-feedback exists");
            if (stage == null || summary == null || scroll == null || feedback == null) return;
            AssertInside(window, summary, stage, caseName + " summary");
            AssertInside(window, scroll, stage, caseName + " phase scroll");
            AssertInside(window, feedback, stage, caseName + " wait feedback");
            Check(scroll.ActualHeight > 20, caseName + " phase scroll has usable height");
            ScrollViewer viewer = scroll as ScrollViewer;
            Check(viewer != null, caseName + " phase area is a ScrollViewer");
            if (viewer != null)
            {
                Check(
                    viewer.VerticalScrollBarVisibility == ScrollBarVisibility.Auto,
                    caseName + " phase scrollbar is automatic"
                );
                Check(
                    viewer.ExtentHeight + 0.5 >= viewer.ViewportHeight,
                    caseName + " phase scroll extent covers its viewport"
                );
            }
            AssertVisibleText(window, "wait-hint", caseName);
            FrameworkElement hint = FindById(window, "wait-hint");
            AssertInside(window, hint, feedback, caseName + " wait hint");
            FrameworkElement actions = FindById(window, "view-log-button");
            FrameworkElement copy = FindById(window, "copy-diagnostics-button");
            Check(actions != null && actions.IsVisible, caseName + " view-log action visible");
            Check(copy != null && copy.IsVisible, caseName + " copy-diagnostics action visible");
            AssertInside(window, actions, feedback, caseName + " view-log action");
            AssertInside(window, copy, feedback, caseName + " copy-diagnostics action");

            List<object> steps = GetStepList(window);
            Check(
                steps.Count == expectedSteps,
                caseName + " phase count expected " + expectedSteps + ", got " + steps.Count
            );
            FrameworkElement content = viewer != null ? viewer.Content as FrameworkElement : null;
            for (int index = 0; index < expectedSteps; index++)
            {
                FrameworkElement step = FindById(window, "phase-step-" + index.ToString(CultureInfo.InvariantCulture));
                Check(step != null, caseName + " phase step " + index + " exists");
                if (step != null)
                {
                    Check(
                        step.ActualWidth > 20 && step.ActualHeight > 10,
                        caseName + " phase step " + index + " has layout size"
                    );
                    if (content != null)
                    {
                        AssertInside(window, step, content, caseName + " phase step " + index);
                    }
                }
            }
        }

        private static void AssertFailureLayout(Window window, string expectedPath, string caseName)
        {
            FrameworkElement stage = FindById(window, "stage-content");
            FrameworkElement bodyScroll = FindById(window, "failure-body-scroll");
            FrameworkElement close = FindById(window, "failure-close-button");
            FrameworkElement retry = FindById(window, "retry-button");
            Check(stage != null, caseName + " stage-content exists");
            Check(bodyScroll != null, caseName + " failure body scroll exists");
            Check(close != null && close.IsVisible, caseName + " failure close button visible");
            Check(retry != null && retry.IsVisible, caseName + " failure retry button visible");
            AssertInside(window, bodyScroll, stage, caseName + " failure body");
            AssertInside(window, close, stage, caseName + " failure close button");
            AssertInside(window, retry, stage, caseName + " failure retry button");
            TextBox logPath = FindById(window, "failure-log-path") as TextBox;
            Check(logPath != null, caseName + " failure log path is a selectable TextBox");
            if (logPath != null)
            {
                Check(logPath.Text == expectedPath, caseName + " failure log path preserves the complete value");
                Check(logPath.TextWrapping == TextWrapping.Wrap, caseName + " failure log path wraps");
                Check(logPath.IsReadOnly && logPath.IsTabStop, caseName + " failure log path is selectable and copyable");
                Check(logPath.ActualHeight > 10 && logPath.ActualHeight <= logPath.MaxHeight + 1, caseName + " failure log path height is bounded");
            }
            ScrollViewer viewer = bodyScroll as ScrollViewer;
            if (viewer != null)
            {
                Check(viewer.VerticalScrollBarVisibility == ScrollBarVisibility.Auto, caseName + " failure body scrollbar is automatic");
            }
        }

        private static void AssertWindowSize(Window window, int width, int height, string caseName)
        {
            Check(
                Math.Abs(window.ActualWidth - width) <= 1.5 && Math.Abs(window.ActualHeight - height) <= 1.5,
                caseName + " window size expected " + width + "x" + height + ", got " +
                    window.ActualWidth.ToString("0", CultureInfo.InvariantCulture) + "x" +
                    window.ActualHeight.ToString("0", CultureInfo.InvariantCulture)
            );
        }

        private static void AssertVisibleText(Window window, string automationId, string caseName)
        {
            FrameworkElement element = FindById(window, automationId);
            Check(element != null && element.IsVisible, caseName + " " + automationId + " is visible");
            TextBlock text = element as TextBlock;
            Check(text != null && !string.IsNullOrWhiteSpace(text.Text), caseName + " " + automationId + " has text");
        }

        private static void AssertInside(
            Window window,
            FrameworkElement element,
            FrameworkElement container,
            string label
        )
        {
            if (element == null || container == null)
            {
                Fail(label + ": missing element");
                return;
            }
            if (!element.IsVisible)
            {
                Fail(label + ": element is not visible");
                return;
            }
            Rect elementBounds = element.TransformToAncestor(window).TransformBounds(
                new Rect(0, 0, element.ActualWidth, element.ActualHeight)
            );
            Rect containerBounds = container.TransformToAncestor(window).TransformBounds(
                new Rect(0, 0, container.ActualWidth, container.ActualHeight)
            );
            const double tolerance = 0.75;
            Check(
                elementBounds.Left >= containerBounds.Left - tolerance &&
                    elementBounds.Right <= containerBounds.Right + tolerance &&
                    elementBounds.Top >= containerBounds.Top - tolerance &&
                    elementBounds.Bottom <= containerBounds.Bottom + tolerance,
                label + " stays inside its container (element " +
                    elementBounds.Left.ToString("0.0", CultureInfo.InvariantCulture) + "," +
                    elementBounds.Top.ToString("0.0", CultureInfo.InvariantCulture) + "-" +
                    elementBounds.Right.ToString("0.0", CultureInfo.InvariantCulture) + "," +
                    elementBounds.Bottom.ToString("0.0", CultureInfo.InvariantCulture) + "; container " +
                    containerBounds.Left.ToString("0.0", CultureInfo.InvariantCulture) + "," +
                    containerBounds.Top.ToString("0.0", CultureInfo.InvariantCulture) + "-" +
                    containerBounds.Right.ToString("0.0", CultureInfo.InvariantCulture) + "," +
                    containerBounds.Bottom.ToString("0.0", CultureInfo.InvariantCulture) + ")"
            );
        }

        private static List<object> GetStepList(object window)
        {
            FieldInfo field = window.GetType().GetField("_progressSteps", BindingFlags.Instance | BindingFlags.NonPublic);
            if (field != null)
            {
                System.Collections.IEnumerable list = field.GetValue(window) as System.Collections.IEnumerable;
                List<object> result = new List<object>();
                if (list != null)
                {
                    foreach (object item in list) result.Add(item);
                }
                return result;
            }
            field = window.GetType().GetField("_steps", BindingFlags.Instance | BindingFlags.NonPublic);
            if (field != null)
            {
                System.Collections.IEnumerable list = field.GetValue(window) as System.Collections.IEnumerable;
                List<object> result = new List<object>();
                if (list != null)
                {
                    foreach (object item in list) result.Add(item);
                }
                return result;
            }
            return new List<object>();
        }

        private static FieldInfo StateField(object window)
        {
            return window.GetType().GetField("_state", BindingFlags.Instance | BindingFlags.NonPublic);
        }

        private static void ShowWindow(Window window, int width, int height)
        {
            window.WindowStartupLocation = WindowStartupLocation.Manual;
            window.Left = -12000;
            window.Top = -12000;
            window.MinWidth = 0;
            window.MaxWidth = 10000;
            window.MinHeight = 0;
            window.MaxHeight = 10000;
            window.Width = width;
            window.Height = height;
            window.ShowInTaskbar = false;
            window.ShowActivated = false;
            window.Show();
            Pump(80);
            object timer = GetField(window, "_elapsedTimer");
            DispatcherTimer dispatcherTimer = timer as DispatcherTimer;
            if (dispatcherTimer != null) dispatcherTimer.Stop();
            window.UpdateLayout();
        }

        private static void CloseWindow(Window window)
        {
            if (window == null) return;
            try
            {
                FieldInfo stateField = StateField(window);
                if (stateField != null)
                {
                    string state = Convert.ToString(stateField.GetValue(window), CultureInfo.InvariantCulture);
                    if (state == "Installing" || state == "Uninstalling")
                    {
                        stateField.SetValue(window, Enum.Parse(stateField.FieldType, "Failed"));
                    }
                }
                window.Close();
            }
            catch { }
            Pump(30);
        }

        private static object GetField(object target, string name)
        {
            FieldInfo field = target.GetType().GetField(name, BindingFlags.Instance | BindingFlags.NonPublic);
            return field != null ? field.GetValue(target) : null;
        }

        private static void SetField(object target, string name, object value)
        {
            FieldInfo field = target.GetType().GetField(name, BindingFlags.Instance | BindingFlags.NonPublic);
            if (field == null) throw new InvalidOperationException("Missing field: " + name);
            field.SetValue(target, value);
        }

        private static void SetProperty(object target, string name, object value)
        {
            PropertyInfo property = target.GetType().GetProperty(name, BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
            if (property == null) throw new InvalidOperationException("Missing property: " + name);
            MethodInfo setter = property.GetSetMethod(true);
            if (setter == null) throw new InvalidOperationException("Missing property setter: " + name);
            setter.Invoke(target, new object[] { value });
        }

        private static void Invoke(object target, string methodName)
        {
            MethodInfo method = target.GetType().GetMethod(methodName, BindingFlags.Instance | BindingFlags.NonPublic);
            if (method == null) throw new InvalidOperationException("Missing method: " + methodName);
            method.Invoke(target, null);
        }

        private static FrameworkElement FindById(DependencyObject root, string automationId)
        {
            if (root == null) return null;
            int count = VisualTreeHelper.GetChildrenCount(root);
            for (int index = 0; index < count; index++)
            {
                DependencyObject child = VisualTreeHelper.GetChild(root, index);
                FrameworkElement element = child as FrameworkElement;
                if (
                    element != null &&
                    string.Equals(AutomationProperties.GetAutomationId(element), automationId, StringComparison.Ordinal)
                )
                {
                    return element;
                }
                FrameworkElement nested = FindById(child, automationId);
                if (nested != null) return nested;
            }
            return null;
        }

        private static void Pump(int milliseconds)
        {
            DispatcherFrame frame = new DispatcherFrame();
            DispatcherTimer timer = new DispatcherTimer(DispatcherPriority.Background);
            timer.Interval = TimeSpan.FromMilliseconds(milliseconds);
            timer.Tick += delegate
            {
                timer.Stop();
                frame.Continue = false;
            };
            timer.Start();
            Dispatcher.PushFrame(frame);
        }

        private static void Capture(Window window, string outputDirectory, string fileName)
        {
            window.UpdateLayout();
            double width = window.ActualWidth > 0 ? window.ActualWidth : 940;
            double height = window.ActualHeight > 0 ? window.ActualHeight : 650;
            int pixelWidth = (int)Math.Round(width);
            int pixelHeight = (int)Math.Round(height);
            RenderTargetBitmap windowBitmap = new RenderTargetBitmap(
                pixelWidth,
                pixelHeight,
                96,
                96,
                PixelFormats.Pbgra32
            );
            windowBitmap.Render(window);

            DrawingVisual composition = new DrawingVisual();
            using (DrawingContext context = composition.RenderOpen())
            {
                LinearGradientBrush backdrop = new LinearGradientBrush(
                    Color.FromRgb(218, 230, 246),
                    Color.FromRgb(238, 244, 252),
                    new Point(0, 0),
                    new Point(1, 1)
                );
                context.DrawRectangle(backdrop, null, new Rect(0, 0, pixelWidth, pixelHeight));
                context.DrawImage(windowBitmap, new Rect(0, 0, pixelWidth, pixelHeight));
            }
            RenderTargetBitmap composed = new RenderTargetBitmap(
                pixelWidth,
                pixelHeight,
                96,
                96,
                PixelFormats.Pbgra32
            );
            composed.Render(composition);
            PngBitmapEncoder encoder = new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(composed));
            string path = Path.Combine(outputDirectory, fileName);
            using (FileStream stream = new FileStream(path, FileMode.Create, FileAccess.Write))
            {
                encoder.Save(stream);
            }
            Console.WriteLine("Saved " + fileName + " (" + pixelWidth + "x" + pixelHeight + ")");
        }

        private static void Check(bool condition, string label)
        {
            if (!condition) Fail(label);
        }

        private static void Pass(string label)
        {
            ReportLines.Add("PASS: " + label);
        }

        private static void Fail(string message)
        {
            Failures.Add(message);
            ReportLines.Add("FAIL: " + message);
        }
    }
}
