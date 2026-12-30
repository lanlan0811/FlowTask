using System;
using System.Collections.Generic;

namespace FlowTaskInstaller
{
    internal enum InstallMode
    {
        CurrentUser,
        AllUsers
    }

    internal enum OperationKind
    {
        Install,
        Update,
        Repair,
        Uninstall
    }

    internal static class ProgressText
    {
        public static readonly string[] InstallPhases = new string[]
        {
            "prepare",
            "verify",
            "stop",
            "extract",
            "register",
            "finish"
        };

        public static readonly string[] UpdatePhases = new string[]
        {
            "prepare",
            "verify",
            "wait_exit",
            "stop",
            "stage",
            "switch",
            "register",
            "finish"
        };

        public static readonly string[] UninstallPhases = new string[]
        {
            "prepare",
            "stop",
            "remove",
            "cleanup",
            "finish"
        };

        public static string[] PhasesFor(OperationKind kind)
        {
            if (kind == OperationKind.Uninstall) return UninstallPhases;
            if (kind == OperationKind.Install) return InstallPhases;
            return UpdatePhases;
        }

        public static string PhaseLabel(string phaseId)
        {
            switch (phaseId)
            {
                case "prepare": return "准备";
                case "verify": return "校验";
                case "wait_exit": return "等待应用退出";
                case "stop": return "停止占用";
                case "extract": return "解压";
                case "stage": return "暂存新版本";
                case "switch": return "切换程序目录";
                case "register": return "登记与快捷方式";
                case "remove": return "移除程序文件";
                case "cleanup": return "清理快捷方式与登记";
                case "finish": return "收尾";
                default: return "处理中";
            }
        }

        public static string ActionLabel(string phaseId, string actionId)
        {
            switch (actionId)
            {
                case "prepare-temp": return "正在准备临时目录…";
                case "validate-inner": return "正在校验内层安装器完整性…";
                case "update-validated": return "已校验现有安装、磁盘空间与目录权限。";
                case "wait-for-app-exit": return "安装程序已就绪，正在等待 FlowTask 正常退出…";
                case "stop-app-and-bridge": return "正在停止 FlowTask 与占用文件的 MCP 桥…";
                case "extract-payload": return "正在解压 FlowTask 程序文件…";
                case "extract-to-staging": return "正在把新版本直接解压到同卷暂存目录…";
                case "extract-finished": return "程序文件已解压，正在继续后续步骤…";
                case "extract-complete": return "暂存解压完成，正在核对文件清单与关键文件…";
                case "rename-install-directory": return "正在通过同卷重命名切换新旧版本…";
                case "rename-complete": return "目录切换完成，正在核对新版本…";
                case "register-and-shortcuts": return "正在写入卸载登记与快捷方式…";
                case "registry-and-shortcuts": return "正在更新卸载登记与快捷方式…";
                case "complete": return "操作已完成。";
                case "uninstall-validated": return "已核对安装位置、安装类型与卸载引擎。";
                case "remove-program-files": return "正在移除 FlowTask 程序文件…";
                case "cleanup-shortcuts-and-registry": return "正在清理快捷方式与卸载登记…";
                case "cleanup-temp": return "正在清理临时文件…";
                default: return "正在" + PhaseLabel(phaseId) + "…";
            }
        }

        public static bool IsKnownPhase(OperationKind kind, string phaseId)
        {
            string[] phases = PhasesFor(kind);
            for (int index = 0; index < phases.Length; index++)
            {
                if (string.Equals(phases[index], phaseId, StringComparison.Ordinal)) return true;
            }
            return false;
        }

        public static bool StartsMutation(string phaseId)
        {
            // Once the engine starts stopping processes or touching program
            // files there is no safe cancellation point.
            return phaseId == "stop" ||
                phaseId == "extract" ||
                phaseId == "stage" ||
                phaseId == "switch" ||
                phaseId == "remove";
        }
    }
}
