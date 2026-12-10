#!/usr/bin/env node
// 星辰工坊预览包自动装配脚本
// 从 works/<作品>/index.yaml 读取正则配置（文件: / 内容:），零手工转义合成
// 可供「正则状态栏预览器.html」直接加载的预览包 JSON。
//
// 用法:
//   node scripts/make_preview.js <作品目录> [--regex <正则名称或1起序号>] [--text <测试文本路径>] [--out <输出路径>]
// 示例:
//   node scripts/make_preview.js works/萧逸尘                          # 全部正则 → 附件/预览包.json
//   node scripts/make_preview.js works/萧逸尘 --regex 状态栏            # 单条筛选 → 附件/预览包-<名称>.json
//   node scripts/make_preview.js works/萧逸尘 --text 我的样例.txt --out C:\temp\x.json
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
let isMap, parseDocument;
try {
  ({ isMap, parseDocument } = require('yaml'));
} catch (err) {
  if (err && err.code === 'MODULE_NOT_FOUND') {
    console.error('✗ 缺少打包器依赖（yaml）。请先在项目根目录运行：npm ci');
    process.exit(1);
  }
  throw err;
}

// ============================================================================
// CLI
// ============================================================================

function parseCliArgs(argv) {
  const opts = { target: '', regex: '', text: '', out: '', help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--regex') opts.regex = argv[++i] || '';
    else if (a === '--text') opts.text = argv[++i] || '';
    else if (a === '--out') opts.out = argv[++i] || '';
    else if (!opts.target) opts.target = a;
    else throw new Error(`未知参数：${a}`);
  }
  return opts;
}

function printHelp() {
  console.log('星辰工坊预览包自动装配工具（离线）');
  console.log('');
  console.log('用法: node scripts/make_preview.js <作品目录> [选项]');
  console.log('');
  console.log('选项:');
  console.log('  --regex <名称或序号>  只导出指定正则。正整数 = 按 1 起序号选中；');
  console.log('                        否则按「正则名称」精确匹配，再退化为包含子串匹配');
  console.log('                        （子串命中多条时优先选可预览、即替换内容非空的那条）');
  console.log('  --text <路径>         显式指定模拟 AI 回复文本文件（相对当前目录或作品目录）');
  console.log('  --out <路径>          输出路径。默认：附件/预览包.json；');
  console.log('                        指定 --regex 时为 附件/预览包-<安全文件名>.json');
  console.log('  --help, -h            显示本说明');
  console.log('');
  console.log('示例: node scripts/make_preview.js works/萧逸尘 --regex 状态栏');
}

// ============================================================================
// index.yaml 解析与文件路径解析（与 scripts/pack_card.js 保持一致）
// ============================================================================

function parseYaml(source) {
  const doc = parseDocument(source, { merge: true });
  if (doc.errors.length) throw doc.errors[0];
  if (!isMap(doc.contents)) throw new Error('index.yaml 的顶层必须是映射');
  return doc.toJS();
}

const TEXT_EXTS = ['.txt', '.md', '.html', '.yaml', '.yml', '.json', '.js', '.ejs'];

function resolveTextFile(baseDir, relPath) {
  const full = path.resolve(baseDir, String(relPath));
  if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
  for (const ext of TEXT_EXTS) {
    const candidate = full + ext;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  throw new Error(`找不到引用文件：${relPath}（查找目录：${baseDir}）`);
}

function readTextRef(baseDir, objOrStr, fieldLabel) {
  if (objOrStr == null) return '';
  if (typeof objOrStr === 'string') return objOrStr.replace(/\r\n/g, '\n');
  if (typeof objOrStr === 'object') {
    if (objOrStr['文件'] != null) {
      const p = resolveTextFile(baseDir, objOrStr['文件']);
      return fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
    }
    if (objOrStr['内容'] != null) {
      return String(objOrStr['内容']).replace(/\r\n/g, '\n');
    }
  }
  throw new Error(`字段「${fieldLabel}」格式无效：需要文本、「内容」或「文件」`);
}

// 文件名非法字符换全角（参考 scripts/unpack_card.js 的 safe()）
const safe = (s) =>
  String(s || '未命名')
    .trim()
    .replace(/[\\/:*?"<>|]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0))
    .replace(/\s+/g, ' ')
    .slice(0, 60) || '未命名';

// ============================================================================
// 正则条目字段映射（与 pack_card.js 的 buildRegexScript() 一致）
// ============================================================================

function buildRegexScript(item, baseDir) {
  const name = String(item['正则名称'] ?? '');
  const src = item['来源'] || {};
  const placement = [];
  if (src['用户输入']) placement.push(1);
  if (src['AI输出']) placement.push(2);
  if (src['快捷命令']) placement.push(3);
  if (src['世界信息']) placement.push(5);
  if (src['推理']) placement.push(6);

  const scope = item['作用于'] || {};
  const replaceString = readTextRef(baseDir, item, `正则「${name}」`);

  return {
    id: item['id'] ? String(item['id']) : crypto.randomUUID(),
    scriptName: name,
    disabled: item['启用'] === false,
    runOnEdit: !!item['在编辑时运行'],
    findRegex: String(item['查找表达式'] ?? ''),
    replaceString,
    trimStrings: Array.isArray(item['修剪掉']) ? item['修剪掉'].map(String) : [],
    placement,
    substituteRegex: Number(item['替换宏'] ?? 0),
    minDepth: item['最小深度'] ?? null,
    maxDepth: item['最大深度'] ?? null,
    markdownOnly: !!scope['仅格式显示'],
    promptOnly: !!scope['仅格式提示词'],
  };
}

// ============================================================================
// findRegex 编译与标签壳合成
// ============================================================================

// 支持 "/pattern/flags" 整串写法，也支持不带斜杠的裸 pattern
function compileFind(findStr) {
  const s = String(findStr || '');
  let pattern = s;
  let flags = '';
  if (s.charAt(0) === '/') {
    for (let i = s.length - 1; i > 0; i--) {
      if (s.charAt(i) === '/') {
        let backslashes = 0;
        for (let j = i - 1; j >= 0 && s.charAt(j) === '\\'; j--) backslashes++;
        if (backslashes % 2 === 0) {
          pattern = s.slice(1, i);
          flags = s.slice(i + 1);
          break;
        }
      }
    }
  }
  return new RegExp(pattern, flags || '');
}

function testWith(findStr, text) {
  try {
    return compileFind(findStr).test(String(text || ''));
  } catch (e) {
    return false;
  }
}

// 从 findRegex 识别常见成对标签壳，合成最小占位文本；必须当场验证命中才算数
function synthesizeShell(findStr) {
  const s = String(findStr || '');

  // XML / HTML 风格成对标签：<Tag>…</Tag> 或 <状态栏>…</状态栏>（闭合处可能写作 <\/Tag>）
  let m = s.match(/<([\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5\w:.-]*)>[\s\S]*?<\\?\/\1>/);
  if (m) {
    const tag = m[1];
    const candidate = `一段模拟正文。\n\n<${tag}>测试内容</${tag}>`;
    if (testWith(s, candidate)) return candidate;
  }

  // 中文方括号成对标签：【状态栏】…【/状态栏】
  m = s.match(/【([^】/\s]+)】[\s\S]*?【\/\1】/);
  if (m) {
    const tag = m[1];
    const candidate = `一段模拟正文。\n\n【${tag}】\n测试内容\n【/${tag}】`;
    if (testWith(s, candidate)) return candidate;
  }

  // 自闭合标签：<Tag/> 或 <状态栏/>（闭合处可能写作 <Tag\/>）
  m = s.match(/<([\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5\w:.-]*)\\?\/>/);
  if (m) {
    const tag = m[1];
    const candidate = `一段模拟正文。\n\n<${tag}/>`;
    if (testWith(s, candidate)) return candidate;
  }

  return '';
}

// ============================================================================
// 模拟文本（aiText）自动装配
// ============================================================================

function resolveExplicitText(baseDir, p) {
  const fromCwd = path.resolve(process.cwd(), p);
  if (fs.existsSync(fromCwd) && fs.statSync(fromCwd).isFile()) return fromCwd;
  const fromWork = path.resolve(baseDir, p);
  if (fs.existsSync(fromWork) && fs.statSync(fromWork).isFile()) return fromWork;
  throw new Error(`找不到测试文本文件：${p}（已尝试当前目录与作品目录）`);
}

// 附件/下全部文件名含「测试文本」的 .txt；文件名与该正则名称相关的优先
function scanTestTextFiles(baseDir, scriptName) {
  const dir = path.join(baseDir, '附件');
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return [];
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.txt') && f.includes('测试文本'))
    .map((f) => path.join(dir, f));
  const keywords = [scriptName, scriptName.replace(/[[\]（）()【】·\s]/g, '')].filter(Boolean);
  return files.sort((a, b) => {
    const score = (f) => {
      const base = path.basename(f);
      for (const kw of keywords) if (kw && base.includes(kw)) return 0;
      return 1;
    };
    return score(a) - score(b);
  });
}

// 开场白列表：依次解析 index.yaml 第一条消息的每条（文件: / 内容:）
function loadGreetings(baseDir) {
  const raw = Array.isArray(parseCache.manifest['第一条消息']) ? parseCache.manifest['第一条消息'] : [];
  return raw.map((g, i) => {
    try {
      return { index: i + 1, text: readTextRef(baseDir, g, `第一条消息[${i}]`) };
    } catch (e) {
      return { index: i + 1, text: '' };
    }
  });
}

const parseCache = {};

// 对单条正则装配 aiText，返回 { aiText, source }
function assembleAiText(baseDir, regexEntry, opts) {
  const findRegex = regexEntry.findRegex;
  const scriptName = regexEntry.scriptName || '未命名正则';

  // 1. 显式指定优先
  if (opts.text) {
    const text = fs.readFileSync(resolveExplicitText(baseDir, opts.text), 'utf8').replace(/\r\n/g, '\n');
    return { aiText: text, source: '--text' };
  }

  // 2. 附件/下含「测试文本」的 .txt（名称相关的排前面），实际 test() 命中才采用
  for (const f of scanTestTextFiles(baseDir, scriptName)) {
    const text = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
    if (testWith(findRegex, text)) {
      return { aiText: text, source: `测试文本:${path.basename(f)}` };
    }
  }

  // 3. 自动匹配开场白（如首页美化 <CardIntro>）
  for (const g of loadGreetings(baseDir)) {
    if (g.text && testWith(findRegex, g.text)) {
      return { aiText: g.text, source: `开场白#${g.index}` };
    }
  }

  // 4. 常见标签壳兜底合成（当场验证命中才填入）
  const shell = synthesizeShell(findRegex);
  if (shell) return { aiText: shell, source: '自动合成' };

  return { aiText: '', source: '空' };
}

// ============================================================================
// 正则筛选
// ============================================================================

function selectRegexes(allEntries, key) {
  if (!key) return { picked: allEntries, note: '' };
  if (/^\d+$/.test(key)) {
    const n = parseInt(key, 10);
    if (n >= 1 && n <= allEntries.length) return { picked: [allEntries[n - 1]], note: '' };
    throw new Error(`序号超出范围：第 ${n} 条（共 ${allEntries.length} 条正则）`);
  }
  const exact = allEntries.filter((e) => e.scriptName === key);
  if (exact.length) return { picked: exact.slice(0, 1), note: '' };
  const partial = allEntries.filter((e) => e.scriptName.includes(key));
  if (!partial.length) throw new Error(`未匹配到正则「${key}」`);
  if (partial.length === 1) return { picked: partial, note: '' };
  // 子串命中多条时，优先选可预览（替换内容非空）的那条，并提示可用序号精挑
  const previewable = partial.find((e) => e.replaceString && e.replaceString.trim());
  const picked = previewable ? [previewable] : partial.slice(0, 1);
  const note = `「${key}」子串命中 ${partial.length} 条（${partial.map((e) => e.scriptName).join('、')}），已选「${picked[0].scriptName}」；可用序号精挑`;
  return { picked, note };
}

// ============================================================================
// 主流程
// ============================================================================

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }
  if (!opts.target) {
    printHelp();
    process.exit(1);
  }

  let baseDir = path.resolve(opts.target);
  let indexPath = path.join(baseDir, 'index.yaml');
  if (fs.existsSync(baseDir) && fs.statSync(baseDir).isFile()) {
    indexPath = baseDir;
    baseDir = path.dirname(indexPath);
  }
  if (!fs.existsSync(indexPath)) {
    throw new Error(`找不到清单文件：${indexPath}`);
  }

  parseCache.manifest = parseYaml(fs.readFileSync(indexPath, 'utf8'));

  const rawRegex = parseCache.manifest['扩展字段']?.['正则'];
  if (!Array.isArray(rawRegex) || rawRegex.length === 0) {
    throw new Error('index.yaml 的「扩展字段 > 正则」下没有可用正则条目');
  }
  const allEntries = rawRegex.map((r) => buildRegexScript(r, baseDir));

  let picked, note;
  try {
    ({ picked, note } = selectRegexes(allEntries, opts.regex));
  } catch (err) {
    console.error(`✗ ${err.message}`);
    console.error('');
    console.error('作品内可用正则（1 起序号，可用于 --regex）：');
    allEntries.forEach((e, i) => console.error(`  ${String(i + 1).padStart(2)}. ${e.scriptName}`));
    process.exit(1);
  }

  // 逐条装配 aiText
  const outList = picked.map((entry) => {
    const { aiText, source } = assembleAiText(baseDir, entry, opts);
    return { entry, aiText, source };
  });

  // 输出路径
  const outPath = opts.out
    ? path.resolve(opts.out)
    : opts.regex
      ? path.join(baseDir, '附件', `预览包-${safe(picked[0].scriptName)}.json`)
      : path.join(baseDir, '附件', '预览包.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  // 输出 JSON：单条 → 对象；多条 → 数组（预览器自动显示下拉切换栏）
  const payload =
    outList.length === 1
      ? { ...outList[0].entry, aiText: outList[0].aiText }
      : outList.map(({ entry, aiText }) => ({ ...entry, aiText }));
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), 'utf8');

  // 控制台汇报
  console.log(`✓ 预览包已生成 → ${outPath}`);
  console.log(`  共导出正则 ${outList.length} 条：`);
  for (const { entry, aiText, source } of outList) {
    const mark = source === '空' ? '⚠' : '✓';
    console.log(`    ${mark} ${entry.scriptName} — aiText 来源：${source}（${aiText.length} 字）`);
    if (source === '空') {
      console.log(`      该条未命中任何模拟文本，可用 --text <测试文本路径> 指定，或在预览器左侧手动输入`);
    }
  }
  if (note) console.log(`  提示：${note}`);
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(`✗ 预览包生成失败：${err.message}`);
    process.exit(1);
  }
}

module.exports = { parseYaml, buildRegexScript, compileFind, synthesizeShell, safe };