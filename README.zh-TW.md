<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/hero.zh-TW.dark.svg" />
    <img src="./assets/readme/hero.zh-TW.svg" width="100%" alt="Vela，在本機程式碼儲存庫中運作的桌面 AI 程式設計助理" />
  </picture>
</p>

<p align="center"><a href="./README.md">English</a> · <a href="./README.zh-CN.md">简体中文</a> · <b>繁體中文</b> · <a href="./README.ja.md">日本語</a> · <a href="./README.ko.md">한국어</a></p>

<p align="center">
  <a href="https://github.com/KryptonGao/VelaHarness/releases/latest"><img src="https://img.shields.io/github/v/release/KryptonGao/VelaHarness?label=release&color=2563eb" alt="最新版本" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-2563eb" alt="Apache-2.0 授權" /></a>
  <img src="https://img.shields.io/badge/macOS-Apple%20Silicon-111827" alt="macOS Apple Silicon" />
  <img src="https://img.shields.io/badge/languages-EN%20%C2%B7%20%E7%AE%80%E4%BD%93%20%C2%B7%20%E7%B9%81%E9%AB%94%20%C2%B7%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%C2%B7%20%ED%95%9C%EA%B5%AD%EC%96%B4-111827" alt="五種介面語言" />
</p>

<p align="center"><a href="https://github.com/KryptonGao/VelaHarness/releases/latest"><strong>下載 macOS 版</strong></a> · <a href="#工作流程">工作流程</a> · <a href="#工作台與回覆">工作台</a> · <a href="#快速開始">快速開始</a> · <a href="./docs/README.md">文件</a> · <a href="./RELEASE_NOTES.md">發行說明</a></p>

Vela 是在本機儲存庫中運作的桌面 AI 程式設計助理。開啟專案或 Git worktree，先看計畫再改檔案，把能並行的工作交給子代理，提交前再核對 diff、軌跡與費用。

<p align="center"><a href="./assets/readme/vela-papertrail-review.png"><img src="./assets/readme/vela-papertrail-review.png" width="95%" alt="變更審查: 提交前，在對話旁逐檔比對修改前後的程式碼。" /></a><br /><sub>提交前，在對話旁逐檔比對修改前後的程式碼。</sub></p>

## 為什麼用 Vela

| | |
| --- | --- |
| **預設在本機** | 任務在目前的儲存庫或 worktree 中執行。對話、軌跡與設定儲存在 `~/.vela`。 |
| **先計畫，再修改** | Agent 處理日常變更，Plan 等待核准，Goal 追蹤較大的目標。 |
| **過程看得到** | 緊湊工具列、平行子代理、逐節點軌跡與分割工作台，方便核對每一步。 |
| **模型自行選擇** | 依帳號登入、選擇模型目錄、新增自訂端點，費用可用人民幣或美元查看。 |

## 工作流程

假設有個叫 **Papertrail** 的專案，從清單切換到看板時會遺失篩選條件。以下用同一個任務示範從規劃到審查的流程。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow.zh-TW.dark.svg" />
    <img src="./assets/readme/workflow.zh-TW.svg" width="100%" alt="提出、計畫、執行，提交前再審查。" />
  </picture>
</p>

<table width="100%"><tr><td width="50%" valign="top"><strong>先看計畫</strong><br /><a href="./assets/readme/vela-papertrail-plan.png"><img src="./assets/readme/vela-papertrail-plan.png" width="100%" alt="先看計畫: 核准執行前，先看步驟、測試方法與範圍。" /></a><br /><sub>核准執行前，先看步驟、測試方法與範圍。</sub></td><td width="50%" valign="top"><strong>緊湊模式</strong><br /><a href="./assets/readme/vela-papertrail-compact.png"><img src="./assets/readme/vela-papertrail-compact.png" width="100%" alt="緊湊模式: 讀取、編輯及指令集中在可展開的操作紀錄中。" /></a><br /><sub>讀取、編輯及指令集中在可展開的操作紀錄中。</sub></td></tr></table>

<table width="100%"><tr><td width="50%" valign="top"><strong>子代理</strong><br /><a href="./assets/readme/vela-papertrail-subagents.png"><img src="./assets/readme/vela-papertrail-subagents.png" width="100%" alt="子代理: 在主對話旁查看負責實作的子代理與其執行紀錄。" /></a><br /><sub>在主對話旁查看負責實作的子代理與其執行紀錄。</sub></td><td width="50%" valign="top"><strong>軌跡檢視</strong><br /><a href="./assets/readme/vela-papertrail-trace.png"><img src="./assets/readme/vela-papertrail-trace.png" width="100%" alt="軌跡檢視: 在時間軸選取事件，查看指令、結果與耗時。" /></a><br /><sub>在時間軸選取事件，查看指令、結果與耗時。</sub></td></tr></table>

**Agent** 用於日常讀寫，**Plan** 先提出計畫並等待核准，**Goal** 則持續追蹤較大目標的進度。詳見 [Plan 模式指南](./docs/features/plan-mode.md)。

## 工作台與回覆

對話可以留在旁邊，同時查看檔案、diff、瀏覽器分頁或子代理。工作台最多分成四個窗格，也可全螢幕；長提示會先收合，方便回到回覆。Intelligent UI 能把比較或計算做成回覆裡的原生互動卡片。

<table width="100%"><tr><td width="50%" valign="top"><strong>分割工作台</strong><br /><a href="./assets/readme/vela-papertrail-workbench.png"><img src="./assets/readme/vela-papertrail-workbench.png" width="100%" alt="分割工作台: 在對話旁同時開啟兩個檔案。" /></a><br /><sub>在對話旁同時開啟兩個檔案。</sub></td><td width="50%" valign="top"><strong>Intelligent UI</strong><br /><a href="./assets/readme/vela-papertrail-intelligent-ui.png"><img src="./assets/readme/vela-papertrail-intelligent-ui.png" width="100%" alt="Intelligent UI: 在回覆裡用互動卡片比較兩種做法。" /></a><br /><sub>在回覆裡用互動卡片比較兩種做法。</sub></td></tr></table>

<p align="center"><a href="./assets/readme/vela-papertrail-collapsed.png"><img src="./assets/readme/vela-papertrail-collapsed.png" width="78%" alt="收合訊息: 長提示先顯示為帶展開按鈕的預覽。" /></a><br /><sub>你傳送的長訊息預設會收合，點選「展開」可看全文。</sub></p>

[分割工作台](./docs/features/workbench-split.md) · [Intelligent UI](./docs/features/intelligent-ui.md) · [內嵌瀏覽器](./docs/features/browser.md)

## 工作區、模型與費用

查看 Git 歷史、模型上下文，以及請求、Token 與預估費用。已登記的單價優先；否則使用 Pi 目錄價格。報表可保留原幣別，也可統一成人民幣或美元。

<table width="100%"><tr><td width="50%" valign="top"><strong>Git 歷史</strong><br /><a href="./assets/readme/vela-papertrail-git.png"><img src="./assets/readme/vela-papertrail-git.png" width="100%" alt="Git 歷史: 在工作區內沿著分支圖查看提交及其變更。" /></a><br /><sub>在工作區內沿著分支圖查看提交及其變更。</sub></td><td width="50%" valign="top"><strong>上下文</strong><br /><a href="./assets/readme/vela-papertrail-context.png"><img src="./assets/readme/vela-papertrail-context.png" width="100%" alt="上下文: 查看上下文各部分的用量，以及剩餘空間。" /></a><br /><sub>查看上下文各部分的用量，以及剩餘空間。</sub></td></tr></table>

<table width="100%"><tr><td width="50%" valign="top"><strong>用量與費用</strong><br /><a href="./assets/readme/vela-papertrail-usage.png"><img src="./assets/readme/vela-papertrail-usage.png" width="100%" alt="用量與費用: 查看請求、Token 與預估費用，顯示幣別可選人民幣或美元。" /></a><br /><sub>查看請求、Token 與預估費用。顯示幣別可保留原幣，或改成人民幣、美元。</sub></td><td width="50%" valign="top"><strong>模型與帳號</strong><br /><a href="./assets/readme/vela-papertrail-models.png"><img src="./assets/readme/vela-papertrail-models.png" width="100%" alt="模型與帳號: 管理供應商，並為每個帳號選擇模型目錄。" /></a><br /><sub>管理供應商，並為每個帳號選擇「優先最新目錄」或「合併目錄」。</sub></td></tr></table>

[模型目錄](./docs/guides/model-catalog.md) · [任務費用護欄](./docs/features/task-cost-guard.md)

## 擴充 Vela

把重複的工作整理成 Skill、排程任務或可重複使用的任務配方。也可以連接 MCP 伺服器與內建整合。

<p align="center"><a href="./assets/readme/vela-papertrail-skills.png"><img src="./assets/readme/vela-papertrail-skills.png" width="70%" alt="技能市集: 瀏覽可重複使用的 Skill，管理代理可以使用的項目。" /></a><br /><sub>瀏覽可重複使用的 Skill，管理代理可以使用的項目。</sub></p>

[排程任務](./docs/features/scheduled-tasks.md) · [任務配方](./docs/features/task-recipes.md) · [MCP 伺服器](./docs/features/mcp.md) · [內建整合](./docs/features/built-in-mcp-plugins.md) · [記憶](./docs/features/memory.md) · [技能市集](./docs/guides/skill-market.md)

> 點選圖片可查看原始尺寸。截圖來自 Vela 的實際介面。Papertrail 專案、對話、測試結果、耗時和價格都是範例，不代表效能測試或廠商定價；畫面也不包含 macOS 原生視窗。

## 快速開始

1. 前往 [Releases](https://github.com/KryptonGao/VelaHarness/releases/latest) 下載 **macOS Apple Silicon** 版本。`.dmg` 用來安裝，`.zip` 內含應用程式；可用 `SHA256SUMS.txt` 驗證下載檔案。此版本採臨時簽署，未經 Apple 公證。如果 macOS 阻擋首次啟動，請參考[安裝與更新說明](./docs/guides/updates.md)。
2. 在 **設定 → 模型與帳號** 登入供應商，或新增自訂端點。支援的帳號可優先使用最新目錄，或與內建清單合併。
3. 開啟專案資料夾或 worktree，選擇 Agent、Plan 或 Goal，並描述要做的變更。

目前版本：**1.3.10**。目錄、幣別與收合訊息的細節見[發行說明](./RELEASE_NOTES.md)。

## 權限與本機資料

Vela 在本機工作區或 Git worktree 中執行。可選擇手動確認、模型輔助審核或完整存取。這些選項控制確認提示，不是作業系統沙箱。對話、設定與軌跡儲存在 `~/.vela`，開發版使用 `~/.vela-dev`。請參考[權限規則](./docs/features/permission-rules.md)及[工作區檢查點](./docs/features/checkpoints.md)。

## 開發

需要 Node.js 22.19 或更新版本，以及儲存庫指定的 pnpm 11.24.0。

```sh
pnpm install
pnpm dev
```

`pnpm build` 用來建置應用程式；`pnpm test` 執行型別檢查與單元測試。若要檢查實際的 Electron 介面，可執行 `pnpm test:ui`，或在建置後執行 `pnpm test:smoke`。

Vela 在 Electron 中嵌入 [Pi Agent SDK](https://github.com/earendil-works/pi)。另見[開發指南](./docs/guides/development.md)、[無介面 Runner](./docs/guides/headless-runner.md)與[專案文件](./docs/README.md)。

## 授權

[Apache-2.0](./LICENSE)
