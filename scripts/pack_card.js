#!/usr/bin/env node
// 星辰工坊原生角色卡离线打包脚本
// 读取 works/<作品>/index.yaml 与关联文件，打包成可导入 SillyTavern 的标准 CCv3 PNG（或 JSON）角色卡。
//
// 用法:
//   node scripts/pack_card.js <作品目录> [--name <卡名>] [--out <输出路径>] [--json]
// 示例:
//   node scripts/pack_card.js works/沈瑾言
//   node scripts/pack_card.js works/_测试卡 --name 星辰工坊测试卡
//   node scripts/pack_card.js works/沈瑾言 --json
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
// 1. 读取 index.yaml
// ============================================================================

function parseYaml(source) {
  const doc = parseDocument(source, { merge: true });
  if (doc.errors.length) throw doc.errors[0];
  if (!isMap(doc.contents)) throw new Error('index.yaml 的顶层必须是映射');
  return doc.toJS();
}

// ============================================================================
// 2. 纯 Node.js PNG tEXt 元数据读写（含 IEEE 802.3 CRC32）
// ============================================================================

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function makeTextChunk(keyword, base64Text) {
  const typeBuf = Buffer.from('tEXt', 'ascii');
  const dataBuf = Buffer.concat([
    Buffer.from(keyword, 'latin1'),
    Buffer.from([0]),
    Buffer.from(base64Text, 'latin1'),
  ]);
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(dataBuf.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, dataBuf])), 0);
  return Buffer.concat([lenBuf, typeBuf, dataBuf, crcBuf]);
}

function embedCardIntoPng(pngBuf, cardObj) {
  if (pngBuf.length < 8 || !pngBuf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('头像文件不是有效的 PNG 图片（缺少 PNG 文件头）');
  }
  const chunks = [PNG_SIG];
  const encoded = Buffer.from(JSON.stringify(cardObj), 'utf8').toString('base64');
  let inserted = false;

  for (let o = 8; o < pngBuf.length;) {
    const len = pngBuf.readUInt32BE(o);
    const type = pngBuf.toString('ascii', o + 4, o + 8);
    const chunkEnd = o + 12 + len;
    const rawChunk = pngBuf.subarray(o, chunkEnd);

    // 移除旧的 chara / ccv3 文本块，防止重复叠加
    if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt') {
      const data = pngBuf.subarray(o + 8, o + 8 + len);
      const sep = data.indexOf(0);
      const kw = sep > 0 ? data.toString('latin1', 0, sep).toLowerCase() : '';
      if (kw === 'chara' || kw === 'ccv3') {
        o = chunkEnd;
        continue;
      }
    }

    if (type === 'IEND' && !inserted) {
      chunks.push(makeTextChunk('chara', encoded));
      chunks.push(makeTextChunk('ccv3', encoded));
      inserted = true;
    }

    chunks.push(rawChunk);
    o = chunkEnd;
  }

  if (!inserted) {
    throw new Error('头像 PNG 缺少 IEND 结束块，文件可能已损坏');
  }
  return Buffer.concat(chunks);
}

// ============================================================================
// 3. 文件读取与字段映射（星辰工坊中文清单 -> SillyTavern CCv3 结构）
// ============================================================================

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

function resolveAvatarFile(baseDir, avatarField) {
  const raw = avatarField || '头像';
  const full = path.resolve(baseDir, String(raw));
  if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
  if (fs.existsSync(full + '.png') && fs.statSync(full + '.png').isFile()) return full + '.png';
  throw new Error(
    `找不到头像 PNG 文件：${raw}（可先运行 node scripts/placeholder_avatar.js ${path.join(baseDir, '头像.png')} 生成占位图）`
  );
}

const POS_MAP = {
  '角色定义之前': { num: 0, legacy: 'before_char' },
  '角色定义之后': { num: 1, legacy: 'after_char' },
  '作者注释之前': { num: 2, legacy: 'after_char' },
  '作者注释之后': { num: 3, legacy: 'after_char' },
  '指定深度':     { num: 4, legacy: 'after_char' },
  '示例消息之前': { num: 5, legacy: 'after_char' },
  '示例消息之后': { num: 6, legacy: 'after_char' },
};

const ROLE_MAP = { '系统': 0, '用户': 1, 'AI': 2 };
const LOGIC_MAP = { '与任意': 0, '非所有': 1, '非任意': 2, '与所有': 3 };

function isPlainObject(v) {
  return v != null && typeof v === 'object' && !Array.isArray(v);
}

function expectArray(val, label) {
  if (val == null) return [];
  if (!Array.isArray(val)) throw new Error(`字段「${label}」必须是列表`);
  return val;
}

function expectObject(val, label) {
  if (val == null) return {};
  if (!isPlainObject(val)) throw new Error(`字段「${label}」必须是映射`);
  return val;
}

function flattenEntries(list, out = [], label = '条目') {
  for (const [i, item] of expectArray(list, label).entries()) {
    if (!isPlainObject(item)) {
      throw new Error(`字段「${label}[${i}]」格式无效：每条世界书必须是映射`);
    }
    if ('文件夹' in item) {
      flattenEntries(item['条目'], out, `世界书文件夹「${item['文件夹']}」.条目`);
    } else {
      out.push(item);
    }
  }
  return out;
}

function buildWorldbookEntry(item, idx, baseDir) {
  const name = String(item['名称'] ?? '');
  const entryLabel = `世界书条目「${name || `#${idx + 1}`}」`;
  const enabled = item['启用'] !== false;
  const strategy = expectObject(item['激活策略'], `${entryLabel}.激活策略`);
  const stratType = strategy['类型'] || '蓝灯';
  const isConstant = stratType === '蓝灯';
  const isVectorized = stratType === '向量化';
  const keys = expectArray(strategy['关键字'], `${entryLabel}.激活策略.关键字`).map(String).filter(Boolean);

  if (!isConstant && !isVectorized && keys.length === 0) {
    throw new Error(`世界书绿灯条目「${name}」（第 ${idx + 1} 条）缺少关键字，已中止打包`);
  }

  const sec = strategy['次要关键字'] != null
    ? expectObject(strategy['次要关键字'], `${entryLabel}.激活策略.次要关键字`)
    : null;
  const secKeys = sec
    ? expectArray(sec['关键字'], `${entryLabel}.激活策略.次要关键字.关键字`).map(String).filter(Boolean)
    : [];
  const selectiveLogic = sec && sec['逻辑'] in LOGIC_MAP ? LOGIC_MAP[sec['逻辑']] : 0;

  const posCfg = expectObject(item['插入位置'], `${entryLabel}.插入位置`);
  const posType = posCfg['类型'] || '角色定义之前';
  const posInfo = POS_MAP[posType];
  if (!posInfo) throw new Error(`世界书条目「${name}」的插入位置类型无效：${posType}`);

  const depth = posInfo.num === 4 ? (posCfg['深度'] ?? 4) : 4;
  const role = posInfo.num === 4 ? (ROLE_MAP[posCfg['角色'] || '系统'] ?? 0) : 0;
  const order = posCfg['顺序'] ?? 100;

  const probability = item['激活概率'] ?? 100;
  const rec = expectObject(item['递归'], `${entryLabel}.递归`);
  const eff = expectObject(item['特殊效果'], `${entryLabel}.特殊效果`);
  const delayRec = rec['延迟递归'] != null ? rec['延迟递归'] : false;

  const groupCfg = item['群组'];
  if (groupCfg != null && typeof groupCfg !== 'string' && !isPlainObject(groupCfg)) {
    throw new Error(`字段「${entryLabel}.群组」必须是文本或映射`);
  }
  const groupName = typeof groupCfg === 'string' ? groupCfg : (groupCfg?.['名称'] || '');
  const groupOverride = isPlainObject(groupCfg) ? !!groupCfg['覆盖'] : false;
  const groupWeight = isPlainObject(groupCfg) ? (groupCfg['权重'] ?? 100) : 100;

  const content = readTextRef(baseDir, item, `世界书条目「${name}」`);

  return {
    id: idx,
    keys,
    secondary_keys: secKeys,
    comment: name,
    content,
    constant: isConstant,
    selective: secKeys.length > 0,
    insertion_order: order,
    enabled,
    position: posInfo.legacy,
    use_regex: true,
    extensions: {
      position: posInfo.num,
      exclude_recursion: !!rec['不可被其他条目激活'],
      display_index: idx,
      probability,
      useProbability: true,
      depth,
      selectiveLogic,
      outlet_name: '',
      group: groupName,
      group_override: groupOverride,
      group_weight: groupWeight,
      prevent_recursion: !!rec['不可激活其他条目'],
      delay_until_recursion: delayRec,
      scan_depth: strategy['扫描深度'] ?? null,
      match_whole_words: strategy['全词匹配'] ?? null,
      use_group_scoring: false,
      case_sensitive: strategy['区分大小写'] ?? null,
      automation_id: '',
      role,
      vectorized: isVectorized,
      sticky: eff['黏性'] ?? null,
      cooldown: eff['冷却'] ?? null,
      delay: eff['延迟'] ?? null,
      match_persona_description: false,
      match_character_description: false,
      match_character_personality: false,
      match_character_depth_prompt: false,
      match_scenario: false,
      match_creator_notes: false,
      triggers: [],
      ignore_budget: false,
    },
  };
}

function buildRegexScript(item, baseDir, idx = 0) {
  if (!isPlainObject(item)) {
    throw new Error(`字段「扩展字段.正则[${idx}]」必须是映射`);
  }
  const name = String(item['正则名称'] ?? '');
  const regexLabel = `正则「${name || `#${idx + 1}`}」`;
  const src = expectObject(item['来源'], `${regexLabel}.来源`);
  const placement = [];
  if (src['用户输入']) placement.push(1);
  if (src['AI输出']) placement.push(2);
  if (src['快捷命令']) placement.push(3);
  if (src['世界信息']) placement.push(5);
  if (src['推理']) placement.push(6);

  const scope = expectObject(item['作用于'], `${regexLabel}.作用于`);
  const replaceString = readTextRef(baseDir, item, `正则「${name}」`);
  const trimStrings = expectArray(item['修剪掉'], `${regexLabel}.修剪掉`).map(String);

  return {
    id: item['id'] ? String(item['id']) : crypto.randomUUID(),
    scriptName: name,
    disabled: item['启用'] === false,
    runOnEdit: !!item['在编辑时运行'],
    findRegex: String(item['查找表达式'] ?? ''),
    replaceString,
    trimStrings,
    placement,
    substituteRegex: Number(item['替换宏'] ?? 0),
    minDepth: item['最小深度'] ?? null,
    maxDepth: item['最大深度'] ?? null,
    markdownOnly: !!scope['仅格式显示'],
    promptOnly: !!scope['仅格式提示词'],
  };
}

function buildHelperScript(item, baseDir, idx = 0) {
  if (!isPlainObject(item)) {
    throw new Error(`字段「扩展字段.酒馆助手.脚本库[${idx}]」必须是映射`);
  }
  const name = String(item['名称'] ?? '');
  const scriptLabel = `酒馆助手脚本「${name || `#${idx + 1}`}」`;
  const content = readTextRef(baseDir, item, `酒馆助手脚本「${name}」`);
  const btnCfg = expectObject(item['按钮'], `${scriptLabel}.按钮`);
  const buttons = expectArray(btnCfg['按钮列表'], `${scriptLabel}.按钮.按钮列表`).map((b, bi) => {
    if (!isPlainObject(b)) {
      throw new Error(`字段「${scriptLabel}.按钮.按钮列表[${bi}]」必须是映射`);
    }
    return { name: String(b['名称'] ?? ''), visible: b['可见'] !== false };
  });
  const data = expectObject(item['数据'], `${scriptLabel}.数据`);

  return {
    name,
    id: item['id'] ? String(item['id']) : crypto.randomUUID(),
    enabled: item['启用'] !== false,
    type: 'script',
    content,
    info: String(item['介绍'] ?? ''),
    button: {
      enabled: btnCfg['启用'] !== false,
      buttons,
    },
    data,
  };
}

function buildCard(manifest, baseDir, cardName) {
  if (!isPlainObject(manifest)) {
    throw new Error('index.yaml 的顶层必须是映射');
  }

  // 开场白
  const rawGreetings = expectArray(manifest['第一条消息'], '第一条消息');
  const greetings = rawGreetings.map((g, i) => readTextRef(baseDir, g, `第一条消息[${i}]`));
  const firstMes = greetings[0] || '';
  const alternateGreetings = greetings.slice(1);
  const groupOnlyGreetings = expectArray(manifest['群聊开场白'], '群聊开场白')
    .map((g, i) => readTextRef(baseDir, g, `群聊开场白[${i}]`));

  // 角色核心字段（角色描述支持直接字符串，也支持 { 文件: ... }）
  const description = readTextRef(baseDir, manifest['角色描述'], '角色描述');
  const personality = readTextRef(baseDir, manifest['性格'], '性格');
  const scenario = readTextRef(baseDir, manifest['场景'], '场景');
  const mesExample = readTextRef(baseDir, manifest['对话示例'], '对话示例');
  const systemPrompt = readTextRef(baseDir, manifest['系统提示词'], '系统提示词');
  const postHistory = readTextRef(baseDir, manifest['历史后指令'], '历史后指令');
  const creator = String(manifest['作者'] ?? '');
  const version = String(manifest['版本'] ?? '');
  const creatorNotes = String(manifest['备注'] ?? '');
  const tags = expectArray(manifest['标签'], '标签').map(String);

  // 世界书
  const flatEntries = flattenEntries(manifest['条目']);
  const entries = flatEntries.map((e, i) => buildWorldbookEntry(e, i, baseDir));
  let bookName = manifest['世界书名称'];
  if (bookName === '与角色卡名称相同') bookName = cardName;
  else if (bookName == null) bookName = '';
  else bookName = String(bookName);

  // 扩展字段：正则 + 酒馆助手
  const extCfg = expectObject(manifest['扩展字段'], '扩展字段');
  const regexScripts = expectArray(extCfg['正则'], '扩展字段.正则')
    .map((r, i) => buildRegexScript(r, baseDir, i));
  const helperCfg = expectObject(extCfg['酒馆助手'], '扩展字段.酒馆助手');
  const helperScripts = expectArray(helperCfg['脚本库'], '扩展字段.酒馆助手.脚本库')
    .map((s, i) => buildHelperScript(s, baseDir, i));
  const helperVars = expectObject(helperCfg['变量'], '扩展字段.酒馆助手.变量');

  const depthPromptCfg = manifest['角色备注'] != null
    ? expectObject(manifest['角色备注'], '角色备注')
    : null;

  const extensions = {
    talkativeness: '0.5',
    fav: false,
    world: bookName,
    depth_prompt: depthPromptCfg
      ? {
          prompt: readTextRef(baseDir, depthPromptCfg, '角色备注'),
          depth: depthPromptCfg['深度'] ?? 4,
          role: depthPromptCfg['角色'] || 'system',
        }
      : { prompt: '', depth: 4, role: 'system' },
  };
  if (regexScripts.length > 0) extensions.regex_scripts = regexScripts;
  if (helperScripts.length > 0 || Object.keys(helperVars).length > 0) {
    extensions.tavern_helper = { scripts: helperScripts, variables: helperVars };
  }

  const data = {
    name: cardName,
    description,
    personality,
    scenario,
    first_mes: firstMes,
    mes_example: mesExample,
    creator_notes: creatorNotes,
    system_prompt: systemPrompt,
    post_history_instructions: postHistory,
    tags,
    creator,
    character_version: version,
    alternate_greetings: alternateGreetings,
    extensions,
    group_only_greetings: groupOnlyGreetings,
  };

  if (entries.length > 0 || bookName) {
    data.character_book = { name: bookName, entries };
  }

  return {
    name: cardName,
    description,
    personality,
    scenario,
    first_mes: firstMes,
    mes_example: mesExample,
    creatorcomment: creatorNotes,
    avatar: 'none',
    talkativeness: '0.5',
    fav: false,
    tags,
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data,
    create_date: new Date().toISOString(),
  };
}

// ============================================================================
// 4. CLI 入口
// ============================================================================

function parseCliArgs(argv) {
  const opts = { target: '', name: '', out: '', json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--name' || a === '-n') opts.name = argv[++i] || '';
    else if (a === '--out' || a === '-o') opts.out = argv[++i] || '';
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (!opts.target) opts.target = a;
    else throw new Error(`未知参数：${a}`);
  }
  return opts;
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help || !opts.target) {
    console.log('星辰工坊角色卡打包工具（离线）');
    console.log('用法: node scripts/pack_card.js <作品目录> [--name <卡名>] [--out <输出路径>] [--json]');
    console.log('示例: node scripts/pack_card.js works/沈瑾言');
    process.exit(opts.help ? 0 : 1);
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

  const manifest = parseYaml(fs.readFileSync(indexPath, 'utf8'));
  const cardName = opts.name || (manifest['卡名'] ? String(manifest['卡名']) : path.basename(baseDir));
  const card = buildCard(manifest, baseDir, cardName);

  const isJson = opts.json || (opts.out && opts.out.toLowerCase().endsWith('.json'));
  const outPath = opts.out
    ? path.resolve(opts.out)
    : path.join(baseDir, 'dist', `${cardName}.${isJson ? 'json' : 'png'}`);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  if (isJson) {
    fs.writeFileSync(outPath, JSON.stringify(card, null, 2), 'utf8');
  } else {
    const avatarPath = resolveAvatarFile(baseDir, manifest['头像']);
    const pngBuf = fs.readFileSync(avatarPath);
    const outBuf = embedCardIntoPng(pngBuf, card);
    fs.writeFileSync(outPath, outBuf);
  }

  const d = card.data;
  const gCount = 1 + (d.alternate_greetings || []).length;
  const eCount = d.character_book?.entries?.length || 0;
  const rCount = d.extensions?.regex_scripts?.length || 0;
  const sCount = d.extensions?.tavern_helper?.scripts?.length || 0;
  console.log(`✓ 已打包「${cardName}」→ ${outPath}`);
  console.log(`  开场白 ${gCount} 条｜世界书 ${eCount} 条｜正则 ${rCount} 条｜酒馆助手脚本 ${sCount} 个`);
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(`✗ 打包失败：${err.message}`);
    process.exit(1);
  }
}

module.exports = { parseYaml, buildCard, embedCardIntoPng };
