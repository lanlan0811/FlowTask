using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace FlowTaskInstaller
{
    internal enum InstallStage
    {
        PreparingTemp = 0,
        Verifying = 1,
        Installing = 2,
        Cleaning = 3
    }

    internal sealed class InstallerProgress
    {
        public InstallStage Stage { get; private set; }
        public string Message { get; private set; }
        public string PhaseId { get; private set; }
        public string ActionId { get; private set; }
        public long? Done { get; private set; }
        public long? Total { get; private set; }
        public DateTime Timestamp { get; private set; }

        public InstallerProgress(InstallStage stage, string message)
        {
            Stage = stage;
            Message = message;
            PhaseId = PhaseForStage(stage);
            ActionId = string.Empty;
            Timestamp = DateTime.UtcNow;
        }

        public InstallerProgress(
            InstallStage stage,
            string phaseId,
            string actionId,
            string message,
            long? done,
            long? total,
            DateTime timestamp
        )
        {
            Stage = stage;
            PhaseId = phaseId;
            ActionId = actionId;
            Message = message;
            Done = done;
            Total = total;
            Timestamp = timestamp;
        }

        private static string PhaseForStage(InstallStage stage)
        {
            switch (stage)
            {
                case InstallStage.PreparingTemp: return "prepare";
                case InstallStage.Verifying: return "verify";
                case InstallStage.Installing: return "verify";
                case InstallStage.Cleaning: return "finish";
                default: return "prepare";
            }
        }
    }

    internal sealed class InstallerOutcome
    {
        public bool Success { get; set; }
        public int ExitCode { get; set; }
        public string ErrorMessage { get; set; }
        public string LogPath { get; set; }
        public string InstallLocation { get; set; }
        public bool CleanupComplete { get; set; }
        public InstallStage LastStage { get; set; }
        public bool Cancelled { get; set; }
    }

    internal sealed class InstallerShellException : Exception
    {
        public int ExitCode { get; private set; }

        public InstallerShellException(int exitCode, string message) : base(message)
        {
            ExitCode = exitCode;
        }
    }

    internal sealed class InstallerEngine
    {
        private const int EmbeddedValidationExitCode = 2;
        private const int LaunchFailureExitCode = 3;
        private const int UnexpectedExitCode = 1;
        private const int MaxCleanupAttempts = 20;

        private readonly InstallerLog _log;
        private readonly object _processGate = new object();
        private Process _innerProcess;
        private bool _cancelRequested;
        private bool _changeStarted;
        private bool _cancelled;

        public InstallerEngine(InstallerLog log)
        {
            _log = log;
        }

        public InstallerOutcome Run(InstallerRequest request, Action<InstallerProgress> progress)
        {
            InstallerOutcome outcome = new InstallerOutcome();
            string tempRoot = null;
            bool installingStarted = false;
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
                if (request == null) throw new ArgumentNullException("request");
                if (!string.IsNullOrEmpty(request.ValidationError))
                {
                    throw new InstallerShellException(4, request.ValidationError);
                }
                if (
                    !request.Silent &&
                    !request.UpdateIntent &&
                    !string.IsNullOrEmpty(request.RequestedLocation)
                )
                {
                    string normalizedLocation;
                    string locationError;
                    if (!InstallerArguments.TryNormalizeInstallLocation(
                        request.RequestedLocation,
                        out normalizedLocation,
                        out locationError
                    ))
                    {
                        throw new InstallerShellException(4, locationError);
                    }
                    request.RequestedLocation = normalizedLocation;
                    _log.Info("Fresh interactive install location: " + normalizedLocation);
                }
                Report(progress, InstallStage.PreparingTemp, "正在准备临时目录…");
                tempRoot = CreateTempDirectory();
                string innerPath = Path.Combine(tempRoot, "FlowTaskSetupEngine.exe");
                ExtractEmbeddedInstaller(innerPath);
                _log.Info(
                    "Embedded installer extracted (" +
                    new FileInfo(innerPath).Length.ToString(CultureInfo.InvariantCulture) +
                    " bytes)."
                );

                Report(progress, InstallStage.Verifying, "正在校验内层安装器完整性…");
                string expectedHash = ReadExpectedSha256();
                string actualHash = ComputeSha256(innerPath);
                if (!string.Equals(expectedHash, actualHash, StringComparison.OrdinalIgnoreCase))
                {
                    throw new InstallerShellException(
                        EmbeddedValidationExitCode,
                        "内层安装器校验失败，已阻止运行。"
                    );
                }
                _log.Info("Embedded installer SHA-256 verified: " + actualHash);

                string innerArguments = InstallerArguments.BuildInnerArguments(request);
                string session = Guid.NewGuid().ToString("N");
                channel = new ProgressChannel(session, ProgressChannel.GetDefaultDirectory());
                if (channel.Start())
                {
                    innerArguments = AddInnerArgument(
                        innerArguments,
                        "/flowtaskprogress=" + session
                    );
                }
                else
                {
                    _log.Warn("Progress channel unavailable; continuing with process liveness feedback.");
                    channel = null;
                }
                _log.Info(
                    "Launching embedded NSIS engine. Silent=" +
                    (request.Silent ? "yes" : "no") +
                    ", explicitMode=" +
                    (request.ExplicitMode.HasValue ? request.ExplicitMode.Value.ToString() : "none") +
                    ", innerSilent=" +
                    (innerArguments.IndexOf("/S", StringComparison.OrdinalIgnoreCase) >= 0 ? "yes" : "no")
                );
                if (IsCancellationRequested())
                {
                    outcome.Cancelled = true;
                    outcome.Success = false;
                    outcome.ExitCode = 1223;
                    outcome.ErrorMessage = "操作已取消，尚未修改程序文件。";
                    return FinalizeOutcome(outcome, tempRoot, progress, installingStarted, channel);
                }
                Report(
                    progress,
                    InstallStage.Installing,
                    "verify",
                    "start-inner-engine",
                    "正在启动安装引擎（如弹出 UAC，请确认授权）…",
                    null,
                    null
                );
                installingStarted = true;
                int innerExitCode = RunEmbeddedInstaller(
                    innerPath,
                    innerArguments,
                    tempRoot,
                    channel,
                    progress
                );
                if (IsCancelled())
                {
                    outcome.Cancelled = true;
                    outcome.Success = false;
                    outcome.ExitCode = 1223;
                    outcome.ErrorMessage = "操作已取消，尚未修改程序文件。";
                    return FinalizeOutcome(outcome, tempRoot, progress, installingStarted, channel);
                }
                outcome.ExitCode = innerExitCode;
                _log.Info(
                    "Embedded NSIS engine exited with code " +
                    innerExitCode.ToString(CultureInfo.InvariantCulture) +
                    "."
                );
                if (innerExitCode != 0)
                {
                    outcome.Success = false;
                    outcome.ErrorMessage = DescribeExitCode(innerExitCode);
                    return FinalizeOutcome(outcome, tempRoot, progress, installingStarted, channel);
                }

                outcome.Success = true;
                InstallMode? completedMode = request.ExplicitMode.HasValue
                    ? request.ExplicitMode
                    : (request.Silent ? (InstallMode?)null : request.RequestedMode);
                string installLocation;
                if (completedMode.HasValue)
                {
                    if (InstallerArguments.TryReadInstallLocation(completedMode.Value, out installLocation))
                    {
                        outcome.InstallLocation = installLocation;
                    }
                }
                else if (InstallerArguments.DetectExistingMode(out installLocation).HasValue)
                {
                    outcome.InstallLocation = installLocation;
                }
                return FinalizeOutcome(outcome, tempRoot, progress, installingStarted, channel);
            }
            catch (InstallerShellException error)
            {
                outcome.Success = false;
                outcome.ExitCode = error.ExitCode;
                outcome.ErrorMessage = error.Message;
                _log.Error("Installer failed: " + error.Message);
                return FinalizeOutcome(outcome, tempRoot, progress, installingStarted, channel);
            }
            catch (Exception error)
            {
                outcome.Success = false;
                outcome.ExitCode = UnexpectedExitCode;
                outcome.ErrorMessage = "安装准备失败：" + error.Message;
                _log.Error("Unexpected installer failure: " + error);
                return FinalizeOutcome(outcome, tempRoot, progress, installingStarted, channel);
            }
        }

        private InstallerOutcome FinalizeOutcome(
            InstallerOutcome outcome,
            string tempRoot,
            Action<InstallerProgress> progress,
            bool installingStarted,
            ProgressChannel channel
        )
        {
            if (channel != null)
            {
                try { channel.Dispose(); }
                catch { }
            }
            if (!string.IsNullOrEmpty(tempRoot) && Directory.Exists(tempRoot))
            {
                Report(
                    progress,
                    InstallStage.Cleaning,
                    "finish",
                    "cleanup-temp",
                    "正在清理临时文件…",
                    null,
                    null
                );
                outcome.CleanupComplete = DeleteDirectory(tempRoot);
                if (!outcome.CleanupComplete)
                {
                    _log.Warn("Temporary installer directory could not be fully removed.");
                }
            }
            else
            {
                outcome.CleanupComplete = true;
            }
            outcome.LogPath = _log.FilePath;
            outcome.LastStage = installingStarted ? InstallStage.Cleaning : outcome.LastStage;
            _log.Info(
                "Installer finished. success=" +
                (outcome.Success ? "yes" : "no") +
                ", exitCode=" +
                outcome.ExitCode.ToString(CultureInfo.InvariantCulture) +
                ", cleanup=" +
                (outcome.CleanupComplete ? "complete" : "failed")
            );
            return outcome;
        }

        private void Report(Action<InstallerProgress> progress, InstallStage stage, string message)
        {
            _log.Info("Stage " + stage + ": " + message);
            if (progress != null)
            {
                progress(new InstallerProgress(stage, message));
            }
        }

        private void Report(
            Action<InstallerProgress> progress,
            InstallStage stage,
            string phaseId,
            string actionId,
            string message,
            long? done,
            long? total
        )
        {
            _log.Info("Stage " + stage + " (" + phaseId + "/" + actionId + "): " + message);
            if (progress != null)
            {
                progress(
                    new InstallerProgress(
                        stage,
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
                        _log.Info("Cancellation requested before program-file mutation; inner engine killed.");
                    }
                    catch (Exception error)
                    {
                        _log.Warn("Cancellation could not stop the inner engine: " + error.Message);
                    }
                }
            }
        }

        private bool IsCancellationRequested()
        {
            lock (_processGate)
            {
                return _cancelRequested;
            }
        }

        private bool IsCancelled()
        {
            lock (_processGate)
            {
                return _cancelled;
            }
        }

        private static string AddInnerArgument(string arguments, string argument)
        {
            string raw = (arguments ?? string.Empty).Trim();
            int dPathIndex = InstallerArguments.FindDPathParameterStart(raw);
            if (dPathIndex >= 0)
            {
                return (raw.Substring(0, dPathIndex) + argument + " " + raw.Substring(dPathIndex)).TrimEnd();
            }
            return raw.Length == 0 ? argument : raw + " " + argument;
        }

        private static string DescribeExitCode(int exitCode)
        {
            switch (exitCode)
            {
                case 1223:
                    return "已取消 Windows 管理员授权，程序文件未修改。";
                case 5:
                    return "现有安装目录、安装类型或卸载登记校验失败，程序文件未修改。";
                case 6:
                    return "新版本校验或目录切换失败，已自动恢复旧版本与登记。若重试仍失败，请关闭正在浏览安装目录的资源管理器窗口。";
                case 7:
                    return "更新回滚未能恢复旧版本，请重新运行安装程序进行恢复。";
                case 8:
                    return "新版本解压失败，旧版本保持不变。";
                case 9:
                    return "已阻止静默降级：安装包版本低于当前已安装版本。";
                case 10:
                    return "磁盘空间不足，未停止应用或修改程序文件。";
                case 11:
                    return "更新安装包版本与预期版本不一致，已阻止运行，程序文件未修改。";
                case 12:
                    return "安装目录权限不足或目录不可写，未停止应用或修改程序文件。";
                case 13:
                    return "检测到另一个安装、更新或卸载正在进行中，已阻止本次操作，程序文件未修改。";
                default:
                    return "内层安装引擎返回非零退出码，安装未完成。";
            }
        }

        private void HandleChannelEvent(ProgressEvent progressEvent, Action<InstallerProgress> progress)
        {
            if (progressEvent == null) return;
            if (ProgressText.StartsMutation(progressEvent.PhaseId))
            {
                lock (_processGate)
                {
                    _changeStarted = true;
                }
            }
            string message = ProgressText.ActionLabel(progressEvent.PhaseId, progressEvent.ActionId);
            _log.Info(
                "Inner progress " +
                progressEvent.PhaseId +
                "/" +
                progressEvent.ActionId +
                (progressEvent.Done.HasValue && progressEvent.Total.HasValue
                    ? " (" + progressEvent.Done.Value.ToString(CultureInfo.InvariantCulture) + "/" + progressEvent.Total.Value.ToString(CultureInfo.InvariantCulture) + ")"
                    : string.Empty)
            );
            if (progress != null)
            {
                progress(
                    new InstallerProgress(
                        InstallStage.Installing,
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

        private static string CreateTempDirectory()
        {
            string root = Path.Combine(
                Path.GetTempPath(),
                "FlowTaskSetup-" + Guid.NewGuid().ToString("N")
            );
            Directory.CreateDirectory(root);
            return root;
        }

        private void ExtractEmbeddedInstaller(string destination)
        {
            Assembly assembly = Assembly.GetExecutingAssembly();
            using (
                Stream resource = assembly.GetManifestResourceStream(BuildInfo.InstallerResourceName)
            )
            {
                if (resource == null)
                {
                    throw new InstallerShellException(
                        EmbeddedValidationExitCode,
                        "安装包缺少内层安装器资源，已阻止运行。"
                    );
                }
                using (
                    FileStream output = new FileStream(
                        destination,
                        FileMode.CreateNew,
                        FileAccess.Write,
                        FileShare.None,
                        131072,
                        FileOptions.SequentialScan
                    )
                )
                {
                    byte[] buffer = new byte[131072];
                    int read;
                    while ((read = resource.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        output.Write(buffer, 0, read);
                    }
                    output.Flush(true);
                }
            }
        }

        private string ReadExpectedSha256()
        {
            Assembly assembly = Assembly.GetExecutingAssembly();
            using (
                Stream resource = assembly.GetManifestResourceStream(BuildInfo.Sha256ResourceName)
            )
            {
                if (resource == null)
                {
                    throw new InstallerShellException(
                        EmbeddedValidationExitCode,
                        "安装包缺少内嵌校验摘要，已阻止运行。"
                    );
                }
                using (StreamReader reader = new StreamReader(resource, Encoding.UTF8, true))
                {
                    string expected = (reader.ReadToEnd() ?? string.Empty).Trim().ToLowerInvariant();
                    if (expected.Length != 64)
                    {
                        throw new InstallerShellException(
                            EmbeddedValidationExitCode,
                            "安装包内嵌校验摘要格式无效，已阻止运行。"
                        );
                    }
                    for (int index = 0; index < expected.Length; index++)
                    {
                        char value = expected[index];
                        bool hex =
                            (value >= '0' && value <= '9') ||
                            (value >= 'a' && value <= 'f');
                        if (!hex)
                        {
                            throw new InstallerShellException(
                                EmbeddedValidationExitCode,
                                "安装包内嵌校验摘要格式无效，已阻止运行。"
                            );
                        }
                    }
                    return expected;
                }
            }
        }

        private static string ComputeSha256(string filePath)
        {
            using (FileStream stream = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (SHA256 sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(stream);
                StringBuilder builder = new StringBuilder(hash.Length * 2);
                for (int index = 0; index < hash.Length; index++)
                {
                    builder.Append(hash[index].ToString("x2", CultureInfo.InvariantCulture));
                }
                return builder.ToString();
            }
        }

        private int RunEmbeddedInstaller(
            string executablePath,
            string arguments,
            string workingDirectory,
            ProgressChannel channel,
            Action<InstallerProgress> progress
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
                    throw new InstallerShellException(
                        LaunchFailureExitCode,
                        "无法启动内层安装器。"
                    );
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
                        channel.Poll(
                            delegate(ProgressEvent value) { HandleChannelEvent(value, progress); }
                        );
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
                    channel.Poll(
                        delegate(ProgressEvent value) { HandleChannelEvent(value, progress); }
                    );
                    if (channel.Degraded)
                    {
                        _log.Warn("Progress channel degraded; continuing with process liveness feedback.");
                    }
                    if (channel.SawMalformed)
                    {
                        _log.Warn("Progress channel contained malformed events; they were ignored.");
                    }
                }
                int exitCode = 0;
                try { exitCode = process.ExitCode; }
                catch { }
                return exitCode;
            }
            catch (InstallerShellException)
            {
                throw;
            }
            catch (System.ComponentModel.Win32Exception error)
            {
                _log.Error("Process start failed: " + error.ToString());
                throw new InstallerShellException(
                    LaunchFailureExitCode,
                    "无法启动内层安装器：" + error.Message
                );
            }
            catch (Exception error)
            {
                _log.Error("Embedded installer process failed: " + error.ToString());
                throw new InstallerShellException(
                    LaunchFailureExitCode,
                    "运行内层安装器失败：" + error.Message
                );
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
                    if (attempt + 1 < MaxCleanupAttempts)
                    {
                        Thread.Sleep(150);
                    }
                }
            }
            try
            {
                _log.Warn("Temporary installer directory remains: " + directory);
            }
            catch
            {
            }
            return false;
        }

        public static bool TryLaunchInstalledApp(string installLocation, out string error)
        {
            error = null;
            if (string.IsNullOrEmpty(installLocation))
            {
                error = "未找到 FlowTask 的安装位置。";
                return false;
            }
            string executable = Path.Combine(installLocation, BuildInfo.ExecutableName);
            if (!File.Exists(executable))
            {
                error = "未找到已安装的 FlowTask 程序，请从开始菜单尝试启动。";
                return false;
            }
            try
            {
                ProcessStartInfo startInfo = new ProcessStartInfo();
                startInfo.FileName = executable;
                startInfo.WorkingDirectory = installLocation;
                startInfo.UseShellExecute = true;
                Process.Start(startInfo);
                return true;
            }
            catch (Exception launchError)
            {
                error = "自动启动失败：" + launchError.Message;
                return false;
            }
        }
    }
}
