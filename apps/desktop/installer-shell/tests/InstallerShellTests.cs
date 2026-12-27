using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;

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
                        Equal(
                            expectedArguments,
                            InstallerArguments.ExtractRawArguments(lines[0]),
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

            return _failures;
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
