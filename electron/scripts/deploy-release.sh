#!/usr/bin/env bash
# FlowTask Release 部署脚本
#
# 用途：webhook 触发后自动拉取代码并部署 latest.json 和安装包到 Nginx 目录
# 使用：由 webhook-server.mjs 自动调用，或手动执行
#
# 环境变量：
#   WEBHOOK_REPO_DIR  Git 仓库本地目录（默认 /opt/flowtask）
#   RELEASES_DIR      Nginx 发布目录（默认 /var/www/flowtask/releases）
#   BACKUP_DIR        备份目录（默认 /var/www/flowtask/backups）
#   LOG_FILE          部署日志文件（默认 /var/log/flowtask-deploy.log）
#   PUBLIC_URL        公开访问 URL 前缀（默认 https://updates.flowtask.app）
#   NOTIFY_URL        失败通知 URL（可选）
#   MAX_BACKUPS       保留备份数量（默认 5）

set -euo pipefail

# ============================================================
# 配置
# ============================================================
REPO_DIR="${WEBHOOK_REPO_DIR:-/opt/flowtask}"
RELEASES_DIR="${RELEASES_DIR:-/var/www/flowtask/releases}"
BACKUP_DIR="${BACKUP_DIR:-/var/www/flowtask/backups}"
LOG_FILE="${LOG_FILE:-/var/log/flowtask-deploy.log}"
PUBLIC_URL="${PUBLIC_URL:-https://updates.flowtask.app}"
NOTIFY_URL="${NOTIFY_URL:-}"
MAX_BACKUPS="${MAX_BACKUPS:-5}"

# 颜色
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
CYAN='\033[0;36m'
NC='\033[0m'

# ============================================================
# 日志函数
# ============================================================
log() {
    local level="$1"
    shift
    local message="$*"
    local timestamp
    timestamp=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
    local line="[${timestamp}] [${level}] ${message}"
    echo -e "${CYAN}[${level}]${NC} ${message}"
    mkdir -p "$(dirname "$LOG_FILE")" 2>/dev/null || true
    echo "$line" >> "$LOG_FILE" 2>/dev/null || true
}

info()  { log "INFO" "$@"; }
ok()    { log "OK" "$@"; }
warn()  { log "WARN" "$@"; }
error() { log "ERROR" "$@"; }

# ============================================================
# 通知函数
# ============================================================
send_notify() {
    local message="$1"
    if [[ -z "$NOTIFY_URL" ]]; then
        return 0
    fi
    local payload
    payload=$(jq -n --arg msg "$message" '{msgtype:"text",text:{content:$msg}}' 2>/dev/null || \
        echo "{\"msgtype\":\"text\",\"text\":{\"content\":\"$message\"}}")
    curl -s -X POST "$NOTIFY_URL" \
        -H "Content-Type: application/json" \
        -d "$payload" > /dev/null 2>&1 || true
}

# ============================================================
# 备份函数
# ============================================================
backup_current_release() {
    if [[ ! -f "$RELEASES_DIR/latest.json" ]]; then
        info "无现有 latest.json，跳过备份"
        return 0
    fi

    local backup_name
    backup_name="release-$(date -u +%Y%m%dT%H%M%SZ)"
    local backup_path="$BACKUP_DIR/$backup_name"

    info "备份当前 release 到: $backup_path"
    mkdir -p "$backup_path"
    cp -r "$RELEASES_DIR"/* "$backup_path/" 2>/dev/null || true
    ok "备份完成"

    # 清理旧备份
    local backup_count
    backup_count=$(ls -1d "$BACKUP_DIR"/release-* 2>/dev/null | wc -l)
    if [[ "$backup_count" -gt "$MAX_BACKUPS" ]]; then
        info "清理旧备份（保留 $MAX_BACKUPS 个）..."
        ls -1dt "$BACKUP_DIR"/release-* | tail -n +$((MAX_BACKUPS + 1)) | xargs rm -rf
        ok "旧备份清理完成"
    fi
}

# ============================================================
# 回滚函数
# ============================================================
rollback() {
    local reason="$1"
    error "部署失败，开始回滚: $reason"

    local latest_backup
    latest_backup=$(ls -1dt "$BACKUP_DIR"/release-* 2>/dev/null | head -n 1 || true)

    if [[ -z "$latest_backup" ]]; then
        error "无可用备份，回滚失败"
        send_notify "FlowTask 部署失败且无备份可回滚\n原因: $reason"
        return 1
    fi

    info "从备份回滚: $latest_backup"
    rm -f "$RELEASES_DIR"/*.exe "$RELEASES_DIR"/latest.json 2>/dev/null || true
    cp -r "$latest_backup"/* "$RELEASES_DIR/" 2>/dev/null || true
    chown -R root:nginx "$RELEASES_DIR" 2>/dev/null || \
        chown -R root:www-data "$RELEASES_DIR" 2>/dev/null || true
    ok "回滚完成"

    send_notify "FlowTask 部署失败已自动回滚\n原因: $reason\n已恢复至: $latest_backup"
}

# ============================================================
# 验证函数
# ============================================================
verify_deployment() {
    info "验证部署..."

    # 1. latest.json 存在
    if [[ ! -f "$RELEASES_DIR/latest.json" ]]; then
        error "latest.json 不存在"
        return 1
    fi

    # 2. JSON 格式正确
    if ! jq empty "$RELEASES_DIR/latest.json" 2>/dev/null; then
        error "latest.json 不是有效的 JSON"
        return 1
    fi

    # 3. 必填字段检查
    local version url sha256
    version=$(jq -r '.version // empty' "$RELEASES_DIR/latest.json")
    url=$(jq -r '.url // empty' "$RELEASES_DIR/latest.json")
    sha256=$(jq -r '.sha256 // empty' "$RELEASES_DIR/latest.json")

    if [[ -z "$version" || -z "$url" || -z "$sha256" ]]; then
        error "latest.json 必填字段缺失（version=$version, url=$url, sha256=$sha256）"
        return 1
    fi
    ok "latest.json 字段完整: version=$version"

    # 4. 安装包文件存在
    local installer_filename
    installer_filename=$(basename "$url")
    local installer_path="$RELEASES_DIR/$installer_filename"

    if [[ ! -f "$installer_path" ]]; then
        error "安装包不存在: $installer_path"
        return 1
    fi

    # 5. SHA256 校验
    local actual_sha256
    actual_sha256=$(sha256sum "$installer_path" | awk '{print $1}')
    if [[ "$actual_sha256" != "$sha256" ]]; then
        error "SHA256 校验失败: 期望=$sha256, 实际=$actual_sha256"
        return 1
    fi
    ok "SHA256 校验通过"

    # 6. HTTPS 访问验证（仅当 curl 可用时）
    if command -v curl &>/dev/null; then
        local http_code
        http_code=$(curl -s -o /dev/null -w "%{http_code}" \
            --max-time 10 \
            "$PUBLIC_URL/releases/latest.json" 2>/dev/null || echo "000")
        if [[ "$http_code" != "200" ]]; then
            warn "HTTPS 访问验证未通过（HTTP $http_code），可能是 Nginx 未启动或域名未配置"
        else
            ok "HTTPS 访问验证通过（HTTP 200）"
        fi
    fi

    ok "部署验证完成"
    return 0
}

# ============================================================
# 主流程
# ============================================================
main() {
    local start_time
    start_time=$(date +%s)

    info "━━━ FlowTask Release 部署开始 ━━━"
    info "事件: ${WEBHOOK_EVENT:-manual}"
    info "原因: ${WEBHOOK_REASON:-manual-trigger}"
    info "仓库目录: $REPO_DIR"
    info "发布目录: $RELEASES_DIR"
    info ""

    # ------------------------------------------------------------
    # Step 1: 检查环境
    # ------------------------------------------------------------
    if ! command -v jq &>/dev/null; then
        error "jq 未安装，请先安装: sudo apt install jq"
        exit 1
    fi

    if [[ ! -d "$REPO_DIR/.git" ]]; then
        error "仓库目录不是 Git 仓库: $REPO_DIR"
        send_notify "FlowTask 部署失败: 仓库目录无效 $REPO_DIR"
        exit 1
    fi

    # ------------------------------------------------------------
    # Step 2: 备份当前 release
    # ------------------------------------------------------------
    backup_current_release || warn "备份失败，继续部署"

    # ------------------------------------------------------------
    # Step 3: 拉取最新代码
    # ------------------------------------------------------------
    info "拉取最新代码..."
    cd "$REPO_DIR"
    if ! git fetch --all --prune 2>&1 | tee -a "$LOG_FILE"; then
        rollback "git fetch 失败"
        exit 1
    fi

    local current_branch
    current_branch=$(git rev-parse --abbrev-ref HEAD)
    if ! git pull origin "$current_branch" 2>&1 | tee -a "$LOG_FILE"; then
        rollback "git pull 失败"
        exit 1
    fi
    ok "代码拉取完成"

    # ------------------------------------------------------------
    # Step 4: 检查源文件
    # ------------------------------------------------------------
    local source_releases_dir="$REPO_DIR/releases"
    if [[ ! -d "$source_releases_dir" ]]; then
        # 尝试 docs/updates/latest.json 作为源
        if [[ -f "$REPO_DIR/docs/updates/latest.json" ]]; then
            source_releases_dir="$REPO_DIR/docs/updates"
            warn "使用 docs/updates 作为源目录（标准做法应在仓库根目录创建 releases/）"
        else
            rollback "源 release 目录不存在: $source_releases_dir"
            exit 1
        fi
    fi

    if [[ ! -f "$source_releases_dir/latest.json" ]]; then
        rollback "源 latest.json 不存在: $source_releases_dir/latest.json"
        exit 1
    fi
    ok "源 latest.json 存在"

    # 读取源 latest.json 信息
    local source_version source_url source_sha256
    source_version=$(jq -r '.version' "$source_releases_dir/latest.json")
    source_url=$(jq -r '.url' "$source_releases_dir/latest.json")
    source_sha256=$(jq -r '.sha256' "$source_releases_dir/latest.json")

    info "源版本: $source_version"
    info "源 URL: $source_url"

    # ------------------------------------------------------------
    # Step 5: 检查安装包文件
    # ------------------------------------------------------------
    local installer_filename
    installer_filename=$(basename "$source_url")
    local source_installer_path

    # 检查多个可能的源路径
    for path in \
        "$source_releases_dir/$installer_filename" \
        "$REPO_DIR/releases/$installer_filename" \
        "$REPO_DIR/dist/$installer_filename" \
        "$REPO_DIR/build/$installer_filename"; do
        if [[ -f "$path" ]]; then
            source_installer_path="$path"
            break
        fi
    done

    if [[ -z "$source_installer_path" ]]; then
        rollback "安装包文件不存在: $installer_filename"
        exit 1
    fi
    ok "源安装包: $source_installer_path"

    # 校验源安装包 SHA256
    local source_actual_sha256
    source_actual_sha256=$(sha256sum "$source_installer_path" | awk '{print $1}')
    if [[ "$source_actual_sha256" != "$source_sha256" ]]; then
        rollback "源安装包 SHA256 不匹配: 期望=$source_sha256, 实际=$source_actual_sha256"
        exit 1
    fi
    ok "源安装包 SHA256 校验通过"

    # ------------------------------------------------------------
    # Step 6: 部署文件到 Nginx 目录
    # ------------------------------------------------------------
    info "部署文件到: $RELEASES_DIR"
    mkdir -p "$RELEASES_DIR"

    # 复制 latest.json
    cp -f "$source_releases_dir/latest.json" "$RELEASES_DIR/latest.json"

    # 复制安装包（仅当目标文件不存在或 SHA256 不同时复制）
    local target_installer_path="$RELEASES_DIR/$installer_filename"
    if [[ -f "$target_installer_path" ]]; then
        local target_sha256
        target_sha256=$(sha256sum "$target_installer_path" | awk '{print $1}')
        if [[ "$target_sha256" == "$source_actual_sha256" ]]; then
            info "目标安装包已存在且 SHA256 一致，跳过复制"
        else
            cp -f "$source_installer_path" "$target_installer_path"
        fi
    else
        cp -f "$source_installer_path" "$target_installer_path"
    fi
    ok "文件复制完成"

    # ------------------------------------------------------------
    # Step 7: 设置权限
    # ------------------------------------------------------------
    info "设置权限..."
    chown -R root:nginx "$RELEASES_DIR" 2>/dev/null || \
        chown -R root:www-data "$RELEASES_DIR" 2>/dev/null || true
    find "$RELEASES_DIR" -type d -exec chmod 755 {} \;
    find "$RELEASES_DIR" -type f -exec chmod 644 {} \;
    ok "权限设置完成"

    # ------------------------------------------------------------
    # Step 8: 验证部署
    # ------------------------------------------------------------
    if ! verify_deployment; then
        rollback "部署验证失败"
        exit 1
    fi

    # ------------------------------------------------------------
    # Step 9: 完成
    # ------------------------------------------------------------
    local end_time elapsed
    end_time=$(date +%s)
    elapsed=$((end_time - start_time))

    info ""
    info "━━━ 部署完成 ━━━"
    info "版本: $source_version"
    info "安装包: $installer_filename"
    info "耗时: ${elapsed}s"
    info "时间: $(date -u +'%Y-%m-%dT%H:%M:%SZ')"

    send_notify "FlowTask 新版本部署成功\n版本: $source_version\n安装包: $installer_filename\n耗时: ${elapsed}s"

    exit 0
}

# 执行主流程
main "$@"
