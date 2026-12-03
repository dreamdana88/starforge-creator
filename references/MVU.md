# MVU 变量系统现行参考

> 唯一真源（2026-12-03 合并整理）：整合星辰工坊 MVU 概览、酒馆助手现行规则（`mvu角色卡.mdc` / `mvu变量框架.mdc` 2026-05-31 版）与酒馆助手／MagVarUpdate 源码实证。已清理所有历史冲突写法与与本工坊无关的前端工程打包说明。

## 1. 系统概览

MVU（MagVarUpdate）是一套运行于酒馆助手（JS-Slash-Runner）环境中的消息楼层变量框架。它用 **Zod 4.x** 定义并校验变量结构，通过 AI 在回复末尾输出 `<UpdateVariable>` 中的 **JSON Patch 风格**指令增量更新变量，并由脚本在每条 AI 回复末尾附加 `<StatusPlaceHolderImpl/>` 供状态栏美化正则替换。

核心特性：
- **类型安全与容错**：Zod 4.x Schema 校验每次更新，用 `z.transform` 自动钳制越界值，不依赖 AI 死守数值边界
- **增量更新**：仅输出本轮变化的变量指令，节省 token 与 AI 注意力
- **状态栏不掉落**：占位符由 MVU 脚本自动附加，正则稳定替换为 HTML 界面（开场白需手动补一行 `<StatusPlaceHolderImpl/>`）
- **楼层快照**：变量随消息楼层存储在 `stat_data` 下，回溯或重 roll 自动回退到对应楼层状态

---

## 2. 五模块架构与文件落点

按 `30` → `31` → `32` →（`33` 可选）→ `34` 顺序依赖：

| 模块 | 职能 | 卡内落点 |
|---|---|---|
| `30_MVU1-结构` | 加载主脚本、定义 Zod 4 变量结构、配置过滤正则 | 脚本「mvu」「变量结构」；正则「不发送&隐藏变量更新」（或折叠三正则）、「[不发送]界面占位符」 |
| `31_MVU2-初始化` | 按 Schema 编写默认初始值与多开局初始值 | 世界书 `[initvar]变量初始化勿开`（禁用）；多开局在开场白写 `<UpdateVariable><initvar>…</initvar></UpdateVariable>` |
| `32_MVU3-更新规则` | 编写变量触发规则并放入两条固定世界书条目 | 世界书 `变量列表`（D0/D1）、`[mvu_update]变量更新规则`、`[mvu_update]变量输出格式`（D0） |
| `33_MVU4-动态内容` | （可选）用 EJS 依变量动态注入分阶段人设或剧情指令 | 世界书蓝灯条目（需提示词模板扩展），或「待命禁用条目 + `@@private` 加载器」 |
| `34_MVU5-状态栏` | （可选）用 HTML/CSS/JS 可视化展示 `stat_data` | `MVU/状态栏.html` + 启用正则 `[界面]状态栏`；开场白末尾补 `<StatusPlaceHolderImpl/>` |

主脚本固定写法（去掉旧版 `@beta`）：
```js
import 'https://testingcf.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate/artifact/bundle.js';
```

变量结构脚本固定骨架：
```js
import { registerMvuSchema } from 'https://testingcf.jsdelivr.net/gh/StageDog/tavern_resource/dist/util/mvu_zod.js';

export const Schema = z.object({
  // 在此定义变量结构
});

$(() => {
  registerMvuSchema(Schema);
});
```

---

## 3. Zod 4 变量结构规范

编写 `Schema` 时严格遵守以下规则（均为 Zod 4.x 实测规范）：

- **全局库**：`z`（Zod 4.x）和 `_`（Lodash）默认全局可用，**禁止**写 `import { z } from 'zod'` 或 `import _ from 'lodash'`；统一用 `export const Schema = z.object({ ... })`，不要用 `export default`
- **幂等性**：增量更新会反复解析数据，必须保证 `Schema.parse(Schema.parse(input))` 与 `Schema.parse(input)` 结果完全一致，谨慎编写 `z.transform`
- **数值与类型转换**：数字优先用 `z.coerce.number()` 容错字符串数字；**不要**使用其他 `z.coerce.xxx()`（如 `z.coerce.boolean()` 会把 `"false"` 转成 `true`），布尔直接用 `z.boolean()`
- **对象优先于数组**：可按名称访问的数据（角色、物品栏、任务等）一律用 `z.record()`，不用 `z.array()`；Zod 4 的 `z.record` **必须传两个参数**（键类型、值类型）
- **结构选型优先级**：
  1. 动态可选键 + 同值类型：`z.record(z.string().describe('键说明'), valueType)`
  2. 固定必需键 + 同值类型：`z.record(z.enum(['k1', 'k2']), valueType)`
  3. 固定可选键 + 同值类型：`z.partialRecord(z.enum(['k1', 'k2']), valueType)`
  4. 固定必需键 + 不同值类型：`z.object({ k1: t1, k2: t2 })`
  5. 部分必需 + 动态可选 + 同值类型：`z.intersection(z.object({ req: t1 }), z.record(z.string(), t1))`
- **可清除对象**：可被 JSON Patch `remove` 清除的对象，用 `z.object({ 字段: 类型.prefault(...) }).prefault({})`，不用 `.optional()`
- **默认值与 `z.prefault`**：
  - 用 `z.prefault()` 而非 `z.default()`；**仅在明确需要或复杂结构兜底时添加**
  - `prefault(value)` 的传入值必须合法：复合类型用了 `.prefault({})` 时，其内部所有字段也必须各自有 `.prefault(...)`
- **容错限制**：用户明确要求数值范围或数量上限时，用 `z.transform` 修正（如 `.transform(v => _.clamp(v, 0, 100))`、`_().entries().takeRight(10)`），**不要**用 `.min()/.max()` 直接报错拒绝整次更新
- **特殊格式与顺序**：罕见的固定格式字符串优先用 `z.templateLiteral`；按插入顺序截断可用 `_(data).entries()`，若 `transform` 内会重排键序则补 `$time: z.coerce.number().prefault(() => Date.now())`
- **描述与复用**：仅在无字段名说明时用 `z.describe()`（如 `z.record` 的键）；所有结构尽量内联写在 `export const Schema = z.object({ ... })` 内
- **常见语法陷阱（务必避开）**：
  - `z.passthrough` 与 `z.strict`（以及 `.strict()`）在 Zod 4 现行规则中**不存在／禁用**
  - `z.transform(fn)` 的 `fn` 只接收解析后的 `value`，**不要**使用第二参数 `context`
  - `z.extend` 只能接在 `z.object` / `z.looseObject` / `z.strictObject` 后，**不能**接在 `.prefault({})` 之后

---

## 4. 字段前缀（源码实证）

> 来源：酒馆助手 `src/function/macro_like.ts`（JS-Slash-Runner main 分支）与 MagVarUpdate 源码核对（2026-10-29）。

| 前缀 | 实际效果 | 实现方 | 适用场景 |
|---|---|---|---|
| `$` | **变量列表隐藏**：酒馆助手的变量宏在输出整份 `stat_data` 时会深度剔除以 `$` 开头的键（`omitDeepBy`）。前缀没有写保护 | 酒馆助手变量宏 | 客观真相、后台计算状态、防剧透字段；脚本、EJS、前端均可读取，输出时要控制可见范围 |
| `_` | **可见、直接路径只读**：已注册的现行 MVU Zod 处理器拒绝直接修改含 `_` 路径段的更新命令；前缀规则只检查命令路径，整体替换上层容器不能依赖这层保护 | MVU Zod 处理器 | 副本章节、获得时间等由脚本维护的字段；确需维护跨轮约束时，可在 `Mvu.events.VARIABLE_UPDATE_ENDED` 中恢复对应字段 |

需要 AI 更新的字段应保留在变量列表中。对 `$` 与 `_` 字段统一省略更新规则，输出格式也要求 AI 不修改这两类字段。

---

## 5. 世界书固定条目与五种更新操作

启用 MVU 的角色卡世界书固定包含四条核心条目（模板见 `templates/MVU/`，配置见 `templates/index-MVU片段.yaml`）：

1. **`[initvar]变量初始化勿开`**（禁用，蓝灯，角色定义之前）：默认 YAML 初始值；若某条开场白自带 `<UpdateVariable><initvar>…</initvar></UpdateVariable>`，该开局忽略此条目。
2. **`变量列表`**（启用，蓝灯，@D0 或 @D1；不要放 D2/D3，免得夹在旧回复间让 AI 误以为过期）：
   ```
   ---
   <status_current_variable>
   {{format_message_variable::stat_data}}
   </status_current_variable>
   ```
3. **`[mvu_update]变量更新规则`**（启用，蓝灯）：YAML 格式，声明各字段的 `type`（`string` 省略）、可选 `format/range/category/value` 及 `check` 触发条件；`_` 与 `$` 开头字段不列规则。
4. **`[mvu_update]变量输出格式`**（启用，蓝灯，@D0）：固定要求 AI 在回复末尾输出 `<UpdateVariable>`，包含 `<Analysis>` 与 `<JSONPatch>`。

**额外模型解析前缀**：
- 当玩家在 MVU 设置中开启「额外模型解析」（用独立 API 专门算变量）时，带 `[mvu_update]` 的条目只发给变量模型、不发给剧情模型；带 `[mvu_plot]` 的条目（如文风、动态人设、导演指令）只发给剧情模型、不发给变量模型。未开启时两前缀不起作用，照常发送。

**`<JSONPatch>` 支持的五种操作**（以 `templates/MVU/变量输出格式.yaml` 为准）：
- `replace`：替换已有路径的值 `{ "op": "replace", "path": "/好感度", "value": 75 }`
- `delta`：对已有数值做增减 `{ "op": "delta", "path": "/好感度", "value": 3 }`
- `insert`：向对象新增键，或用 `/-` 向数组末尾追加 `{ "op": "insert", "path": "/物品栏/玉佩", "value": { "描述": "旧物", "数量": 1 } }`
- `remove`：删除对象键或数组元素 `{ "op": "remove", "path": "/物品栏/玉佩" }`
- `move`：移动路径（**注意目标键名是 `to`，不是 `path`**）`{ "op": "move", "from": "/旧路径", "to": "/新路径" }`

---

## 6. MVU 脚本与前端 API 速查

编写状态栏、导演脚本、弹窗小工具等自定义代码时，优先使用 MVU 框架接口（均挂在全局 `Mvu` 对象上）。

### 6.1 等待初始化

在脚本或前端界面顶部先等待一次：
```js
await waitGlobalInitialized('Mvu');
// 前端界面若需确保当前楼层已有 stat_data，可再等：
await waitUntil(() => _.has(getVariables({ type: 'message' }), 'stat_data'));
```

### 6.2 读取与写回楼层变量

MVU 数据统一存放在消息楼层变量的 `stat_data` 键下：
```js
await waitGlobalInitialized('Mvu');

// 读取当前前端所在楼层（或指定楼层号、'latest'、-2 等）
const floor = { type: 'message', message_id: getCurrentMessageId() };
const mvuData = Mvu.getMvuData(floor);
const sd = _.get(mvuData, 'stat_data', {});

// 在前端状态栏中，也可直接用 getAllVariables() 读取当前楼层合并后的变量
const sd2 = _.get(getAllVariables(), 'stat_data', {});

// 修改后写回同一楼层
await Mvu.replaceMvuData(mvuData, floor);
```

### 6.3 自行解析 AI 输出（`generate` 场景）

通过 `generate()` 自行调用模型不会产生新楼层，MVU 不会自动解析其中的 `<UpdateVariable>`。如需解析并写回，手动调用 `Mvu.parseMessage`：
```js
await waitGlobalInitialized('Mvu');
const floor = { type: 'message', message_id: getCurrentMessageId() };
const oldData = Mvu.getMvuData(floor);
const message = await generate({ user_input: '...' });
const newData = await Mvu.parseMessage(message, oldData);

// 只更新当前楼层变量（不新建消息；若回复里没有变量更新，parseMessage 可能返回 undefined，写回前先判空）：
if (newData) await Mvu.replaceMvuData(newData, floor);
```

要将回复和变量一起保存为新楼层，可将最后的写回调用换为 `await createChatMessages([{ role: 'assistant', message, data: newData }]);`。

### 6.4 事件钩子（`Mvu.events`）

1. **`Mvu.events.VARIABLE_INITIALIZED`**：新聊天开局变量初始化完成时触发，适合做开局后台补跑：
   ```js
   await waitGlobalInitialized('Mvu');
   eventOn(Mvu.events.VARIABLE_INITIALIZED, variables => {
     // 直接修改 variables.stat_data
   });
   ```

2. **`Mvu.events.COMMAND_PARSED`**：变量更新命令解析完成后触发，可用于清洗 AI 误写的路径（如多余连字符、繁简转换）：
   ```js
   await waitGlobalInitialized('Mvu');
   eventOn(Mvu.events.COMMAND_PARSED, (_variables, commands) => {
     for (const cmd of commands) {
       if (cmd.args[0] === '角色.好-感度') cmd.args[0] = '角色.好感度';
     }
   });
   ```

3. **`Mvu.events.VARIABLE_UPDATE_ENDED`**：每轮变量更新完成后触发，可同时拿到 `(new_variables, old_variables)`。Schema 无法获取旧值，所有**跨轮比较、硬只读还原、后台导演演化**都在这里实现：
   ```js
   await waitGlobalInitialized('Mvu');
   eventOn(Mvu.events.VARIABLE_UPDATE_ENDED, (new_variables, old_variables) => {
     // 例 1：维护必须保持的旧值，包括上层对象被整体替换的情况
     _.set(new_variables, 'stat_data.副本._章节', _.get(old_variables, 'stat_data.副本._章节'));

     // 例 2：限制单轮好感度变动幅度不超过 ±3
     const oldVal = _.get(old_variables, 'stat_data.角色.好感度', 0);
     _.update(new_variables, 'stat_data.角色.好感度', v => _.clamp(v, oldVal - 3, oldVal + 3));

     // 例 3：检测首次跨越阈值并写入隐藏标记
     const newVal = _.get(new_variables, 'stat_data.角色.好感度', 0);
     if (oldVal < 30 && newVal >= 30) {
       _.set(new_variables, 'stat_data.$flag.突破30', true);
     }
   });
   ```
