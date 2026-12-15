// 比对两张角色卡（JSON 或 PNG）在酒馆里真正起作用的字段，用于拆卡后回打包核对、改造前后对照。
// 用法: node scripts/diff_card.js <旧卡> <新卡>
// 世界书条目按「条目名」配对（同名的按出现顺序），正则和脚本按列表顺序比较。
const fs = require('fs');

function readCard(file) {
  const buf = fs.readFileSync(file);
  if (buf.toString('ascii', 1, 4) !== 'PNG') return JSON.parse(buf.toString('utf8'));
  let card = null;
  for (let o = 8; o < buf.length;) {
    const len = buf.readUInt32BE(o);
    if (buf.toString('ascii', o + 4, o + 8) === 'tEXt') {
      const data = buf.subarray(o + 8, o + 8 + len);
      const sep = data.indexOf(0);
      const key = data.toString('latin1', 0, sep);
      if (key === 'ccv3' || (key === 'chara' && !card)) {
        card = JSON.parse(Buffer.from(data.toString('latin1', sep + 1), 'base64').toString('utf8'));
      }
    }
    o += 12 + len;
  }
  return card;
}

const [fa, fb] = process.argv.slice(2);
if (!fa || !fb) {
  console.error('用法: node scripts/diff_card.js <旧卡> <新卡>');
  process.exit(1);
}
const A = readCard(fa).data, B = readCard(fb).data;
const diffs = [];
// 换行符（\r\n / \n）和文本末尾空白不影响酒馆效果，pack_card.js 打包时也会统一，比较前抹平
const norm = v => {
  if (typeof v === 'string') v = v.replace(/\r\n/g, '\n').replace(/\s+$/, '');
  return v === undefined || v === '' ? null : v;
};
const canonical = v => {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = canonical(v[k]);
    return out;
  }
  return v;
};
const same = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
const show = v => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s === undefined ? '（无）' : s.length > 80 ? s.slice(0, 80).replace(/\n/g, '⏎') + `…（${s.length} 字）` : s.replace(/\n/g, '⏎');
};
const cmp = (where, a, b) => {
  if (same(a, b)) return;
  const na = norm(a), nb = norm(b);
  if (typeof na === 'string' && typeof nb === 'string') {
    // 长文本只显示第一处不同附近
    let i = 0;
    while (i < na.length && na[i] === nb[i]) i++;
    const at = s => (i > 20 ? '…' : '') + s.slice(Math.max(0, i - 20), i + 40).replace(/\n/g, '⏎') + (s.length > i + 40 ? '…' : '');
    diffs.push(`${where}（第 ${i} 字起）\n    旧: ${at(na)}\n    新: ${at(nb)}`);
    return;
  }
  diffs.push(`${where}\n    旧: ${show(a)}\n    新: ${show(b)}`);
};

for (const k of ['name', 'description', 'first_mes', 'personality', 'scenario', 'mes_example', 'creator', 'character_version', 'creator_notes', 'system_prompt', 'post_history_instructions']) cmp(k, A[k], B[k]);
cmp('标签', A.tags ?? [], B.tags ?? []);
const noteA = A.extensions?.depth_prompt, noteB = B.extensions?.depth_prompt;
cmp('角色备注.内容', noteA?.prompt, noteB?.prompt);
if (noteA?.prompt || noteB?.prompt) {
  cmp('角色备注.深度', noteA?.depth ?? 4, noteB?.depth ?? 4);
  cmp('角色备注.角色', noteA?.role || 'system', noteB?.role || 'system');
}
const ga = A.alternate_greetings || [], gb = B.alternate_greetings || [];
cmp('备选开场白数量', ga.length, gb.length);
ga.forEach((g, i) => cmp(`备选开场白 [${i + 1}]`, g, gb[i]));
const gga = A.group_only_greetings || [], ggb = B.group_only_greetings || [];
cmp('群聊开场白数量', gga.length, ggb.length);
gga.forEach((g, i) => cmp(`群聊开场白 [${i + 1}]`, g, ggb[i]));

const entryView = e => {
  const x = e.extensions || {};
  return {
    启用: e.enabled !== false, 蓝灯: !!e.constant, 关键字: e.keys || [], 次要关键字: e.secondary_keys || [],
    次要逻辑: (e.secondary_keys || []).length ? x.selectiveLogic ?? 0 : null,
    位置: x.position, 深度: x.position === 4 ? x.depth : null, 角色: x.position === 4 ? x.role ?? 0 : null,
    顺序: e.insertion_order, 概率: x.useProbability && x.probability !== 100 ? x.probability : null,
    不可被激活: !!x.exclude_recursion, 不可激活: !!x.prevent_recursion, 延迟递归: x.delay_until_recursion || null,
    黏性: x.sticky || null, 冷却: x.cooldown || null, 延迟: x.delay || null, 扫描深度: x.scan_depth ?? null,
    向量化: !!x.vectorized, 群组: x.group || null,
    群组覆盖: x.group ? !!x.group_override : null, 群组权重: x.group ? x.group_weight ?? 100 : null,
    内容: e.content,
  };
};
const group = list => {
  const m = new Map();
  for (const e of list) { const k = e.comment || ''; if (!m.has(k)) m.set(k, []); m.get(k).push(e); }
  return m;
};
const ba = A.character_book || { entries: [] }, bb = B.character_book || { entries: [] };
cmp('世界书名称', ba.name, bb.name);
cmp('世界书条目数', ba.entries.length, bb.entries.length);
const ma = group(ba.entries), mb = group(bb.entries);
for (const [name, list] of ma) {
  const other = mb.get(name) || [];
  list.forEach((e, i) => {
    const tag = `条目「${name}」${list.length > 1 ? `#${i + 1}` : ''}`;
    if (!other[i]) { diffs.push(`${tag}：新卡里没有`); return; }
    const va = entryView(e), vb = entryView(other[i]);
    for (const k of Object.keys(va)) cmp(`${tag}.${k}`, va[k], vb[k]);
  });
}
for (const [name, list] of mb) if ((ma.get(name) || []).length < list.length) diffs.push(`条目「${name}」：旧卡里没有（新增）`);
// 条目在酒馆里的显示顺序（按 display_index）
const shown = list => [...list].sort((x, y) => (x.extensions?.display_index ?? 0) - (y.extensions?.display_index ?? 0)).map(e => e.comment).join('\n');
const oa = shown(ba.entries), ob = shown(bb.entries);
if (oa !== ob && ba.entries.length === bb.entries.length) diffs.push('世界书条目的排列顺序不同');

const regexView = r => ({
  启用: !r.disabled, 查找: r.findRegex, 替换: r.replaceString, 修剪: r.trimStrings || [], 来源: [...(r.placement || [])].sort(),
  仅显示: !!r.markdownOnly, 仅提示词: !!r.promptOnly, 编辑时运行: !!r.runOnEdit,
  最小深度: r.minDepth ?? null, 最大深度: r.maxDepth ?? null, 替换宏: r.substituteRegex || 0,
});
function cmpOrdered(label, a, b, nameKey, view) {
  cmp(`${label}数量`, a.length, b.length);
  cmp(`${label}顺序`, a.map(item => item[nameKey]), b.map(item => item[nameKey]));
  const groupByName = list => {
    const m = new Map();
    for (const item of list) {
      const k = item[nameKey] || '';
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(item);
    }
    return m;
  };
  const ma = groupByName(a), mb = groupByName(b);
  for (const [name, list] of ma) {
    const otherList = mb.get(name) || [];
    list.forEach((item, i) => {
      const tag = `${label}「${name}」${list.length > 1 ? `#${i + 1}` : ''}`;
      if (!otherList[i]) { diffs.push(`${tag}：新卡里没有`); return; }
      const va = view(item), vb = view(otherList[i]);
      for (const key of Object.keys(va)) cmp(`${tag}.${key}`, va[key], vb[key]);
    });
  }
  for (const [name, list] of mb) {
    const oldCount = (ma.get(name) || []).length;
    for (let i = oldCount; i < list.length; i++) {
      const tag = `${label}「${name}」${list.length > 1 ? `#${i + 1}` : ''}`;
      diffs.push(`${tag}：旧卡里没有（新增）`);
    }
  }
}

const ra = A.extensions?.regex_scripts || [], rb = B.extensions?.regex_scripts || [];
cmpOrdered('正则', ra, rb, 'scriptName', regexView);

const scriptView = s => ({
  启用: !!s.enabled, 内容: s.content, 介绍: s.info,
  按钮启用: s.button?.enabled !== false,
  按钮列表: (s.button?.buttons ?? []).map(b => ({ 名称: b.name, 可见: b.visible !== false })),
  数据: canonical(s.data ?? {}),
});
const sa = A.extensions?.tavern_helper?.scripts || [], sb = B.extensions?.tavern_helper?.scripts || [];
cmpOrdered('酒馆助手脚本', sa, sb, 'name', scriptView);
cmp('酒馆助手变量', canonical(A.extensions?.tavern_helper?.variables ?? {}), canonical(B.extensions?.tavern_helper?.variables ?? {}));

const KNOWN_EXT_KEYS = new Set(['regex_scripts', 'tavern_helper', 'world', 'talkativeness', 'fav', 'depth_prompt']);
const isNonEmptyExt = v => {
  if (v == null || v === '') return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
};
const extraExtKeys = new Set([
  ...Object.keys(A.extensions || {}).filter(k => !KNOWN_EXT_KEYS.has(k)),
  ...Object.keys(B.extensions || {}).filter(k => !KNOWN_EXT_KEYS.has(k)),
]);
for (const k of [...extraExtKeys].sort()) {
  const va = A.extensions?.[k], vb = B.extensions?.[k];
  if (!isNonEmptyExt(va) && !isNonEmptyExt(vb)) continue;
  cmp(`扩展字段.${k}`, canonical(va ?? null), canonical(vb ?? null));
}

if (!diffs.length) console.log('✓ 两张卡的已比对字段一致（角色设定、开场白、群聊开场白、世界书、正则、酒馆助手脚本与变量）');
else {
  console.log(`共 ${diffs.length} 处不同：`);
  diffs.forEach(d => console.log('- ' + d));
  process.exitCode = 1;
}
