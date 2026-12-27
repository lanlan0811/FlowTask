using System;
using System.Globalization;
using System.Threading;

internal static class RenderInner
{
    private static int Main(string[] args)
    {
        int sleepMilliseconds = 1800;
        string sleepText = Environment.GetEnvironmentVariable("FLOWTASK_RENDER_INNER_SLEEP_MS");
        int parsedSleep;
        if (
            int.TryParse(sleepText, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsedSleep) &&
            parsedSleep >= 0
        )
        {
            sleepMilliseconds = parsedSleep;
        }
        Thread.Sleep(sleepMilliseconds);
        int exitCode = 0;
        string exitText = Environment.GetEnvironmentVariable("FLOWTASK_RENDER_INNER_EXIT");
        int parsedExit;
        if (int.TryParse(exitText, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsedExit))
        {
            exitCode = parsedExit;
        }
        return exitCode;
    }
}
