// 读取 PNG 或 JSON 角色卡内嵌数据，打印结构摘要、字数统计与常见低级错误检查。
// 用法: node scripts/inspect_card.js <卡.png|卡.json>
'use strict';

const fs = require('fs');

function readCard(file) {
  const buf = fs.readFileSync(file);
  if (buf.toString('ascii', 1, 4) !== 'PNG') {
    return JSON.parse(buf.toString('utf8'));
  }
  let card = null;
  for (let o = 8; o < buf.length;) {
    const len = buf.readUInt32BE(o);
    const type = buf.toString('ascii', o + 4, o + 8);
    if (type === 'tEXt') {
      const data = buf.subarray(o + 8, o + 8 + len);
      const sep = data.indexOf(0);
      const key = data.toString('latin1', 0, sep);
      if (key === 'ccv3' || (key === 'chara' && !card)) {
        card = JSON.parse(Buffer.from(data.toString('latin1', sep + 1), 'base64').toString('utf8'));
      }
    }
    o += 12 + len;
  }
  if (!card) {
    throw new Error('没有找到内嵌的角色卡数据');
  }
  return card;
}

function stripEjs(text) {
  if (!text) return '';
  return String(text)
    .replace(/<%[\s\S]*?%>/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function fmtNum(n) {
  return n.toLocaleString('en-US');
}

function displayWidth(s) {
  let w = 0;
  for (const ch of String(s)) {
    w += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1;
  }
  return w;
}

function padEndW(s, width) {
  return s + ' '.repeat(Math.max(1, width - displayWidth(s)));
}

function median(items, pick) {
  if (!items.length) return 0;
  const sorted = items.map(pick).sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function classifyTriggerEntry(comment) {
  const name = String(comment || '').trim();
  if (/^(nsfw|亲密|情欲|色情)\s*[-—：:·\s]/i.test(name)) return 'nsfw';
  if (/^(角色|人物|配角|npc)\s*[-—：:·\s]/i.test(name)) return 'role';
  if (/^(地点|区域|场景|城市|国家|地图)\s*[-—：:·\s]/i.test(name)) return 'place';
  if (/^(组织|门派|势力|阵营|家族|宗门)\s*[-—：:·\s]/i.test(name)) return 'faction';
  if (/^(事件|节日|物品|风物|副本|任务|传说)\s*[-—：:·\s]/i.test(name)) return 'event';
  return 'other';
}

function findPlaceholders(text) {
  if (!text) return [];
  // 去掉 HTML 脚本块与 EJS 代码块，避免把 JS 模板字符串 `${var}` 误判成模板占位符
  const cleaned = String(text)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<%[\s\S]*?%>/g, '');
  const hits = cleaned.match(/\$\{[^}\r\n]{1,40}\}/g);
  return hits ? [...new Set(hits)] : [];
}

function checkRegexSyntax(findRegex) {
  const raw = String(findRegex ?? '');
  if (!raw) return null;
  try {
    const m = raw.match(/^\/([\s\S]*)\/([a-z]*)$/i);
    if (m) new RegExp(m[1], m[2]);
    else new RegExp(raw);
    return null;
  } catch (err) {
    return err.message;
  }
}

function main() {
  const file = process.argv[2];
  if (!file) {
    console.error('用法: node scripts/inspect_card.js <卡.png|卡.json>');
    process.exit(1);
  }

  const card = readCard(file);
  const c = card.data || card;
  const preview = s => (s || '').replace(/\s+/g, ' ').slice(0, 40);

  console.log(`卡名: ${c.name}    格式: ${card.spec || 'chara_card'} ${card.spec_version || ''}`.trimEnd());
  const greetings = [c.first_mes || '', ...(c.alternate_greetings || [])];
  console.log(`开场白: ${greetings.length} 条`);
  greetings.forEach((g, i) => console.log(`  [${i}] ${preview(g)}`));
  const groupGreetings = c.group_only_greetings || [];
  if (groupGreetings.length) {
    console.log(`群聊开场白: ${groupGreetings.length} 条`);
  }

  const entries = c.character_book?.entries || [];
  console.log(`世界书「${c.character_book?.name ?? '无'}」: ${entries.length} 条`);
  for (const e of entries) {
    const lamp = e.extensions?.vectorized ? '向量' : e.constant ? '蓝灯' : '绿灯';
    const keys = e.constant ? '' : `  关键字: ${(e.keys || []).join(', ')}`;
    const recursion = e.extensions?.exclude_recursion && e.extensions?.prevent_recursion ? '' : '  ⚠递归未全关';
    console.log(`  ${e.enabled !== false ? '✓' : '✗'} ${lamp} ${e.comment}  顺序 ${e.insertion_order}${keys}${recursion}`);
  }

  const regex = c.extensions?.regex_scripts || [];
  console.log(`正则: ${regex.length} 条`);
  for (const r of regex) console.log(`  ${r.disabled ? '✗' : '✓'} ${r.scriptName}`);

  const scripts = c.extensions?.tavern_helper?.scripts || [];
  const helperVars = c.extensions?.tavern_helper?.variables;
  const helperVarCount = helperVars && typeof helperVars === 'object' ? Object.keys(helperVars).length : 0;
  console.log(`酒馆助手脚本: ${scripts.length} 个${helperVarCount ? `（卡级变量 ${helperVarCount} 项）` : ''}`);
  for (const s of scripts) {
    const lines = (s.content || '').split('\n').length;
    console.log(`  ${s.enabled ? '✓' : '✗'} ${s.name}  ${s.content ? `${lines} 行` : '⚠内容为空'}`);
  }

  // ---- 字数统计（默认排除 <% ... %> EJS 逻辑代码） ----
  const measure = text => {
    const raw = String(text || '');
    const hasEjs = /<%[\s\S]*?%>/.test(raw);
    const clean = hasEjs ? stripEjs(raw) : raw;
    return {
      rawChars: raw.length,
      chars: clean.length,
      ejsChars: hasEjs ? Math.max(0, raw.length - clean.length) : 0,
      hasEjs,
    };
  };

  const coreFields = [
    ['角色描述', c.description || ''],
    ['性格', c.personality || ''],
    ['场景', c.scenario || ''],
    ['对话示例', c.mes_example || ''],
    ['系统提示词', c.system_prompt || ''],
    ['历史后指令', c.post_history_instructions || ''],
    ['角色备注', c.extensions?.depth_prompt?.prompt || ''],
  ].map(([label, text]) => ({ label, text, ...measure(text) }));

  const coreChars = coreFields.reduce((n, f) => n + f.chars, 0);

  const enabledEntries = entries.filter(e => e.enabled !== false).map(e => ({
    entry: e,
    ...measure(e.content || ''),
  }));
  const enabledConstant = enabledEntries.filter(x => x.entry.constant && !x.entry.extensions?.vectorized);
  const enabledTrigger = enabledEntries.filter(x => !x.entry.constant || x.entry.extensions?.vectorized);
  const disabledEntries = entries.filter(e => e.enabled === false).map(e => ({
    entry: e,
    ...measure(e.content || ''),
  }));

  const constChars = enabledConstant.reduce((n, x) => n + x.chars, 0);
  const trigChars = enabledTrigger.reduce((n, x) => n + x.chars, 0);
  const disabledChars = disabledEntries.reduce((n, x) => n + x.chars, 0);
  const greetingStats = [...greetings, ...groupGreetings].map(measure);
  const greetingChars = greetingStats.reduce((n, x) => n + x.chars, 0);
  const maxGreetingChars = greetings.reduce((m, g) => Math.max(m, measure(g).chars), 0);

  const totalRawChars = coreFields.reduce((n, x) => n + x.rawChars, 0)
    + enabledEntries.reduce((n, x) => n + x.rawChars, 0)
    + disabledEntries.reduce((n, x) => n + x.rawChars, 0)
    + greetingStats.reduce((n, x) => n + x.rawChars, 0);
  const totalCleanChars = coreChars + constChars + trigChars + disabledChars + greetingChars;
  const totalEjsChars = Math.max(0, totalRawChars - totalCleanChars);
  const residentChars = coreChars + constChars;

  // 日常聊天预估（常驻 + 常见触发绿灯中位数，排除 NSFW）
  const buckets = { role: [], place: [], faction: [], event: [], other: [], nsfw: [] };
  for (const x of enabledTrigger) {
    buckets[classifyTriggerEntry(x.entry.comment)].push(x);
  }
  const dailyParts = [];
  let dailyAdd = 0;
  const pickBucket = (key, label) => {
    if (!buckets[key].length) return false;
    dailyParts.push(`1 ${label}`);
    dailyAdd += median(buckets[key], x => x.chars);
    return true;
  };
  const hasNamedDaily = [
    pickBucket('role', '角色'),
    pickBucket('place', '地点'),
    pickBucket('event', '事件') || pickBucket('faction', '势力'),
  ].some(Boolean);

  const nonNsfwTriggers = enabledTrigger.filter(x => classifyTriggerEntry(x.entry.comment) !== 'nsfw');

  const rows = [
    ['单轮常驻', `${fmtNum(residentChars)} 字`, `角色核心 ${fmtNum(coreChars)} + 蓝灯 ${enabledConstant.length} 条 ${fmtNum(constChars)}`],
  ];
  if (!nonNsfwTriggers.length) {
    rows.push(['日常聊天预估', `${fmtNum(residentChars)} 字`, '无启用日常绿灯']);
  } else if (hasNamedDaily) {
    const est = residentChars + dailyAdd;
    rows.push(['日常聊天预估', `~${fmtNum(est)} 字`, `常驻 + ${dailyParts.join(' + ')}`]);
    let busy = est;
    const busyNotes = [];
    if (buckets.role.length >= 2) {
      busy += median(buckets.role, x => x.chars);
      busyNotes.push('+1 角色');
    }
    if (buckets.faction.length && !dailyParts.includes('1 势力')) {
      busy += median(buckets.faction, x => x.chars);
      busyNotes.push('+1 势力');
    } else if (buckets.place.length >= 2) {
      busy += median(buckets.place, x => x.chars);
      busyNotes.push('+1 地点');
    }
    if (busyNotes.length) {
      rows.push(['热闹多线预估', `~${fmtNum(busy)} 字`, `再 ${busyNotes.join(' ')}`]);
    }
  } else {
    const mc = median(nonNsfwTriggers, x => x.chars);
    const low = residentChars + mc;
    const high = residentChars + mc * Math.min(2, nonNsfwTriggers.length);
    rows.push(['日常聊天预估', `~${fmtNum(low)}–${fmtNum(high)} 字`, `常驻 + 1–2 条绿灯`]);
  }
  rows.push(
    ['按需绿灯总库', `${fmtNum(trigChars)} 字`, `${enabledTrigger.length} 条${buckets.nsfw.length ? `，含 NSFW ${buckets.nsfw.length} 条未计入日常` : ''}`]
  );
  if (disabledEntries.length) {
    rows.push(['待命/关闭条目', `${fmtNum(disabledChars)} 字`, `${disabledEntries.length} 条`]);
  }
  rows.push(
    ['开场白', `${fmtNum(greetingChars)} 字`, `${greetings.length} 条，最长 ${fmtNum(maxGreetingChars)} 字`],
    ['全卡正文合计', `${fmtNum(totalCleanChars)} 字`, `世界书 ${entries.length} 条${totalEjsChars ? `，不含 EJS（含源码 ${fmtNum(totalRawChars)} 字）` : ''}`]
  );

  const numColWidth = Math.max(...rows.map(([, num]) => num.length));
  console.log(`\n字数统计${totalEjsChars ? `（已排除 EJS 代码 ${fmtNum(totalEjsChars)} 字）` : ''}:`);
  for (const [label, num, note] of rows) {
    console.log(`  ${padEndW(label, 15)}${num.padStart(numColWidth)}   ${note}`);
  }

  const residentBlocks = [
    ...coreFields.filter(f => f.chars > 0).map(f => ({
      label: f.label,
      chars: f.chars,
      rawChars: f.rawChars,
      hasEjs: f.hasEjs,
    })),
    ...enabledConstant.map(x => ({
      label: `蓝灯「${x.entry.comment || '未命名'}」`,
      chars: x.chars,
      rawChars: x.rawChars,
      hasEjs: x.hasEjs,
    })),
  ].sort((a, b) => b.chars - a.chars).slice(0, 5);
  if (residentBlocks.length) {
    const topLabelWidth = Math.min(36, Math.max(...residentBlocks.map(b => displayWidth(b.label))) + 2);
    console.log('\n常驻 Top 5:');
    residentBlocks.forEach((b, i) => {
      const note = b.hasEjs && b.rawChars > b.chars ? `  （原 ${fmtNum(b.rawChars)}，去 EJS）` : '';
      console.log(`  ${i + 1}. ${padEndW(b.label, topLabelWidth)}${(fmtNum(b.chars) + ' 字').padStart(9)}${note}`);
    });
  }

  // ---- 常见低级错误静态检查 ----
  const errors = [];
  const warnings = [];

  for (const f of coreFields) {
    const hits = findPlaceholders(f.text);
    if (hits.length) warnings.push(`模板占位符残留：${f.label} 含 ${hits.slice(0, 3).join('、')}`);
  }
  greetings.forEach((g, i) => {
    const hits = findPlaceholders(g);
    if (hits.length) warnings.push(`模板占位符残留：开场白[${i}] 含 ${hits.slice(0, 3).join('、')}`);
  });
  for (const { entry: e } of enabledEntries) {
    const isGreen = !e.constant && !e.extensions?.vectorized;
    const keys = (e.keys || []).map(String).filter(Boolean);
    if (isGreen && keys.length === 0) {
      errors.push(`绿灯条目缺少关键字：${e.comment || '未命名'}`);
    }
    if (!/^\[mvu_/i.test(String(e.comment || '').trim())) {
      const hits = findPlaceholders(e.content || '');
      if (hits.length) warnings.push(`模板占位符残留：世界书「${e.comment || '未命名'}」含 ${hits.slice(0, 3).join('、')}`);
    }
  }
  for (const r of regex) {
    const err = checkRegexSyntax(r.findRegex);
    if (err) errors.push(`正则语法错误：「${r.scriptName || '未命名'}」(${err})`);
  }
  for (const s of scripts) {
    if (s.enabled && !String(s.content || '').trim()) {
      warnings.push(`已启用的酒馆助手脚本内容为空：「${s.name || '未命名'}」`);
    }
  }
  const openRec = enabledEntries.filter(({ entry: e }) => !(e.extensions?.exclude_recursion && e.extensions?.prevent_recursion));
  if (openRec.length) {
    warnings.push(`有 ${openRec.length} 条启用世界书未全关递归（如系刻意设置可忽略）`);
  }

  console.log('\n静态检查:');
  if (!errors.length && !warnings.length) {
    console.log('  ✓ 未发现明显异常');
  } else {
    for (const e of errors) console.log(`  ✗ [错误] ${e}`);
    for (const w of warnings) console.log(`  ⚠ [警告] ${w}`);
  }
  if (errors.length) process.exitCode = 1;
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(`✗ 检查失败：${err.message}`);
    process.exit(1);
  }
}

module.exports = { stripEjs, classifyTriggerEntry, findPlaceholders, checkRegexSyntax };
