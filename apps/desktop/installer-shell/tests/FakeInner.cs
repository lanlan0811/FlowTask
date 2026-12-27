using System;
using System.Globalization;
using System.IO;
using System.Threading;

internal static class FakeInner
{
    private static int Main(string[] args)
    {
        string logPath = Environment.GetEnvironmentVariable("FLOWTASK_FAKE_INNER_LOG");
        if (!string.IsNullOrEmpty(logPath))
        {
            File.WriteAllText(
                logPath,
                (Environment.CommandLine ?? string.Empty) + "\n" + Environment.CurrentDirectory,
                new System.Text.UTF8Encoding(false)
            );
        }
        string sleepText = Environment.GetEnvironmentVariable("FLOWTASK_FAKE_INNER_SLEEP_MS");
        int sleepMilliseconds;
        if (
            int.TryParse(sleepText, NumberStyles.Integer, CultureInfo.InvariantCulture, out sleepMilliseconds) &&
            sleepMilliseconds > 0
        )
        {
            Thread.Sleep(sleepMilliseconds);
        }
        string exitText = Environment.GetEnvironmentVariable("FLOWTASK_FAKE_INNER_EXIT");
        int exitCode;
        if (
            int.TryParse(exitText, NumberStyles.Integer, CultureInfo.InvariantCulture, out exitCode)
        )
        {
            return exitCode;
        }
        return 0;
    }
}
