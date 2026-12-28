<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/hero.zh-CN.dark.svg" />
    <img src="./assets/readme/hero.zh-CN.svg" width="100%" alt="Vela，在本地代码仓库中工作的桌面 AI 编程助手" />
  </picture>
</p>

<p align="center"><a href="./README.md">English</a> · <b>简体中文</b> · <a href="./README.zh-TW.md">繁體中文</a> · <a href="./README.ja.md">日本語</a> · <a href="./README.ko.md">한국어</a></p>

<p align="center">
  <a href="https://github.com/KryptonGao/VelaHarness/releases/latest"><img src="https://img.shields.io/github/v/release/KryptonGao/VelaHarness?label=release&color=2563eb" alt="最新版本" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-2563eb" alt="Apache-2.0 许可证" /></a>
  <img src="https://img.shields.io/badge/macOS-Apple%20Silicon-111827" alt="macOS Apple Silicon" />
  <img src="https://img.shields.io/badge/languages-EN%20%C2%B7%20%E7%AE%80%E4%BD%93%20%C2%B7%20%E7%B9%81%E9%AB%94%20%C2%B7%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%C2%B7%20%ED%95%9C%EA%B5%AD%EC%96%B4-111827" alt="五种界面语言" />
</p>

<p align="center"><a href="https://github.com/KryptonGao/VelaHarness/releases/latest"><strong>下载 macOS 版</strong></a> · <a href="#工作流程">工作流程</a> · <a href="#工作台与回复">工作台</a> · <a href="#快速开始">快速开始</a> · <a href="./docs/README.md">文档</a> · <a href="./RELEASE_NOTES.md">发行说明</a></p>

Vela 是在本机仓库里工作的桌面 AI 编程助手。打开项目或 Git worktree，先看方案再改文件，把能并行的部分交给子代理，提交前再核对 diff、轨迹和费用。

<p align="center"><a href="./assets/readme/vela-papertrail-review.png"><img src="./assets/readme/vela-papertrail-review.png" width="95%" alt="变更审查: 左边保留对话，右边逐文件对照修改前后的代码。" /></a><br /><sub>左边保留对话，右边逐文件对照修改前后的代码。</sub></p>

## 为什么用 Vela

| | |
| --- | --- |
| **默认在本地** | 任务在当前仓库或 worktree 里执行。会话、轨迹和设置保存在 `~/.vela`。 |
| **先方案，后改动** | Agent 处理日常修改，Plan 等你批准，Goal 跟进更大的目标。 |
| **过程看得见** | 紧凑工具行、并行子代理、逐节点轨迹和分屏工作台，方便核对每一步。 |
| **模型自己选** | 按账号登录、选择模型目录、添加自定义端点，费用可用人民币或美元查看。 |

## 工作流程

假设有个叫 **Papertrail** 的项目，列表切到看板后会丢失筛选条件。下面用同一个任务，展示从出方案到看改动的过程。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow.zh-CN.dark.svg" />
    <img src="./assets/readme/workflow.zh-CN.svg" width="100%" alt="提出、方案、执行，提交前再审查。" />
  </picture>
</p>

<table width="100%"><tr><td width="50%" valign="top"><strong>先看方案</strong><br /><a href="./assets/readme/vela-papertrail-plan.png"><img src="./assets/readme/vela-papertrail-plan.png" width="100%" alt="先看方案: 先审阅实施步骤、验证方法和范围，再决定是否执行。" /></a><br /><sub>先审阅实施步骤、验证方法和范围，再决定是否执行。</sub></td><td width="50%" valign="top"><strong>紧凑模式</strong><br /><a href="./assets/readme/vela-papertrail-compact.png"><img src="./assets/readme/vela-papertrail-compact.png" width="100%" alt="紧凑模式: 读取、编辑和命令收在可展开的过程行里，不淹没回答。" /></a><br /><sub>读取、编辑和命令收在可展开的过程行里，不淹没回答。</sub></td></tr></table>

<table width="100%"><tr><td width="50%" valign="top"><strong>子代理</strong><br /><a href="./assets/readme/vela-papertrail-subagents.png"><img src="./assets/readme/vela-papertrail-subagents.png" width="100%" alt="子代理: 主对话汇总任务，右侧标签页打开子代理自己的运行记录。" /></a><br /><sub>主对话汇总任务，右侧标签页打开子代理自己的运行记录。</sub></td><td width="50%" valign="top"><strong>轨迹视图</strong><br /><a href="./assets/readme/vela-papertrail-trace.png"><img src="./assets/readme/vela-papertrail-trace.png" width="100%" alt="轨迹视图: 在时间线上选中事件，看命令、返回结果和耗时。" /></a><br /><sub>在时间线上选中事件，看命令、返回结果和耗时。</sub></td></tr></table>

**Agent** 用于日常读写，**Plan** 先提方案、等你批准，**Goal** 持续跟进较大的目标。详见 [Plan 模式说明](./docs/features/plan-mode.md)。

## 工作台与回复

对话可以一直留在旁边，同时查看文件、diff、浏览器标签或子代理。工作台最多分成四个窗格，也可全屏；长提示会先折叠，方便回到回复。Intelligent UI 能把比较或计算做成回复里的原生交互卡片。

<table width="100%"><tr><td width="50%" valign="top"><strong>分屏工作台</strong><br /><a href="./assets/readme/vela-papertrail-workbench.png"><img src="./assets/readme/vela-papertrail-workbench.png" width="100%" alt="分屏工作台: 对话旁边同时打开两个文件。" /></a><br /><sub>对话旁边同时打开两个文件。</sub></td><td width="50%" valign="top"><strong>Intelligent UI</strong><br /><a href="./assets/readme/vela-papertrail-intelligent-ui.png"><img src="./assets/readme/vela-papertrail-intelligent-ui.png" width="100%" alt="Intelligent UI: 在回复里用交互卡片比较两种做法。" /></a><br /><sub>在回复里用交互卡片比较两种做法。</sub></td></tr></table>

<p align="center"><a href="./assets/readme/vela-papertrail-collapsed.png"><img src="./assets/readme/vela-papertrail-collapsed.png" width="78%" alt="折叠消息: 长提示先显示为带展开按钮的预览。" /></a><br /><sub>你发出的长消息默认折叠，点「展开」可看全文。</sub></p>

[分屏工作台](./docs/features/workbench-split.md) · [Intelligent UI](./docs/features/intelligent-ui.md) · [内嵌浏览器](./docs/features/browser.md)

## 工作区、模型与费用

查看 Git 历史、模型上下文，以及请求、Token 和预估费用。已登记的单价优先；否则使用 Pi 目录价格。报表可保留原币种，也可统一成人民币或美元。

<table width="100%"><tr><td width="50%" valign="top"><strong>Git 历史</strong><br /><a href="./assets/readme/vela-papertrail-git.png"><img src="./assets/readme/vela-papertrail-git.png" width="100%" alt="Git 历史: 沿分支图查看提交及其改动，不用离开工作区。" /></a><br /><sub>沿分支图查看提交及其改动，不用离开工作区。</sub></td><td width="50%" valign="top"><strong>上下文</strong><br /><a href="./assets/readme/vela-papertrail-context.png"><img src="./assets/readme/vela-papertrail-context.png" width="100%" alt="上下文: 看系统提示词、工具、规则和对话各占多少，还有多少余量。" /></a><br /><sub>看系统提示词、工具、规则和对话各占多少，还有多少余量。</sub></td></tr></table>

<table width="100%"><tr><td width="50%" valign="top"><strong>用量与费用</strong><br /><a href="./assets/readme/vela-papertrail-usage.png"><img src="./assets/readme/vela-papertrail-usage.png" width="100%" alt="用量与费用: 查看请求、Token 和预估费用，显示币种可选人民币或美元。" /></a><br /><sub>查看请求、Token 和预估费用。显示币种可保留原币，或换成人民币、美元。</sub></td><td width="50%" valign="top"><strong>模型与账号</strong><br /><a href="./assets/readme/vela-papertrail-models.png"><img src="./assets/readme/vela-papertrail-models.png" width="100%" alt="模型与账号: 管理供应商，并为每个账号选择模型目录。" /></a><br /><sub>管理供应商，并为每个账号选择「优先最新目录」或「合并目录」。</sub></td></tr></table>

[模型目录](./docs/guides/model-catalog.md) · [任务费用护栏](./docs/features/task-cost-guard.md)

## 扩展 Vela

把重复工作变成 Skill、定时任务或可复用的任务配方。也可以接入 MCP 服务和内置集成。

<p align="center"><a href="./assets/readme/vela-papertrail-skills.png"><img src="./assets/readme/vela-papertrail-skills.png" width="70%" alt="技能市场: 浏览可复用的 Skill，管理哪些可以交给代理使用。" /></a><br /><sub>浏览可复用的 Skill，管理哪些可以交给代理使用。</sub></p>

[定时任务](./docs/features/scheduled-tasks.md) · [任务配方](./docs/features/task-recipes.md) · [MCP 服务](./docs/features/mcp.md) · [内置集成](./docs/features/built-in-mcp-plugins.md) · [记忆](./docs/features/memory.md) · [技能市场](./docs/guides/skill-market.md)

> 点击图片可看原图。截图来自 Vela 真实界面组件；Papertrail 项目、会话、测试输出、耗时和单价均为演示数据，不代表实测或厂商定价。截图不含 macOS 原生窗口层。

## 快速开始

1. 从 [Releases](https://github.com/KryptonGao/VelaHarness/releases/latest) 下载 **macOS Apple Silicon** 版。`.dmg` 用于安装，`.zip` 内是应用本体；可以用 `SHA256SUMS.txt` 核对文件。构建采用临时签名，未经 Apple 公证；若 macOS 阻止首次打开，参见[安装与更新说明](./docs/guides/updates.md)。
2. 到 **设置 → 模型与账号** 登录供应商，或添加自定义模型端点。支持的账号可优先使用最新目录，或与内置列表合并。
3. 打开项目目录或 worktree，选择 Agent、Plan 或 Goal，描述要改什么。

当前版本：**1.3.10**。目录、币种和折叠消息的细节见[发行说明](./RELEASE_NOTES.md)。

## 权限与数据

Vela 在本地工作区或 Git worktree 执行任务。你可以选择手动确认、由模型辅助审批，或完整访问。这些是确认策略，不是操作系统沙箱。会话、设置和轨迹保存在 `~/.vela`，开发版使用 `~/.vela-dev`。详见[权限规则](./docs/features/permission-rules.md)和[工作区检查点](./docs/features/checkpoints.md)。

## 开发

需要 Node.js 22.19+，以及仓库固定的 pnpm 11.24.0：

```sh
pnpm install
pnpm dev
```

`pnpm build` 构建应用，`pnpm test` 运行类型检查与单元测试。要检查真实 Electron 界面，可运行 `pnpm test:ui`，或构建后运行 `pnpm test:smoke`。

Vela 在 Electron 中嵌入 [Pi Agent SDK](https://github.com/earendil-works/pi)。另见[开发指南](./docs/guides/development.md)、[无界面 Runner](./docs/guides/headless-runner.md)和[项目文档](./docs/README.md)。

## 许可证

[Apache-2.0](./LICENSE)
