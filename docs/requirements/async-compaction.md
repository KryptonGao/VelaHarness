# 异步上下文压缩（Async Compaction）需求

**Status:** Implemented as a desktop experiment, **off by default**. See [Hidden desktop settings](../guides/hidden-settings.md#experimental-behavior) to opt in. Without the opt-in, Pi retains its usual foreground auto-compaction and manual `/compact` behavior.

The implementation reserves 5% of the effective window for growth before the foreground threshold, in addition to capping the start point at 65%. Automatic foreground compaction waits at most 1.5 seconds for an in-flight summary before falling back; manual compaction only reuses an already-ready result without custom instructions. Virtual routes without a stable physical model stay on Pi’s foreground path. An applied experiment entry uses Pi’s standard text summary format: reopening the conversation does not require the experiment to be enabled.

## 目标

把"生成压缩摘要"提前到后台，与主任务重叠执行，减少用户可见的停顿。核心工程问题：压缩进行时 Agent 仍在产生新消息，必须保证摘要安全地接入当前上下文，且不丢内容、不重复、不写回已失效的历史。

参照 Codex 的 Async Compaction，其关键思路是：

- 达到较低的后台启动阈值时，捕获历史快照并启动独立的压缩请求，主 Agent 继续运行。
- 后台结果只保存为待采用的候选结果；在主循环的检查点校验后才采用。
- 采用后的上下文 = 压缩（启动时的历史）+ 启动后新增的内容，不能用候选结果直接覆盖当前历史。
- 生成成功与采用成功是两个状态；被丢弃的请求仍然消耗用量，需要记账。
- 到前台必须压缩的阈值时，后台结果可复用；失败或失效则走原有的前台压缩。

Codex 部分的阈值与开关状态引自上游源码，尚未在本仓库核对；Vela 自己的阈值不依赖这些数字。

## 范围

首版包含：

- 根会话的后台摘要，沿用 Pi 的文本摘要。
- 在 Pi 的 `turn_end` 边界提交。
- 最终提交校验、前台兜底、独立计费与 Trace。

首版不包含：SubAgent 的后台压缩、全局并发上限、provider 原生压缩协议（加密 compaction item 等）。这些在生命周期与计费稳定后再评估。

## 现状与约束

| 现有部分 | 实现 | 对本功能的意义 |
| --- | --- | --- |
| 手动压缩 | `packages/agent/src/runtime.ts` 的 `compactConversation` 调用 `session.compact()` | Pi 的 `compact()` 第一行是 `await this.abort()`，不能改成后台调用，后台请求要走底层摘要能力 |
| 自动压缩触发点 | `runtime.ts` 的 `contextLimitUsage` 中 `compactAt = contextWindow - reserveTokens` | 作为前台兜底线，后台启动线要低于它 |
| 有效窗口 | `packages/shared/src/context-limit.ts` 的 `effectiveContextWindow`、`compactionTokensForLimit` | 后台阈值使用同一个有效窗口；窗口被收窄时 reserve 会按比例缩小，后台余量随之变小 |
| Pi 边界提交 | `turn_end` 扩展可返回 compaction 草稿，由 `_commitBoundaryDrafts` 追加并刷新上下文 | 作为采用入口；Pi 会保留 `firstKeptEntryId` 到提交时末尾之间的内容，新增尾部自然留下 |
| 追踪 | `packages/agent/src/runtime-tracing.ts` 的 `subscribeTracedSession` 在 `compaction_start/end` 间切换共享 `streamFunction` | 后台请求不能复用这套切换，需要独立的请求函数 |
| Trace | `packages/agent/src/trace.ts` 用单个 `operation` 指针记录压缩与重试 | 后台压缩与重试重叠时会互相覆盖，需要按 `jobId` 单独记录 |
| 费用 | `runtime.ts` 的 `recordTaskUsage` 只接收 assistant 消息 | 需要为摘要请求增加独立记账入口，并绑定启动时的任务 |
| Recipe | `packages/agent/src/recipe-stage.ts` 的 `suspendAutomaticRecovery` 关闭自动压缩 | 新调度器必须尊重 |
| 界面 | `ContextUsage` 只有 `compactAt`；`ContextTab.tsx` 只画一条线；`apps/desktop/src/preload/stream-event.ts` 有事件白名单 | 需要第二条线、状态与新事件 |
| Pi 导出 | 补丁已导出 `compact`，未导出 `prepareCompaction` | 在现有补丁里补导出 |

## 设计

### 控制器与状态

每个会话一个后台压缩控制器（`packages/agent/src/async-compaction.ts`），主要状态 `idle → running → ready → applied`，结束原因记 `discarded / failed / cancelled`。

约束：

- 每个会话同一时间只维护一个可采用的后台任务。
- 后台 Promise 完成时只保存候选结果和请求用量。
- 只有主循环的提交边界可以修改有效上下文。

### 快照字段

| 字段 | 作用 |
| --- | --- |
| `jobId` | 记账与 Trace 的唯一标识 |
| `sessionInstanceId`、`taskId` | 校验会话没有被替换；费用记到启动请求时的任务 |
| `historyEpoch` | 回退、切分支、再次压缩等改变历史结构的操作才递增；普通追加不递增 |
| `cutoffEntryId`、`firstKeptEntryId` | 快照末尾，以及压缩后开始保留原文的位置 |
| `prefixFingerprint` | 按"模型实际看到的前缀"计算，覆盖 `context_edit` 的投影，不能只数条目 |
| `requestContextKey` | 模型、账号及影响摘要兼容性的配置 |

### 摘要生成

使用 Pi 的 `prepareCompaction()` 确定摘要范围、近期保留内容和上一份摘要，再调用 `compact()` 生成摘要，保留 `previousSummary`、文件操作记录和 split-turn 处理。准备所需的历史先做不可变快照。请求使用独立的 `AbortController`、认证上下文和 `streamFunction`。

### 采用与兜底

- **`turn_end`：** 有 `ready` 且校验通过时，返回 `[...event.entries, compactionEntry]`。必须保留 `...event.entries`，因为 Pi 用返回的数组替换累计草稿。
- **最终提交校验（Pi 补丁）：** 所有扩展跑完后，对最终草稿调用可选 guard；校验会话、`historyEpoch`、模型与账号配置、快照边界、`firstKeptEntryId`、前缀指纹和草稿冲突；通过后立即追加并刷新，中间不插入 `await`。
- **`session_before_compact`：** 有兼容的 `ready` 就直接返回；`running` 就在可取消、有超时的等待中复用；失败、失效或不适用就走 Pi 默认路径。返回前检查"摘要 + 保留内容 + 新增尾部"仍装得下，装不下则放弃候选。
- **手动 `/compact`：** 可复用 `ready`；带自定义指令时视为不兼容。
- **`applied`：** 以收到对应 compaction 条目的 `entry_appended` 为准，而不是请求返回；Pi 通过边界草稿提交时不会发 `compaction_start/end`。

### 阈值

设 `C` 为有效窗口，`R` 为 `reserveTokens`，`H = C - R` 为现有前台触发点，`S` 为后台启动点。首版 `S = min(0.65 × C, H - 增长余量)`，并保证 `S < H`。窗口被收窄时余量很小（例如有效窗口 64,000、reserve 16,000，则 `H = 48,000`，65% 为 41,600，只剩约 6,400 tokens），这类会话收益有限，仍依赖完整的前台兜底。后续可按摘要耗时和工具输出规模自适应。

### 生命周期

| 事件 | 行为 |
| --- | --- |
| 正常追加消息、工具结果 | 保留后台任务，采用时保留新增尾部 |
| 回退、切分支、替换会话、`context_edit` 改到快照前缀 | 使候选失效 |
| 切换模型、账号或影响兼容性的配置 | 重新验证，必要时失效 |
| 用户停止 | 停止新任务，取消当前后台请求并记录已发生用量（Codex 选择保留已运行任务，这是有意的差异） |
| 关闭或删除会话 | 取消请求，禁止迟到结果写回 |
| 任务预算耗尽 | 禁止新摘要请求，取消在途工作 |
| 结构化 Recipe 阶段 | 遵守 `suspendAutomaticRecovery` |

### 计费与 Trace

- 请求完成后按 `jobId` 结算一次，用 `SessionManager.appendUsage()` 记会话用量，不进入模型上下文。已单独记账的 compaction 条目不再附带 `usage`，避免 Pi 统计重复累计。
- 任务预算增加摘要专用的记账入口，绑定启动该请求时的任务，防止晚结束时记到下一个任务。
- Trace 为后台压缩增加独立 `jobId` 记录，区分生成完成、采用和丢弃。

## 实施计划

每个阶段结束时仓库都能通过 `pnpm test`；功能默认关闭，不影响现有行为。

### 阶段 0：Pi 补丁

修改 `patches/@earendil-works__pi-coding-agent@1.10.0.patch`：

1. `dist/index.{js,d.ts}` 补导出 `prepareCompaction` 与 `CompactionPreparation`。
2. 给 `_commitBoundaryDrafts` 增加可选的提交 guard 与注册入口，不改变 `turn_end` 现有行为。

完成标准：`pi-sdk-compatibility.test.ts` 增加用例：guard 拒绝时不追加、不发 `entry_appended`；guard 通过时行为不变；后续扩展修改了草稿时，guard 看到最终版本。

风险：补丁每次升级 Pi 都要重新对齐，改动限定在提交接口附近。

### 阶段 1：控制器核心

新增 `async-compaction.ts`，纯逻辑，请求函数由参数注入。实现状态机、快照、失效规则、指纹、取消与用量结算。

完成标准：新增 `async-compaction.test.ts`，覆盖状态机、失效、指纹、取消、迟到结果被拒绝、重复启动被拒绝。

### 阶段 2：接入运行时

- 新增 `async-compaction-extension.ts`，接 `turn_end` 与 `session_before_compact`。
- `runtime.ts`：创建控制器并注册 guard，接入阈值、生命周期、设置变更、手动 `/compact` 与任务预算。
- `runtime-tracing.ts`：后台请求不再依赖共享 `streamFunction` 切换。
- `trace.ts`：独立的压缩任务记录。
- 设置项 `asyncCompaction.enabled`，默认关闭。

完成标准：下列竞态测试全部通过。

### 阶段 3：设置与界面

- `packages/shared/src/index.ts`：`ContextUsage` 增加后台启动点与状态，新增流事件。
- `preload/stream-event.ts`：加入白名单。
- `ContextTab.tsx`：显示第二条线、"后台整理上下文中"的轻量状态、最近一次压缩的前后 tokens 与耗时；只有进入前台等待才显示阻塞状态。
- 新文案提供 `zh-CN`、`en`，并补 `zh-TW`、`ja`、`ko`。
- 以隐藏设置提供开关，并记录到 [Hidden desktop settings](../guides/hidden-settings.md)。

完成标准：`pnpm test:ui` 通过；亮暗主题和窄窗口下两条线不重叠。

### 阶段 4：加固与放量

压测慢摘要、超大工具输出与反复回退；用真实长会话试跑并确认关闭开关时行为不变；观察后再评估默认开启，以及 SubAgent 与全局并发上限。

阶段 0、1 彼此独立可先行；阶段 2 依赖二者；阶段 3 可与阶段 2 后半段并行。

## 验收：必须有的竞态测试

1. 摘要被故意拖慢，主 Agent 仍能完成后续模型调用和工具执行。
2. 摘要期间的用户消息、工具结果和子代理消息完整保留且不重复。
3. 回退、`context_edit`、切换模型、关闭会话后，旧结果不能提交。
4. 后续扩展修改了草稿，最终 guard 拒绝过期摘要。
5. 达到前台阈值时复用 `ready` 结果；失败则正常回退到前台压缩。
6. 候选摘要加新增尾部仍过大时，继续前台压缩。
7. 未采用的请求仍计费一次，且跨任务完成时不串账。
8. 保存并重开会话后，重建的有效上下文与提交时一致。

## 风险

- Pi 补丁维护成本随提交 guard 增加。
- `prefixFingerprint` 必须按投影后的内容计算，漏掉 `context_edit` 会提交过期摘要。
- 有效窗口很小的会话几乎没有后台余量，启动点不能写死 65%。
- 后台请求与主请求并行时，追踪、认证和取消必须隔离，否则共享的 `streamFunction` 切换会被打乱。
