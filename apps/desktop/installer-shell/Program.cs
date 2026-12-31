using System;
using System.IO;
using System.Windows;
using System.Windows.Threading;

namespace FlowTaskInstaller
{
    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            // Never keep the installation directory as this process's CWD.
            // Windows refuses to rename a directory used as a process CWD,
            // even when the inner NSIS engine runs from a temporary directory.
            Environment.CurrentDirectory = Path.GetTempPath();
            InstallerLog log = InstallerLog.Create();
            InstallerArguments arguments;
            try
            {
                arguments = InstallerArguments.Parse(Environment.CommandLine, args);
            }
            catch (Exception error)
            {
                log.Error("Argument parsing failed: " + error);
                return 1;
            }

            try
            {
                if (arguments.Silent)
                {
                    InstallerEngine engine = new InstallerEngine(log);
                    InstallerOutcome outcome = engine.Run(
                        arguments.CreateRequest(arguments.InitialMode),
                        null
                    );
                    return outcome.ExitCode;
                }

                Application application = new Application();
                application.ShutdownMode = ShutdownMode.OnMainWindowClose;
                MainWindow window = new MainWindow(arguments, log);
                application.DispatcherUnhandledException += delegate(
                    object sender,
                    DispatcherUnhandledExceptionEventArgs eventArgs
                )
                {
                    log.Error("Unhandled UI exception: " + eventArgs.Exception);
                    eventArgs.Handled = true;
                    MessageBox.Show(
                        "安装程序遇到意外错误。请关闭后重试；如果问题持续出现，请查看日志文件。",
                        "简程 FlowTask 安装程序",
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
                log.Error("Fatal installer failure: " + error);
                if (!arguments.Silent)
                {
                    MessageBox.Show(
                        "无法启动安装程序：" + error.Message,
                        "简程 FlowTask 安装程序",
                        MessageBoxButton.OK,
                        MessageBoxImage.Error
                    );
                }
                return 1;
            }
            finally
            {
                log.Dispose();
            }
        }
    }
}
