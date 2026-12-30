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
                ScheduleSelfCleanup(arguments.TempDirectory);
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
            string tempDirectory = Path.Combine(
                Path.GetTempPath(),
                "FlowTaskUninstall-" + Guid.NewGuid().ToString("N")
            );
            string source = null;
            string relocatedPath = null;
            try
            {
                Directory.CreateDirectory(tempDirectory);
                source = Process.GetCurrentProcess().MainModule.FileName;
                string target = Path.Combine(tempDirectory, "FlowTaskUninstall.exe");
                File.Copy(source, target, true);
                // In silent mode this process must wait for the temp child to
                // learn its real exit code, which keeps the running executable
                // locked.  On the same volume, move the running image out of
                // the install directory before the child removes that
                // directory.  On failure the image is moved back so the
                // installed entry point stays usable for a retry.
                if (arguments.Silent)
                {
                    string sourceRoot = Path.GetPathRoot(Path.GetFullPath(source));
                    string tempRoot = Path.GetPathRoot(Path.GetFullPath(tempDirectory));
                    if (string.Equals(sourceRoot, tempRoot, StringComparison.OrdinalIgnoreCase))
                    {
                        try
                        {
                            string hostPath = Path.Combine(tempDirectory, "FlowTaskUninstall.host.exe");
                            File.Move(source, hostPath);
                            relocatedPath = hostPath;
                        }
                        catch
                        {
                            relocatedPath = null;
                        }
                    }
                }
                ProcessStartInfo startInfo = new ProcessStartInfo();
                startInfo.FileName = target;
                startInfo.Arguments = arguments.BuildRelaunchArguments(tempDirectory);
                startInfo.WorkingDirectory = tempDirectory;
                startInfo.UseShellExecute = false;
                startInfo.CreateNoWindow = arguments.Silent;
                using (Process child = Process.Start(startInfo))
                {
                    if (child == null)
                    {
                        RestoreRelocatedExecutable(relocatedPath, source);
                        return 1;
                    }
                    if (!arguments.Silent)
                    {
                        return 0;
                    }
                    child.WaitForExit();
                    int exitCode = child.ExitCode;
                    if (relocatedPath != null && exitCode != 0)
                    {
                        RestoreRelocatedExecutable(relocatedPath, source);
                        relocatedPath = null;
                    }
                    ScheduleSelfCleanup(tempDirectory);
                    return exitCode;
                }
            }
            catch (Exception error)
            {
                RestoreRelocatedExecutable(relocatedPath, source);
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

        private static void ScheduleSelfCleanup(string tempDirectory)
        {
            if (string.IsNullOrEmpty(tempDirectory)) return;
            try
            {
                string root = Path.GetFullPath(Path.GetTempPath()).TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
                string full = Path.GetFullPath(tempDirectory).TrimEnd('\\', '/');
                if (!full.StartsWith(root, StringComparison.OrdinalIgnoreCase)) return;
                string leaf = Path.GetFileName(full);
                if (!leaf.StartsWith("FlowTaskUninstall-", StringComparison.OrdinalIgnoreCase)) return;
                if (full.IndexOf('"') >= 0) return;
                string executable = Path.Combine(full, "FlowTaskUninstall.exe");
                ProcessStartInfo startInfo = new ProcessStartInfo();
                startInfo.FileName = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.System),
                    "cmd.exe"
                );
                startInfo.Arguments =
                    "/c ping -n 2 127.0.0.1 >nul & del /f /q \"" +
                    executable +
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
