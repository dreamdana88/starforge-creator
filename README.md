# 星辰工坊写卡

由女性向 SillyTavern 预设 宙之花-星辰工坊 改造的 角色卡与世界书写卡 skill。

Skill 入口在 `.agents/skills/starforge-creator/SKILL.md`。它只做路由：规则在 `AGENTS.md`，各模块流程在 `prompts/`，模板、创作法则和知识库分别在 `templates/`、`rules/`、`references/`。

`works/` 是本地作品目录，由开工流程在使用者自己的机器上生成，不包含在本仓库里。

首次使用离线打包工具（`scripts/pack_card.js`）前，请先在项目根目录运行一次 `npm ci` 安装依赖，之后即可完全离线运行 `node scripts/pack_card.js works/<作品>`。

根目录另附离线「正则状态栏预览画室」（`正则状态栏预览器.html`，双击即开）及预览包装配脚本（`node scripts/make_preview.js works/<作品>`）：支持直接拖入酒馆 Regex JSON 或 `.png` / `.json` 角色卡，内置轻量酒馆助手 / MVU 离线模拟垫片、多端视口与深浅底对照，并支持 `?src=` 自动加载，方便配合带浏览器能力的 Agent 写状态栏与首页美化时自动实景自检。


# 不开源不开源不开源！需要二改请联系原作者要授权，每个字都是本人心血禁止拿来主义。
