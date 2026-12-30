using System;
using System.IO;
using Microsoft.Win32;

namespace FlowTaskInstaller
{
    internal sealed class UninstallArguments
    {
        public string RawArguments { get; private set; }
        public bool Silent { get; private set; }
        public bool FromTemp { get; private set; }
        public InstallMode? ExplicitMode { get; private set; }
        public InstallMode Mode { get; private set; }
        public string InstallLocation { get; private set; }
        public string Version { get; private set; }
        public string UninstallerPath { get; private set; }
        public string FrontendPath { get; private set; }
        public string TempDirectory { get; private set; }
        public string ShortcutName { get; private set; }
        public string ValidationError { get; private set; }

        public static UninstallArguments Parse(string commandLine, string[] args)
        {
            UninstallArguments result = new UninstallArguments();
            result.RawArguments = InstallerArguments.ExtractRawArguments(commandLine);
            result.Silent = HasSwitch(args, "/S");
            result.FromTemp = HasSwitch(args, "/fromtemp");
            result.ExplicitMode = ParseExplicitMode(args);
            result.TempDirectory = ParseValue(args, "/tempdir=");

            InstallMode mode;
            if (result.ExplicitMode.HasValue)
            {
                mode = result.ExplicitMode.Value;
            }
            else
            {
                string detectedLocation;
                InstallMode? detected = InstallerArguments.DetectExistingMode(out detectedLocation);
                mode = detected.HasValue ? detected.Value : InstallMode.CurrentUser;
            }
            result.Mode = mode;

            string location;
            if (InstallerArguments.TryReadInstallLocation(mode, out location))
            {
                result.InstallLocation = location;
            }
            result.Version = InstallerArguments.ReadDisplayVersion(mode);
            result.ShortcutName = ReadShortcutName(mode);
            if (string.IsNullOrEmpty(result.ShortcutName))
            {
                result.ShortcutName = BuildInfo.ProductName;
            }
            if (!string.IsNullOrEmpty(result.InstallLocation))
            {
                result.UninstallerPath = Path.Combine(
                    result.InstallLocation,
                    "Uninstall " + BuildInfo.ProductName + ".exe"
                );
                result.FrontendPath = Path.Combine(
                    result.InstallLocation,
                    "resources",
                    "FlowTaskUninstall.exe"
                );
            }
            result.Validate();
            return result;
        }

        private void Validate()
        {
            if (string.IsNullOrEmpty(InstallLocation))
            {
                ValidationError = "未找到 FlowTask 的安装位置或卸载登记。";
                return;
            }
            if (!Directory.Exists(InstallLocation))
            {
                ValidationError = "安装目录不存在：" + InstallLocation;
                return;
            }
            string appExecutable = Path.Combine(InstallLocation, BuildInfo.ExecutableName);
            if (!File.Exists(appExecutable))
            {
                ValidationError = "安装目录中缺少 FlowTask 程序，无法继续卸载。";
                return;
            }
            // A temp-mode process is itself the copied frontend.  In silent
            // mode the launcher moves its running image out of the install
            // directory so the directory can be removed; requiring the
            // original frontend path here would make that legitimate run fail.
            if (!FromTemp && !File.Exists(FrontendPath))
            {
                ValidationError = "安装目录中缺少卸载前端，无法继续卸载。";
                return;
            }
            if (!File.Exists(UninstallerPath))
            {
                ValidationError = "安装目录中缺少 NSIS 卸载引擎，无法继续卸载。";
            }
        }

        public string BuildRelaunchArguments(string tempDirectory)
        {
            string modeSwitch = Mode == InstallMode.AllUsers ? "/allusers" : "/currentuser";
            string arguments = modeSwitch + " /fromtemp";
            if (Silent) arguments = "/S " + arguments;
            arguments += " /tempdir=" + Quote(tempDirectory);
            return arguments;
        }

        public string BuildEngineArguments(string progressSession)
        {
            string modeSwitch = Mode == InstallMode.AllUsers ? "/allusers" : "/currentuser";
            return "/S " + modeSwitch + " /fromtemp /flowtaskprogress=" + progressSession;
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

        private static InstallMode? ParseExplicitMode(string[] args)
        {
            InstallMode? mode = null;
            if (args == null) return null;
            for (int index = 0; index < args.Length; index++)
            {
                if (string.Equals(args[index], "/allusers", StringComparison.OrdinalIgnoreCase))
                {
                    mode = InstallMode.AllUsers;
                }
                else if (string.Equals(args[index], "/currentuser", StringComparison.OrdinalIgnoreCase))
                {
                    mode = InstallMode.CurrentUser;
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

        private static string ReadShortcutName(InstallMode mode)
        {
            try
            {
                RegistryHive hive = mode == InstallMode.AllUsers ? RegistryHive.LocalMachine : RegistryHive.CurrentUser;
                using (RegistryKey baseKey = RegistryKey.OpenBaseKey(hive, RegistryView.Registry64))
                {
                    using (RegistryKey installKey = baseKey.OpenSubKey("Software\\" + BuildInfo.ProductGuid, false))
                    {
                        if (installKey == null) return null;
                        return installKey.GetValue("ShortcutName") as string;
                    }
                }
            }
            catch
            {
                return null;
            }
        }

        public static string Quote(string value)
        {
            if (value == null) return "\"\"";
            return "\"" + value.Replace("\"", "\\\"") + "\"";
        }
    }
}
