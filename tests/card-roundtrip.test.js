const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { parseYaml, buildCard } = require('../scripts/pack_card.js');

test('index.yaml 支持锚点合并和块标量，并报告无效清单', () => {
  const manifest = parseYaml(`---
默认: &默认 { 启用: true, 顺序: 100 }
条目:
  - <<: *默认
    顺序: 900
    内容: |2-
      第一行
      第二行
对话示例: >-
  普通段落

    缩进的文字
  结尾
角色描述: |+
  留空行

`);

  assert.deepEqual(manifest.条目, [{ 启用: true, 顺序: 900, 内容: '第一行\n第二行' }]);
  assert.equal(manifest.对话示例, '普通段落\n\n  缩进的文字\n结尾');
  assert.equal(manifest.角色描述, '留空行\n\n');
  assert.throws(() => parseYaml('卡名: 甲\n卡名: 乙'), /Map keys must be unique/);
  assert.throws(() => parseYaml('- 测试'), /顶层必须是映射/);
});

const scripts = path.join(__dirname, '..', 'scripts');
function run(script, ...args) {
  return spawnSync(process.execPath, [path.join(scripts, script), ...args], { encoding: 'utf8' });
}

test('拆卡往返保留角色设定、正则、群组和脚本按钮，比对能发现字段丢失', t => {
  const tmpRoot = fs.realpathSync(os.tmpdir());
  const tmp = fs.mkdtempSync(path.join(tmpRoot, 'starforge-card-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(tmp)), tmpRoot);
    fs.rmSync(tmp, { recursive: true });
  });

  fs.writeFileSync(path.join(tmp, 'index.yaml'), `卡名: 往返测试
标签: ["江湖", "测试"]
群聊开场白:
  - 群聊专用开场白
系统提示词: 系统提示
历史后指令: 后置指令
角色备注: { 内容: 角色备注, 深度: 3, 角色: user }
条目:
  - 名称: 世界书
    内容: 群组测试
    群组: { 名称: 线索组, 覆盖: true, 权重: 42 }
扩展字段:
  正则:
    - 正则名称: 推理正则
      id: regex-reasoning
      查找表达式: 样例
      内容: 替换文本
      替换宏: 2
      来源: { 推理: true }
    - 正则名称: 输出正则
      id: regex-output
      内容: ""
      来源: { AI输出: true }
  酒馆助手:
    变量: { x: 1, nested: { ok: true } }
    脚本库:
      - 名称: 玉宸奇谈
        id: news
        内容: "console.log('news')"
        数据: { y: 2, list: [1, 2] }
        按钮:
          启用: true
          按钮列表:
            - { 名称: 玉宸奇谈, 可见: true }
            - { 名称: 测试按钮, 可见: false }
      - 名称: 关闭按钮
        id: disabled-buttons
        内容: ""
        按钮: { 启用: false }
`);

  const original = path.join(tmp, 'original.json');
  const extracted = path.join(tmp, 'extracted');
  const repacked = path.join(tmp, 'repacked.json');
  for (const args of [
    ['pack_card.js', tmp, '--out', original],
    ['unpack_card.js', original, extracted],
    ['pack_card.js', extracted, '--out', repacked],
    ['diff_card.js', original, repacked],
  ]) {
    const result = run(...args);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  }

  const originalData = JSON.parse(fs.readFileSync(original, 'utf8'));
  const repackedData = JSON.parse(fs.readFileSync(repacked, 'utf8'));
  assert.deepEqual(repackedData.data, originalData.data);

  const changed = path.join(tmp, 'changed.json');
  for (const [field, change] of [
    ['按钮列表', d => d.extensions.tavern_helper.scripts[0].button.buttons.shift()],
    ['按钮启用', d => { d.extensions.tavern_helper.scripts[1].button.enabled = true; }],
    ['酒馆助手脚本顺序', d => d.extensions.tavern_helper.scripts.reverse()],
    ['正则顺序', d => d.extensions.regex_scripts.reverse()],
    ['来源', d => { d.extensions.regex_scripts[0].placement = []; }],
    ['标签', d => d.tags.pop()],
    ['群组覆盖', d => { d.character_book.entries[0].extensions.group_override = false; }],
    ['群组权重', d => { d.character_book.entries[0].extensions.group_weight = 10; }],
    ['system_prompt', d => { d.system_prompt = ''; }],
    ['post_history_instructions', d => { d.post_history_instructions = ''; }],
    ['角色备注.深度', d => { d.extensions.depth_prompt.depth = 5; }],
    ['群聊开场白', d => { d.group_only_greetings = []; }],
    ['酒馆助手变量', d => { d.extensions.tavern_helper.variables = {}; }],
    ['数据', d => { d.extensions.tavern_helper.scripts[0].data = {}; }],
    ['扩展字段.custom_plugin', d => { d.extensions.custom_plugin = { flag: true }; }],
  ]) {
    const fixture = structuredClone(originalData);
    change(fixture.data);
    fs.writeFileSync(changed, JSON.stringify(fixture));
    const result = run('diff_card.js', original, changed);
    assert.equal(result.status, 1, field);
    assert.ok(result.stdout.includes(field), result.stdout || result.stderr);
  }
});

test('打包器入口校验拒绝错误类型，不静默丢弃数据', () => {
  const cases = [
    ['第一条消息: 你好', /第一条消息.*必须是列表/],
    ['群聊开场白: 群聊', /群聊开场白.*必须是列表/],
    ['标签: 江湖', /标签.*必须是列表/],
    ['条目: { 名称: 错 }', /条目.*必须是列表/],
    ['条目:\n  - 纯文本条目', /条目\[0\].*必须是映射/],
    ['条目:\n  - 名称: 绿灯\n    激活策略: { 类型: 绿灯, 关键字: 错 }', /关键字.*必须是列表/],
    ['角色备注: 错', /角色备注.*必须是映射/],
    ['扩展字段: 错', /扩展字段.*必须是映射/],
    ['扩展字段:\n  正则: { 正则名称: 错 }', /扩展字段\.正则.*必须是列表/],
    ['扩展字段:\n  酒馆助手:\n    脚本库: { 名称: 错 }', /扩展字段\.酒馆助手\.脚本库.*必须是列表/],
    ['扩展字段:\n  酒馆助手:\n    变量: [1, 2]', /扩展字段\.酒馆助手\.变量.*必须是映射/],
    ['扩展字段:\n  酒馆助手:\n    脚本库:\n      - 名称: 错数据\n        内容: ""\n        数据: [1]', /数据.*必须是映射/],
  ];
  for (const [yamlText, pattern] of cases) {
    const manifest = parseYaml(yamlText);
    assert.throws(() => buildCard(manifest, process.cwd(), '校验测试'), pattern, yamlText);
  }
});

test('inspect_card 支持 JSON/PNG 体积统计并检出占位符、非法正则和空脚本', t => {
  const tmpRoot = fs.realpathSync(os.tmpdir());
  const tmp = fs.mkdtempSync(path.join(tmpRoot, 'starforge-inspect-'));
  t.after(() => fs.rmSync(tmp, { recursive: true }));

  const cardPath = path.join(tmp, 'bad.json');
  fs.writeFileSync(cardPath, JSON.stringify({
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name: '体检测试',
      description: '角色名是 ${角色名}，内联模板 <% const x = `${a}`; %>',
      first_mes: '开场白正文',
      alternate_greetings: [],
      character_book: {
        name: '测试世界书',
        entries: [
          {
            id: 0,
            comment: '蓝灯总览',
            content: '<% const bigCode = "x".repeat(200); %>这是一段蓝灯世界观设定。',
            constant: true,
            enabled: true,
            keys: [],
            insertion_order: 100,
            extensions: { exclude_recursion: true, prevent_recursion: true },
          },
          {
            id: 1,
            comment: '角色-测试配角',
            content: '一位性格沉稳的同行伙伴。',
            constant: false,
            enabled: true,
            keys: ['测试配角'],
            insertion_order: 200,
            extensions: { exclude_recursion: true, prevent_recursion: true },
          },
          {
            id: 2,
            comment: '地点-测试城镇',
            content: '一座临江而建的小城。',
            constant: false,
            enabled: true,
            keys: ['测试城镇'],
            insertion_order: 210,
            extensions: { exclude_recursion: true, prevent_recursion: true },
          },
          {
            id: 3,
            comment: 'NSFW-测试',
            content: '不计入普通日常聊天的亲密档案内容。',
            constant: false,
            enabled: true,
            keys: ['亲密'],
            insertion_order: 220,
            extensions: { exclude_recursion: true, prevent_recursion: true },
          },
          {
            id: 4,
            comment: '无键绿灯',
            content: '绿灯正文',
            constant: false,
            enabled: true,
            keys: [],
            insertion_order: 230,
            extensions: { exclude_recursion: true, prevent_recursion: true },
          },
        ],
      },
      extensions: {
        regex_scripts: [
          { scriptName: '坏正则', disabled: false, findRegex: '/[未闭合/g', replaceString: '' },
        ],
        tavern_helper: {
          scripts: [{ name: '空脚本', enabled: true, content: '   ' }],
          variables: {},
        },
      },
    },
  }));

  const res = run('inspect_card.js', cardPath);
  assert.equal(res.status, 1, res.stdout || res.stderr);
  assert.match(res.stdout, /已排除 EJS 代码/);
  assert.match(res.stdout, /单轮常驻/);
  assert.match(res.stdout, /日常聊天预估.*常驻 \+ 1 角色 \+ 1 地点/);
  assert.match(res.stdout, /含 NSFW 1 条未计入日常/);
  assert.match(res.stdout, /常驻 Top 5:/);
  assert.doesNotMatch(res.stdout, /tok/);
  assert.match(res.stdout, /模板占位符残留：角色描述 含 \$\{角色名\}/);
  assert.doesNotMatch(res.stdout, /\$\{a\}/);
  assert.match(res.stdout, /绿灯条目缺少关键字：无键绿灯/);
  assert.match(res.stdout, /正则语法错误：「坏正则」/);
  assert.match(res.stdout, /已启用的酒馆助手脚本内容为空：「空脚本」/);
});
