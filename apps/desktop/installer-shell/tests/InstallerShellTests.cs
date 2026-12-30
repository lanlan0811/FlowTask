using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text.RegularExpressions;

namespace FlowTaskInstaller
{
    internal static class InstallerShellTests
    {
        private static int _failures;
        private static int _checks;

        private static void Check(bool condition, string name)
        {
            _checks++;
            if (!condition)
            {
                _failures++;
                Console.WriteLine("FAIL: " + name);
            }
            else
            {
                Console.WriteLine("PASS: " + name);
            }
        }

        private static void Equal(string expected, string actual, string name)
        {
            Check(
                string.Equals(expected, actual, StringComparison.Ordinal),
                name + " (expected [" + expected + "], got [" + actual + "])"
            );
        }

        private static InstallerRequest Request(
            string raw,
            bool silent,
            bool hasSilentSwitch,
            InstallMode? explicitMode,
            InstallMode requestedMode
        )
        {
            InstallerRequest request = new InstallerRequest();
            request.RawArguments = raw;
            request.Silent = silent;
            request.HasSilentSwitch = hasSilentSwitch;
            request.ExplicitMode = explicitMode;
            request.RequestedMode = requestedMode;
            return request;
        }

        private static int RunEngineTests(string mode, string workDir)
        {
            Environment.SetEnvironmentVariable("LOCALAPPDATA", workDir);
            int beforeTemp = Directory.GetDirectories(Path.GetTempPath(), "FlowTaskSetup-*").Length;
            InstallerLog log = InstallerLog.Create();
            try
            {
                Check(!string.IsNullOrEmpty(log.FilePath) && File.Exists(log.FilePath), "engine log file created");
                InstallerEngine engine = new InstallerEngine(log);
                if (mode == "engine-invalid-location")
                {
                    InstallerRequest invalidLocationRequest = Request(
                        string.Empty,
                        false,
                        false,
                        null,
                        InstallMode.CurrentUser
                    );
                    invalidLocationRequest.RequestedLocation = "C:\\Windows";
                    InstallerOutcome invalidLocationOutcome = engine.Run(invalidLocationRequest, null);
                    Check(!invalidLocationOutcome.Success, "invalid custom location is rejected before launch");
                    Check(invalidLocationOutcome.ExitCode == 4, "invalid custom location uses shell exit code 4");
                    Check(
                        !File.Exists(Environment.GetEnvironmentVariable("FLOWTASK_FAKE_INNER_LOG")),
                        "invalid custom location never executes the embedded engine"
                    );
                    return _failures;
                }
                List<InstallStage> stages = new List<InstallStage>();
                string dPath = Path.Combine(workDir, "Install Dir With Spaces");
                InstallerRequest request = Request(
                    "--updated /D=" + dPath,
                    false,
                    false,
                    null,
                    InstallMode.AllUsers
                );
                InstallerOutcome outcome = engine.Run(
                    request,
                    delegate(InstallerProgress progress)
                    {
                        stages.Add(progress.Stage);
                    }
                );

                int afterTemp = Directory.GetDirectories(Path.GetTempPath(), "FlowTaskSetup-*").Length;
                Check(afterTemp <= beforeTemp, "temporary installer directory cleaned up");
                Check(outcome.CleanupComplete, "outcome reports cleanup complete");
                Check(!string.IsNullOrEmpty(outcome.LogPath) && File.Exists(outcome.LogPath), "outcome exposes public log path");

                string fakeLogPath = Environment.GetEnvironmentVariable("FLOWTASK_FAKE_INNER_LOG");
                if (mode == "engine-ok")
                {
                    Check(outcome.Success, "valid embedded hash succeeds");
                    Check(outcome.ExitCode == 0, "successful inner exit code is zero");
                    Check(stages.Contains(InstallStage.PreparingTemp), "progress reports preparing stage");
                    Check(stages.Contains(InstallStage.Verifying), "progress reports verifying stage");
                    Check(stages.Contains(InstallStage.Installing), "progress reports installing stage");
                    Check(stages.Contains(InstallStage.Cleaning), "progress reports cleaning stage");
                    Check(File.Exists(fakeLogPath), "embedded test engine was executed");
                    if (File.Exists(fakeLogPath))
                    {
                        string[] lines = File.ReadAllText(fakeLogPath).Split(new string[] { "\n" }, StringSplitOptions.None);
                        string expectedArguments = "--updated /S /allusers /D=" + dPath;
                        string forwarded = InstallerArguments.ExtractRawArguments(lines[0]);
                        Match sessionMatch = Regex.Match(forwarded, " /flowtaskprogress=([0-9a-f]{32})(?= |$)");
                        Check(sessionMatch.Success, "embedded engine receives a validated progress session");
                        if (sessionMatch.Success)
                        {
                            forwarded = forwarded.Remove(sessionMatch.Index, sessionMatch.Length).TrimEnd();
                        }
                        Equal(
                            expectedArguments,
                            forwarded,
                            "arguments forwarded exactly with mode before trailing /D="
                        );
                        Check(
                            lines.Length > 1 &&
                                lines[1].StartsWith(Path.GetTempPath(), StringComparison.OrdinalIgnoreCase) &&
                                lines[1].IndexOf("FlowTaskSetup-", StringComparison.OrdinalIgnoreCase) >= 0,
                            "embedded engine runs from isolated temp working directory"
                        );
                    }
                }
                else if (mode == "engine-exit")
                {
                    Check(!outcome.Success, "non-zero inner exit code is a failure");
                    Check(outcome.ExitCode == 23, "real non-zero exit code is propagated");
                    Check(stages.Contains(InstallStage.Installing), "progress reached installing stage before failure");
                    Check(File.Exists(fakeLogPath), "embedded test engine was executed for exit-code test");
                }
                else if (mode == "engine-badhash")
                {
                    Check(!outcome.Success, "mismatched embedded hash is rejected");
                    Check(outcome.ExitCode == 2, "hash mismatch uses embedded validation exit code 2");
                    Check(!stages.Contains(InstallStage.Installing), "hash mismatch never reports installing stage");
                    Check(!File.Exists(fakeLogPath), "hash mismatch never executes the embedded engine");
                    Check(
                        outcome.ErrorMessage != null && outcome.ErrorMessage.Contains("校验失败"),
                        "hash mismatch exposes a clear validation error"
                    );
                }
                else
                {
                    Check(false, "unknown engine test mode: " + mode);
                }
            }
            finally
            {
                log.Dispose();
            }
            return _failures;
        }

        private static int RunLogicTests()
        {
            Equal(
                "/S /currentuser /D=C:\\My App",
                InstallerArguments.ExtractRawArguments("\"C:\\Program Files\\FlowTask Setup.exe\" /S /currentuser /D=C:\\My App"),
                "raw arguments preserve unquoted trailing /D with spaces"
            );
            Equal(
                "--updated /D=C:\\Target",
                InstallerArguments.ExtractRawArguments("FlowTaskSetup.exe --updated /D=C:\\Target"),
                "raw arguments work for an unquoted executable token"
            );
            Equal(
                "",
                InstallerArguments.ExtractRawArguments("\"C:\\Setup.exe\""),
                "raw arguments may be empty"
            );

            Equal(
                "/S /allusers /D=C:\\A B",
                InstallerArguments.BuildInnerArguments(
                    Request("/D=C:\\A B", false, false, null, InstallMode.AllUsers)
                ),
                "interactive install adds /S and chosen mode before /D="
            );
            Equal(
                "--updated /S /allusers /D=C:\\A B",
                InstallerArguments.BuildInnerArguments(
                    Request("--updated /D=C:\\A B", false, false, null, InstallMode.AllUsers)
                ),
                "existing updater arguments stay in original order before generated switches"
            );
            Equal(
                "/S /currentuser --updated",
                InstallerArguments.BuildInnerArguments(
                    Request("--updated", false, false, null, InstallMode.CurrentUser)
                ),
                "interactive install without /D appends generated switches before original switches"
            );
            Equal(
                "/S /currentuser",
                InstallerArguments.BuildInnerArguments(
                    Request("", false, false, null, InstallMode.CurrentUser)
                ),
                "empty interactive arguments receive /S and current-user default"
            );
            Equal(
                "/currentuser --updated /S /D=C:\\A B",
                InstallerArguments.BuildInnerArguments(
                    Request("/currentuser --updated /D=C:\\A B", false, false, InstallMode.CurrentUser, InstallMode.AllUsers)
                ),
                "explicit mode is forwarded verbatim without adding a conflicting choice"
            );
            Equal(
                "/S /allusers /D=C:\\A B",
                InstallerArguments.BuildInnerArguments(
                    Request("/S /allusers /D=C:\\A B", true, true, InstallMode.AllUsers, InstallMode.AllUsers)
                ),
                "silent /S launch forwards original arguments unchanged"
            );
            Equal(
                "/S /d=C:\\D=value /D=C:\\Target",
                InstallerArguments.BuildInnerArguments(
                    Request("/S /d=C:\\D=value /D=C:\\Target", true, true, null, InstallMode.CurrentUser)
                ),
                "silent launch does not rewrite embedded /d= text"
            );
            InstallerRequest customLocationRequest = Request(
                "--updated /D=C:\\Old Location",
                false,
                false,
                null,
                InstallMode.CurrentUser
            );
            customLocationRequest.RequestedLocation = "C:\\My Apps\\FlowTask";
            Equal(
                "/S /currentuser --updated /D=C:\\My Apps\\FlowTask",
                InstallerArguments.BuildInnerArguments(customLocationRequest),
                "custom interactive location replaces existing /D= and stays last with spaces"
            );
            InstallerRequest customExplicitModeRequest = Request(
                "/currentuser --updated /D=C:\\Old Location",
                false,
                false,
                InstallMode.CurrentUser,
                InstallMode.AllUsers
            );
            customExplicitModeRequest.RequestedLocation = "D:\\New Path\\FlowTask\\";
            Equal(
                "/S /currentuser --updated /D=D:\\New Path\\FlowTask",
                InstallerArguments.BuildInnerArguments(customExplicitModeRequest),
                "custom location trims trailing separator and keeps explicit mode"
            );
            InstallerRequest updateWithLocationRequest = Request(
                "/D=C:\\Existing Location",
                false,
                false,
                null,
                InstallMode.CurrentUser
            );
            updateWithLocationRequest.UpdateIntent = true;
            updateWithLocationRequest.RequestedLocation = "D:\\Other Location";
            string updateArguments = InstallerArguments.BuildInnerArguments(updateWithLocationRequest);
            Check(
                updateArguments.EndsWith(" /D=C:\\Existing Location", StringComparison.Ordinal) &&
                    updateArguments.IndexOf("D:\\Other Location", StringComparison.Ordinal) < 0,
                "update request never overrides its existing /D= location"
            );
            InstallerRequest silentWithLocationRequest = Request(
                "/S /currentuser /D=C:\\Silent Location",
                true,
                true,
                null,
                InstallMode.CurrentUser
            );
            silentWithLocationRequest.RequestedLocation = "D:\\Ignored";
            Equal(
                "/S /currentuser /D=C:\\Silent Location",
                InstallerArguments.BuildInnerArguments(silentWithLocationRequest),
                "silent launch preserves raw /D= even when a UI location is supplied"
            );

            Check(
                InstallerArguments.GetDefaultInstallLocation(InstallMode.CurrentUser)
                    .EndsWith("\\" + BuildInfo.ProductName, StringComparison.OrdinalIgnoreCase),
                "current-user default location ends with the product folder"
            );
            Check(
                InstallerArguments.GetDefaultInstallLocation(InstallMode.AllUsers)
                    .EndsWith("\\" + BuildInfo.ProductName, StringComparison.OrdinalIgnoreCase),
                "all-users default location ends with the product folder"
            );
            string customLocationRoot = Path.Combine(
                Path.GetTempPath(),
                "flowtask-custom-location-" + Guid.NewGuid().ToString("N")
            );
            string normalizedLocation;
            string locationError;
            Check(
                InstallerArguments.TryNormalizeInstallLocation(
                    customLocationRoot + "\\",
                    out normalizedLocation,
                    out locationError
                ) && normalizedLocation == Path.GetFullPath(customLocationRoot).TrimEnd('\\', '/'),
                "new absolute custom location normalizes and trims trailing separator"
            );
            Check(
                InstallerArguments.TryNormalizeInstallLocation(
                    "%TEMP%\\flowtask-env-location",
                    out normalizedLocation,
                    out locationError
                ),
                "custom location expands environment variables"
            );
            Check(
                !InstallerArguments.TryNormalizeInstallLocation("relative\\FlowTask", out normalizedLocation, out locationError),
                "relative custom location is rejected"
            );
            Check(
                !InstallerArguments.TryNormalizeInstallLocation("C:\\Apps\\..\\Windows", out normalizedLocation, out locationError),
                "traversal custom location is rejected"
            );
            Check(
                !InstallerArguments.TryNormalizeInstallLocation("C:\\Windows", out normalizedLocation, out locationError),
                "protected custom location is rejected"
            );
            Check(
                !InstallerArguments.TryNormalizeInstallLocation("C:\\Apps\\$FlowTask", out normalizedLocation, out locationError),
                "custom location containing NSIS variable syntax is rejected"
            );
            Check(
                !InstallerArguments.TryNormalizeInstallLocation(
                    "C:\\" + new string('x', 230),
                    out normalizedLocation,
                    out locationError
                ),
                "overlong custom location is rejected"
            );
            Directory.CreateDirectory(customLocationRoot);
            try
            {
                File.WriteAllText(Path.Combine(customLocationRoot, "unrelated.txt"), "x");
                Check(
                    !InstallerArguments.TryNormalizeInstallLocation(customLocationRoot, out normalizedLocation, out locationError),
                    "non-empty unrelated custom location is rejected"
                );
                File.Delete(Path.Combine(customLocationRoot, "unrelated.txt"));
                Check(
                    InstallerArguments.TryNormalizeInstallLocation(customLocationRoot, out normalizedLocation, out locationError),
                    "empty existing custom location is accepted"
                );
                File.WriteAllText(Path.Combine(customLocationRoot, BuildInfo.ExecutableName), "x");
                Check(
                    InstallerArguments.TryNormalizeInstallLocation(customLocationRoot, out normalizedLocation, out locationError),
                    "FlowTask-owned existing custom location is accepted"
                );
            }
            finally
            {
                try { Directory.Delete(customLocationRoot, true); }
                catch { }
            }

            Check(InstallerArguments.FindDPathParameterStart("/S /d=C:\\D=value") == 3, "case-insensitive /d= token is found");
            Check(InstallerArguments.FindDPathParameterStart("--x/d=not-a-token") == -1, "mid-token /d= is not treated as NSIS /D");
            Check(InstallerArguments.FindDPathParameterStart("\"/D=quoted\"") == -1, "quoted /D= text is not treated as a top-level parameter");
            Check(InstallerArguments.FindDPathParameterStart("/S /D=C:\\x") == 3, "trailing /D= at token boundary is found");

            double rotateX;
            double rotateY;
            InstallerTilt.Compute(1, 0, out rotateX, out rotateY);
            Check(rotateY == 5 && rotateX == 0, "main-frame tilt reaches 5 degrees at the horizontal axis edge");
            InstallerTilt.Compute(0, 1, out rotateX, out rotateY);
            Check(rotateX == -5 && rotateY == 0, "main-frame tilt reaches 5 degrees at the vertical axis edge");
            InstallerTilt.Compute(1, 1, out rotateX, out rotateY);
            Check(
                Math.Sqrt(rotateX * rotateX + rotateY * rotateY) <= 5.0000001,
                "combined main-frame rotation stays within 5 degrees at corners"
            );
            InstallerTilt.Compute(double.NaN, double.PositiveInfinity, out rotateX, out rotateY);
            Check(rotateX == 0 && rotateY == 0, "non-finite pointer input resets tilt to level");

            Check(InstallerArguments.IsValidToken(new string('a', 32)), "handoff token accepts 32 hex characters");
            Check(!InstallerArguments.IsValidToken(new string('a', 31)), "handoff token rejects wrong length");
            Check(!InstallerArguments.IsValidToken(new string('g', 32)), "handoff token rejects non-hex characters");
            Check(!InstallerArguments.IsValidToken("../" + new string('a', 29)), "handoff token rejects traversal text");
            Check(UninstallArguments.Quote("C:\\A B") == "\"C:\\A B\"", "uninstall arguments quote paths with spaces");

            Equal(
                "D:\\Apps\\FlowTask",
                InstallerArguments.InstallLocationFromUninstallCommand(
                    "\"D:\\Apps\\FlowTask\\resources\\FlowTaskUninstall.exe\" /currentuser"
                ),
                "resources uninstall frontend command resolves to the install directory"
            );
            Equal(
                "D:\\Apps\\FlowTask",
                InstallerArguments.InstallLocationFromUninstallCommand(
                    "\"D:\\Apps\\FlowTask\\resources\\FlowTaskUninstallEngine.exe\""
                ),
                "resources NSIS engine command resolves to the install directory"
            );
            Equal(
                "D:\\Apps\\FlowTask",
                InstallerArguments.InstallLocationFromUninstallCommand(
                    "\"D:\\Apps\\FlowTask\\Uninstall 简程 FlowTask.exe\" /currentuser"
                ),
                "legacy root uninstaller command still resolves to the install directory"
            );
            Check(InstallerArguments.IsSafeInstallLocation("C:\\Apps\\FlowTask"), "normal install path is safe");
            Check(!InstallerArguments.IsSafeInstallLocation("C:\\"), "drive root is rejected as an install path");
            Check(!InstallerArguments.IsSafeInstallLocation("C:\\Windows"), "protected Windows folder is rejected");
            Check(!InstallerArguments.IsSafeInstallLocation("C:\\Apps\\..\\Windows"), "traversal install path is rejected");
            Check(!InstallerArguments.IsSafeInstallLocation("relative\\FlowTask"), "relative install path is rejected");
            Check(!InstallerArguments.IsSafeInstallLocation("D:\\Program Files"), "protected Program Files root is rejected");
            Check(
                InstallerArguments.IsInstallationHealthy(true, true, true, true, true, true),
                "complete installation is healthy"
            );
            Check(
                !InstallerArguments.IsInstallationHealthy(true, false, true, true, true, true),
                "missing executable marks the installation damaged"
            );
            Check(
                !InstallerArguments.IsInstallationHealthy(true, true, true, true, false, true),
                "missing version marks the installation damaged"
            );
            Check(
                !InstallerArguments.IsInstallationHealthy(true, true, true, true, true, false),
                "missing uninstall registration marks the installation damaged"
            );

            string safetyDir = Path.Combine(Path.GetTempPath(), "flowtask-safety-tests-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(safetyDir);
            try
            {
                Check(
                    InstallerArguments.IsSafeExistingInstallationLocation(safetyDir),
                    "empty installation directory is safe to repair"
                );
                File.WriteAllText(Path.Combine(safetyDir, "unrelated.txt"), "x");
                Check(
                    !InstallerArguments.IsSafeExistingInstallationLocation(safetyDir),
                    "directory with unrelated files and no ownership evidence is rejected"
                );
                File.WriteAllText(Path.Combine(safetyDir, BuildInfo.ExecutableName), "x");
                Check(
                    InstallerArguments.IsSafeExistingInstallationLocation(safetyDir),
                    "directory containing the FlowTask executable is recognized as owned"
                );
                Check(
                    InstallerArguments.IsSafeExistingInstallationLocation(
                        Path.Combine(safetyDir, "missing-install")
                    ),
                    "missing installation directory is safe to repair"
                );
            }
            finally
            {
                try { Directory.Delete(safetyDir, true); }
                catch { }
            }

            string missingDir = Path.Combine(Path.GetTempPath(), "flowtask-missing-uninstall-" + Guid.NewGuid().ToString("N"));
            UninstallArguments relaxed = new UninstallArguments();
            SetPrivateProperty(relaxed, "InstallLocation", missingDir);
            MethodInfo validate = typeof(UninstallArguments).GetMethod(
                "Validate",
                BindingFlags.Instance | BindingFlags.NonPublic
            );
            validate.Invoke(relaxed, null);
            Check(
                string.IsNullOrEmpty(relaxed.ValidationError),
                "uninstall validation allows a half-uninstalled or missing directory"
            );
            UninstallArguments unsafeArgs = new UninstallArguments();
            SetPrivateProperty(unsafeArgs, "InstallLocation", "C:\\Windows");
            validate.Invoke(unsafeArgs, null);
            Check(
                !string.IsNullOrEmpty(unsafeArgs.ValidationError),
                "uninstall validation rejects protected install locations"
            );

            Check(
                ProgressText.StartsMutation("stop") &&
                    ProgressText.StartsMutation("stage") &&
                    ProgressText.StartsMutation("switch") &&
                    ProgressText.StartsMutation("remove"),
                "mutation phases disable cancellation"
            );
            Check(
                !ProgressText.StartsMutation("prepare") &&
                    !ProgressText.StartsMutation("verify") &&
                    !ProgressText.StartsMutation("finish"),
                "preparation and verification phases remain cancellable"
            );
            Check(
                ProgressText.IsKnownPhase(OperationKind.Update, "wait_exit") &&
                    ProgressText.IsKnownPhase(OperationKind.Update, "stage") &&
                    ProgressText.IsKnownPhase(OperationKind.Install, "extract") &&
                    ProgressText.IsKnownPhase(OperationKind.Uninstall, "remove"),
                "operation-specific progress phases are defined"
            );
            Check(
                ProgressText.ActionLabel("verify", "wait-for-app-exit").Contains("退出") &&
                    ProgressText.ActionLabel("stage", "extract-to-staging").Contains("暂存"),
                "progress action labels describe the current system step"
            );

            string progressDir = Path.Combine(Path.GetTempPath(), "flowtask-progress-tests-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(progressDir);
            try
            {
                string session = new string('a', 32);
                using (ProgressChannel channel = new ProgressChannel(session, progressDir))
                {
                    Check(channel.Start(), "progress channel starts for a valid session");
                    File.AppendAllText(
                        channel.FilePath,
                        "FT1|" + session + "|stage|extract-to-staging|3|10|0\r\n",
                        new System.Text.UTF8Encoding(false)
                    );
                    List<ProgressEvent> events = new List<ProgressEvent>();
                    int count = channel.Poll(delegate(ProgressEvent value) { events.Add(value); });
                    Check(count == 1 && events.Count == 1, "progress channel emits a complete event");
                    Check(
                        events.Count == 1 &&
                            events[0].PhaseId == "stage" &&
                            events[0].ActionId == "extract-to-staging" &&
                            events[0].Done == 3 &&
                            events[0].Total == 10,
                        "progress channel preserves phase, action and measured counts"
                    );
                    Check(channel.Poll(null) == 0, "progress channel does not re-emit consumed events");
                    File.AppendAllText(
                        channel.FilePath,
                        "FT1|" + session + "|verify|bad action|1|2|0\r\n" +
                            "FT1|" + new string('b', 32) + "|stage|wrong-session|1|2|0\r\n" +
                            "FT1|" + session + "|finish|complete|||0\r\n",
                        new System.Text.UTF8Encoding(false)
                    );
                    int second = channel.Poll(null);
                    Check(second == 1, "progress channel ignores malformed and foreign-session events");
                    Check(channel.SawMalformed, "progress channel reports malformed lines");
                }
                string blockedDirectory = Path.Combine(progressDir, "not-a-directory");
                File.WriteAllText(blockedDirectory, "x");
                using (ProgressChannel unavailable = new ProgressChannel(new string('c', 32), blockedDirectory))
                {
                    Check(!unavailable.Start(), "progress channel degrades when its directory cannot be created");
                    Check(unavailable.Degraded, "degraded progress channel is flagged without throwing");
                    Check(unavailable.Poll(null) == 0, "degraded progress channel keeps the operation running");
                }
                bool rejected = false;
                try
                {
                    new ProgressChannel("../not-a-session", progressDir);
                }
                catch (ArgumentException)
                {
                    rejected = true;
                }
                Check(rejected, "progress channel rejects unsafe session identifiers");
            }
            finally
            {
                try { Directory.Delete(progressDir, true); }
                catch { }
            }

            return _failures;
        }

        private static void SetPrivateProperty(object target, string name, object value)
        {
            PropertyInfo property = target.GetType().GetProperty(
                name,
                BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic
            );
            property.GetSetMethod(true).Invoke(target, new object[] { value });
        }

        public static int Main(string[] args)
        {
            string mode = args.Length > 0 ? args[0] : "logic";
            string workDir = args.Length > 1 ? args[1] : Path.GetTempPath();
            if (mode == "logic")
            {
                RunLogicTests();
            }
            else
            {
                RunEngineTests(mode, workDir);
            }
            Console.WriteLine(
                "Installer shell tests (" + mode + "): " +
                (_checks - _failures).ToString(CultureInfo.InvariantCulture) +
                "/" + _checks.ToString(CultureInfo.InvariantCulture) + " passed."
            );
            return _failures == 0 ? 0 : 1;
        }
    }
}
