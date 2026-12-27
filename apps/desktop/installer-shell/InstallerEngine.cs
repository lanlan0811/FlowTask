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

        public InstallerProgress(InstallStage stage, string message)
        {
            Stage = stage;
            Message = message;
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

        public InstallerEngine(InstallerLog log)
        {
            _log = log;
        }

        public InstallerOutcome Run(InstallerRequest request, Action<InstallerProgress> progress)
        {
            InstallerOutcome outcome = new InstallerOutcome();
            string tempRoot = null;
            bool installingStarted = false;
            try
            {
                if (request == null) throw new ArgumentNullException("request");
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
                _log.Info(
                    "Launching embedded NSIS engine. Silent=" +
                    (request.Silent ? "yes" : "no") +
                    ", explicitMode=" +
                    (request.ExplicitMode.HasValue ? request.ExplicitMode.Value.ToString() : "none") +
                    ", innerSilent=" +
                    (innerArguments.IndexOf("/S", StringComparison.OrdinalIgnoreCase) >= 0 ? "yes" : "no")
                );
                Report(progress, InstallStage.Installing, "正在运行 FlowTask 安装引擎…");
                installingStarted = true;
                int innerExitCode = RunEmbeddedInstaller(innerPath, innerArguments, tempRoot);
                outcome.ExitCode = innerExitCode;
                _log.Info(
                    "Embedded NSIS engine exited with code " +
                    innerExitCode.ToString(CultureInfo.InvariantCulture) +
                    "."
                );
                if (innerExitCode != 0)
                {
                    outcome.Success = false;
                    outcome.ErrorMessage = "内层安装引擎返回非零退出码，安装未完成。";
                    return FinalizeOutcome(outcome, tempRoot, progress, installingStarted);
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
                return FinalizeOutcome(outcome, tempRoot, progress, installingStarted);
            }
            catch (InstallerShellException error)
            {
                outcome.Success = false;
                outcome.ExitCode = error.ExitCode;
                outcome.ErrorMessage = error.Message;
                _log.Error("Installer failed: " + error.Message);
                return FinalizeOutcome(outcome, tempRoot, progress, installingStarted);
            }
            catch (Exception error)
            {
                outcome.Success = false;
                outcome.ExitCode = UnexpectedExitCode;
                outcome.ErrorMessage = "安装准备失败：" + error.Message;
                _log.Error("Unexpected installer failure: " + error);
                return FinalizeOutcome(outcome, tempRoot, progress, installingStarted);
            }
        }

        private InstallerOutcome FinalizeOutcome(
            InstallerOutcome outcome,
            string tempRoot,
            Action<InstallerProgress> progress,
            bool installingStarted
        )
        {
            if (!string.IsNullOrEmpty(tempRoot) && Directory.Exists(tempRoot))
            {
                Report(progress, InstallStage.Cleaning, "正在清理临时文件…");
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

        private int RunEmbeddedInstaller(string executablePath, string arguments, string workingDirectory)
        {
            ProcessStartInfo startInfo = new ProcessStartInfo();
            startInfo.FileName = executablePath;
            startInfo.Arguments = arguments;
            startInfo.WorkingDirectory = workingDirectory;
            startInfo.UseShellExecute = false;
            startInfo.CreateNoWindow = true;
            try
            {
                using (Process process = Process.Start(startInfo))
                {
                    if (process == null)
                    {
                        throw new InstallerShellException(
                            LaunchFailureExitCode,
                            "无法启动内层安装器。"
                        );
                    }
                    process.WaitForExit();
                    return process.ExitCode;
                }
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
