using System;
using System.Collections.Generic;
using System.IO;
using Microsoft.Win32;

namespace FlowTaskInstaller
{
    internal enum InstallMode
    {
        CurrentUser,
        AllUsers
    }

    internal sealed class InstallerRequest
    {
        public string RawArguments { get; set; }
        public bool Silent { get; set; }
        public bool HasSilentSwitch { get; set; }
        public InstallMode? ExplicitMode { get; set; }
        public InstallMode RequestedMode { get; set; }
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
            InstallerRequest request = new InstallerRequest();
            request.RawArguments = RawArguments;
            request.Silent = Silent;
            request.HasSilentSwitch = HasSilentSwitch;
            request.ExplicitMode = ExplicitMode;
            request.RequestedMode = ExplicitMode.HasValue ? ExplicitMode.Value : requestedMode;
            return request;
        }

        public static InstallerArguments Parse(string commandLine, string[] args)
        {
            InstallerArguments result = new InstallerArguments();
            result.RawArguments = ExtractRawArguments(commandLine);
            result.Silent = HasSwitch(args, "/S");
            result.HasSilentSwitch = result.Silent;
            result.ExplicitMode = ParseExplicitMode(args);

            string location;
            InstallMode? existing = DetectExistingMode(out location);
            result.ExistingMode = existing;
            result.ExistingLocation = location;
            return result;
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
            string additions = string.Empty;
            if (!request.HasSilentSwitch)
            {
                additions += "/S ";
            }
            if (!request.Silent && !request.ExplicitMode.HasValue)
            {
                additions += request.RequestedMode == InstallMode.AllUsers ? "/allusers " : "/currentuser ";
            }
            if (additions.Length == 0) return raw;

            int dPathIndex = FindDPathParameterStart(raw);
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
                            string parsed = DirectoryFromUninstallCommand(uninstall);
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

        private static string DirectoryFromUninstallCommand(string command)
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
                return Path.GetDirectoryName(executable);
            }
            catch
            {
                return null;
            }
        }
    }
}
