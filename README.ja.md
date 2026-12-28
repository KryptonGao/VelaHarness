<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/hero.ja.dark.svg" />
    <img src="./assets/readme/hero.ja.svg" width="100%" alt="Vela、ローカルのリポジトリで働くデスクトップ AI コーディングエージェント" />
  </picture>
</p>

<p align="center"><a href="./README.md">English</a> · <a href="./README.zh-CN.md">简体中文</a> · <a href="./README.zh-TW.md">繁體中文</a> · <b>日本語</b> · <a href="./README.ko.md">한국어</a></p>

<p align="center">
  <a href="https://github.com/KryptonGao/VelaHarness/releases/latest"><img src="https://img.shields.io/github/v/release/KryptonGao/VelaHarness?label=release&color=2563eb" alt="最新リリース" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-2563eb" alt="Apache-2.0 ライセンス" /></a>
  <img src="https://img.shields.io/badge/macOS-Apple%20Silicon-111827" alt="macOS Apple Silicon" />
  <img src="https://img.shields.io/badge/languages-EN%20%C2%B7%20%E7%AE%80%E4%BD%93%20%C2%B7%20%E7%B9%81%E9%AB%94%20%C2%B7%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%C2%B7%20%ED%95%9C%EA%B5%AD%EC%96%B4-111827" alt="5つの表示言語" />
</p>

<p align="center"><a href="https://github.com/KryptonGao/VelaHarness/releases/latest"><strong>macOS 版をダウンロード</strong></a> · <a href="#ワークフロー">ワークフロー</a> · <a href="#ワークベンチと返信">ワークベンチ</a> · <a href="#はじめる">はじめる</a> · <a href="./docs/README.md">ドキュメント</a> · <a href="./RELEASE_NOTES.md">リリースノート</a></p>

Vela は、手元のリポジトリで動くデスクトップ AI コーディングエージェントです。プロジェクトや Git worktree を開き、ファイルを変える前に計画を確認し、並行できる作業はサブエージェントへ渡し、コミット前に差分・トレース・費用を確認できます。

<p align="center"><a href="./assets/readme/vela-papertrail-review.png"><img src="./assets/readme/vela-papertrail-review.png" width="95%" alt="変更レビュー: コミット前に、会話の隣でファイルごとの差分を確認します。" /></a><br /><sub>コミット前に、会話の隣でファイルごとの差分を確認します。</sub></p>

## Vela の特徴

| | |
| --- | --- |
| **標準でローカル** | 作業は開いているリポジトリまたは worktree で進みます。会話、トレース、設定は `~/.vela` に保存されます。 |
| **計画してから編集** | Agent は日常の変更、Plan は承認待ち、Goal は大きな目標の追跡に使います。 |
| **作業が見える** | コンパクトなツール行、並行サブエージェント、ノード単位のトレース、分割ワークベンチで実行を確認できます。 |
| **モデルは自分で選ぶ** | アカウントごとにサインインし、カタログを選び、カスタムエンドポイントを追加できます。費用は人民元または米ドルでも表示できます。 |

## ワークフロー

架空のプロジェクト **Papertrail** では、リストからボードに切り替えるとフィルターが消えてしまいます。この修正を題材に、計画からレビューまでの流れを紹介します。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow.ja.dark.svg" />
    <img src="./assets/readme/workflow.ja.svg" width="100%" alt="依頼、計画、実行のあと、コミット前にレビューします。" />
  </picture>
</p>

<table width="100%"><tr><td width="50%" valign="top"><strong>編集前に計画</strong><br /><a href="./assets/readme/vela-papertrail-plan.png"><img src="./assets/readme/vela-papertrail-plan.png" width="100%" alt="編集前に計画: 手順やテスト、対象範囲を確認してから実行を承認します。" /></a><br /><sub>手順やテスト、対象範囲を確認してから実行を承認します。</sub></td><td width="50%" valign="top"><strong>コンパクトモード</strong><br /><a href="./assets/readme/vela-papertrail-compact.png"><img src="./assets/readme/vela-papertrail-compact.png" width="100%" alt="コンパクトモード: 読み取り、編集、コマンドを展開できる実行ログにまとめます。" /></a><br /><sub>読み取り、編集、コマンドを展開できる実行ログにまとめます。</sub></td></tr></table>

<table width="100%"><tr><td width="50%" valign="top"><strong>サブエージェント</strong><br /><a href="./assets/readme/vela-papertrail-subagents.png"><img src="./assets/readme/vela-papertrail-subagents.png" width="100%" alt="サブエージェント: メインの会話を開いたまま、実装担当の作業を別タブで追えます。" /></a><br /><sub>メインの会話を開いたまま、実装担当の作業を別タブで追えます。</sub></td><td width="50%" valign="top"><strong>トレース表示</strong><br /><a href="./assets/readme/vela-papertrail-trace.png"><img src="./assets/readme/vela-papertrail-trace.png" width="100%" alt="トレース表示: タイムラインでイベントを選び、コマンド、結果、所要時間を確認します。" /></a><br /><sub>タイムラインでイベントを選び、コマンド、結果、所要時間を確認します。</sub></td></tr></table>

**Agent** は日常の読み取りや編集に、**Plan** は実行前の計画と承認に、**Goal** は大きな目標に向けた進捗の追跡に使えます。詳しくは [Plan モードのガイド](./docs/features/plan-mode.md)をご覧ください。

## ワークベンチと返信

会話を開いたまま、ファイル、差分、ブラウザータブ、サブエージェントを確認できます。ワークベンチは最大 4 ペインに分割でき、全画面にもできます。長いプロンプトは折りたたまれ、返信に戻りやすくなります。Intelligent UI は比較や計算を、返信内の操作できるカードにします。

<table width="100%"><tr><td width="50%" valign="top"><strong>分割ワークベンチ</strong><br /><a href="./assets/readme/vela-papertrail-workbench.png"><img src="./assets/readme/vela-papertrail-workbench.png" width="100%" alt="分割ワークベンチ: 会話の隣で 2 つのファイルを開きます。" /></a><br /><sub>会話の隣で 2 つのファイルを開きます。</sub></td><td width="50%" valign="top"><strong>Intelligent UI</strong><br /><a href="./assets/readme/vela-papertrail-intelligent-ui.png"><img src="./assets/readme/vela-papertrail-intelligent-ui.png" width="100%" alt="Intelligent UI: 返信内の操作できるカードで方針を比較します。" /></a><br /><sub>返信内の操作できるカードで方針を比較します。</sub></td></tr></table>

<p align="center"><a href="./assets/readme/vela-papertrail-collapsed.png"><img src="./assets/readme/vela-papertrail-collapsed.png" width="78%" alt="折りたたみメッセージ: 長いプロンプトは展開ボタン付きのプレビューで表示されます。" /></a><br /><sub>送信した長いメッセージは最初折りたたまれます。展開すると全文を読めます。</sub></p>

[分割ワークベンチ](./docs/features/workbench-split.md) · [Intelligent UI](./docs/features/intelligent-ui.md) · [内蔵ブラウザー](./docs/features/browser.md)

## ワークスペース、モデル、費用

Git の履歴やモデルのコンテキストを確認し、リクエスト数、トークン、見積もり費用を把握できます。保存した単価が優先され、未設定なら Pi カタログの料金を使います。レポートは元の通貨のまま、または人民元か米ドルに換算して表示できます。

<table width="100%"><tr><td width="50%" valign="top"><strong>Git 履歴</strong><br /><a href="./assets/readme/vela-papertrail-git.png"><img src="./assets/readme/vela-papertrail-git.png" width="100%" alt="Git 履歴: ワークスペース内でブランチをたどり、コミットの内容を確認します。" /></a><br /><sub>ワークスペース内でブランチをたどり、コミットの内容を確認します。</sub></td><td width="50%" valign="top"><strong>コンテキスト</strong><br /><a href="./assets/readme/vela-papertrail-context.png"><img src="./assets/readme/vela-papertrail-context.png" width="100%" alt="コンテキスト: コンテキストウィンドウの内訳と残り容量を確認できます。" /></a><br /><sub>コンテキストウィンドウの内訳と残り容量を確認できます。</sub></td></tr></table>

<table width="100%"><tr><td width="50%" valign="top"><strong>使用量と費用</strong><br /><a href="./assets/readme/vela-papertrail-usage.png"><img src="./assets/readme/vela-papertrail-usage.png" width="100%" alt="使用量と費用: リクエスト数、トークン、見積もり費用を確認し、表示通貨を人民元または米ドルにできます。" /></a><br /><sub>リクエスト数、トークン、見積もり費用を確認できます。表示通貨は元のまま、または人民元・米ドルにできます。</sub></td><td width="50%" valign="top"><strong>モデルとアカウント</strong><br /><a href="./assets/readme/vela-papertrail-models.png"><img src="./assets/readme/vela-papertrail-models.png" width="100%" alt="モデルとアカウント: プロバイダーを管理し、アカウントごとにカタログを選べます。" /></a><br /><sub>プロバイダーを管理し、アカウントごとに最新カタログ優先かカタログ統合かを選べます。</sub></td></tr></table>

[モデルカタログ](./docs/guides/model-catalog.md) · [タスク費用ガード](./docs/features/task-cost-guard.md)

## Vela を拡張する

繰り返しの作業は、Skill、スケジュール、再利用できるタスクレシピとしてまとめられます。MCP サーバーや組み込み連携も接続できます。

<p align="center"><a href="./assets/readme/vela-papertrail-skills.png"><img src="./assets/readme/vela-papertrail-skills.png" width="70%" alt="Skill マーケットプレイス: 再利用できる Skill を探し、エージェントが利用できるものを管理します。" /></a><br /><sub>再利用できる Skill を探し、エージェントが利用できるものを管理します。</sub></p>

[スケジュールタスク](./docs/features/scheduled-tasks.md) · [タスクレシピ](./docs/features/task-recipes.md) · [MCP サーバー](./docs/features/mcp.md) · [組み込み連携](./docs/features/built-in-mcp-plugins.md) · [メモリ](./docs/features/memory.md) · [Skill マーケットプレイス](./docs/guides/skill-market.md)

> 画像をクリックすると原寸で表示されます。スクリーンショットは Vela の実際の画面です。Papertrail のプロジェクト、会話、テスト結果、所要時間、料金はすべて例であり、ベンチマークや公式料金ではありません。macOS のネイティブウィンドウ部分は含みません。

## はじめる

1. [Releases](https://github.com/KryptonGao/VelaHarness/releases/latest) から **Apple Silicon 搭載 Mac** 向けのビルドをダウンロードします。`.dmg` はインストーラー、`.zip` にはアプリ本体が入っています。`SHA256SUMS.txt` でダウンロードを検証できます。ビルドはアドホック署名で、Apple の公証は受けていません。初回起動がブロックされた場合は[インストールと更新の説明](./docs/guides/updates.md)をご覧ください。
2. **設定 → モデルとアカウント** でプロバイダーにサインインするか、カスタムエンドポイントを追加します。対応アカウントでは最新カタログを優先するか、内蔵リストと統合できます。
3. プロジェクトフォルダーまたは worktree を開き、Agent、Plan、Goal のいずれかを選んで変更内容を伝えます。

現在のリリースは **1.3.10** です。カタログ、通貨、折りたたみメッセージの詳細は[リリースノート](./RELEASE_NOTES.md)をご覧ください。

## 権限とローカルデータ

Vela はローカルワークスペースまたは Git worktree で動きます。手動承認、モデルによる承認補助、フルアクセスから選択できます。これは確認の方法を切り替えるもので、OS レベルのサンドボックスではありません。会話、設定、トレースは `~/.vela` に保存され、開発ビルドでは `~/.vela-dev` を使います。[権限ルール](./docs/features/permission-rules.md)と[ワークスペースのチェックポイント](./docs/features/checkpoints.md)もご覧ください。

## 開発

Node.js 22.19 以上と、リポジトリで固定されている pnpm 11.24.0 が必要です。

```sh
pnpm install
pnpm dev
```

`pnpm build` でビルド、`pnpm test` で型チェックと単体テストを行います。Electron の実画面を確認するには `pnpm test:ui` を使うか、ビルド後に `pnpm test:smoke` を実行します。

Vela は Electron に [Pi Agent SDK](https://github.com/earendil-works/pi) を組み込んでいます。[開発ガイド](./docs/guides/development.md)、[ヘッドレスランナー](./docs/guides/headless-runner.md)、[プロジェクトのドキュメント](./docs/README.md)もご覧ください。

## ライセンス

[Apache-2.0](./LICENSE)
