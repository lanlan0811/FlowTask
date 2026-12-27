using System;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace FlowTaskInstaller
{
    internal static class RenderScreens
    {
        private static readonly int Width = 940;
        private static readonly int Height = 650;

        [STAThread]
        private static int Main(string[] args)
        {
            if (args.Length < 2)
            {
                Console.Error.WriteLine("usage: RenderScreens.exe <output-directory> <ok|fail>");
                return 2;
            }
            string outputDirectory = Path.GetFullPath(args[0]);
            string mode = args[1];
            Directory.CreateDirectory(outputDirectory);
            string logRoot = Path.Combine(outputDirectory, ".logs");
            Directory.CreateDirectory(logRoot);
            Environment.SetEnvironmentVariable("LOCALAPPDATA", logRoot);
            Environment.SetEnvironmentVariable("FLOWTASK_RENDER_INNER_EXIT", mode == "fail" ? "23" : "0");
            Environment.SetEnvironmentVariable("FLOWTASK_RENDER_INNER_SLEEP_MS", "1800");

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
                Console.Error.WriteLine(
                    "UI exception: " +
                    eventArgs.Exception.GetType().FullName +
                    ": " +
                    eventArgs.Exception.Message +
                    Environment.NewLine +
                    eventArgs.Exception.StackTrace
                );
                eventArgs.Handled = true;
            };
            InstallerLog log = InstallerLog.Create();
            MainWindow window = null;
            try
            {
                InstallerArguments arguments = InstallerArguments.Parse(
                    "\"C:\\FlowTaskSetup.exe\"",
                    new string[0]
                );
                window = new MainWindow(arguments, log);
                window.WindowStartupLocation = WindowStartupLocation.Manual;
                window.Left = -12000;
                window.Top = -12000;
                window.ShowInTaskbar = false;
                window.ShowActivated = false;
                window.Show();
                Pump(500);
                if (mode == "ok")
                {
                    Capture(window, outputDirectory, "installer-preparing.png");
                }

                MethodInfo start = typeof(MainWindow).GetMethod(
                    "StartInstall",
                    BindingFlags.Instance | BindingFlags.NonPublic
                );
                FieldInfo stateField = typeof(MainWindow).GetField(
                    "_state",
                    BindingFlags.Instance | BindingFlags.NonPublic
                );
                start.Invoke(window, null);
                Pump(450);
                if (mode == "ok")
                {
                    Capture(window, outputDirectory, "installer-installing.png");
                }

                string state = string.Empty;
                for (int attempt = 0; attempt < 200; attempt++)
                {
                    Pump(100);
                    object value = stateField.GetValue(window);
                    state = value != null ? value.ToString() : string.Empty;
                    if (state == "Complete" || state == "Failed") break;
                }
                Pump(500);
                if (state == "Complete")
                {
                    Capture(window, outputDirectory, "installer-complete.png");
                }
                else if (state == "Failed")
                {
                    Capture(window, outputDirectory, "installer-failed.png");
                }
                else
                {
                    Console.Error.WriteLine("render state did not settle: " + state);
                    return 1;
                }
                Console.WriteLine(
                    "Rendered " + mode + " screenshots (" + state + ") into " + outputDirectory
                );
                return 0;
            }
            finally
            {
                if (window != null)
                {
                    try { window.Close(); }
                    catch { }
                }
                log.Dispose();
                application.Shutdown();
            }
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
            double width = window.ActualWidth > 0 ? window.ActualWidth : Width;
            double height = window.ActualHeight > 0 ? window.ActualHeight : Height;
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
    }
}
