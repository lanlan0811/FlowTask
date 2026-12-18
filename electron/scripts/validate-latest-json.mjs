#!/usr/bin/env node
/**
 * FlowTask latest.json 校验脚本
 *
 * 用途：校验 latest.json 文件是否符合规范
 * 用法：
 *   node electron/scripts/validate-latest-json.mjs [path/to/latest.json]
 *
 * 不传参数时默认校验 docs/updates/latest.example.json
 *
 * 校验内容：
 *   1. JSON 语法正确性
 *   2. 必填字段完整性
 *   3. version 字段符合 semver 规范
 *   4. sha256 字段为 64 位小写十六进制
 *   5. url 字段为 HTTPS 协议
 *   6. releaseDate 字段为 ISO 8601 UTC 格式
 *   7. isCritical 字段为布尔值
 */

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// 颜色输出（兼容无 TTY 环境）
const colors = {
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  gray: (s) => `\x1b[90m${s}\x1b[0m`,
};

const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const ISO_8601_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

const REQUIRED_FIELDS = ['version', 'releaseDate', 'url', 'sha256', 'releaseNotes', 'isCritical'];
const OPTIONAL_FIELDS = ['minRequiredVersion', 'signature'];

/**
 * 校验 latest.json 内容
 * @param {any} data 解析后的 JSON 数据
 * @returns {{ valid: boolean, errors: string[], warnings: string[] }}
 */
function validate(data) {
  const errors = [];
  const warnings = [];

  // 1. 类型检查
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    errors.push('根节点必须为 JSON 对象');
    return { valid: false, errors, warnings };
  }

  // 2. 必填字段检查
  for (const field of REQUIRED_FIELDS) {
    if (!(field in data)) {
      errors.push(`缺少必填字段: ${field}`);
    }
  }

  // 如果缺少必填字段，后续校验跳过
  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  // 3. version 字段校验
  if (typeof data.version !== 'string') {
    errors.push('version 必须为字符串');
  } else if (!SEMVER_PATTERN.test(data.version)) {
    errors.push(`version "${data.version}" 不符合 semver 规范（格式应为 x.y.z）`);
  } else if (data.version.startsWith('v') || data.version.startsWith('V')) {
    errors.push(`version "${data.version}" 不允许 v 前缀`);
  }

  // 4. releaseDate 字段校验
  if (typeof data.releaseDate !== 'string') {
    errors.push('releaseDate 必须为字符串');
  } else if (!ISO_8601_UTC_PATTERN.test(data.releaseDate)) {
    errors.push(`releaseDate "${data.releaseDate}" 不符合 ISO 8601 UTC 格式（应为 YYYY-MM-DDTHH:mm:ssZ）`);
  } else {
    const date = new Date(data.releaseDate);
    if (Number.isNaN(date.getTime())) {
      errors.push(`releaseDate "${data.releaseDate}" 不是有效的日期`);
    }
  }

  // 5. url 字段校验
  if (typeof data.url !== 'string') {
    errors.push('url 必须为字符串');
  } else if (!data.url.startsWith('https://')) {
    errors.push(`url "${data.url}" 必须为 HTTPS 协议`);
  } else {
    try {
      new URL(data.url);
    } catch {
      errors.push(`url "${data.url}" 不是有效的 URL`);
    }
  }

  // 6. sha256 字段校验
  if (typeof data.sha256 !== 'string') {
    errors.push('sha256 必须为字符串');
  } else if (!SHA256_PATTERN.test(data.sha256)) {
    if (data.sha256.length !== 64) {
      errors.push(`sha256 长度必须为 64，当前为 ${data.sha256.length}`);
    } else if (!/^[a-f0-9]+$/.test(data.sha256)) {
      errors.push(`sha256 "${data.sha256}" 必须为小写十六进制（仅允许 0-9 和 a-f）`);
    } else {
      errors.push(`sha256 "${data.sha256}" 格式不正确`);
    }
  }

  // 7. releaseNotes 字段校验
  if (typeof data.releaseNotes !== 'string') {
    errors.push('releaseNotes 必须为字符串');
  } else if (data.releaseNotes.length === 0) {
    errors.push('releaseNotes 不能为空');
  }

  // 8. isCritical 字段校验
  if (typeof data.isCritical !== 'boolean') {
    errors.push(`isCritical 必须为布尔值，当前类型为 ${typeof data.isCritical}`);
  }

  // 9. 可选字段校验
  if ('minRequiredVersion' in data) {
    if (typeof data.minRequiredVersion !== 'string') {
      errors.push('minRequiredVersion 必须为字符串');
    } else if (!SEMVER_PATTERN.test(data.minRequiredVersion)) {
      errors.push(`minRequiredVersion "${data.minRequiredVersion}" 不符合 semver 规范`);
    }
  }

  if ('signature' in data) {
    if (typeof data.signature !== 'string') {
      errors.push('signature 必须为字符串');
    }
  }

  // 10. 未知字段提醒（additionalProperties: true，仅提醒不报错）
  const knownFields = [...REQUIRED_FIELDS, ...OPTIONAL_FIELDS];
  const unknownFields = Object.keys(data).filter((k) => !knownFields.includes(k));
  if (unknownFields.length > 0) {
    warnings.push(`发现未知字段（将忽略）: ${unknownFields.join(', ')}`);
  }

  return { valid: errors.length === 0, errors, warnings };
}

/**
 * 主入口
 */
function main() {
  const targetFile = process.argv[2]
    ? resolve(process.cwd(), process.argv[2])
    : resolve(__dirname, '../../docs/updates/latest.example.json');

  console.log(colors.cyan('━━━ FlowTask latest.json 校验 ━━━'));
  console.log(colors.gray(`目标文件: ${targetFile}`));
  console.log('');

  let rawContent;
  try {
    rawContent = readFileSync(targetFile, 'utf-8');
  } catch (err) {
    console.log(colors.red(`✗ 文件读取失败: ${err.message}`));
    process.exit(1);
  }

  // 去除 BOM
  if (rawContent.charCodeAt(0) === 0xfeff) {
    console.log(colors.yellow('⚠ 检测到 BOM 标记，已自动去除'));
    rawContent = rawContent.slice(1);
  }

  let data;
  try {
    data = JSON.parse(rawContent);
  } catch (err) {
    console.log(colors.red(`✗ JSON 解析失败: ${err.message}`));
    process.exit(1);
  }

  const { valid, errors, warnings } = validate(data);

  // 输出字段概览
  console.log(colors.cyan('字段概览:'));
  for (const field of [...REQUIRED_FIELDS, ...OPTIONAL_FIELDS]) {
    if (field in data) {
      const value = typeof data[field] === 'string' && data[field].length > 60
        ? data[field].slice(0, 57) + '...'
        : data[field];
      console.log(`  ${colors.green('✓')} ${field.padEnd(20)} ${colors.gray(String(value))}`);
    } else if (OPTIONAL_FIELDS.includes(field)) {
      console.log(`  ${colors.gray('○')} ${field.padEnd(20)} ${colors.gray('(未设置，使用默认值)')}`);
    }
  }
  console.log('');

  // 输出警告
  if (warnings.length > 0) {
    console.log(colors.yellow('⚠ 警告:'));
    for (const w of warnings) {
      console.log(`  ${colors.yellow('•')} ${w}`);
    }
    console.log('');
  }

  // 输出错误
  if (errors.length > 0) {
    console.log(colors.red('✗ 校验失败，发现 ' + errors.length + ' 个错误:'));
    for (const e of errors) {
      console.log(`  ${colors.red('•')} ${e}`);
    }
    console.log('');
    console.log(colors.red('━━━ 校验结果: 失败 ━━━'));
    process.exit(1);
  }

  console.log(colors.green('✓ 所有字段校验通过'));
  console.log('');
  console.log(colors.green('━━━ 校验结果: 通过 ━━━'));
  process.exit(0);
}

main();
