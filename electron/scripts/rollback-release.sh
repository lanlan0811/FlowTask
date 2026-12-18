#!/usr/bin/env bash
# FlowTask Release 回滚脚本
#
# 用途：手动回滚到上一个 release 版本
# 使用：sudo bash electron/scripts/rollback-release.sh [backup-name]
#
# 不传 backup-name 时回滚到最近一次备份
# 传入 backup-name 时回滚到指定备份（如 release-20260704T100000Z）

set -euo pipefail

# ============================================================
# 配置
# ============================================================
RELEASES_DIR="${RELEASES_DIR:-/var/www/flowtask/releases}"
BACKUP_DIR="${BACKUP_DIR:-/var/www/flowtask/backups}"
LOG_FILE="${LOG_FILE:-/var/log/flowtask-deploy.log}"

# 颜色
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
CYAN='\033[0;36m'
NC='\033[0m'

info()  { echo -e "${CYAN}[INFO]${NC} $*"; }
ok()    { echo -e "${GREEN}[OK]${NC} $*"; }
warn()  { echo -e "${YELLOW}[WARN]${NC} $*"; }
error() { echo -e "${RED}[ERROR]${NC} $*"; }

# ============================================================
# 检查 root 权限
# ============================================================
if [[ $EUID -ne 0 ]]; then
    error "此脚本需要 root 权限运行，请使用 sudo"
    exit 1
fi

# ============================================================
# 列出可用备份
# ============================================================
list_backups() {
    info "可用备份列表（按时间倒序）："
    local backups
    backups=$(ls -1dt "$BACKUP_DIR"/release-* 2>/dev/null || true)
    if [[ -z "$backups" ]]; then
        warn "无可用备份"
        return 1
    fi
    local idx=1
    while IFS= read -r backup; do
        local name
        name=$(basename "$backup")
        local timestamp
        timestamp=$(stat -c %y "$backup" 2>/dev/null | cut -d. -f1 || echo "unknown")
        local version=""
        if [[ -f "$backup/latest.json" ]]; then
            version=$(jq -r '.version // "unknown"' "$backup/latest.json" 2>/dev/null || echo "unknown")
        fi
        echo -e "  ${GREEN}$idx${NC}. $name  (version: $version, time: $timestamp)"
        ((idx++))
    done <<< "$backups"
    return 0
}

# ============================================================
# 回滚函数
# ============================================================
rollback_to() {
    local target_backup="$1"

    # 解析目标备份路径
    local backup_path
    if [[ "$target_backup" =~ ^/ ]]; then
        backup_path="$target_backup"
    elif [[ "$target_backup" =~ ^release- ]]; then
        backup_path="$BACKUP_DIR/$target_backup"
    else
        backup_path="$BACKUP_DIR/release-$target_backup"
    fi

    if [[ ! -d "$backup_path" ]]; then
        error "备份不存在: $backup_path"
        list_backups
        exit 1
    fi

    if [[ ! -f "$backup_path/latest.json" ]]; then
        error "备份中无 latest.json: $backup_path"
        exit 1
    fi

    local backup_version
    backup_version=$(jq -r '.version' "$backup_path/latest.json")
    info "回滚目标版本: $backup_version"
    info "回滚目标路径: $backup_path"

    # 备份当前版本（防止回滚后需要再次回滚）
    if [[ -f "$RELEASES_DIR/latest.json" ]]; then
        local current_version
        current_version=$(jq -r '.version' "$RELEASES_DIR/latest.json")
        local pre_rollback_backup="$BACKUP_DIR/pre-rollback-$(date -u +%Y%m%dT%H%M%SZ)"
        info "备份当前版本（v$current_version）到: $pre_rollback_backup"
        mkdir -p "$pre_rollback_backup"
        cp -r "$RELEASES_DIR"/* "$pre_rollback_backup/" 2>/dev/null || true
    fi

    # 执行回滚
    info "执行回滚..."
    rm -f "$RELEASES_DIR"/*.exe "$RELEASES_DIR"/latest.json 2>/dev/null || true
    cp -r "$backup_path"/* "$RELEASES_DIR/" 2>/dev/null || true

    # 设置权限
    chown -R root:nginx "$RELEASES_DIR" 2>/dev/null || \
        chown -R root:www-data "$RELEASES_DIR" 2>/dev/null || true
    find "$RELEASES_DIR" -type d -exec chmod 755 {} \;
    find "$RELEASES_DIR" -type f -exec chmod 644 {} \;

    # 验证
    if [[ ! -f "$RELEASES_DIR/latest.json" ]]; then
        error "回滚后 latest.json 不存在"
        exit 1
    fi

    local rolled_back_version
    rolled_back_version=$(jq -r '.version' "$RELEASES_DIR/latest.json")

    # 记录日志
    local timestamp
    timestamp=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
    echo "[${timestamp}] [INFO] 手动回滚到版本 $rolled_back_version (备份: $(basename "$backup_path"))" >> "$LOG_FILE" 2>/dev/null || true

    ok "━━━ 回滚完成 ━━━"
    ok "当前版本: $rolled_back_version"
    ok "回滚时间: $timestamp"
}

# ============================================================
# 主流程
# ============================================================
main() {
    info "━━━ FlowTask Release 回滚 ━━━"
    info "发布目录: $RELEASES_DIR"
    info "备份目录: $BACKUP_DIR"
    echo ""

    # 检查备份目录
    if [[ ! -d "$BACKUP_DIR" ]]; then
        error "备份目录不存在: $BACKUP_DIR"
        exit 1
    fi

    # 不传参数时列出备份并回滚到最近一次
    if [[ $# -eq 0 ]]; then
        info "未指定回滚目标，将回滚到最近一次备份"
        echo ""
        if ! list_backups; then
            exit 1
        fi
        echo ""

        local latest_backup
        latest_backup=$(ls -1dt "$BACKUP_DIR"/release-* 2>/dev/null | head -n 1 || true)
        if [[ -z "$latest_backup" ]]; then
            error "无可用备份"
            exit 1
        fi

        info "即将回滚到: $(basename "$latest_backup")"
        read -p "确认回滚？(y/N) " confirm
        if [[ "$confirm" != "y" && "$confirm" != "Y" ]]; then
            warn "已取消"
            exit 0
        fi

        rollback_to "$latest_backup"
    else
        # 传入备份名称或路径
        rollback_to "$1"
    fi
}

main "$@"
