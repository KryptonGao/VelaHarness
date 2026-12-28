<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/hero.en.dark.svg" />
    <img src="./assets/readme/hero.en.svg" width="100%" alt="Vela, the desktop AI coding agent for your local repositories" />
  </picture>
</p>

<p align="center"><b>English</b> · <a href="./README.zh-CN.md">简体中文</a> · <a href="./README.zh-TW.md">繁體中文</a> · <a href="./README.ja.md">日本語</a> · <a href="./README.ko.md">한국어</a></p>

<p align="center">
  <a href="https://github.com/KryptonGao/VelaHarness/releases/latest"><img src="https://img.shields.io/github/v/release/KryptonGao/VelaHarness?label=release&color=2563eb" alt="Latest release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-2563eb" alt="Apache-2.0 license" /></a>
  <img src="https://img.shields.io/badge/macOS-Apple%20Silicon-111827" alt="macOS Apple Silicon" />
  <img src="https://img.shields.io/badge/languages-EN%20%C2%B7%20%E7%AE%80%E4%BD%93%20%C2%B7%20%E7%B9%81%E9%AB%94%20%C2%B7%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%C2%B7%20%ED%95%9C%EA%B5%AD%EC%96%B4-111827" alt="Five interface languages" />
</p>

<p align="center"><a href="https://github.com/KryptonGao/VelaHarness/releases/latest"><strong>Download for macOS</strong></a> · <a href="#workflow">Workflow</a> · <a href="#workbench-and-replies">Workbench</a> · <a href="#get-started">Get started</a> · <a href="./docs/README.md">Docs</a> · <a href="./RELEASE_NOTES.md">Release notes</a></p>

Vela is a desktop AI coding agent for repositories on your machine. Open a project or Git worktree, review a plan before files change, hand independent work to SubAgents, then inspect the diffs, trace and cost before you commit.

<p align="center"><a href="./assets/readme/vela-papertrail-review.png"><img src="./assets/readme/vela-papertrail-review.png" width="95%" alt="Change review: inspect saved diffs beside the conversation before committing." /></a><br /><sub>Inspect saved diffs beside the conversation before committing.</sub></p>

## Why Vela

| | |
| --- | --- |
| **Local by default** | Work stays in the open repository or worktree. Chats, traces and settings live in `~/.vela`. |
| **Plan, then edit** | Agent handles everyday changes. Plan waits for approval. Goal tracks a larger outcome. |
| **See the work** | Compact tool rows, parallel SubAgents, a node-by-node trace, and a split workbench keep the run inspectable. |
| **Bring your models** | Sign in per account, choose a catalog, add custom endpoints, and track cost in CNY or USD. |

## Workflow

The fictional **Papertrail** project loses its filters when switching from List to Board. Follow the same task from plan to review.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow.en.dark.svg" />
    <img src="./assets/readme/workflow.en.svg" width="100%" alt="Ask, plan, run, then review before you commit." />
  </picture>
</p>

<table width="100%"><tr><td width="50%" valign="top"><strong>Plan before editing</strong><br /><a href="./assets/readme/vela-papertrail-plan.png"><img src="./assets/readme/vela-papertrail-plan.png" width="100%" alt="Plan before editing: review the proposed steps and tests before approving execution." /></a><br /><sub>Review the proposed steps and tests before approving execution.</sub></td><td width="50%" valign="top"><strong>Compact mode</strong><br /><a href="./assets/readme/vela-papertrail-compact.png"><img src="./assets/readme/vela-papertrail-compact.png" width="100%" alt="Compact mode: reads, edits and commands stay in an expandable activity log." /></a><br /><sub>Reads, edits and commands stay in an expandable activity log.</sub></td></tr></table>

<table width="100%"><tr><td width="50%" valign="top"><strong>SubAgents</strong><br /><a href="./assets/readme/vela-papertrail-subagents.png"><img src="./assets/readme/vela-papertrail-subagents.png" width="100%" alt="SubAgents: inspect an implementation agent beside the main conversation." /></a><br /><sub>Inspect an implementation agent beside the main conversation.</sub></td><td width="50%" valign="top"><strong>Trace view</strong><br /><a href="./assets/readme/vela-papertrail-trace.png"><img src="./assets/readme/vela-papertrail-trace.png" width="100%" alt="Trace view: select a timeline event to see its command, result and timing." /></a><br /><sub>Select a timeline event to see its command, result and timing.</sub></td></tr></table>

**Agent** handles everyday edits. **Plan** proposes changes for approval. **Goal** keeps track of progress toward a larger outcome. See the [Plan mode guide](./docs/features/plan-mode.md).

## Workbench and replies

Keep the conversation open while you inspect files, diffs, a browser tab or a SubAgent. Split the workbench into up to four panes, including fullscreen, and collapse a long prompt so the reply stays in view. Intelligent UI can turn a comparison or calculation into a native interactive card.

<table width="100%"><tr><td width="50%" valign="top"><strong>Split workbench</strong><br /><a href="./assets/readme/vela-papertrail-workbench.png"><img src="./assets/readme/vela-papertrail-workbench.png" width="100%" alt="Split workbench: keep two files open beside the conversation." /></a><br /><sub>Keep two files open beside the conversation.</sub></td><td width="50%" valign="top"><strong>Intelligent UI</strong><br /><a href="./assets/readme/vela-papertrail-intelligent-ui.png"><img src="./assets/readme/vela-papertrail-intelligent-ui.png" width="100%" alt="Intelligent UI: compare approaches in an interactive card inside the reply." /></a><br /><sub>Compare approaches in an interactive card inside the reply.</sub></td></tr></table>

<p align="center"><a href="./assets/readme/vela-papertrail-collapsed.png"><img src="./assets/readme/vela-papertrail-collapsed.png" width="78%" alt="Collapsible messages: a long prompt opens as a faded preview with Expand." /></a><br /><sub>Long messages you send start collapsed. Expand to read the full prompt.</sub></p>

[Split workbench](./docs/features/workbench-split.md) · [Intelligent UI](./docs/features/intelligent-ui.md) · [Embedded browser](./docs/features/browser.md)

## Workspace, models and cost

Inspect Git history, see what fills the model’s context, and track requests, tokens and estimated cost. Saved prices take priority; otherwise Vela uses Pi catalog rates. Show reports in the original currencies, or convert them to CNY or USD.

<table width="100%"><tr><td width="50%" valign="top"><strong>Git history</strong><br /><a href="./assets/readme/vela-papertrail-git.png"><img src="./assets/readme/vela-papertrail-git.png" width="100%" alt="Git history: follow branches and inspect commits in the workspace." /></a><br /><sub>Follow branches and inspect commits in the workspace.</sub></td><td width="50%" valign="top"><strong>Context</strong><br /><a href="./assets/readme/vela-papertrail-context.png"><img src="./assets/readme/vela-papertrail-context.png" width="100%" alt="Context: see what fills the model’s context window and how much room is left." /></a><br /><sub>See what fills the model’s context window and how much room is left.</sub></td></tr></table>

<table width="100%"><tr><td width="50%" valign="top"><strong>Usage and cost</strong><br /><a href="./assets/readme/vela-papertrail-usage.png"><img src="./assets/readme/vela-papertrail-usage.png" width="100%" alt="Usage and cost: track requests, tokens and estimated cost, with an optional CNY or USD display currency." /></a><br /><sub>Track requests, tokens and estimated cost. Display currency can stay original, or switch to CNY or USD.</sub></td><td width="50%" valign="top"><strong>Models and accounts</strong><br /><a href="./assets/readme/vela-papertrail-models.png"><img src="./assets/readme/vela-papertrail-models.png" width="100%" alt="Models and accounts: manage providers and choose a catalog for each account." /></a><br /><sub>Manage providers and choose Prefer latest catalog or Merge catalogs for each account.</sub></td></tr></table>

[Model catalogs](./docs/guides/model-catalog.md) · [Task cost guard](./docs/features/task-cost-guard.md)

## Extend Vela

Give recurring work its own instructions, schedule or recipe. Connect MCP servers, built-in integrations and Skills from the marketplace.

<p align="center"><a href="./assets/readme/vela-papertrail-skills.png"><img src="./assets/readme/vela-papertrail-skills.png" width="70%" alt="Skill marketplace: discover reusable Skills and manage the ones available to the agent." /></a><br /><sub>Discover reusable Skills and manage the ones available to the agent.</sub></p>

[Scheduled tasks](./docs/features/scheduled-tasks.md) · [Task recipes](./docs/features/task-recipes.md) · [MCP servers](./docs/features/mcp.md) · [Built-in integrations](./docs/features/built-in-mcp-plugins.md) · [Memory](./docs/features/memory.md) · [Skill marketplace](./docs/guides/skill-market.md)

> Click any screenshot for the original. Screenshots use Vela’s actual renderer with fictional Papertrail projects, chats, test results, timings and prices. They are not benchmarks or captures of the native macOS window.

## Get started

1. Download the **macOS Apple Silicon** build from [Releases](https://github.com/KryptonGao/VelaHarness/releases/latest). The `.dmg` is the installer; the `.zip` contains the app bundle. Verify the download with `SHA256SUMS.txt`. Builds are ad-hoc signed and not notarized; see [installation and update notes](./docs/guides/updates.md) if macOS blocks the first launch.
2. In **Settings → Models & accounts**, sign in or add a custom model endpoint. Supported accounts can prefer the latest catalog or merge it with the built-in list.
3. Open a project folder or worktree, pick Agent, Plan or Goal, and describe the change.

Current release: **1.3.10**. See [release notes](./RELEASE_NOTES.md) for catalog, currency and collapsible-message details.

## Permissions and local data

Vela executes locally in a workspace or Git worktree. Choose manual approval, model-assisted approval or full access. These control confirmation prompts and are not OS-level sandboxing. Chats, settings and traces live in `~/.vela`; the development build uses `~/.vela-dev`. See [permission rules](./docs/features/permission-rules.md) and [workspace checkpoints](./docs/features/checkpoints.md).

## Develop

Node.js 22.19+ and pnpm 11.24.0 (pinned in the repository):

```sh
pnpm install
pnpm dev
```

`pnpm build` builds the app; `pnpm test` runs type checks and unit tests. For Electron UI checks use `pnpm test:ui`, or build first and run `pnpm test:smoke`.

Vela embeds the [Pi Agent SDK](https://github.com/earendil-works/pi) in Electron. See the [development guide](./docs/guides/development.md), [headless runner](./docs/guides/headless-runner.md) and [project docs](./docs/README.md).

## License

[Apache-2.0](./LICENSE)
