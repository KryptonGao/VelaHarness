# Workbench split view (experimental)

Enable **Settings → Interface → Experimental features → Workbench split view** (`vela.workbenchSplit`). It is off by default. Turning it off merges all panes in layout order and keeps the focused tab selected. Turning it back on starts with one pane. Tab sorting works with either setting.

## Split and arrange tabs

The workbench can display up to four panes beside the main conversation or in fullscreen. Entering and leaving fullscreen keeps the same panes, selected tabs, divider positions and maximized pane. Each pane has its own tab strip and **+** button. The accent highlights the selected tab in the focused pane, where new tabs open.

At the right end of each split pane's tab strip, a capsule groups **Maximize pane**, **Pane actions** and **Close pane and keep tabs**. Hover over the capsule or focus a button with the keyboard to highlight that pane's header. The highlight stays visible while the menu is open. The separate fullscreen button controls the entire workbench.

| Action | Result |
| --- | --- |
| Drag to the left, right, top or bottom of a pane | Split off the tab on that side. Inside its own pane, the nearest edge wins. |
| Drag to the center of another pane | Swap the dragged tab with that pane's selected tab without changing divider positions. Dragging a background tab leaves the source selection alone. |
| Drag to another tab bar | Insert at the marker and select the tab. An empty source pane closes. |
| Drag within a tab strip | Reorder the tab. Neighbors slide aside before release. |
| Choose **Pane actions → Split right** or **Split down** | Move the selected tab to a new pane. If it is the only tab in its pane, open a new start tab beside it. |
| Choose **Pane actions → Move current tab** | Click a destination instead of dragging. Press Esc to cancel. |
| Choose **Close pane and keep tabs** | Move all its tabs into a neighboring pane. |

The highlight previews the destination before release. Its label distinguishes splitting, swapping and moving to a tab bar. A message explains when there is too little space or all four panes are in use. A single-tab pane can still move to another position at the four-pane limit.

## Fullscreen and available space

Fullscreen keeps one pinned main conversation and one **Return to split view** button at the upper left. The main conversation stays separate from the panes. While dragging a workbench tab, the floating conversation fades so the drop target remains visible.

When you open the pinned conversation, the header groups the visible tabs in pane order. A maximized pane contributes only its visible tab. Select a preview to return to that pane. If more tabs are open, select the count (for example, **+3**) to choose one of them in its original pane. With just one pane, the regular tab strip remains available.

A pane needs at least 240 × 200 pixels, including its 52-pixel header. The leading fullscreen pane also reserves room for the window controls. Narrow headers move secondary actions into **Pane actions**. If the whole layout cannot fit, the workbench temporarily shows one combined strip. Widen the panel or enter fullscreen to restore the panes, or choose **Merge all panes** to keep a single pane.

Drag a divider to resize the panes on either side. Double-click it to reset the split to equal shares. Resizing the outer panel or window preserves the saved ratios. The visible divider can move temporarily to keep nested panes usable. **Maximize pane** fills the workbench until you restore it or press Esc. Inputs, terminals and active text composition keep their own Esc handling.

## Keyboard controls

| Shortcut | Action |
| --- | --- |
| Alt + 1–4 | Focus a pane in layout order. On macOS, use Option and the physical number keys. |
| Cmd + 1 on macOS or Ctrl + 1 elsewhere | Select the pinned conversation in fullscreen. |
| Cmd or Ctrl + 2–9 | Select a fullscreen workbench tab in the combined strip's order. |
| Alt + Shift + arrow on a tab | Split in that direction. |
| Shift + Left or Right on a tab | Reorder within the strip. |
| Arrow keys or Home on a divider | Adjust or reset its position. |
| Up, Down, Home or End in the pane menu | Navigate actions. Enter selects one and Esc closes the menu. |

## State and content

Vela remembers the view, pinned chat selection, folded state, tab order, focused tab and pane tree per workspace and conversation. Restoring a file reopens its path. Live browser pages, terminal processes, micro-app instances and transient reviews are not relaunched from layout data. Unavailable tabs are skipped and empty panes collapse.

- `apps/desktop/src/renderer/components/workbench-layout.ts` owns the split tree, moves, merges, geometry and hit testing. Geometry applies minimum sizes without rewriting saved ratios.
- `WorkbenchPanel.tsx` keeps content under a stable parent keyed by tab ID. Moving a tab changes its rectangle and visibility. Pointer capture and a movement threshold avoid the native drag loop.
- `WorkbenchTabStrip.tsx` handles pane menus, tab navigation and fullscreen controls. `workbench-tab-sort.ts` previews sorting with transforms.
- `preview/FilePreviewContext.tsx` provides independent file reads, scrolling and jumps. `browser/BrowserViewHost.tsx` projects each visible guest without recreating it. See the [browser guide](./browser.md) for login state and Browser Use.
- `apps/desktop/src/renderer/hooks/useSidebarResize.ts` controls the outer panel width.

## Validation

```bash
pnpm --filter @vela/desktop test:workbench
pnpm --filter @vela/desktop test:workbench:ui
node apps/desktop/test/workbench-chat-ui.mjs
```

The model tests cover pane operations and divider constraints. The Electron checks use real pointer input and exercise fullscreen transitions, pinned chat, narrow windows, retained drafts, multiple files and live webviews.
