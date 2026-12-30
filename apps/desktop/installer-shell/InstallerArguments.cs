using System;
using System.Collections.Generic;
using System.IO;
using Microsoft.Win32;

namespace FlowTaskInstaller
{
    internal sealed class InstallerRequest
    {
        public string RawArguments { get; set; }
        public bool Silent { get; set; }
        public bool HasSilentSwitch { get; set; }
        public InstallMode? ExplicitMode { get; set; }
        public InstallMode RequestedMode { get; set; }
        public bool UpdateIntent { get; set; }
        public string ExpectedVersion { get; set; }
        public bool AutoStartUpdate { get; set; }
        public string ExistingVersion { get; set; }
        public string ExistingLocation { get; set; }
        public InstallMode? ExistingMode { get; set; }
        public bool InstallationDamaged { get; set; }
        public string RequestedLocation { get; set; }
        public string ValidationError { get; set; }
        public int? AppProcessId { get; set; }
    }

    /// <summary>
    /// Owns installer command-line parsing and the exact argument-preserving handoff to the
    /// embedded NSIS engine. NSIS requires /D= to remain the final, unquoted parameter.
    /// </summary>
    internal sealed class InstallerArguments
    {
        public string RawArguments { get; private set; }
        public bool Silent { get; private set; }
        public bool HasSilentSwitch { get; private set; }
        public InstallMode? ExplicitMode { get; private set; }
        public InstallMode? ExistingMode { get; private set; }
        public string ExistingLocation { get; private set; }
        public string ExistingVersion { get; private set; }
        public bool ExplicitUpdate { get; private set; }
        public string ExpectedVersion { get; private set; }
        public string RequestedLocation { get; private set; }
        public bool IsUpdate { get; private set; }
        public bool IsRepair { get; private set; }
        public bool InstallationDamaged { get; private set; }
        public bool AutoStartUpdate { get; private set; }
        public string UpdateValidationError { get; private set; }
        public int? AppProcessId { get; private set; }

        public InstallMode InitialMode
        {
            get
            {
                if (ExplicitMode.HasValue) return ExplicitMode.Value;
                if (ExistingMode.HasValue) return ExistingMode.Value;
                return InstallMode.CurrentUser;
            }
        }

        public InstallerRequest CreateRequest(InstallMode requestedMode)
        {
            return CreateRequest(requestedMode, null);
        }

        public InstallerRequest CreateRequest(InstallMode requestedMode, string requestedLocation)
        {
            InstallerRequest request = new InstallerRequest();
            request.RawArguments = RawArguments;
            request.Silent = Silent;
            request.HasSilentSwitch = HasSilentSwitch;
            request.ExplicitMode = ExplicitMode;
            request.RequestedMode = ExplicitMode.HasValue ? ExplicitMode.Value : requestedMode;
            request.UpdateIntent = IsUpdate;
            request.ExpectedVersion = ExpectedVersion;
            request.AutoStartUpdate = AutoStartUpdate;
            request.ExistingVersion = ExistingVersion;
            request.ExistingLocation = ExistingLocation;
            request.ExistingMode = ExistingMode;
            request.InstallationDamaged = InstallationDamaged;
            request.RequestedLocation = requestedLocation;
            request.ValidationError = UpdateValidationError;
            request.AppProcessId = AppProcessId;
            return request;
        }

        public static InstallerArguments Parse(string commandLine, string[] args)
        {
            InstallerArguments result = new InstallerArguments();
            result.RawArguments = ExtractRawArguments(commandLine);
            result.Silent = HasSwitch(args, "/S");
            result.HasSilentSwitch = result.Silent;
            result.ExplicitMode = ParseExplicitMode(args);
            result.ExplicitUpdate = HasSwitch(args, "/update");
            result.ExpectedVersion = ParseValue(args, "/expectedversion=");
            result.RequestedLocation = ParseRequestedLocation(result.RawArguments);
            result.ReadyToken = ParseValue(args, "/flowtaskready=");
            result.AppProcessId = ParseProcessId(ParseValue(args, "/flowtaskpid="));

            string location;
            InstallMode? existing = DetectExistingMode(out location);
            result.ExistingMode = existing;
            result.ExistingLocation = location;
            if (existing.HasValue)
            {
                result.ExistingVersion = ReadDisplayVersion(existing.Value);
                result.InstallationDamaged = IsInstallationDamaged(
                    existing.Value,
                    location,
                    result.ExistingVersion
                );
            }
            bool sameMode = !result.ExplicitMode.HasValue || result.ExplicitMode == existing;
            bool sameLocation =
                string.IsNullOrEmpty(result.RequestedLocation) ||
                LocationsEqual(result.RequestedLocation, location);
            result.IsUpdate = existing.HasValue && sameMode && sameLocation;
            result.IsRepair =
                result.IsUpdate &&
                (
                    result.InstallationDamaged ||
                    string.IsNullOrEmpty(result.ExistingVersion) ||
                    string.Equals(result.ExistingVersion, BuildInfo.Version, StringComparison.OrdinalIgnoreCase)
                );
            result.AutoStartUpdate =
                result.IsUpdate &&
                result.ExplicitUpdate &&
                !string.IsNullOrEmpty(result.ReadyToken);
            bool handoffInvalid = !string.IsNullOrEmpty(result.ReadyToken) && !IsValidToken(result.ReadyToken);
            bool handoffWithoutUpdate =
                !string.IsNullOrEmpty(result.ReadyToken) && (!result.ExplicitUpdate || !result.IsUpdate);
            bool handoffWithoutToken = HasSwitchPrefix(args, "/flowtaskready=") && string.IsNullOrEmpty(result.ReadyToken);
            bool processIdInvalid = HasSwitchPrefix(args, "/flowtaskpid=") && !result.AppProcessId.HasValue;
            if (result.ExplicitUpdate)
            {
                if (!existing.HasValue)
                {
                    result.UpdateValidationError = "未检测到已有安装，无法执行覆盖更新。";
                }
                else if (!sameMode || !sameLocation)
                {
                    result.UpdateValidationError = "覆盖更新只能用于原目录、原安装类型的升级或修复。";
                }
                else if (
                    !string.IsNullOrEmpty(result.ExpectedVersion) &&
                    !string.Equals(result.ExpectedVersion, BuildInfo.Version, StringComparison.OrdinalIgnoreCase)
                )
                {
                    result.UpdateValidationError = "更新安装包版本与预期版本不一致，已阻止运行。";
                }
                else if (!IsSafeExistingInstallationLocation(location))
                {
                    result.UpdateValidationError = "安装登记中的安装位置不安全，或目录无法确认属于 FlowTask，已阻止覆盖更新。";
                }
                else if (handoffInvalid || handoffWithoutToken || processIdInvalid)
                {
                    result.UpdateValidationError = "更新交接参数无效，已阻止运行。";
                }
            }
            else if (handoffInvalid || handoffWithoutUpdate || handoffWithoutToken || processIdInvalid)
            {
                result.UpdateValidationError = "更新交接参数只能用于原目录、原安装类型的覆盖更新。";
            }
            if (
                string.IsNullOrEmpty(result.UpdateValidationError) &&
                result.IsUpdate &&
                !IsSafeExistingInstallationLocation(location)
            )
            {
                result.UpdateValidationError = "安装登记中的安装位置不安全，或目录无法确认属于 FlowTask，已阻止覆盖更新。";
            }
            return result;
        }

        public string ReadyToken { get; private set; }

        public static bool IsValidToken(string value)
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

        private static int? ParseProcessId(string value)
        {
            if (string.IsNullOrEmpty(value)) return null;
            int parsed;
            if (!int.TryParse(value, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out parsed))
            {
                return null;
            }
            return parsed > 0 ? (int?)parsed : null;
        }

        private static bool HasSwitchPrefix(string[] args, string prefix)
        {
            if (args == null) return false;
            for (int index = 0; index < args.Length; index++)
            {
                if (
                    args[index] != null &&
                    args[index].StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                )
                {
                    return true;
                }
            }
            return false;
        }

        private static bool HasSwitch(string[] args, string name)
        {
            if (args == null) return false;
            for (int index = 0; index < args.Length; index++)
            {
                if (string.Equals(args[index], name, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }
            return false;
        }

        private static InstallMode? ParseExplicitMode(string[] args)
        {
            InstallMode? mode = null;
            if (args == null) return null;
            for (int index = 0; index < args.Length; index++)
            {
                if (string.Equals(args[index], "/currentuser", StringComparison.OrdinalIgnoreCase))
                {
                    mode = InstallMode.CurrentUser;
                }
                else if (string.Equals(args[index], "/allusers", StringComparison.OrdinalIgnoreCase))
                {
                    mode = InstallMode.AllUsers;
                }
            }
            return mode;
        }

        private static string ParseValue(string[] args, string prefix)
        {
            if (args == null) return null;
            for (int index = 0; index < args.Length; index++)
            {
                string value = args[index];
                if (value != null && value.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                {
                    string parsed = value.Substring(prefix.Length).Trim();
                    if (parsed.Length >= 2 && parsed[0] == '"' && parsed[parsed.Length - 1] == '"')
                    {
                        parsed = parsed.Substring(1, parsed.Length - 2);
                    }
                    return parsed;
                }
            }
            return null;
        }

        private static string ParseRequestedLocation(string rawArguments)
        {
            int index = FindDPathParameterStart(rawArguments);
            if (index < 0) return null;
            string value = rawArguments.Substring(index + 3).Trim();
            if (value.Length >= 2 && value[0] == '"' && value[value.Length - 1] == '"')
            {
                value = value.Substring(1, value.Length - 2);
            }
            return value.Length > 0 ? value : null;
        }

        private static bool LocationsEqual(string left, string right)
        {
            if (string.IsNullOrEmpty(left) || string.IsNullOrEmpty(right)) return false;
            try
            {
                string normalizedLeft = Path.GetFullPath(left).TrimEnd('\\', '/');
                string normalizedRight = Path.GetFullPath(right).TrimEnd('\\', '/');
                return string.Equals(normalizedLeft, normalizedRight, StringComparison.OrdinalIgnoreCase);
            }
            catch
            {
                return false;
            }
        }

        internal static bool IsInstallationHealthy(
            bool directoryExists,
            bool appExists,
            bool frontendExists,
            bool engineExists,
            bool versionPresent,
            bool uninstallRegistrationPresent
        )
        {
            return directoryExists &&
                appExists &&
                frontendExists &&
                engineExists &&
                versionPresent &&
                uninstallRegistrationPresent;
        }

        private static bool IsInstallationDamaged(InstallMode mode, string location, string version)
        {
            if (!IsSafeInstallLocation(location))
            {
                return true;
            }
            bool directoryExists = Directory.Exists(location);
            bool appExists = directoryExists && File.Exists(Path.Combine(location, BuildInfo.ExecutableName));
            bool frontendExists = directoryExists && File.Exists(Path.Combine(location, "resources", "FlowTaskUninstall.exe"));
            bool engineExists = directoryExists && (
                File.Exists(Path.Combine(location, "resources", "FlowTaskUninstallEngine.exe")) ||
                File.Exists(Path.Combine(location, "Uninstall " + BuildInfo.ProductName + ".exe"))
            );
            bool uninstallRegistrationPresent = HasUninstallRegistration(mode);
            return !IsInstallationHealthy(
                directoryExists,
                appExists,
                frontendExists,
                engineExists,
                !string.IsNullOrEmpty(version),
                uninstallRegistrationPresent
            );
        }

        public static bool IsSafeInstallLocation(string location)
        {
            if (string.IsNullOrWhiteSpace(location)) return false;
            if (location.IndexOf('\0') >= 0 || location.IndexOf('"') >= 0) return false;
            if (location.IndexOf('*') >= 0 || location.IndexOf('?') >= 0) return false;
            if (location.IndexOf('$') >= 0) return false;
            for (int index = 0; index < location.Length; index++)
            {
                if (char.IsControl(location[index])) return false;
            }
            if (!Path.IsPathRooted(location)) return false;
            string[] segments = location.Split(new char[] { '\\', '/' }, StringSplitOptions.RemoveEmptyEntries);
            for (int index = 0; index < segments.Length; index++)
            {
                if (segments[index] == "..") return false;
            }
            try
            {
                string full = Path.GetFullPath(location).TrimEnd('\\', '/');
                if (full.Length < 4) return false;
                if (full[1] != ':' || full[2] != '\\') return false;
                string root = Path.GetPathRoot(full);
                if (string.IsNullOrEmpty(root)) return false;
                if (string.Equals(full.TrimEnd('\\'), root.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }
                string leaf = Path.GetFileName(full);
                string[] protectedNames = new string[]
                {
                    "Windows",
                    "Program Files",
                    "Program Files (x86)",
                    "ProgramData",
                    "Users",
                    "System Volume Information",
                    "$Recycle.Bin",
                    "Recovery",
                    "Boot",
                    "EFI"
                };
                for (int index = 0; index < protectedNames.Length; index++)
                {
                    if (string.Equals(leaf, protectedNames[index], StringComparison.OrdinalIgnoreCase))
                    {
                        return false;
                    }
                }
                return true;
            }
            catch
            {
                return false;
            }
        }

        public static bool HasFlowTaskArtifacts(string location)
        {
            if (string.IsNullOrEmpty(location) || !Directory.Exists(location)) return false;
            string[] candidates = new string[]
            {
                Path.Combine(location, BuildInfo.ExecutableName),
                Path.Combine(location, "resources", "FlowTaskUninstall.exe"),
                Path.Combine(location, "resources", "FlowTaskUninstallEngine.exe"),
                Path.Combine(location, "Uninstall " + BuildInfo.ProductName + ".exe"),
                Path.Combine(location, "resources", "app.asar"),
                Path.Combine(location, "resources", "update-manifest.txt")
            };
            for (int index = 0; index < candidates.Length; index++)
            {
                if (File.Exists(candidates[index])) return true;
            }
            return false;
        }

        private static bool HasMatchingRecoveryMarker(string location)
        {
            try
            {
                string localAppData = Environment.GetEnvironmentVariable("LOCALAPPDATA");
                if (string.IsNullOrEmpty(localAppData))
                {
                    localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                }
                if (string.IsNullOrEmpty(localAppData)) return false;
                string stateDir = Path.Combine(localAppData, "FlowTaskInstaller", "state");
                string[] markerNames = new string[] { "uninstall.active", "update.active" };
                for (int index = 0; index < markerNames.Length; index++)
                {
                    string markerPath = Path.Combine(stateDir, markerNames[index]);
                    if (!File.Exists(markerPath)) continue;
                    string[] lines = File.ReadAllLines(markerPath);
                    if (lines.Length >= 2 && LocationsEqual(lines[1], location))
                    {
                        return true;
                    }
                }
            }
            catch
            {
                // An unreadable marker cannot establish ownership.
            }
            return false;
        }

        public static bool IsSafeExistingInstallationLocation(string location)
        {
            if (!IsSafeInstallLocation(location)) return false;
            if (!Directory.Exists(location)) return true;
            try
            {
                if (Directory.GetFileSystemEntries(location).Length == 0) return true;
                return HasFlowTaskArtifacts(location) || HasMatchingRecoveryMarker(location);
            }
            catch
            {
                return false;
            }
        }

        public static bool HasUninstallRegistration(InstallMode mode)
        {
            try
            {
                RegistryHive hive = mode == InstallMode.AllUsers ? RegistryHive.LocalMachine : RegistryHive.CurrentUser;
                using (RegistryKey baseKey = RegistryKey.OpenBaseKey(hive, RegistryView.Registry64))
                {
                    using (
                        RegistryKey uninstallKey = baseKey.OpenSubKey(
                            "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + BuildInfo.ProductGuid,
                            false
                        )
                    )
                    {
                        return uninstallKey != null;
                    }
                }
            }
            catch
            {
                return false;
            }
        }

        public static string GetDefaultInstallLocation(InstallMode mode)
        {
            string root = null;
            if (mode == InstallMode.AllUsers)
            {
                root = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
                if (string.IsNullOrEmpty(root))
                {
                    root = Environment.GetEnvironmentVariable("ProgramFiles");
                }
            }
            else
            {
                root = Environment.GetEnvironmentVariable("LOCALAPPDATA");
                if (string.IsNullOrEmpty(root))
                {
                    root = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                }
                if (!string.IsNullOrEmpty(root))
                {
                    root = Path.Combine(root, "Programs");
                }
            }
            if (string.IsNullOrEmpty(root))
            {
                root = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            }
            if (string.IsNullOrEmpty(root))
            {
                root = Path.GetTempPath();
            }
            return Path.Combine(root, BuildInfo.ProductName);
        }

        public static bool TryNormalizeInstallLocation(
            string input,
            out string normalized,
            out string error
        )
        {
            normalized = null;
            error = null;
            if (string.IsNullOrWhiteSpace(input))
            {
                error = "请输入安装目录。";
                return false;
            }
            string expanded;
            try
            {
                expanded = Environment.ExpandEnvironmentVariables(input.Trim());
            }
            catch
            {
                error = "安装目录格式无效。";
                return false;
            }
            expanded = expanded.TrimEnd('\\', '/');
            if (!IsSafeInstallLocation(expanded))
            {
                error = "请输入安全的绝对本地目录，不能使用盘符根目录、系统保护目录、父目录遍历或非法字符。";
                return false;
            }
            if (!IsSafeExistingInstallationLocation(expanded))
            {
                error = "该目录已包含其他文件；请选择空目录、新目录或已有 FlowTask 安装目录。";
                return false;
            }
            try
            {
                normalized = Path.GetFullPath(expanded).TrimEnd('\\', '/');
            }
            catch
            {
                error = "安装目录格式无效。";
                return false;
            }
            if (normalized.Length > 220)
            {
                normalized = null;
                error = "安装目录过长，请选择更短的路径。";
                return false;
            }
            return true;
        }

        /// <summary>
        /// Returns the raw command-line tail after the executable token. Keeping the tail
        /// verbatim preserves quoting, unknown updater switches, and a trailing unquoted /D=.
        /// </summary>
        public static string ExtractRawArguments(string commandLine)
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

        /// <summary>Finds a top-level /D= token (case-insensitive) outside quotes.</summary>
        public static int FindDPathParameterStart(string arguments)
        {
            if (string.IsNullOrEmpty(arguments)) return -1;
            bool inQuotes = false;
            for (int index = 0; index <= arguments.Length - 3; index++)
            {
                char current = arguments[index];
                if (current == '"')
                {
                    inQuotes = !inQuotes;
                    continue;
                }
                if (inQuotes) continue;
                bool boundary = index == 0 || char.IsWhiteSpace(arguments[index - 1]);
                if (
                    boundary &&
                    current == '/' &&
                    (arguments[index + 1] == 'D' || arguments[index + 1] == 'd') &&
                    arguments[index + 2] == '='
                )
                {
                    return index;
                }
            }
            return -1;
        }

        /// <summary>
        /// Builds the argument string for the embedded NSIS engine. The engine is always run
        /// silently; silent launches forward original arguments untouched, interactive launches
        /// add the chosen install type unless the caller already supplied one explicitly.
        /// </summary>
        public static string BuildInnerArguments(InstallerRequest request)
        {
            string raw = (request.RawArguments ?? string.Empty).Trim();
            int dPathIndex = FindDPathParameterStart(raw);
            bool overrideLocation =
                !request.Silent &&
                !request.UpdateIntent &&
                !string.IsNullOrEmpty(request.RequestedLocation);
            if (overrideLocation)
            {
                if (dPathIndex >= 0)
                {
                    raw = raw.Substring(0, dPathIndex).TrimEnd();
                }
            }
            string additions = string.Empty;
            if (!request.HasSilentSwitch)
            {
                additions += "/S ";
            }
            if (!request.Silent && !request.ExplicitMode.HasValue)
            {
                additions += request.RequestedMode == InstallMode.AllUsers ? "/allusers " : "/currentuser ";
            }
            if (request.UpdateIntent)
            {
                if (!ContainsToken(raw, "/update"))
                {
                    additions += "/update ";
                }
                if (!ContainsPrefixToken(raw, "/expectedversion="))
                {
                    additions += "/expectedversion=" + BuildInfo.Version + " ";
                }
            }
            if (overrideLocation)
            {
                string prefix = (additions + raw).Trim();
                return (prefix.Length == 0 ? string.Empty : prefix + " ") +
                    "/D=" +
                    request.RequestedLocation.TrimEnd('\\', '/');
            }
            if (additions.Length == 0) return raw;

            if (dPathIndex >= 0)
            {
                return (raw.Substring(0, dPathIndex) + additions + raw.Substring(dPathIndex)).TrimEnd();
            }
            if (raw.Length == 0)
            {
                return additions.TrimEnd();
            }
            return (additions + raw).TrimEnd();
        }

        private static bool ContainsToken(string arguments, string token)
        {
            if (string.IsNullOrEmpty(arguments)) return false;
            string[] parts = arguments.Split(new char[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
            for (int index = 0; index < parts.Length; index++)
            {
                if (string.Equals(parts[index].Trim('"'), token, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }
            return false;
        }

        private static bool ContainsPrefixToken(string arguments, string prefix)
        {
            if (string.IsNullOrEmpty(arguments)) return false;
            string[] parts = arguments.Split(new char[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
            for (int index = 0; index < parts.Length; index++)
            {
                string part = parts[index].Trim('"');
                if (part.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        public static InstallMode? DetectExistingMode(out string location)
        {
            string found;
            if (TryReadInstallLocation(InstallMode.AllUsers, out found))
            {
                location = found;
                return InstallMode.AllUsers;
            }
            if (TryReadInstallLocation(InstallMode.CurrentUser, out found))
            {
                location = found;
                return InstallMode.CurrentUser;
            }
            location = null;
            return null;
        }

        public static bool TryReadInstallLocation(InstallMode mode, out string location)
        {
            location = null;
            try
            {
                RegistryHive hive = mode == InstallMode.AllUsers ? RegistryHive.LocalMachine : RegistryHive.CurrentUser;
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
                            string uninstall = uninstallKey.GetValue("UninstallString") as string;
                            string parsed = InstallLocationFromUninstallCommand(uninstall);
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
                // Missing or unreadable registry keys simply mean "no existing installation".
            }
            return false;
        }

        public static string ReadDisplayVersion(InstallMode mode)
        {
            try
            {
                RegistryHive hive = mode == InstallMode.AllUsers ? RegistryHive.LocalMachine : RegistryHive.CurrentUser;
                using (RegistryKey baseKey = RegistryKey.OpenBaseKey(hive, RegistryView.Registry64))
                {
                    using (
                        RegistryKey uninstallKey = baseKey.OpenSubKey(
                            "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + BuildInfo.ProductGuid,
                            false
                        )
                    )
                    {
                        if (uninstallKey == null) return null;
                        string version = uninstallKey.GetValue("DisplayVersion") as string;
                        return string.IsNullOrWhiteSpace(version) ? null : version.Trim();
                    }
                }
            }
            catch
            {
                return null;
            }
        }

        public static string InstallLocationFromUninstallCommand(string command)
        {
            if (string.IsNullOrEmpty(command)) return null;
            string trimmed = command.Trim();
            string executable = null;
            if (trimmed.StartsWith("\"", StringComparison.Ordinal))
            {
                int closing = trimmed.IndexOf('"', 1);
                if (closing > 1)
                {
                    executable = trimmed.Substring(1, closing - 1);
                }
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
    }
}
