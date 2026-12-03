# 信息卡片模式

「信息卡片」是信息面板的第三种布局（设置 → 界面 → 信息布局，另两种是「侧栏」和「浮动」）。右侧一列卡片直接浮在对话上，没有边栏；卡片可以拖动排序、折叠和隐藏。设计稿见 [design/right-rail-cards.html](../design/right-rail-cards.html)。

## 卡片

| 卡片 | 内容 | 何时显示 |
| --- | --- | --- |
| Environment | Workspace, branch switcher and PR | Hidden by default; available from **Add card** |
| 目标 | 当前目标与状态，可恢复 | 存在目标时 |
| 计划 | 计划文档引用和待办进度 | 有计划或待办时 |
| 上下文 | 上下文用量 | 有用量数据时（默认折叠） |
| 变更 | 工作区 git 变更统计和 PR 入口；点击统计数字区域在右侧面板打开「变更」标签页，不列出具体文件 | 有变更时 |
| 子代理 | 子代理及运行状态 | 有子代理时 |

没有数据的卡片不显示，也不会出现在「添加卡片」托盘里。

## 交互

- 拖动卡片右上角的六点手柄排序；键盘上聚焦手柄后按 Space 抓起，↑/↓ 移动，Space 放下，Esc 取消，过程由 aria-live 播报。
- 拖动时以卡片顶端为准找落点：顶端越过相邻卡片的中段就换位，落点只看其他卡片的高度，不受被拖卡片自身高度影响，所以高卡片拖到最上面不必先把它自己的半高拖过去。
- 点击卡片标题折叠或展开；折叠后只剩一行摘要。
- 悬停卡片时右上角出现「隐藏」；隐藏的卡片从「添加卡片 · n」托盘找回，找回的卡片放在列表末尾；托盘里还有「恢复默认布局」。
- 卡片栈超出可用高度时在栈内滚动，底部渐隐提示；它避开输入框，不会盖住它。
- When there is room, the conversation makes space for the cards. If the pane is too narrow, the cards fold away. Use **Show info cards** to open them over the transcript without moving the messages or composer. Click anywhere in the chat outside the cards to dismiss them. This temporary overlay does not change your wide-layout preference.
- 尊重 `prefers-reduced-motion`：关闭位移动画。

## 存储

布局保存在 localStorage 的 `vela.infoCards`：`{ order, hidden, collapsed }`。读取时由 `sanitizeLayout` 丢弃未知或重复的 id，新版本新增的卡片补到末尾（默认隐藏的保持隐藏），所以升级不会损坏旧布局。

## 实现位置

- `apps/desktop/src/renderer/components/info-cards/`：`info-cards-layout.ts`（纯函数布局逻辑）、`InfoCardContents.tsx`（各卡片内容）、`InfoCardStack.tsx`（栈、拖动、托盘）。
- `apps/desktop/src/renderer/info-cards.css`：样式。
- 偏好 `infoLayout` 取值 `"sidebar" | "floating" | "cards"`，见 `hooks/usePreferences.ts`。

## 验证

```bash
pnpm --filter @vela/desktop test         # 含 info-cards-layout.test.ts
```

`apps/desktop/test/info-cards-preview.tsx` 是用于浏览器里手动检查的夹具（`?layout=cards`，`?reset` 清空布局，`?agents` 显示子代理卡片）。
