using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Windows;
using Microsoft.Win32;

namespace FlowTaskInstaller
{
    /// <summary>
    /// Installed recovery launcher for the NSIS uninstaller engine.  A running NSIS
    /// executable locks its own image, so this small .NET bootstrap performs the
    /// same-volume self-migration before extracting and waiting for the embedded
    /// NSIS cleanup engine.  The WPF uninstall front end embeds the NSIS engine
    /// directly; both entry points share the same hash-verified payload.
    /// </summary>
    internal static class UninstallEngineLauncher
    {
        private const string EngineResourceName = "FlowTask.UninstallerEngine.exe";
        private const string EngineHashResourceName = "FlowTask.UninstallerEngine.sha256";

        [STAThread]
        private static int Main(string[] args)
        {
            string rawArguments = ExtractRawArguments(Environment.CommandLine);
            bool silent = HasSwitch(args, "/S");
            bool fromTemp = HasSwitch(args, "/fromtemp");
            bool allUsers = ParseMode(args);
            string installDir;
            if (!TryReadInstallLocation(allUsers, out installDir) || string.IsNullOrEmpty(installDir))
            {
                if (!silent)
                {
                    MessageBox.Show(
                        "未找到 FlowTask 的安装位置或卸载登记。",
                        "简程 FlowTask 卸载引擎",
                        MessageBoxButton.OK,
                        MessageBoxImage.Error
                    );
                }
                return 5;
            }
            if (!IsSafeInstallLocation(installDir))
            {
                return 5;
            }
            if (fromTemp)
            {
                return RunEmbeddedEngine(Path.GetTempPath(), rawArguments);
            }
            if (!silent)
            {
                return DelegateToFrontend(installDir, allUsers);
            }
            return RunSilentFromMigratedImage(args, rawArguments, installDir, allUsers);
        }

        private static int DelegateToFrontend(string installDir, bool allUsers)
        {
            string frontend = Path.Combine(installDir, "resources", "FlowTaskUninstall.exe");
            if (!File.Exists(frontend))
            {
                MessageBox.Show(
                    "未找到 FlowTask 卸载界面。请重新安装 FlowTask 以修复卸载入口。",
                    "简程 FlowTask 卸载引擎",
                    MessageBoxButton.OK,
                    MessageBoxImage.Error
                );
                return 5;
            }
            try
            {
                ProcessStartInfo startInfo = new ProcessStartInfo();
                startInfo.FileName = frontend;
                startInfo.Arguments = allUsers ? "/allusers" : "/currentuser";
                startInfo.WorkingDirectory = Path.GetDirectoryName(frontend);
                startInfo.UseShellExecute = false;
                Process.Start(startInfo);
                return 0;
            }
            catch
            {
                return 1;
            }
        }

        private static int RunSilentFromMigratedImage(
            string[] args,
            string rawArguments,
            string installDir,
            bool allUsers
        )
        {
            string source = Process.GetCurrentProcess().MainModule.FileName;
            string originalPath = source;
            string workDirectory = TryCreateTempWorkDirectory();
            bool workIsSibling = false;
            if (workDirectory == null)
            {
                workDirectory = TryCreatePrivateSiblingDirectory(installDir);
                workIsSibling = workDirectory != null;
            }
            if (workDirectory == null)
            {
                return 14;
            }
            string enginePath = Path.Combine(workDirectory, "FlowTaskUninstallEngine.exe");
            if (!TryExtractEmbeddedEngine(enginePath))
            {
                DeleteDirectoryBestEffort(workDirectory);
                return 1;
            }

            string relocatedHost = null;
            string relocatedDirectory = null;
            if (SameVolume(source, workDirectory))
            {
                string candidate = Path.Combine(workDirectory, "FlowTaskUninstall.host.exe");
                if (TryMoveRunningImage(source, candidate))
                {
                    relocatedHost = candidate;
                    relocatedDirectory = workDirectory;
                }
            }
            if (relocatedHost == null)
            {
                string siblingDirectory = workIsSibling
                    ? workDirectory
                    : TryCreatePrivateSiblingDirectory(installDir);
                if (siblingDirectory != null)
                {
                    string candidate = Path.Combine(siblingDirectory, "FlowTaskUninstall.host.exe");
                    if (TryMoveRunningImage(source, candidate))
                    {
                        relocatedHost = candidate;
                        relocatedDirectory = siblingDirectory;
                    }
                    else if (!workIsSibling)
                    {
                        DeleteDirectoryBestEffort(siblingDirectory);
                    }
                }
            }
            if (relocatedHost == null)
            {
                DeleteDirectoryBestEffort(workDirectory);
                return 14;
            }

            string childArguments = BuildChildArguments(args, rawArguments, allUsers);
            int exitCode = 1;
            bool deferHostCleanup = false;
            try
            {
                ProcessStartInfo startInfo = new ProcessStartInfo();
                startInfo.FileName = enginePath;
                startInfo.Arguments = childArguments;
                startInfo.WorkingDirectory = workDirectory;
                startInfo.UseShellExecute = false;
                startInfo.CreateNoWindow = true;
                using (Process child = Process.Start(startInfo))
                {
                    if (child == null)
                    {
                        RestoreRelocatedExecutable(relocatedHost, originalPath);
                        return 1;
                    }
                    child.WaitForExit();
                    exitCode = child.ExitCode;
                }
                if (exitCode != 0)
                {
                    RestoreRelocatedExecutable(relocatedHost, originalPath);
                    if (!string.IsNullOrEmpty(relocatedHost) && File.Exists(relocatedHost))
                    {
                        deferHostCleanup = true;
                    }
                    relocatedHost = null;
                }
                else
                {
                    deferHostCleanup = true;
                }
            }
            catch
            {
                RestoreRelocatedExecutable(relocatedHost, originalPath);
                if (!string.IsNullOrEmpty(relocatedHost) && File.Exists(relocatedHost))
                {
                    deferHostCleanup = true;
                }
                relocatedHost = null;
                exitCode = 1;
            }
            finally
            {
                if (deferHostCleanup)
                {
                    ScheduleSelfCleanup(workDirectory, installDir);
                    if (
                        relocatedDirectory != null &&
                        !string.Equals(
                            Path.GetFullPath(relocatedDirectory).TrimEnd('\\', '/'),
                            Path.GetFullPath(workDirectory).TrimEnd('\\', '/'),
                            StringComparison.OrdinalIgnoreCase
                        )
                    )
                    {
                        ScheduleSelfCleanup(relocatedDirectory, installDir);
                    }
                }
                else
                {
                    DeleteDirectoryBestEffort(workDirectory);
                    if (
                        relocatedDirectory != null &&
                        !string.Equals(
                            Path.GetFullPath(relocatedDirectory).TrimEnd('\\', '/'),
                            Path.GetFullPath(workDirectory).TrimEnd('\\', '/'),
                            StringComparison.OrdinalIgnoreCase
                        )
                    )
                    {
                        DeleteDirectoryBestEffort(relocatedDirectory);
                    }
                }
            }
            return exitCode;
        }

        private static int RunEmbeddedEngine(string tempRoot, string rawArguments)
        {
            string directory = null;
            try
            {
                directory = Path.Combine(
                    tempRoot,
                    "FlowTaskUninstall-" + Guid.NewGuid().ToString("N")
                );
                Directory.CreateDirectory(directory);
                string enginePath = Path.Combine(directory, "FlowTaskUninstallEngine.exe");
                if (!TryExtractEmbeddedEngine(enginePath))
                {
                    DeleteDirectoryBestEffort(directory);
                    return 1;
                }
                string arguments = rawArguments ?? string.Empty;
                if (!ContainsToken(arguments, "/fromtemp"))
                {
                    arguments = ("/fromtemp " + arguments).Trim();
                }
                ProcessStartInfo startInfo = new ProcessStartInfo();
                startInfo.FileName = enginePath;
                startInfo.Arguments = arguments;
                startInfo.WorkingDirectory = directory;
                startInfo.UseShellExecute = false;
                startInfo.CreateNoWindow = true;
                using (Process child = Process.Start(startInfo))
                {
                    if (child == null)
                    {
                        DeleteDirectoryBestEffort(directory);
                        return 1;
                    }
                    child.WaitForExit();
                    return child.ExitCode;
                }
            }
            catch
            {
                return 1;
            }
            finally
            {
                DeleteDirectoryBestEffort(directory);
            }
        }

        private static string BuildChildArguments(string[] args, string rawArguments, bool allUsers)
        {
            string additions = string.Empty;
            if (!HasSwitch(args, "/S")) additions += "/S ";
            if (!HasSwitch(args, "/allusers") && !HasSwitch(args, "/currentuser"))
            {
                additions += allUsers ? "/allusers " : "/currentuser ";
            }
            if (!HasSwitch(args, "/fromtemp")) additions += "/fromtemp ";
            return (additions + (rawArguments ?? string.Empty)).Trim();
        }

        private static bool TryExtractEmbeddedEngine(string destinationPath)
        {
            try
            {
                Assembly assembly = Assembly.GetExecutingAssembly();
                using (Stream engineStream = assembly.GetManifestResourceStream(EngineResourceName))
                using (Stream hashStream = assembly.GetManifestResourceStream(EngineHashResourceName))
                {
                    if (engineStream == null || hashStream == null) return false;
                    byte[] engineBytes;
                    using (MemoryStream memory = new MemoryStream())
                    {
                        engineStream.CopyTo(memory);
                        engineBytes = memory.ToArray();
                    }
                    string expectedHash;
                    using (StreamReader reader = new StreamReader(hashStream, Encoding.ASCII))
                    {
                        expectedHash = (reader.ReadToEnd() ?? string.Empty).Trim().ToLowerInvariant();
                    }
                    if (expectedHash.Length != 64 || engineBytes.Length == 0) return false;
                    string actualHash;
                    using (SHA256 sha = SHA256.Create())
                    {
                        byte[] digest = sha.ComputeHash(engineBytes);
                        actualHash = BitConverter.ToString(digest).Replace("-", string.Empty).ToLowerInvariant();
                    }
                    if (!string.Equals(expectedHash, actualHash, StringComparison.Ordinal)) return false;
                    File.WriteAllBytes(destinationPath, engineBytes);
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        private static bool ParseMode(string[] args)
        {
            if (HasSwitch(args, "/allusers")) return true;
            if (HasSwitch(args, "/currentuser")) return false;
            string location;
            if (TryReadLocationFromHive(RegistryHive.LocalMachine, out location)) return true;
            if (TryReadLocationFromHive(RegistryHive.CurrentUser, out location)) return false;
            return false;
        }

        private static bool TryReadInstallLocation(bool allUsers, out string location)
        {
            RegistryHive primary = allUsers ? RegistryHive.LocalMachine : RegistryHive.CurrentUser;
            if (TryReadLocationFromHive(primary, out location)) return true;
            RegistryHive fallback = allUsers ? RegistryHive.CurrentUser : RegistryHive.LocalMachine;
            return TryReadLocationFromHive(fallback, out location);
        }

        private static bool TryReadLocationFromHive(RegistryHive hive, out string location)
        {
            location = null;
            try
            {
                using (RegistryKey baseKey = RegistryKey.OpenBaseKey(hive, RegistryView.Registry64))
                {
                    using (
                        RegistryKey installKey = baseKey.OpenSubKey(
                            "Software\\" + BuildInfo.ProductGuid,
                            false
                        )
                    )
                    {
                        if (installKey != null)
                        {
                            string value = installKey.GetValue("InstallLocation") as string;
                            if (!string.IsNullOrEmpty(value))
                            {
                                location = value;
                                return true;
                            }
                        }
                    }
                    using (
                        RegistryKey uninstallKey = baseKey.OpenSubKey(
                            "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + BuildInfo.ProductGuid,
                            false
                        )
                    )
                    {
                        if (uninstallKey != null)
                        {
                            string parsed = InstallLocationFromUninstallCommand(
                                uninstallKey.GetValue("UninstallString") as string
                            );
                            if (!string.IsNullOrEmpty(parsed))
                            {
                                location = parsed;
                                return true;
                            }
                        }
                    }
                }
            }
            catch
            {
                // Missing or unreadable registry keys mean no existing installation.
            }
            return false;
        }

        private static string InstallLocationFromUninstallCommand(string command)
        {
            if (string.IsNullOrEmpty(command)) return null;
            string trimmed = command.Trim();
            string executable = null;
            if (trimmed.StartsWith("\"", StringComparison.Ordinal))
            {
                int closing = trimmed.IndexOf('"', 1);
                if (closing > 1) executable = trimmed.Substring(1, closing - 1);
            }
            else
            {
                int space = trimmed.IndexOf(' ');
                executable = space > 0 ? trimmed.Substring(0, space) : trimmed;
            }
            if (string.IsNullOrEmpty(executable)) return null;
            try
            {
                string directory = Path.GetDirectoryName(executable);
                if (string.IsNullOrEmpty(directory)) return null;
                if (
                    string.Equals(Path.GetFileName(directory), "resources", StringComparison.OrdinalIgnoreCase) &&
                    (
                        string.Equals(Path.GetFileName(executable), "FlowTaskUninstall.exe", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(Path.GetFileName(executable), "FlowTaskUninstallEngine.exe", StringComparison.OrdinalIgnoreCase)
                    )
                )
                {
                    directory = Path.GetDirectoryName(directory);
                }
                return directory;
            }
            catch
            {
                return null;
            }
        }

        private static bool IsSafeInstallLocation(string location)
        {
            if (string.IsNullOrWhiteSpace(location)) return false;
            if (location.IndexOf('\0') >= 0 || location.IndexOf('"') >= 0) return false;
            if (location.IndexOf('*') >= 0 || location.IndexOf('?') >= 0) return false;
            if (!Path.IsPathRooted(location)) return false;
            string[] segments = location.Split(new char[] { '\\', '/' }, StringSplitOptions.RemoveEmptyEntries);
            for (int index = 0; index < segments.Length; index++)
            {
                if (segments[index] == "..") return false;
            }
            try
            {
                string full = Path.GetFullPath(location).TrimEnd('\\', '/');
                if (full.Length < 4 || full[1] != ':' || full[2] != '\\') return false;
                string root = Path.GetPathRoot(full);
                if (string.IsNullOrEmpty(root)) return false;
                if (string.Equals(full, root.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase)) return false;
                string leaf = Path.GetFileName(full);
                string[] protectedNames = new string[]
                {
                    "Windows", "Program Files", "Program Files (x86)", "ProgramData",
                    "Users", "System Volume Information", "$Recycle.Bin", "Recovery", "Boot", "EFI"
                };
                for (int index = 0; index < protectedNames.Length; index++)
                {
                    if (string.Equals(leaf, protectedNames[index], StringComparison.OrdinalIgnoreCase)) return false;
                }
                return true;
            }
            catch
            {
                return false;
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
            if (!IsSafeInstallLocation(installLocation)) return null;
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

        private static void RestoreRelocatedExecutable(string relocatedPath, string source)
        {
            if (string.IsNullOrEmpty(relocatedPath) || string.IsNullOrEmpty(source)) return;
            try
            {
                string destinationDirectory = Path.GetDirectoryName(source);
                if (!string.IsNullOrEmpty(destinationDirectory) && !Directory.Exists(destinationDirectory))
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
                // Best effort; the caller still reports the child's real exit code.
            }
        }

        private static void DeleteDirectoryBestEffort(string directory)
        {
            if (string.IsNullOrEmpty(directory)) return;
            try
            {
                if (Directory.Exists(directory)) Directory.Delete(directory, true);
            }
            catch
            {
            }
        }

        private static void ScheduleSelfCleanup(string directory, string installLocation)
        {
            if (string.IsNullOrEmpty(directory)) return;
            try
            {
                string full = Path.GetFullPath(directory).TrimEnd('\\', '/');
                string leaf = Path.GetFileName(full);
                if (!leaf.StartsWith("FlowTaskUninstall-", StringComparison.OrdinalIgnoreCase)) return;
                if (full.IndexOf('"') >= 0) return;
                string parent = Path.GetDirectoryName(full);
                if (string.IsNullOrEmpty(parent)) return;
                string tempParent = Path.GetFullPath(Path.GetTempPath()).TrimEnd('\\', '/');
                string installParent = null;
                if (IsSafeInstallLocation(installLocation))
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
                    Path.Combine(full, "FlowTaskUninstallEngine.exe") +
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
            }
        }

        private static bool HasSwitch(string[] args, string name)
        {
            if (args == null) return false;
            for (int index = 0; index < args.Length; index++)
            {
                if (string.Equals(args[index], name, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static bool ContainsToken(string arguments, string token)
        {
            if (string.IsNullOrEmpty(arguments)) return false;
            string[] parts = arguments.Split(new char[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
            for (int index = 0; index < parts.Length; index++)
            {
                if (string.Equals(parts[index].Trim('"'), token, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static string ExtractRawArguments(string commandLine)
        {
            if (string.IsNullOrEmpty(commandLine)) return string.Empty;
            int length = commandLine.Length;
            int index = 0;
            while (index < length && char.IsWhiteSpace(commandLine[index])) index++;
            if (index >= length) return string.Empty;
            if (commandLine[index] == '"')
            {
                index++;
                while (index < length)
                {
                    if (commandLine[index] == '\\')
                    {
                        int slashes = 0;
                        while (index < length && commandLine[index] == '\\')
                        {
                            slashes++;
                            index++;
                        }
                        if (index < length && commandLine[index] == '"')
                        {
                            if ((slashes % 2) == 1)
                            {
                                index++;
                                continue;
                            }
                            index++;
                            break;
                        }
                        continue;
                    }
                    if (commandLine[index] == '"')
                    {
                        index++;
                        break;
                    }
                    index++;
                }
            }
            else
            {
                while (index < length && !char.IsWhiteSpace(commandLine[index])) index++;
            }
            while (index < length && char.IsWhiteSpace(commandLine[index])) index++;
            return index < length ? commandLine.Substring(index) : string.Empty;
        }
    }
}
