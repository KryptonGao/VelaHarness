# Browser Use 鼠标输入与调试能力差距（对标 Codex 内置浏览器）

**Status:** P0 is complete (2026-11-29), per-tab viewport control is available, and both P1 workstreams are implemented (2026-12-03). P2 remains open. Sections 1–4 use `8b7a9ff` as the pre-P0 comparison baseline. See [Browser Panel and Browser Use](../features/browser.md) and the source for current behavior.

**范围：** 只比较 Codex App 的内置浏览器（IAB）与 Vela 的内置浏览器 Browser Use，不含 Chrome 扩展和桌面 Computer Use。Codex 的 `tab.cua` 是标签页内的坐标操作接口，属于本文范围。

**Vela 基线：** `main` 的 `8b7a9ff`（2026-11-28）。下文对 Vela 的结论，除特别说明外，都已对照该基线的源码核对。

**Codex 证据边界：** Codex 一侧的结论来自官方文档、更新记录和官方仓库的公开 issue，没有在本仓库内复现。issue 记录的是特定版本的行为，不代表当前版本。凡是只能确认“协议支持”而不能确认“Codex 已开放”的能力，文中会分开标注。

## 结论

最大的差距是**鼠标输入不完整**，其次是缺少更深入的浏览器调试接口。

Vela 向 Agent 开放的鼠标输入只有“DOM 定位后，对元素中心的固定左键单击”。坐标点击、双击、悬停、路径拖拽、滚轮都没有；更糟的是，传给 `click` 的不支持选项会被静默忽略，调用看起来成功，实际并没有执行右键或双击。

## 一、鼠标能力对比

### Codex 已确认的动作

官方仓库的 IAB 使用记录列出 `click`、`double_click`、`move`、`drag`、`scroll`，并有坐标点击和指针事件的复现记录。

| 动作 | 典型场景与事件 | Codex IAB | Vela 当前 |
| --- | --- | --- | --- |
| 单击 | 按钮、链接、画布上的位置；`pointerdown/up`、`mousedown/up`、`click` | 语义定位点击和坐标点击 | 只有定位点击，固定点元素中心，没有任意坐标点击 |
| 双击 | 进入编辑、图形双击；`dblclick` | `double_click` | 缺少；`clickCount` 固定为 `1` |
| 移动／悬停 | 悬停菜单、tooltip、图表数据点；`mousemove`、`pointermove`、`:hover` | `move` | 缺少独立的 move／hover |
| 路径拖拽 | 滑块、分栏、排序、画布对象 | `drag`，公开记录支持多点路径 | 缺少 |
| 滚动 | 改变页面或控件的可见区域；区分 `scroll` 与 `wheel` | `scroll`；容器与滚轮参数以运行时为准 | 只有脚本滚动 `window.scrollBy`，不是滚轮输入 |

### 只能确认协议支持的能力

Codex 官方确认内置浏览器可开启 Developer mode 获得完整 CDP 访问，但不能据此认定每个 CDP 输入参数都已被高层接口封装。

| 能力 | 确认程度 |
| --- | --- |
| 右键、中键、前进／后退键 | CDP `button` 支持；未取得 Codex 高层接口对各按钮的一手契约 |
| 鼠标配合 Shift／Ctrl／Command／Alt | CDP `modifiers` 支持；Codex 高层动作是否开放需以安装版 API 为准 |
| 独立按下、保持、再释放 | 不是 Codex 的既有标配；官方仓库有请求增加“按住后截图、继续移动、最后释放”的 issue |
| HTML5 拖放（`DataTransfer`） | 与普通指针拖动不同，不能因为有 `drag()` 就认定支持 |
| 触控、多指缩放、笔压 | CDP 有协议，但没有证据表明是 Codex 默认能力 |

因此：独立的 `down/up` 是 Vela 可以选择的**更完整的设计目标**，不要写成“补齐 Codex 标配”。

### 事件送达不等于交互成功

Codex `26.803.61601` 的一份最小复现显示：拖拽确实让页面收到 `mousedown → mousemove → mouseup`，但普通文字和 `contenteditable` 的原生选区没有变化，双击选词也是。结论：Vela 补齐输入后，验收必须检查**交互结果**，不能只检查事件是否发出。

## 二、Vela 当前实现与已确认问题

代码位置：`apps/desktop/src/main/browser-client.ts` 的 `createBrowserClient`（Agent 侧 API）、`apps/desktop/src/main/browser-cdp.ts` 的 `BrowserCdp`（CDP 执行）、`apps/desktop/src/main/browser-host.ts`（方法白名单）。

### 1. 点击被固定成“元素中心的左键单击”

`createBrowserClient` 的 locator 只暴露 `click`、`fill`、`type`、`press`、`selectOption`。`BrowserCdp` 的 `click` 分支先 `locate` 出元素中心点，再发送两条 CDP 输入，`button` 固定为 `left`，`clickCount` 固定为 `1`。缺少：

- 任意视口坐标点击，以及元素内偏移点击。
- 右键、中键，双击及其他点击次数。
- 点击时保持修饰键。
- 不点击的鼠标移动、悬停。
- 按住后移动、拖拽、长按。

### 2. 界面里的 Agent 光标不向网页发送 `mousemove`

Agent 光标是应用在网页外绘制的 overlay（`BrowserCdp` 的 `reportAction` 与 Browser Host 的 `showCursor`），光标动画不会向网页发送任何 `mousemove`。看到箭头移动，不能据此认为 hover tooltip、悬停菜单或拖拽经过路径已被模拟。

### 3. 滚动不覆盖复杂场景

`tab.scroll({ x, y })` 在 `BrowserCdp` 中实际执行 `window.scrollBy(x, y)`。`x/y` 是滚动增量而不是鼠标位置，只作用于当前 frame 的 window。受影响的场景：

- 只滚动侧边栏、弹窗或代码编辑器，页面本身不动。
- 横向滚动时间轴或表格内部区域。
- 地图、画布监听 `wheel` 来缩放。
- 页面根据 `wheel` 的增量和修饰键决定交互。

### 4. 已确认问题：不支持的点击选项被静默忽略

下面的调用会被接受并正常返回，但后端仍然执行元素中心的左键单击：

```js
await tab.query({ css: "button" }).click({
  button: "right",
  clickCount: 2,
  modifiers: ["Shift"],
  position: { x: 1, y: 2 }
});
```

原因：`createBrowserClient` 把额外参数原样转发（`call(method, selector, ...args)`），而 `BrowserCdp` 的 `click` 分支只读取 `args[0]`（定位器）。这会让模型误以为右键或双击已经成功。

核对方式：对照源码阅读。此前还做过一次 Client → `BrowserCdp` 的最小 mock 诊断，确认最终生成的 CDP 命令不受这些选项影响；没有启动真实 Chromium。

**即使暂时不实现全部选项，也应先对未知或不支持的参数报错。** 这是本文最先要修的一项，成本最低。

## 三、其他相对缺口

### 1. 完整 CDP 开发调试

Codex 的 Developer mode 覆盖 JavaScript 性能分析、网络、控制台、运行时错误和页面状态，并有捕获 performance trace 的使用场景。

Vela 已有 `console()` 与 `network()`，范围较窄：

- 控制台与网络各保留最多 500 条记录（`BrowserCdp` 的 `record`）。
- 网络记录包含 URL、方法、状态、类型、耗时和失败信息，不读取响应正文。
- 不向 Agent 开放任意 CDP 调用；`docs/features/browser.md` 明确不转发任意 CDP，也不暴露远程调试端口。
- 没有公开的性能 tracing 接口。

### 2. Agent-controlled viewport sizing (resolved)

Public Codex IAB reports show `viewport.set`. The Vela baseline only synchronized viewport size with the Panel. Agents can now set or reset the viewport of an existing tab; see [Per-tab viewport](../features/browser.md#per-tab-viewport).

### 3. 下载处理与页面资源提取

Codex 的更新记录提到 Browser Use 下载处理，以及更快地下载、提取页面图片资源。Vela 的文档把上传／下载编排排除在当前版本之外，公开 API 也没有下载完成、失败、结果路径等入口，影响“在登录后的网站导出报表，再读取下载结果”这类连续任务。

**自动上传不能算作 Codex 的优势：** Codex 官方文档明确说内置浏览器不能自动完成文件上传。不能拿 Playwright 的 `setInputFiles()` 来证明 Codex IAB 已有而 Vela 缺少。

### 4. 本地文件页面

Codex 官方记录支持对本地开发服务器和 file-backed pages 使用内置 Browser Use。Vela 的 `apps/desktop/src/browser-policy.ts` 只允许 HTTP、HTTPS 和 `about:blank`，不能直接打开 `file://.../index.html`，需要先用本地 HTTP 服务承载。

### 5. Site tools／WebMCP

Codex 可以发现网页声明的 Site tools（含 iframe 内），在当前页面和登录态内直接调用，不必逐步模拟点击。Vela 浏览器实现中没有 WebMCP 的发现、读取、调用与生命周期管理；现有 `evaluate()` 可以跑页面脚本，但没有形成这套协议。

### 6. 页面批注扩展

Vela 已有元素批注、位置与样式上下文和截图（见 [browser-annotations.md](./browser-annotations.md)）。Codex 在此之上还有：批注中预览字体、颜色、间距调整；网页提供自定义批注控件；选择指定文字范围；为 Canvas 内部对象提供命中与语义信息。Vela 没有对应的网页扩展协议和实时样式预览接口。

## 四、其他成熟度问题

以下只是 Vela 源码可以确定的限制，不代表 Codex 当前已开放同名方法。

| 方面 | Vela 当前实现 | 影响 |
| --- | --- | --- |
| 定位器操作面 | 只有 `click/fill/type/press/selectOption` | 缺少状态读取、属性读取、列表筛选、逐项操作，模型要频繁写 `evaluate` |
| 显式等待 | 定位自动等待固定最多 3 秒，每 50ms 重试 | 没有可配置 timeout，也没有等待元素消失、URL 改变、特定响应的入口 |
| 截图选项 | `screenshot()` 不接受 `clip`、`fullPage` | 难以标准化获取整页或某个区域；批注内部有裁剪但未开放为通用 API |
| 弹出窗口 | OAuth popup 保留登录、opener 与消息传递，但属于用户操作的原生窗口 | Agent 不能把 popup 当作普通逻辑 tab 继续操作 |
| JavaScript 对话框 | 没有 alert／confirm／prompt 的读取、接受、取消接口 | 遇到对话框时缺少编排 |
| 浏览器录制与回放 | 有工具记录、截图、动作反馈 | 没有浏览器级 trace 的录制与回放 |

### 快照中的控件语义不够准确（建议排在前面）

快照由 `BrowserCdp` 内的页面脚本自己遍历 DOM 推算 role／name，不是浏览器无障碍树。快照和 locator 的 `role` 匹配共用同一个 `role` 函数，已确认的问题：

- 除 `checkbox` 外，所有 `<input>` 都归为 `textbox`，包括 radio、range、submit。同一文件里批注用的元素描述已经有 `inputRoles` 表（radio、button、slider 等），两处不一致。
- 快照不输出 checked、selected、expanded、disabled 等状态。
- `aria-labelledby` 用 `document.getElementById()` 查找，Shadow Root 内部自己的 ID 作用域会找不到；批注用的描述函数已经用 `getRootNode()` 处理了这一点。
- 快照最多保留 2,000 个匹配节点，超出后没有截断提示。

后果：滑块被当成文本框，`{ role: "slider" }` 这样的定位器匹配不到，也无法直接知道复选框是否被选中。鼠标动作补全后，如果模型仍误读控件类型和状态，复杂页面的成功率仍然会受限，所以这一项与鼠标输入同为 P0。

## 五、Vela 已有基础

以下能力已实现，其中部分有真实 Electron smoke fixture（`apps/desktop/test/browser-use-smoke-entry.ts`）：

- 同一页面与登录态复用：用户在 Panel 登录，Agent 操作同一个页面。
- 多标签页与导航。
- 同源、跨源 iframe，含 OOPIF 子会话；iframe 坐标通过 content quad 映射，透视变换显式报错。
- 开放 Shadow DOM 的遍历与交互。
- 快照引用失效检查、基础可操作性检查（可见、未禁用、未被遮挡）与自动等待。
- 持久 Node REPL、Agent 变量隔离、调用取消、超时与 worker 恢复。
- 截图、基础 console／network、元素批注。

浏览器宿主与执行生命周期已具备基础，可继续扩展。

## 六、分期计划

**P0 实现说明（2026-11-29）：** 两行 P0 均已完成，并有真实 Electron 验收（`apps/desktop/test/browser-use-smoke-entry.ts`）。取舍如下：

- 拖拽首期只提供高层 `tab.mouse.drag(path)`，按下、移动、释放在同一次调用内完成，因此不存在跨调用的“按住”状态；低层 `down/up` 留给 P2。
- 滚轮为 `tab.mouse.wheel(x, y, {deltaX, deltaY})`；`scroll({x, y})` 保持页面增量滚动。
- 动作后验证以 `check()/uncheck()` 落地：只在需要时点击，再读取状态确认，否则抛 `STATE_NOT_REACHED`。其他动作的通用“动作后验证”尚未做。
- 未覆盖：HTML5 拖放（`DataTransfer`）、触控、等待指定响应；iframe 内（同源缩放、跨源）的坐标映射有单元测试，没有真实 Electron 的鼠标验收。

| 优先级 | 工作内容 | 解锁的场景 |
| --- | --- | --- |
| P0 | 完整鼠标输入：坐标点击；按钮、点击次数、修饰键、元素内偏移；`move/hover`；指定位置的 `wheel`；路径拖拽；**拒绝未知参数** | 悬停菜单、图表 tooltip、滑块、排序、分栏缩放、地图与画布 |
| P0 | 页面理解与验证：修正 role／name；补控件状态；状态读取；可配置等待；动作后验证 | 减少“调用成功但实际没完成” |
| P1 | UI testing workflows: region and full-page screenshots; popup and dialog handling; download completion and result management | End-to-end workflows and post-export processing |
| P1 | 开发调试：性能 trace；更完整的网络信息；受控 CDP 能力 | 定位页面卡顿、请求异常、主线程瓶颈 |
| P2 | 高级协作：WebMCP；可扩展批注；样式预览；拖拽中间状态控制（`down` 后截图再 `up`） | 网页自带操作、设计反馈、复杂编辑器与游戏测试 |

### P1 implementation and acceptance (2026-12-03)

| Workflow | Acceptance evidence |
| --- | --- |
| Region and full-page PNGs | The Browser Use Electron fixture checks native image dimensions, pixels below the fold and unchanged scroll position on a scrolled guest. Oversized output and invalid clips are rejected. |
| Native popups and JavaScript dialogs | The authentication fixture operates a native popup by logical ID and verifies opener messaging, self-close, explicit close and nested cleanup. The Browser Use fixture accepts an alert, accepts and dismisses a confirm, and checks the values returned by a one-shot prompt answer. Electron disables native main-world `prompt()`; the test adapter is explicit and restores the original function. |
| Managed exports | The Browser Use fixture follows an attachment redirect, waits for completion, reads the CSV from the private result path and verifies cleanup. Unit tests also cover isolation, native cancellation, interruption, expiry, resource limits and unarmed manual downloads. |
| Network and performance | The Browser Use fixture checks two redirect hops, redacted URLs, protocol and bytes, CSS layout metrics and a root-document frame trace. Trace coverage distinguishes missing samples from smooth rendering. Controlled diagnostics do not forward arbitrary CDP commands, record other tabs, or collect response bodies. |

See [screenshots and end-to-end workflows](../features/browser.md#screenshots-and-end-to-end-workflows) and [network and performance diagnostics](../features/browser.md#network-and-performance-diagnostics) for the public APIs, examples and limits.

### P0 设计要点

1. **共用同一个指针输入层。** DOM 定位和坐标操作都走它：定位器负责找到目标与位置，输入层统一处理按钮、修饰键、移动、滚轮和拖拽。现有 `click` 分支里的 iframe 坐标换算应抽成共用函数，坐标点击和拖拽路径都要先经过它。
2. **参数先校验再执行。** 未知选项、非法 `button`、非有限数的坐标、`clickCount` 越界一律抛 `INVALID_ARGUMENT`（`BrowserCdpError` 已有该错误码），不再静默忽略。
3. **新方法同步登记。** `browser-host.ts` 的方法白名单、光标动作种类（`BrowserAgentAction['kind']`）及 `showCursor` 的方法列表都要加入；hover／drag／wheel 要有对应的光标反馈。
4. **保留现有 `scroll` 语义。** `scroll({ x, y })` 继续作为页面级增量滚动；新增的 `wheel` 才是带位置的真实滚轮输入，两者不混用。
5. **按住状态必须释放。** 工具调用取消、超时、CDP 断开、页面导航或 worker 恢复时，要释放仍按住的鼠标按钮和修饰键，避免后续输入被污染。
6. **角色表只维护一份。** 快照、locator 和批注共用同一份 role／name 计算与 `inputRoles` 表，Shadow Root 内按所属 root 解析 ID。
7. **截断必须可见。** 快照超过上限时在输出中标明，不能静默丢节点。

具体 API 命名（例如 `tab.mouse.*` 与 locator 上的 `hover`、`dblclick`）在实现前另行确定；这里只约定能力与行为。

### 非目标

- 首期不做触控、多指缩放、笔压。
- 不做自动文件上传（Codex 也没有）。
- 不向 Agent 开放任意 CDP 转发，除非 P1 单独评审其安全边界。
- 不改变 HTTP(S) 导航策略；`file://` 支持另行评估。

## 七、验收

第一轮验收直接检查交互结果，使用真实 Electron 里的 fixture 页面（参照现有 smoke fixture）：

| 场景 | 期望 |
| --- | --- |
| 悬停后 tooltip | `move` 之后 tooltip 出现；移开后消失 |
| 双击进入编辑 | 双击后进入编辑态，且事件序列里 `detail` 为 `2` |
| 右键 | 触发 `contextmenu`，`button` 为 `2` |
| 修饰键点击 | `shiftKey` 等标志位正确 |
| 拖拽排序、滑块 | 拖拽后顺序或数值真实改变 |
| 滚轮 | 只滚动目标容器，页面本身不动；画布收到 `wheel` 的增量 |
| iframe 内操作 | 同源、跨源、有缩放的 iframe 内坐标都命中正确元素 |
| 取消拖拽 | 取消或超时后鼠标按钮确实已释放，下一次点击不受影响 |
| 未知参数 | `click({ foo: 1 })`、非法 `button` 抛 `INVALID_ARGUMENT`，页面没有任何输入 |
| 控件语义 | radio、range、submit 的 role 正确；`checked` 等状态出现在快照；Shadow Root 内的 `aria-labelledby` 能解析；超过 2,000 节点时有截断提示 |
| 文字选区 | 拖拽选字、双击选词后 `getSelection()` 与手动操作一致（对应 Codex 复现的问题） |

## 待决问题

- 拖拽是否同时提供高层 `drag(path)` 与低层 `down/move/up`，还是首期只给后者。
- `down` 之后到 `up` 之前允许截图和读取快照吗；若允许，持有状态与调用取消如何交互。
- HTML5 拖放（`DataTransfer`）是否纳入 P0，还是随 P2 的拖拽控制一起做。
