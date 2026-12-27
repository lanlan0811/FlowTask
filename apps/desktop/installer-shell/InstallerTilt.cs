using System;

namespace FlowTaskInstaller
{
    /// <summary>
    /// Bounds the main-frame depth tilt: axis edges reach 5 degrees and the combined
    /// rotation magnitude is capped at 5 degrees. Non-finite input resets to level.
    /// </summary>
    internal static class InstallerTilt
    {
        public const double MaxDegrees = 5.0;

        public static void Compute(
            double normalizedX,
            double normalizedY,
            out double rotateX,
            out double rotateY
        )
        {
            double x = ClampUnit(normalizedX);
            double y = ClampUnit(normalizedY);
            rotateX = -y * MaxDegrees;
            rotateY = x * MaxDegrees;
            double magnitude = Math.Sqrt(rotateX * rotateX + rotateY * rotateY);
            if (magnitude > MaxDegrees)
            {
                double scale = MaxDegrees / magnitude;
                rotateX *= scale;
                rotateY *= scale;
            }
        }

        public static double ClampUnit(double value)
        {
            if (double.IsNaN(value) || double.IsInfinity(value)) return 0;
            if (value > 1.0) return 1.0;
            if (value < -1.0) return -1.0;
            return value;
        }
    }
}
