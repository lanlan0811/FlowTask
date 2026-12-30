using System;
using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Threading;

namespace FlowTaskInstaller
{
    internal static class UninstallProgram
    {
        [STAThread]
        private static int Main(string[] args)
        {
            UninstallArguments arguments;
            try
            {
                arguments = UninstallArguments.Parse(Environment.CommandLine, args);
            }
            catch (Exception error)
            {
                if (Array.IndexOf(args, "/S") < 0)
                {
                    MessageBox.Show(
                        "无法解析卸载参数：" + error.Message,
                        "简程 FlowTask 卸载程序",
                        MessageBoxButton.OK,
                        MessageBoxImage.Error
                    );
                }
                return 1;
            }

            if (!arguments.FromTemp)
            {
                return RelaunchFromTemp(arguments);
            }

            InstallerLog log = InstallerLog.Create("uninstall");
            try
            {
                if (arguments.Silent)
                {
                    UninstallEngine engine = new UninstallEngine(log);
                    UninstallOutcome outcome = engine.Run(arguments, null);
                    return outcome.ExitCode;
                }
                if (!string.IsNullOrEmpty(arguments.ValidationError))
                {
                    MessageBox.Show(
                        arguments.ValidationError,
                        "简程 FlowTask 卸载程序",
                        MessageBoxButton.OK,
                        MessageBoxImage.Error
                    );
                    return 5;
                }
                Application application = new Application();
                application.ShutdownMode = ShutdownMode.OnMainWindowClose;
                UninstallWindow window = new UninstallWindow(arguments, log);
                application.DispatcherUnhandledException += delegate(
                    object sender,
                    DispatcherUnhandledExceptionEventArgs eventArgs
                )
                {
                    log.Error("Unhandled uninstall UI exception: " + eventArgs.Exception);
                    eventArgs.Handled = true;
                    MessageBox.Show(
                        "卸载程序遇到意外错误。请关闭后重试；如果问题持续出现，请查看日志文件。",
                        "简程 FlowTask 卸载程序",
                        MessageBoxButton.OK,
                        MessageBoxImage.Error
                    );
                    application.Shutdown(1);
                };
                application.Run(window);
                return window.FinalExitCode;
            }
            catch (Exception error)
            {
                log.Error("Fatal uninstall failure: " + error);
                if (!arguments.Silent)
                {
                    MessageBox.Show(
                        "无法启动卸载程序：" + error.Message,
                        "简程 FlowTask 卸载程序",
                        MessageBoxButton.OK,
                        MessageBoxImage.Error
                    );
                }
                return 1;
            }
            finally
            {
                log.Dispose();
                ScheduleSelfCleanup(arguments.TempDirectory, arguments.InstallLocation);
            }
        }

        private static int RelaunchFromTemp(UninstallArguments arguments)
        {
            if (!string.IsNullOrEmpty(arguments.ValidationError))
            {
                if (!arguments.Silent)
                {
                    MessageBox.Show(
                        arguments.ValidationError,
                        "简程 FlowTask 卸载程序",
                        MessageBoxButton.OK,
                        MessageBoxImage.Error
                    );
                }
                return 5;
            }
            string source = null;
            string workDirectory = null;
            string childTarget = null;
            string relocatedPath = null;
            string relocatedDirectory = null;
            bool workDirectoryIsSibling = false;
            try
            {
                source = Process.GetCurrentProcess().MainModule.FileName;
                workDirectory = TryCreateTempWorkDirectory();
                if (workDirectory == null)
                {
                    workDirectory = TryCreatePrivateSiblingDirectory(arguments.InstallLocation);
                    workDirectoryIsSibling = workDirectory != null;
                }
                if (workDirectory == null)
                {
                    return 14;
                }
                childTarget = Path.Combine(workDirectory, "FlowTaskUninstall.exe");
                File.Copy(source, childTarget, true);

                // A silent launcher has to wait for the child to learn its real
                // exit code, which keeps the launcher's running image locked.
                // Move that image out of the install directory before the child
                // removes it.  Candidates are a same-volume TEMP directory and
                // a private sibling of the install directory.  Both are tried
                // before any program file is changed; failing both returns 14.
                if (arguments.Silent)
                {
                    if (SameVolume(source, workDirectory))
                    {
                        string candidate = Path.Combine(workDirectory, "FlowTaskUninstall.host.exe");
                        if (TryMoveRunningImage(source, candidate))
                        {
                            relocatedPath = candidate;
                            relocatedDirectory = workDirectory;
                        }
                    }
                    if (relocatedPath == null)
                    {
                        string siblingDirectory = workDirectoryIsSibling
                            ? workDirectory
                            : TryCreatePrivateSiblingDirectory(arguments.InstallLocation);
                        if (siblingDirectory != null)
                        {
                            string candidate = Path.Combine(siblingDirectory, "FlowTaskUninstall.host.exe");
                            if (TryMoveRunningImage(source, candidate))
                            {
                                relocatedPath = candidate;
                                relocatedDirectory = siblingDirectory;
                            }
                            else if (!workDirectoryIsSibling)
                            {
                                DeleteDirectoryBestEffort(siblingDirectory);
                            }
                        }
                    }
                    if (relocatedPath == null)
                    {
                        DeleteDirectoryBestEffort(workDirectory);
                        return 14;
                    }
                }

                ProcessStartInfo startInfo = new ProcessStartInfo();
                startInfo.FileName = childTarget;
                startInfo.Arguments = arguments.BuildRelaunchArguments(workDirectory);
                startInfo.WorkingDirectory = workDirectory;
                startInfo.UseShellExecute = false;
                startInfo.CreateNoWindow = arguments.Silent;
                using (Process child = Process.Start(startInfo))
                {
                    if (child == null)
                    {
                        RestoreRelocatedExecutable(relocatedPath, source);
                        DeleteDirectoryBestEffort(workDirectory);
                        return 1;
                    }
                    if (!arguments.Silent)
                    {
                        return 0;
                    }
                    child.WaitForExit();
                    int exitCode = child.ExitCode;
                    if (exitCode != 0)
                    {
                        RestoreRelocatedExecutable(relocatedPath, source);
                        relocatedPath = null;
                    }
                    ScheduleSelfCleanup(workDirectory, arguments.InstallLocation);
                    if (
                        relocatedDirectory != null &&
                        !string.Equals(
                            Path.GetFullPath(relocatedDirectory).TrimEnd('\\', '/'),
                            Path.GetFullPath(workDirectory).TrimEnd('\\', '/'),
                            StringComparison.OrdinalIgnoreCase
                        )
                    )
                    {
                        ScheduleSelfCleanup(relocatedDirectory, arguments.InstallLocation);
                    }
                    return exitCode;
                }
            }
            catch (Exception error)
            {
                RestoreRelocatedExecutable(relocatedPath, source);
                DeleteDirectoryBestEffort(workDirectory);
                if (!arguments.Silent)
                {
                    MessageBox.Show(
                        "无法从临时目录启动卸载程序：" + error.Message,
                        "简程 FlowTask 卸载程序",
                        MessageBoxButton.OK,
                        MessageBoxImage.Error
                    );
                }
                return 1;
            }
        }

        private static string TryCreateTempWorkDirectory()
        {
            try
            {
                string directory = Path.Combine(
                    Path.GetTempPath(),
                    "FlowTaskUninstall-" + Guid.NewGuid().ToString("N")
                );
                Directory.CreateDirectory(directory);
                return directory;
            }
            catch
            {
                return null;
            }
        }

        private static string TryCreatePrivateSiblingDirectory(string installLocation)
        {
            if (!InstallerArguments.IsSafeInstallLocation(installLocation)) return null;
            try
            {
                string full = Path.GetFullPath(installLocation).TrimEnd('\\', '/');
                string parent = Path.GetDirectoryName(full);
                if (string.IsNullOrEmpty(parent) || !Directory.Exists(parent)) return null;
                string directory = Path.Combine(
                    parent,
                    "FlowTaskUninstall-" + Guid.NewGuid().ToString("N")
                );
                Directory.CreateDirectory(directory);
                return directory;
            }
            catch
            {
                return null;
            }
        }

        private static bool SameVolume(string left, string right)
        {
            try
            {
                string leftRoot = Path.GetPathRoot(Path.GetFullPath(left));
                string rightRoot = Path.GetPathRoot(Path.GetFullPath(right));
                return !string.IsNullOrEmpty(leftRoot) &&
                    string.Equals(leftRoot, rightRoot, StringComparison.OrdinalIgnoreCase);
            }
            catch
            {
                return false;
            }
        }

        private static bool TryMoveRunningImage(string source, string destination)
        {
            try
            {
                if (!File.Exists(source)) return false;
                File.Move(source, destination);
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static void DeleteDirectoryBestEffort(string directory)
        {
            if (string.IsNullOrEmpty(directory)) return;
            try
            {
                if (Directory.Exists(directory))
                {
                    Directory.Delete(directory, true);
                }
            }
            catch
            {
            }
        }

        private static void RestoreRelocatedExecutable(string relocatedPath, string source)
        {
            if (string.IsNullOrEmpty(relocatedPath) || string.IsNullOrEmpty(source)) return;
            try
            {
                string destinationDirectory = Path.GetDirectoryName(source);
                if (!Directory.Exists(destinationDirectory))
                {
                    Directory.CreateDirectory(destinationDirectory);
                }
                if (File.Exists(relocatedPath) && !File.Exists(source))
                {
                    File.Move(relocatedPath, source);
                }
            }
            catch
            {
                // Temporary cleanup removes the relocated image if the install
                // directory is no longer available.
            }
        }

        private static void ScheduleSelfCleanup(string tempDirectory, string installLocation)
        {
            if (string.IsNullOrEmpty(tempDirectory)) return;
            try
            {
                string full = Path.GetFullPath(tempDirectory).TrimEnd('\\', '/');
                string leaf = Path.GetFileName(full);
                if (!leaf.StartsWith("FlowTaskUninstall-", StringComparison.OrdinalIgnoreCase)) return;
                if (full.IndexOf('"') >= 0) return;
                string parent = Path.GetDirectoryName(full);
                if (string.IsNullOrEmpty(parent)) return;
                string tempParent = Path.GetFullPath(Path.GetTempPath()).TrimEnd('\\', '/');
                string installParent = null;
                if (InstallerArguments.IsSafeInstallLocation(installLocation))
                {
                    installParent = Path.GetDirectoryName(Path.GetFullPath(installLocation).TrimEnd('\\', '/'));
                }
                bool allowed =
                    string.Equals(parent, tempParent, StringComparison.OrdinalIgnoreCase) ||
                    (
                        !string.IsNullOrEmpty(installParent) &&
                        string.Equals(parent, installParent, StringComparison.OrdinalIgnoreCase)
                    );
                if (!allowed) return;
                ProcessStartInfo startInfo = new ProcessStartInfo();
                startInfo.FileName = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.System),
                    "cmd.exe"
                );
                startInfo.Arguments =
                    "/c ping -n 2 127.0.0.1 >nul & del /f /q \"" +
                    Path.Combine(full, "FlowTaskUninstall.exe") +
                    "\" \"" +
                    Path.Combine(full, "FlowTaskUninstall.host.exe") +
                    "\" >nul 2>&1 & rmdir /s /q \"" +
                    full +
                    "\" >nul 2>&1";
                startInfo.WorkingDirectory = Path.GetTempPath();
                startInfo.UseShellExecute = false;
                startInfo.CreateNoWindow = true;
                Process.Start(startInfo);
            }
            catch
            {
                // Best-effort cleanup: a failed cleanup must never change the
                // uninstall exit code or leave a visible console window.
            }
        }
    }
}
