using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;

namespace FlowTaskInstaller
{
    internal sealed class UninstallProgress
    {
        public string PhaseId { get; private set; }
        public string ActionId { get; private set; }
        public string Message { get; private set; }
        public long? Done { get; private set; }
        public long? Total { get; private set; }
        public DateTime Timestamp { get; private set; }

        public UninstallProgress(string phaseId, string actionId, string message, long? done, long? total, DateTime timestamp)
        {
            PhaseId = phaseId;
            ActionId = actionId;
            Message = message;
            Done = done;
            Total = total;
            Timestamp = timestamp;
        }
    }

    internal sealed class UninstallOutcome
    {
        public bool Success { get; set; }
        public bool Cancelled { get; set; }
        public bool CleanupVerified { get; set; }
        public int ExitCode { get; set; }
        public string ErrorMessage { get; set; }
        public string LogPath { get; set; }
        public string InstallLocation { get; set; }
        public string Version { get; set; }
        public InstallMode Mode { get; set; }
    }

    internal sealed class UninstallEngine
    {
        private const int ValidationExitCode = 5;
        private const int LaunchFailureExitCode = 3;
        private const int UnexpectedExitCode = 1;
        private const int CleanupVerificationExitCode = 6;
        private const int MaxCleanupAttempts = 20;

        private readonly InstallerLog _log;
        private readonly object _processGate = new object();
        private string _cachedEnginePath;
        private Process _innerProcess;
        private bool _cancelRequested;
        private bool _changeStarted;
        private bool _cancelled;

        public UninstallEngine(InstallerLog log)
        {
            _log = log;
        }

        public UninstallOutcome Run(UninstallArguments arguments, Action<UninstallProgress> progress)
        {
            UninstallOutcome outcome = new UninstallOutcome();
            ProgressChannel channel = null;
            lock (_processGate)
            {
                _innerProcess = null;
                _cancelRequested = false;
                _changeStarted = false;
                _cancelled = false;
            }
            try
            {
                if (arguments == null) throw new ArgumentNullException("arguments");
                outcome.InstallLocation = arguments.InstallLocation;
                outcome.Version = arguments.Version;
                outcome.Mode = arguments.Mode;
                if (!string.IsNullOrEmpty(arguments.ValidationError))
                {
                    outcome.Success = false;
                    outcome.ExitCode = ValidationExitCode;
                    outcome.ErrorMessage = arguments.ValidationError;
                    return Finish(outcome, progress);
                }
                Report(
                    progress,
                    "prepare",
                    "validate-install",
                    "正在准备临时卸载引擎并核对安装信息…",
                    null,
                    null
                );
                // The copy is kept for the lifetime of this temp front end so a
                // failed uninstall can be retried even if the first attempt
                // already removed the engine from the install directory.
                string enginePath = EnsureEngineCopy(arguments);
                _log.Info("Copied NSIS uninstaller engine to temporary directory.");

                string session = Guid.NewGuid().ToString("N");
                channel = new ProgressChannel(session, ProgressChannel.GetDefaultDirectory());
                bool channelStarted = channel.Start();
                string engineArguments = arguments.BuildEngineArguments(session);
                if (!channelStarted)
                {
                    _log.Warn("Uninstall progress channel unavailable; continuing with process liveness feedback.");
                    channel = null;
                }
                if (IsCancellationRequested())
                {
                    outcome.Cancelled = true;
                    outcome.ExitCode = 1223;
                    outcome.ErrorMessage = "操作已取消，尚未移除程序文件。";
                    return Finish(outcome, progress);
                }
                int exitCode = RunEngine(
                    enginePath,
                    engineArguments,
                    Path.GetDirectoryName(enginePath),
                    channel,
                    progress
                );
                if (IsCancelled())
                {
                    outcome.Cancelled = true;
                    outcome.ExitCode = 1223;
                    outcome.ErrorMessage = "操作已取消，尚未移除程序文件。";
                    return Finish(outcome, progress);
                }
                outcome.ExitCode = exitCode;
                _log.Info("Uninstall engine exited with code " + exitCode.ToString(CultureInfo.InvariantCulture) + ".");
                if (exitCode != 0)
                {
                    outcome.Success = false;
                    outcome.ErrorMessage = DescribeExitCode(exitCode);
                    return Finish(outcome, progress);
                }
                Report(
                    progress,
                    "finish",
                    "cleanup-temp",
                    "正在核对程序、快捷方式与卸载登记是否已清理…",
                    null,
                    null
                );
                string verificationError;
                if (!VerifyCleanup(arguments, out verificationError))
                {
                    outcome.Success = false;
                    outcome.CleanupVerified = false;
                    outcome.ExitCode = CleanupVerificationExitCode;
                    outcome.ErrorMessage = verificationError;
                    _log.Warn("Uninstall cleanup verification failed: " + verificationError);
                    return Finish(outcome, progress);
                }
                outcome.Success = true;
                outcome.CleanupVerified = true;
                outcome.ExitCode = 0;
                _log.Info("Uninstall completed and cleanup verified.");
                return Finish(outcome, progress);
            }
            catch (Exception error)
            {
                outcome.Success = false;
                outcome.ExitCode = UnexpectedExitCode;
                outcome.ErrorMessage = "卸载过程发生未预期错误：" + error.Message;
                _log.Error("Unexpected uninstall failure: " + error);
                return Finish(outcome, progress);
            }
            finally
            {
                if (channel != null)
                {
                    try { channel.Dispose(); }
                    catch { }
                }
            }
        }

        private string EnsureEngineCopy(UninstallArguments arguments)
        {
            if (!string.IsNullOrEmpty(_cachedEnginePath) && File.Exists(_cachedEnginePath))
            {
                return _cachedEnginePath;
            }
            string directory;
            if (!string.IsNullOrEmpty(arguments.TempDirectory))
            {
                directory = Path.Combine(arguments.TempDirectory, "engine");
                Directory.CreateDirectory(directory);
            }
            else
            {
                directory = CreateTempEngineDirectory();
            }
            string enginePath = Path.Combine(directory, "FlowTaskUninstallerEngine.exe");
            bool extracted = TryExtractEmbeddedEngine(enginePath);
            if (!extracted)
            {
                string fallback = null;
                if (!string.IsNullOrEmpty(arguments.UninstallerPath) && File.Exists(arguments.UninstallerPath))
                {
                    fallback = arguments.UninstallerPath;
                }
                else if (
                    !string.IsNullOrEmpty(arguments.LegacyUninstallerPath) &&
                    File.Exists(arguments.LegacyUninstallerPath)
                )
                {
                    fallback = arguments.LegacyUninstallerPath;
                }
                if (string.IsNullOrEmpty(fallback))
                {
                    throw new InvalidOperationException(
                        "未找到可用的 NSIS 卸载引擎（内嵌引擎与安装目录兼容回退均不可用）。"
                    );
                }
                _log.Warn("Embedded uninstaller engine unavailable or invalid; using compatibility fallback: " + fallback);
                File.Copy(fallback, enginePath, true);
            }
            else
            {
                _log.Info("Extracted and verified the embedded NSIS uninstaller engine.");
            }
            _cachedEnginePath = enginePath;
            return enginePath;
        }

        private bool TryExtractEmbeddedEngine(string destinationPath)
        {
            try
            {
                Assembly assembly = Assembly.GetExecutingAssembly();
                using (Stream engineStream = assembly.GetManifestResourceStream(BuildInfo.UninstallerEngineResourceName))
                using (Stream hashStream = assembly.GetManifestResourceStream(BuildInfo.UninstallerEngineSha256ResourceName))
                {
                    if (engineStream == null || hashStream == null)
                    {
                        return false;
                    }
                    byte[] engineBytes;
                    using (MemoryStream memory = new MemoryStream())
                    {
                        engineStream.CopyTo(memory);
                        engineBytes = memory.ToArray();
                    }
                    string expectedHash;
                    using (StreamReader reader = new StreamReader(hashStream, System.Text.Encoding.ASCII))
                    {
                        expectedHash = (reader.ReadToEnd() ?? string.Empty).Trim().ToLowerInvariant();
                    }
                    if (expectedHash.Length != 64 || engineBytes.Length == 0)
                    {
                        _log.Warn("Embedded uninstaller engine resource is incomplete.");
                        return false;
                    }
                    string actualHash;
                    using (SHA256 sha = SHA256.Create())
                    {
                        byte[] digest = sha.ComputeHash(engineBytes);
                        actualHash = BitConverter.ToString(digest).Replace("-", string.Empty).ToLowerInvariant();
                    }
                    if (!string.Equals(expectedHash, actualHash, StringComparison.Ordinal))
                    {
                        _log.Warn("Embedded uninstaller engine SHA-256 mismatch; refusing to execute it.");
                        return false;
                    }
                    File.WriteAllBytes(destinationPath, engineBytes);
                    return true;
                }
            }
            catch (Exception error)
            {
                _log.Warn("Could not extract embedded uninstaller engine: " + error.Message);
                return false;
            }
        }

        private UninstallOutcome Finish(UninstallOutcome outcome, Action<UninstallProgress> progress)
        {
            outcome.LogPath = _log.FilePath;
            return outcome;
        }

        private void Report(
            Action<UninstallProgress> progress,
            string phaseId,
            string actionId,
            string message,
            long? done,
            long? total
        )
        {
            _log.Info("Uninstall stage " + phaseId + "/" + actionId + ": " + message);
            if (progress != null)
            {
                progress(
                    new UninstallProgress(
                        phaseId,
                        actionId,
                        message,
                        done,
                        total,
                        DateTime.UtcNow
                    )
                );
            }
        }

        public void RequestCancel()
        {
            lock (_processGate)
            {
                if (_changeStarted) return;
                _cancelRequested = true;
                if (_innerProcess != null && !_innerProcess.HasExited)
                {
                    try
                    {
                        _innerProcess.Kill();
                        _cancelled = true;
                        _log.Info("Uninstall cancellation requested before file removal.");
                    }
                    catch (Exception error)
                    {
                        _log.Warn("Uninstall cancellation could not stop the engine: " + error.Message);
                    }
                }
            }
        }

        private bool IsCancellationRequested()
        {
            lock (_processGate) { return _cancelRequested; }
        }

        private bool IsCancelled()
        {
            lock (_processGate) { return _cancelled; }
        }

        private int RunEngine(
            string executablePath,
            string arguments,
            string workingDirectory,
            ProgressChannel channel,
            Action<UninstallProgress> progress
        )
        {
            ProcessStartInfo startInfo = new ProcessStartInfo();
            startInfo.FileName = executablePath;
            startInfo.Arguments = arguments;
            startInfo.WorkingDirectory = workingDirectory;
            startInfo.UseShellExecute = false;
            startInfo.CreateNoWindow = true;
            Process process = null;
            try
            {
                process = Process.Start(startInfo);
                if (process == null)
                {
                    throw new InvalidOperationException("无法启动 NSIS 卸载引擎。");
                }
                lock (_processGate)
                {
                    _innerProcess = process;
                    if (_cancelRequested && !_changeStarted)
                    {
                        try
                        {
                            process.Kill();
                            _cancelled = true;
                        }
                        catch
                        {
                        }
                    }
                }
                while (!process.HasExited)
                {
                    if (channel != null)
                    {
                        channel.Poll(delegate(ProgressEvent value) { HandleChannelEvent(value, progress); });
                    }
                    bool shouldKill = false;
                    lock (_processGate)
                    {
                        shouldKill = _cancelRequested && !_changeStarted;
                    }
                    if (shouldKill)
                    {
                        try
                        {
                            if (!process.HasExited) process.Kill();
                            lock (_processGate) { _cancelled = true; }
                        }
                        catch
                        {
                        }
                        break;
                    }
                    Thread.Sleep(100);
                }
                try { process.WaitForExit(5000); }
                catch { }
                if (channel != null)
                {
                    channel.Poll(delegate(ProgressEvent value) { HandleChannelEvent(value, progress); });
                    if (channel.Degraded)
                    {
                        _log.Warn("Uninstall progress channel degraded; continuing with process liveness feedback.");
                    }
                    if (channel.SawMalformed)
                    {
                        _log.Warn("Uninstall progress channel contained malformed events; they were ignored.");
                    }
                }
                int exitCode = 0;
                try { exitCode = process.ExitCode; }
                catch { }
                return exitCode;
            }
            finally
            {
                lock (_processGate)
                {
                    if (ReferenceEquals(_innerProcess, process)) _innerProcess = null;
                }
                if (process != null)
                {
                    try { process.Dispose(); }
                    catch { }
                }
            }
        }

        private void HandleChannelEvent(ProgressEvent progressEvent, Action<UninstallProgress> progress)
        {
            if (progressEvent == null) return;
            if (ProgressText.StartsMutation(progressEvent.PhaseId))
            {
                lock (_processGate) { _changeStarted = true; }
            }
            string message = ProgressText.ActionLabel(progressEvent.PhaseId, progressEvent.ActionId);
            _log.Info("Uninstall progress " + progressEvent.PhaseId + "/" + progressEvent.ActionId);
            if (progress != null)
            {
                progress(
                    new UninstallProgress(
                        progressEvent.PhaseId,
                        progressEvent.ActionId,
                        message,
                        progressEvent.Done,
                        progressEvent.Total,
                        progressEvent.Timestamp
                    )
                );
            }
        }

        private static string CreateTempEngineDirectory()
        {
            string directory = Path.Combine(
                Path.GetTempPath(),
                "FlowTaskUninstallEngine-" + Guid.NewGuid().ToString("N")
            );
            Directory.CreateDirectory(directory);
            return directory;
        }

        private bool VerifyCleanup(UninstallArguments arguments, out string error)
        {
            error = null;
            List<string> failures = new List<string>();
            if (Directory.Exists(arguments.InstallLocation))
            {
                string executable = Path.Combine(arguments.InstallLocation, BuildInfo.ExecutableName);
                if (File.Exists(executable)) failures.Add("程序文件仍然存在");
                if (File.Exists(arguments.FrontendPath)) failures.Add("卸载前端仍然存在");
                if (File.Exists(arguments.UninstallerPath)) failures.Add("NSIS 卸载引擎仍然存在");
                if (Directory.GetFileSystemEntries(arguments.InstallLocation).Length > 0)
                {
                    failures.Add("安装目录仍有残留文件");
                }
            }
            string location;
            if (InstallerArguments.TryReadInstallLocation(arguments.Mode, out location))
            {
                failures.Add("安装登记仍然存在");
            }
            if (!string.IsNullOrEmpty(InstallerArguments.ReadDisplayVersion(arguments.Mode)))
            {
                failures.Add("卸载登记仍然存在");
            }
            foreach (string shortcut in GetShortcutPaths(arguments))
            {
                if (File.Exists(shortcut)) failures.Add("快捷方式仍然存在：" + shortcut);
            }
            if (failures.Count > 0)
            {
                error = "卸载引擎返回成功，但清理核对未通过：" + string.Join("；", failures.ToArray());
                return false;
            }
            return true;
        }

        private static string[] GetShortcutPaths(UninstallArguments arguments)
        {
            string desktop = Environment.GetFolderPath(
                arguments.Mode == InstallMode.AllUsers
                    ? Environment.SpecialFolder.CommonDesktopDirectory
                    : Environment.SpecialFolder.DesktopDirectory
            );
            string startMenu = Environment.GetFolderPath(
                arguments.Mode == InstallMode.AllUsers
                    ? Environment.SpecialFolder.CommonStartMenu
                    : Environment.SpecialFolder.StartMenu
            );
            return new string[]
            {
                Path.Combine(desktop, arguments.ShortcutName + ".lnk"),
                Path.Combine(startMenu, "Programs", arguments.ShortcutName + ".lnk")
            };
        }

        private static string DescribeExitCode(int exitCode)
        {
            switch (exitCode)
            {
                case 1223:
                    return "已取消 Windows 管理员授权，程序文件未移除。";
                case 5:
                    return "安装位置、安装类型或卸载引擎校验失败，程序文件未移除。";
                case 6:
                    return "NSIS 卸载引擎未能移除全部程序文件，请关闭占用应用后重试。";
                case 13:
                    return "检测到另一个安装、更新或卸载正在进行中，未移除程序文件。";
                case 14:
                    return "无法在修改程序文件前把卸载程序迁移到可写位置，请检查 TEMP 与安装目录父目录权限。";
                default:
                    return "NSIS 卸载引擎返回非零退出码，卸载未完成。";
            }
        }

        private bool DeleteDirectory(string directory)
        {
            for (int attempt = 0; attempt < MaxCleanupAttempts; attempt++)
            {
                try
                {
                    if (Directory.Exists(directory))
                    {
                        string[] files = Directory.GetFiles(directory, "*", SearchOption.AllDirectories);
                        for (int index = 0; index < files.Length; index++)
                        {
                            try { File.SetAttributes(files[index], FileAttributes.Normal); }
                            catch { }
                        }
                        Directory.Delete(directory, true);
                    }
                    return true;
                }
                catch
                {
                    if (attempt + 1 < MaxCleanupAttempts) Thread.Sleep(100);
                }
            }
            return false;
        }
    }
}
