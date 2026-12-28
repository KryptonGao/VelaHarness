# README screenshots and diagrams

README visuals come from Vela’s real renderer components, plus generated SVG banners. Sample projects, chats, tool results, timings and prices are fictional. Captures do not call a model, run the sample commands, or read a user’s conversations or accounts.

## Hero and workflow diagrams

- Generator: `assets/readme/source/build-hero.py`, `assets/readme/source/build-workflow.py`
- Output: `hero.<lang>.svg`, `hero.<lang>.dark.svg`, `workflow.<lang>.svg`, `workflow.<lang>.dark.svg`
- Languages: `en`, `zh-CN`, `zh-TW`, `ja`, `ko`

```sh
python3 assets/readme/source/build-hero.py
python3 assets/readme/source/build-workflow.py
```

## Papertrail gallery

Existing conversation, plan, compact, SubAgent, trace, Git and context shots remain the Papertrail walkthrough. Newer settings and feature shots are recaptured from the current renderer.

Start the preview server from the repository root:

```sh
pnpm --filter @vela/desktop test:trace:preview
```

Then capture with Chrome:

```sh
node apps/desktop/test/readme-capture-chrome.mjs
```

| Screenshot | Page |
| --- | --- |
| Usage and cost | `/test/usage-costs-preview.html?en` |
| Models and accounts | `/test/models-settings-preview.html?locale=en` |
| Skill marketplace | `/test/skills-market-preview.html?locale=en` |
| Intelligent UI | `/test/readme-features-preview.html?scene=intelligent-ui` |
| Split workbench | `/test/readme-features-preview.html?scene=workbench` |
| Collapsible messages | `/test/readme-features-preview.html?scene=collapsed` |

The older Electron capture path for compact, SubAgents and trace is still `apps/desktop/test/readme-capture.mjs`. Those fixtures stay in Simplified Chinese.

`vela-desktop.png`, `vela-task-review.png`, `vela-themes.png`, `vela-compact.png`, `vela-subagents.png`, `vela-trace.png`, `vela-usage-costs.png`, `vela-model-providers.png` and `vela-model-pricing.png` remain as historical assets.
