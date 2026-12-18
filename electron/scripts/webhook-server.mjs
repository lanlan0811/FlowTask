#!/usr/bin/env node
/**
 * FlowTask Release Webhook 接收端
 *
 * 用途：接收 GitHub/Gitea/GitLab 的 webhook 推送，自动触发部署脚本
 * 端点：POST /webhook/flowtask-release
 *
 * 功能：
 *   1. 校验 webhook 签名（X-Hub-Signature-256 / X-Gitea-Signature / X-Gitlab-Token）
 *   2. IP 白名单过滤（GitHub/Gitea/GitLab IP 段）
 *   3. 仅处理 release published 或 push 到 release 分支事件
 *   4. 触发 deploy-release.sh 部署脚本
 *   5. 记录请求日志
 *   6. 部署失败时发送通知
 *
 * 启动：
 *   node electron/scripts/webhook-server.mjs
 *
 * 环境变量：
 *   WEBHOOK_PORT          监听端口（默认 7777）
 *   WEBHOOK_SECRET        webhook 签名密钥（必填，与 Git 平台配置一致）
 *   WEBHOOK_DEPLOY_SCRIPT 部署脚本路径（默认 electron/scripts/deploy-release.sh）
 *   WEBHOOK_LOG_FILE      日志文件路径（默认 /var/log/flowtask-webhook.log）
 *   WEBHOOK_NOTIFY_URL    通知 webhook URL（可选，企业微信/钉钉/Telegram）
 *   WEBHOOK_IP_WHITELIST  IP 白名单（逗号分隔，可选，默认允许 GitHub IP 段）
 *   WEBHOOK_REPO_DIR      Git 仓库本地目录（用于 git pull）
 */

import { createServer } from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ============================================================
// 配置
// ============================================================
const CONFIG = {
  port: parseInt(process.env.WEBHOOK_PORT || '7777', 10),
  secret: process.env.WEBHOOK_SECRET || '',
  deployScript: process.env.WEBHOOK_DEPLOY_SCRIPT
    || resolve(__dirname, 'deploy-release.sh'),
  logFile: process.env.WEBHOOK_LOG_FILE || '/var/log/flowtask-webhook.log',
  notifyUrl: process.env.WEBHOOK_NOTIFY_URL || '',
  repoDir: process.env.WEBHOOK_REPO_DIR || '/opt/flowtask',
  // IP 白名单（GitHub Meta API + 常见 Gitea 自建服务器 IP）
  // 留空表示不限制 IP（仅靠签名校验）
  ipWhitelist: (process.env.WEBHOOK_IP_WHITELIST || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  // 仅处理这些事件
  allowedEvents: ['release', 'push'],
  // 仅处理 release published 或 push 到这些分支
  releaseBranches: ['release', 'main', 'master'],
};

// GitHub 官方 IP 段（部分常见段，完整列表见 https://api.github.com/meta）
const GITHUB_IP_RANGES = [
  '192.30.252.0/22',
  '185.199.108.0/22',
  '140.82.112.0/20',
  '143.55.64.0/20',
  '207.97.227.0/24',
];

// 颜色输出
const colors = {
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  gray: (s) => `\x1b[90m${s}\x1b[0m`,
};

// ============================================================
// 日志
// ============================================================
function log(level, message, extra = '') {
  const timestamp = new Date().toISOString();
  const line = `[${timestamp}] [${level.toUpperCase()}] ${message}${extra ? ' ' + extra : ''}`;
  console.log(line);
  try {
    mkdirSync(dirname(CONFIG.logFile), { recursive: true });
    appendFileSync(CONFIG.logFile, line + '\n');
  } catch (err) {
    // 日志写入失败不影响主流程
    console.error(colors.yellow(`⚠ 日志写入失败: ${err.message}`));
  }
}

// ============================================================
// IP 白名单校验
// ============================================================

/**
 * IPv4 CIDR 匹配
 */
function ipInCidr(ip, cidr) {
  const [range, bits = '32'] = cidr.split('/');
  const mask = ~((1 << (32 - parseInt(bits, 10))) - 1) >>> 0;
  const ipInt = ip.split('.').reduce((acc, octet) => (acc << 8) + parseInt(octet, 10) >>> 0, 0);
  const rangeInt = range.split('.').reduce((acc, octet) => (acc << 8) + parseInt(octet, 10) >>> 0, 0);
  return (ipInt & mask) === (rangeInt & mask);
}

/**
 * 校验请求 IP 是否在白名单中
 */
function isIpAllowed(ip) {
  // 白名单为空时，允许所有 IP（依赖签名校验）
  if (CONFIG.ipWhitelist.length === 0) return true;
  // 本地回环地址始终允许
  if (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') return true;
  // 检查显式 IP
  if (CONFIG.ipWhitelist.includes(ip)) return true;
  // 检查 GitHub IP 段
  for (const cidr of GITHUB_IP_RANGES) {
    if (ipInCidr(ip, cidr)) return true;
  }
  return false;
}

/**
 * 从请求中提取真实 IP（支持代理转发）
 */
function getClientIp(req) {
  const xForwardedFor = req.headers['x-forwarded-for'];
  if (xForwardedFor) {
    return xForwardedFor.split(',')[0].trim();
  }
  const xRealIp = req.headers['x-real-ip'];
  if (xRealIp) return xRealIp.trim();
  return req.socket.remoteAddress?.replace('::ffff:', '') || 'unknown';
}

// ============================================================
// 签名校验
// ============================================================

/**
 * 计算 HMAC-SHA256 签名
 */
function computeSignature(secret, payload) {
  return `sha256=${createHmac('sha256', secret).update(payload).digest('hex')}`;
}

/**
 * 安全比较字符串（防止时序攻击）
 */
function safeCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * 校验 webhook 签名（支持 GitHub / Gitea / GitLab）
 */
function verifySignature(req, rawBody) {
  if (!CONFIG.secret) {
    log('warn', 'WEBHOOK_SECRET 未配置，跳过签名校验（不安全，仅用于开发环境）');
    return true;
  }

  // GitHub: X-Hub-Signature-256
  const githubSig = req.headers['x-hub-signature-256'];
  if (githubSig) {
    const expected = computeSignature(CONFIG.secret, rawBody);
    return safeCompare(githubSig, expected);
  }

  // Gitea: X-Gitea-Signature（SHA256 HMAC，无前缀）
  const giteaSig = req.headers['x-gitea-signature'];
  if (giteaSig) {
    const expected = createHmac('sha256', CONFIG.secret).update(rawBody).digest('hex');
    return safeCompare(giteaSig, expected);
  }

  // GitLab: X-Gitlab-Token（直接 token 比对，非 HMAC）
  const gitlabToken = req.headers['x-gitlab-token'];
  if (gitlabToken) {
    return safeCompare(gitlabToken, CONFIG.secret);
  }

  log('warn', '未找到签名头，请求被拒绝');
  return false;
}

// ============================================================
// 事件处理
// ============================================================

/**
 * 解析 webhook 事件类型和触发条件
 */
function parseEvent(req, payload) {
  const eventType = req.headers['x-github-event']
    || req.headers['x-gitea-event']
    || payload.event_name // GitLab
    || '';
  const result = { eventType, shouldDeploy: false, reason: '' };

  // release 事件：仅处理 published
  if (eventType === 'release') {
    const action = payload.action || payload.action; // GitHub: published/unpublished/etc.
    if (action === 'published' || action === 'create') {
      result.shouldDeploy = true;
      result.reason = `release ${action}`;
    } else {
      result.reason = `release action=${action}（忽略）`;
    }
    return result;
  }

  // push 事件：检查分支
  if (eventType === 'push') {
    const ref = payload.ref || '';
    const branch = ref.replace('refs/heads/', '');
    if (CONFIG.releaseBranches.includes(branch)) {
      result.shouldDeploy = true;
      result.reason = `push to ${branch}`;
    } else {
      result.reason = `push to ${branch}（非 release 分支，忽略）`;
    }
    return result;
  }

  result.reason = `event=${eventType}（不处理）`;
  return result;
}

/**
 * 触发部署脚本
 */
function triggerDeploy(payload, eventInfo) {
  return new Promise((resolve) => {
    const args = [CONFIG.deployScript];
    // 传递事件信息作为环境变量
    const env = {
      ...process.env,
      WEBHOOK_EVENT: eventInfo.eventType,
      WEBHOOK_REASON: eventInfo.reason,
      WEBHOOK_REPO_DIR: CONFIG.repoDir,
    };

    log('info', `触发部署脚本: ${CONFIG.deployScript}`);

    execFile('bash', args, { env, timeout: 5 * 60 * 1000 }, (error, stdout, stderr) => {
      if (error) {
        log('error', `部署失败: ${error.message}`, stderr);
        resolve({ success: false, error: error.message, stdout, stderr });
      } else {
        log('info', '部署成功', stdout.split('\n').slice(-3).join(' | '));
        resolve({ success: true, stdout, stderr });
      }
    });
  });
}

/**
 * 发送失败通知
 */
async function sendNotification(message) {
  if (!CONFIG.notifyUrl) {
    log('info', '未配置通知 URL，跳过通知');
    return;
  }

  try {
    const payload = JSON.stringify({
      msgtype: 'text',
      text: { content: `FlowTask Webhook 部署失败通知\n${message}` },
    });
    const url = new URL(CONFIG.notifyUrl);
    const lib = url.protocol === 'https:' ? await import('node:https') : await import('node:http');
    const req = lib.request(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
      timeout: 10000,
    }, (res) => {
      log('info', `通知发送完成: HTTP ${res.statusCode}`);
    });
    req.on('error', (err) => log('error', `通知发送失败: ${err.message}`));
    req.write(payload);
    req.end();
  } catch (err) {
    log('error', `通知发送异常: ${err.message}`);
  }
}

// ============================================================
// HTTP 服务器
// ============================================================
const server = createServer(async (req, res) => {
  // 仅处理 POST /webhook/flowtask-release
  if (req.method !== 'POST' || req.url !== '/webhook/flowtask-release') {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', service: 'flowtask-webhook' }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
    return;
  }

  const clientIp = getClientIp(req);
  log('info', `收到 webhook 请求: IP=${clientIp}`);

  // 1. IP 白名单校验
  if (!isIpAllowed(clientIp)) {
    log('warn', `IP 不在白名单: ${clientIp}，拒绝请求`);
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'IP not allowed' }));
    return;
  }

  // 2. 读取请求体
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', async () => {
    const rawBody = Buffer.concat(chunks).toString('utf-8');

    // 3. 签名校验
    if (!verifySignature(req, rawBody)) {
      log('error', '签名校验失败，拒绝请求');
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid signature' }));
      return;
    }

    // 4. 解析 payload
    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch (err) {
      log('error', `JSON 解析失败: ${err.message}`);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid JSON' }));
      return;
    }

    // 5. 事件过滤
    const eventInfo = parseEvent(req, payload);
    log('info', `事件: ${eventInfo.eventType}, ${eventInfo.reason}`);

    if (!eventInfo.shouldDeploy) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ignored', reason: eventInfo.reason }));
      return;
    }

    // 6. 触发部署（异步执行，先返回响应）
    res.writeHead(202, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'accepted',
      message: 'Deployment triggered',
      event: eventInfo.reason,
    }));

    // 异步执行部署
    try {
      const result = await triggerDeploy(payload, eventInfo);
      if (!result.success) {
        const message = `事件: ${eventInfo.reason}\n错误: ${result.error}\nstderr: ${result.stderr?.slice(0, 500)}`;
        await sendNotification(message);
      }
    } catch (err) {
      log('error', `部署异常: ${err.message}`);
      await sendNotification(`部署异常: ${err.message}`);
    }
  });

  req.on('error', (err) => {
    log('error', `请求错误: ${err.message}`);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Internal error' }));
  });
});

// ============================================================
// 启动
// ============================================================
function start() {
  if (!CONFIG.secret) {
    console.log(colors.yellow('⚠ 警告: WEBHOOK_SECRET 未配置，签名校验将被跳过（仅用于开发环境）'));
    console.log(colors.yellow('  生产环境请务必配置 WEBHOOK_SECRET 环境变量'));
    console.log('');
  }

  server.listen(CONFIG.port, '0.0.0.0', () => {
    console.log(colors.cyan('━━━ FlowTask Webhook Server ━━━'));
    console.log(colors.gray(`监听端口: ${CONFIG.port}`));
    console.log(colors.gray(`端点: POST /webhook/flowtask-release`));
    console.log(colors.gray(`部署脚本: ${CONFIG.deployScript}`));
    console.log(colors.gray(`日志文件: ${CONFIG.logFile}`));
    console.log(colors.gray(`仓库目录: ${CONFIG.repoDir}`));
    console.log(colors.gray(`通知 URL: ${CONFIG.notifyUrl || '(未配置)'}`));
    console.log(colors.gray(`IP 白名单: ${CONFIG.ipWhitelist.length > 0 ? CONFIG.ipWhitelist.join(', ') : '(仅依赖签名校验)'}`));
    console.log(colors.gray(`release 分支: ${CONFIG.releaseBranches.join(', ')}`));
    console.log(colors.green('✓ 服务已启动'));
    console.log('');
    log('info', `Webhook server started on port ${CONFIG.port}`);
  });

  // 优雅关闭
  process.on('SIGINT', () => {
    log('info', '收到 SIGINT，正在关闭...');
    server.close(() => {
      console.log(colors.yellow('服务已关闭'));
      process.exit(0);
    });
  });

  process.on('SIGTERM', () => {
    log('info', '收到 SIGTERM，正在关闭...');
    server.close(() => {
      console.log(colors.yellow('服务已关闭'));
      process.exit(0);
    });
  });

  process.on('uncaughtException', (err) => {
    log('error', `未捕获异常: ${err.stack || err.message}`);
  });

  process.on('unhandledRejection', (reason) => {
    log('error', `未处理的 Promise 拒绝: ${reason}`);
  });
}

start();
