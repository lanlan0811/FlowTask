using System;
using System.Diagnostics;
using System.IO;
using System.Text;

namespace FlowTaskInstaller
{
    /// <summary>
    /// Append-only local installer log. It never writes environment variables,
    /// command-line secrets, or application data; only installer phases and exit codes.
    /// </summary>
    internal sealed class InstallerLog : IDisposable
    {
        private readonly object _gate = new object();
        private StreamWriter _writer;
        private bool _disposed;

        public string FilePath { get; private set; }

        private InstallerLog(string filePath, StreamWriter writer)
        {
            FilePath = filePath;
            _writer = writer;
        }

        public static InstallerLog Create()
        {
            return Create("install");
        }

        public static InstallerLog Create(string prefix)
        {
            try
            {
                string baseDir = Environment.GetEnvironmentVariable("LOCALAPPDATA");
                if (string.IsNullOrEmpty(baseDir))
                {
                    baseDir = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                }
                if (string.IsNullOrEmpty(baseDir))
                {
                    baseDir = Path.GetTempPath();
                }
                string dir = Path.Combine(baseDir, "FlowTaskInstaller", "logs");
                Directory.CreateDirectory(dir);
                if (string.IsNullOrWhiteSpace(prefix)) prefix = "install";
                string fileName = string.Format(
                    System.Globalization.CultureInfo.InvariantCulture,
                    prefix + "-{0:yyyyMMdd-HHmmss}-{1}.log",
                    DateTime.Now,
                    Process.GetCurrentProcess().Id
                );
                string filePath = Path.Combine(dir, fileName);
                FileStream stream = new FileStream(filePath, FileMode.CreateNew, FileAccess.Write, FileShare.Read);
                StreamWriter writer = new StreamWriter(stream, new UTF8Encoding(false));
                writer.AutoFlush = true;
                InstallerLog log = new InstallerLog(filePath, writer);
                log.Info("FlowTask installer shell started");
                return log;
            }
            catch
            {
                return new InstallerLog(null, null);
            }
        }

        public void Info(string message)
        {
            Write("INFO", message);
        }

        public void Warn(string message)
        {
            Write("WARN", message);
        }

        public void Error(string message)
        {
            Write("ERROR", message);
        }

        private void Write(string level, string message)
        {
            lock (_gate)
            {
                if (_disposed || _writer == null) return;
                try
                {
                    _writer.WriteLine(
                        "{0:yyyy-MM-dd HH:mm:ss.fff} [{1}] {2}",
                        DateTime.Now,
                        level,
                        message ?? string.Empty
                    );
                }
                catch
                {
                    // Logging must never interrupt installation or failure reporting.
                }
            }
        }

        public void Dispose()
        {
            lock (_gate)
            {
                if (_disposed) return;
                _disposed = true;
                if (_writer != null)
                {
                    try { _writer.Dispose(); }
                    catch { }
                    _writer = null;
                }
            }
        }
    }
}
