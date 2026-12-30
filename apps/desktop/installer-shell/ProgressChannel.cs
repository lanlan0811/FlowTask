using System;
using System.Globalization;
using System.IO;
using System.Text;

namespace FlowTaskInstaller
{
    internal sealed class ProgressEvent
    {
        public string Session { get; set; }
        public string PhaseId { get; set; }
        public string ActionId { get; set; }
        public long? Done { get; set; }
        public long? Total { get; set; }
        public DateTime Timestamp { get; set; }
    }

    /// <summary>
    /// Session-isolated local progress reader.  The outer shell generates the
    /// session id and passes only that id to the inner engine.  A missing,
    /// truncated or malformed file degrades to process-liveness feedback and
    /// never changes the operation's exit code.
    /// </summary>
    internal sealed class ProgressChannel : IDisposable
    {
        private const string Header = "FT1";
        private readonly object _gate = new object();
        private long _offset;
        private string _pending = string.Empty;
        private FileStream _stream;
        private bool _disposed;

        public string Session { get; private set; }
        public string Directory { get; private set; }
        public string FilePath { get; private set; }
        public bool Started { get; private set; }
        public bool Degraded { get; private set; }
        public bool SawMalformed { get; private set; }
        public DateTime LastEventAt { get; private set; }

        public ProgressChannel(string session, string directory)
        {
            if (!IsValidSession(session))
            {
                throw new ArgumentException("Progress session must be 32 hexadecimal characters.", "session");
            }
            if (string.IsNullOrWhiteSpace(directory))
            {
                throw new ArgumentException("Progress directory is required.", "directory");
            }
            Session = session;
            Directory = Path.GetFullPath(directory);
            FilePath = Path.Combine(Directory, session + ".events");
            LastEventAt = DateTime.UtcNow;
        }

        public static bool IsValidSession(string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length != 32) return false;
            for (int index = 0; index < value.Length; index++)
            {
                char current = value[index];
                bool hex =
                    (current >= '0' && current <= '9') ||
                    (current >= 'a' && current <= 'f') ||
                    (current >= 'A' && current <= 'F');
                if (!hex) return false;
            }
            return true;
        }

        public static string GetDefaultDirectory()
        {
            string root = Environment.GetEnvironmentVariable("LOCALAPPDATA");
            if (string.IsNullOrEmpty(root))
            {
                root = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            }
            if (string.IsNullOrEmpty(root)) root = Path.GetTempPath();
            return Path.Combine(root, "FlowTaskInstaller", "progress");
        }

        public bool Start()
        {
            lock (_gate)
            {
                if (_disposed) return false;
                try
                {
                    System.IO.Directory.CreateDirectory(Directory);
                    // Create (truncate) the session file with write access first;
                    // the reader itself must stay read-only so the NSIS engine
                    // can keep appending events with FILE_SHARE_READ.
                    using (
                        new FileStream(
                            FilePath,
                            FileMode.Create,
                            FileAccess.Write,
                            FileShare.ReadWrite | FileShare.Delete
                        )
                    )
                    {
                    }
                    _stream = new FileStream(
                        FilePath,
                        FileMode.Open,
                        FileAccess.Read,
                        FileShare.ReadWrite | FileShare.Delete
                    );
                    _stream.Seek(0, SeekOrigin.Begin);
                    _offset = 0;
                    _pending = string.Empty;
                    Started = true;
                    Degraded = false;
                    LastEventAt = DateTime.UtcNow;
                    return true;
                }
                catch
                {
                    Started = false;
                    Degraded = true;
                    return false;
                }
            }
        }

        public int Poll(Action<ProgressEvent> onEvent)
        {
            lock (_gate)
            {
                if (_disposed) return 0;
                int emitted = 0;
                try
                {
                    if (_stream == null)
                    {
                        if (!Started) return 0;
                        _stream = new FileStream(
                            FilePath,
                            FileMode.Open,
                            FileAccess.Read,
                            FileShare.ReadWrite | FileShare.Delete
                        );
                        _stream.Seek(_offset, SeekOrigin.Begin);
                    }
                    if (!_stream.CanRead) return 0;
                    byte[] buffer = new byte[8192];
                    int read;
                    while ((read = _stream.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        _offset += read;
                        _pending += Encoding.UTF8.GetString(buffer, 0, read);
                    }
                    while (true)
                    {
                        int newline = _pending.IndexOf('\n');
                        if (newline < 0) break;
                        string line = _pending.Substring(0, newline).TrimEnd('\r');
                        _pending = _pending.Substring(newline + 1);
                        ProgressEvent parsed;
                        if (TryParseLine(line, out parsed))
                        {
                            LastEventAt = DateTime.UtcNow;
                            emitted++;
                            if (onEvent != null) onEvent(parsed);
                        }
                        else if (line.Length > 0)
                        {
                            SawMalformed = true;
                        }
                    }
                }
                catch (FileNotFoundException)
                {
                    Degraded = true;
                }
                catch (DirectoryNotFoundException)
                {
                    Degraded = true;
                }
                catch
                {
                    Degraded = true;
                }
                return emitted;
            }
        }

        private bool TryParseLine(string line, out ProgressEvent parsed)
        {
            parsed = null;
            if (string.IsNullOrEmpty(line)) return false;
            string[] parts = line.Split('|');
            if (parts.Length != 7) return false;
            if (!string.Equals(parts[0], Header, StringComparison.Ordinal)) return false;
            if (!string.Equals(parts[1], Session, StringComparison.OrdinalIgnoreCase)) return false;
            if (!IsSafeToken(parts[2]) || !IsSafeToken(parts[3])) return false;
            long? done;
            long? total;
            if (!TryParseCount(parts[4], out done) || !TryParseCount(parts[5], out total))
            {
                return false;
            }
            if (done.HasValue && total.HasValue && total.Value > 0 && done.Value > total.Value)
            {
                return false;
            }
            if (done.HasValue && !total.HasValue) done = null;
            long timestampValue;
            DateTime timestamp = DateTime.UtcNow;
            if (
                long.TryParse(parts[6], NumberStyles.None, CultureInfo.InvariantCulture, out timestampValue) &&
                timestampValue > 0
            )
            {
                try
                {
                    timestamp = DateTimeOffset.FromUnixTimeMilliseconds(timestampValue).UtcDateTime;
                }
                catch
                {
                    timestamp = DateTime.UtcNow;
                }
            }
            parsed = new ProgressEvent();
            parsed.Session = Session;
            parsed.PhaseId = parts[2];
            parsed.ActionId = parts[3];
            parsed.Done = done;
            parsed.Total = total;
            parsed.Timestamp = timestamp;
            return true;
        }

        private static bool TryParseCount(string text, out long? value)
        {
            value = null;
            if (string.IsNullOrEmpty(text)) return true;
            long parsed;
            if (!long.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out parsed))
            {
                return false;
            }
            if (parsed < 0) return false;
            value = parsed;
            return true;
        }

        private static bool IsSafeToken(string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length > 64) return false;
            for (int index = 0; index < value.Length; index++)
            {
                char current = value[index];
                bool safe =
                    (current >= 'a' && current <= 'z') ||
                    (current >= 'A' && current <= 'Z') ||
                    (current >= '0' && current <= '9') ||
                    current == '_' ||
                    current == '-';
                if (!safe) return false;
            }
            return true;
        }

        public void Dispose()
        {
            lock (_gate)
            {
                if (_disposed) return;
                _disposed = true;
                if (_stream != null)
                {
                    try { _stream.Dispose(); }
                    catch { }
                    _stream = null;
                }
                if (Started)
                {
                    try { File.Delete(FilePath); }
                    catch { }
                }
            }
        }
    }
}
