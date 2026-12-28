<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/hero.ko.dark.svg" />
    <img src="./assets/readme/hero.ko.svg" width="100%" alt="Vela, 로컬 저장소에서 일하는 데스크톱 AI 코딩 에이전트" />
  </picture>
</p>

<p align="center"><a href="./README.md">English</a> · <a href="./README.zh-CN.md">简体中文</a> · <a href="./README.zh-TW.md">繁體中文</a> · <a href="./README.ja.md">日本語</a> · <b>한국어</b></p>

<p align="center">
  <a href="https://github.com/KryptonGao/VelaHarness/releases/latest"><img src="https://img.shields.io/github/v/release/KryptonGao/VelaHarness?label=release&color=2563eb" alt="최신 릴리스" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-2563eb" alt="Apache-2.0 라이선스" /></a>
  <img src="https://img.shields.io/badge/macOS-Apple%20Silicon-111827" alt="macOS Apple Silicon" />
  <img src="https://img.shields.io/badge/languages-EN%20%C2%B7%20%E7%AE%80%E4%BD%93%20%C2%B7%20%E7%B9%81%E9%AB%94%20%C2%B7%20%E6%97%A5%E6%9C%AC%E8%AA%9E%20%C2%B7%20%ED%95%9C%EA%B5%AD%EC%96%B4-111827" alt="다섯 가지 인터페이스 언어" />
</p>

<p align="center"><a href="https://github.com/KryptonGao/VelaHarness/releases/latest"><strong>macOS용 다운로드</strong></a> · <a href="#작업-흐름">작업 흐름</a> · <a href="#작업대와-답변">작업대</a> · <a href="#시작하기">시작하기</a> · <a href="./docs/README.md">문서</a> · <a href="./RELEASE_NOTES.md">릴리스 노트</a></p>

Vela는 내 컴퓨터의 저장소에서 일하는 데스크톱 AI 코딩 에이전트입니다. 프로젝트나 Git worktree를 열고, 파일을 바꾸기 전에 계획을 검토하고, 병렬로 진행할 일은 하위 에이전트에 나눈 뒤, 커밋하기 전에 diff, 트레이스, 비용을 확인할 수 있습니다.

<p align="center"><a href="./assets/readme/vela-papertrail-review.png"><img src="./assets/readme/vela-papertrail-review.png" width="95%" alt="변경 검토: 커밋 전에 대화 옆에서 파일별 변경 전후를 비교합니다." /></a><br /><sub>커밋 전에 대화 옆에서 파일별 변경 전후를 비교합니다.</sub></p>

## Vela를 쓰는 이유

| | |
| --- | --- |
| **기본은 로컬** | 작업은 열린 저장소나 worktree에서 진행됩니다. 대화, 트레이스, 설정은 `~/.vela`에 저장됩니다. |
| **계획 후 수정** | Agent는 일상적인 변경, Plan은 승인 대기, Goal은 더 큰 목표 추적에 사용합니다. |
| **과정이 보임** | 간결한 도구 행, 병렬 하위 에이전트, 노드별 트레이스, 분할 작업대로 실행을 확인할 수 있습니다. |
| **모델은 직접 선택** | 계정별로 로그인하고 카탈로그를 고르며 사용자 지정 엔드포인트를 추가할 수 있습니다. 비용은 위안화나 달러로도 볼 수 있습니다. |

## 작업 흐름

가상의 프로젝트 **Papertrail**에서는 목록에서 보드로 전환하면 필터가 사라집니다. 이 문제를 고치는 과정을 통해 계획부터 변경 검토까지 살펴봅니다.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/workflow.ko.dark.svg" />
    <img src="./assets/readme/workflow.ko.svg" width="100%" alt="요청, 계획, 실행 후 커밋 전에 검토합니다." />
  </picture>
</p>

<table width="100%"><tr><td width="50%" valign="top"><strong>편집 전 계획</strong><br /><a href="./assets/readme/vela-papertrail-plan.png"><img src="./assets/readme/vela-papertrail-plan.png" width="100%" alt="편집 전 계획: 실행을 승인하기 전에 작업 순서, 테스트, 범위를 확인합니다." /></a><br /><sub>실행을 승인하기 전에 작업 순서, 테스트, 범위를 확인합니다.</sub></td><td width="50%" valign="top"><strong>간결 모드</strong><br /><a href="./assets/readme/vela-papertrail-compact.png"><img src="./assets/readme/vela-papertrail-compact.png" width="100%" alt="간결 모드: 읽기, 편집, 명령을 펼칠 수 있는 작업 기록으로 모읍니다." /></a><br /><sub>읽기, 편집, 명령을 펼칠 수 있는 작업 기록으로 모읍니다.</sub></td></tr></table>

<table width="100%"><tr><td width="50%" valign="top"><strong>하위 에이전트</strong><br /><a href="./assets/readme/vela-papertrail-subagents.png"><img src="./assets/readme/vela-papertrail-subagents.png" width="100%" alt="하위 에이전트: 메인 대화 옆 탭에서 구현을 맡은 에이전트의 작업을 확인합니다." /></a><br /><sub>메인 대화 옆 탭에서 구현을 맡은 에이전트의 작업을 확인합니다.</sub></td><td width="50%" valign="top"><strong>트레이스 보기</strong><br /><a href="./assets/readme/vela-papertrail-trace.png"><img src="./assets/readme/vela-papertrail-trace.png" width="100%" alt="트레이스 보기: 타임라인의 이벤트를 선택해 명령, 결과, 소요 시간을 확인합니다." /></a><br /><sub>타임라인의 이벤트를 선택해 명령, 결과, 소요 시간을 확인합니다.</sub></td></tr></table>

**Agent**는 일상적인 읽기와 편집에, **Plan**은 실행 전에 계획을 세우고 승인을 받는 데, **Goal**은 더 큰 목표의 진행 상황을 추적하는 데 사용합니다. [Plan 모드 가이드](./docs/features/plan-mode.md)를 참고하세요.

## 작업대와 답변

대화를 열어 둔 채 파일, diff, 브라우저 탭, 하위 에이전트를 확인할 수 있습니다. 작업대는 최대 네 칸으로 나눌 수 있고 전체 화면도 지원합니다. 긴 프롬프트는 접혀서 답변으로 돌아가기 쉽습니다. Intelligent UI는 비교나 계산을 답변 안의 조작 가능한 카드로 보여 줍니다.

<table width="100%"><tr><td width="50%" valign="top"><strong>분할 작업대</strong><br /><a href="./assets/readme/vela-papertrail-workbench.png"><img src="./assets/readme/vela-papertrail-workbench.png" width="100%" alt="분할 작업대: 대화 옆에서 파일 두 개를 엽니다." /></a><br /><sub>대화 옆에서 파일 두 개를 엽니다.</sub></td><td width="50%" valign="top"><strong>Intelligent UI</strong><br /><a href="./assets/readme/vela-papertrail-intelligent-ui.png"><img src="./assets/readme/vela-papertrail-intelligent-ui.png" width="100%" alt="Intelligent UI: 답변 안의 조작 가능한 카드로 접근 방식을 비교합니다." /></a><br /><sub>답변 안의 조작 가능한 카드로 접근 방식을 비교합니다.</sub></td></tr></table>

<p align="center"><a href="./assets/readme/vela-papertrail-collapsed.png"><img src="./assets/readme/vela-papertrail-collapsed.png" width="78%" alt="접힌 메시지: 긴 프롬프트가 펼치기 버튼이 있는 미리보기로 표시됩니다." /></a><br /><sub>보낸 긴 메시지는 처음에 접혀 있습니다. 펼치면 전체 내용을 읽을 수 있습니다.</sub></p>

[분할 작업대](./docs/features/workbench-split.md) · [Intelligent UI](./docs/features/intelligent-ui.md) · [내장 브라우저](./docs/features/browser.md)

## 작업 공간, 모델, 비용

Git 기록과 모델 컨텍스트를 살펴보고 요청 수, 토큰, 예상 비용을 확인할 수 있습니다. 저장한 단가가 우선이며, 없으면 Pi 카탈로그 요금을 사용합니다. 보고서는 원래 통화로 두거나 위안화 또는 달러로 환산해 볼 수 있습니다.

<table width="100%"><tr><td width="50%" valign="top"><strong>Git 기록</strong><br /><a href="./assets/readme/vela-papertrail-git.png"><img src="./assets/readme/vela-papertrail-git.png" width="100%" alt="Git 기록: 작업 공간에서 브랜치 그래프와 커밋 내용을 살펴봅니다." /></a><br /><sub>작업 공간에서 브랜치 그래프와 커밋 내용을 살펴봅니다.</sub></td><td width="50%" valign="top"><strong>컨텍스트</strong><br /><a href="./assets/readme/vela-papertrail-context.png"><img src="./assets/readme/vela-papertrail-context.png" width="100%" alt="컨텍스트: 컨텍스트 창을 채우는 항목과 남은 공간을 확인합니다." /></a><br /><sub>컨텍스트 창을 채우는 항목과 남은 공간을 확인합니다.</sub></td></tr></table>

<table width="100%"><tr><td width="50%" valign="top"><strong>사용량과 비용</strong><br /><a href="./assets/readme/vela-papertrail-usage.png"><img src="./assets/readme/vela-papertrail-usage.png" width="100%" alt="사용량과 비용: 요청 수, 토큰, 예상 비용을 확인하고 표시 통화를 위안화나 달러로 바꿀 수 있습니다." /></a><br /><sub>요청 수, 토큰, 예상 비용을 확인합니다. 표시 통화는 원래 통화로 두거나 위안화·달러로 바꿀 수 있습니다.</sub></td><td width="50%" valign="top"><strong>모델 및 계정</strong><br /><a href="./assets/readme/vela-papertrail-models.png"><img src="./assets/readme/vela-papertrail-models.png" width="100%" alt="모델 및 계정: 공급업체를 관리하고 계정마다 카탈로그를 고릅니다." /></a><br /><sub>공급업체를 관리하고 계정마다 최신 카탈로그 우선 또는 카탈로그 병합을 고릅니다.</sub></td></tr></table>

[모델 카탈로그](./docs/guides/model-catalog.md) · [작업 비용 한도](./docs/features/task-cost-guard.md)

## Vela 확장하기

반복하는 작업을 Skill, 예약 작업 또는 재사용 가능한 작업 레시피로 정리하세요. MCP 서버와 기본 제공 연동도 연결할 수 있습니다.

<p align="center"><a href="./assets/readme/vela-papertrail-skills.png"><img src="./assets/readme/vela-papertrail-skills.png" width="70%" alt="Skill 마켓플레이스: 재사용할 Skill을 찾아 에이전트에 제공할 항목을 관리합니다." /></a><br /><sub>재사용할 Skill을 찾아 에이전트에 제공할 항목을 관리합니다.</sub></p>

[예약 작업](./docs/features/scheduled-tasks.md) · [작업 레시피](./docs/features/task-recipes.md) · [MCP 서버](./docs/features/mcp.md) · [기본 제공 연동](./docs/features/built-in-mcp-plugins.md) · [메모리](./docs/features/memory.md) · [Skill 마켓플레이스](./docs/guides/skill-market.md)

> 이미지를 누르면 원본 크기로 볼 수 있습니다. 스크린샷은 실제 Vela 화면입니다. Papertrail 프로젝트, 대화, 테스트 결과, 소요 시간, 단가는 예시이며 벤치마크나 공급업체의 공식 요금이 아닙니다. macOS 네이티브 창 영역은 포함하지 않습니다.

## 시작하기

1. [Releases](https://github.com/KryptonGao/VelaHarness/releases/latest)에서 **Apple Silicon Mac**용 빌드를 내려받으세요. `.dmg`는 설치 파일이고 `.zip`에는 앱 번들이 들어 있습니다. `SHA256SUMS.txt`로 파일을 검증할 수 있습니다. 빌드는 임시 서명되어 있으며 Apple 공증을 받지 않았습니다. macOS에서 첫 실행이 차단되면 [설치 및 업데이트 안내](./docs/guides/updates.md)를 참고하세요.
2. **설정 → 모델 및 계정**에서 공급업체에 로그인하거나 사용자 지정 엔드포인트를 추가합니다. 지원되는 계정은 최신 카탈로그를 우선하거나 기본 목록과 병합할 수 있습니다.
3. 프로젝트 폴더나 worktree를 열고 Agent, Plan, Goal 중 하나를 선택한 다음 원하는 변경 사항을 설명합니다.

현재 릴리스는 **1.3.10**입니다. 카탈로그, 통화, 접힌 메시지에 대한 자세한 내용은 [릴리스 노트](./RELEASE_NOTES.md)를 참고하세요.

## 권한과 로컬 데이터

Vela는 로컬 작업 공간 또는 Git worktree에서 실행됩니다. 수동 승인, 모델 보조 승인, 전체 접근 중에서 선택할 수 있습니다. 이 설정은 확인 메시지를 제어하며 OS 수준의 샌드박스는 아닙니다. 대화, 설정, 트레이스는 `~/.vela`에 저장되고 개발 빌드는 `~/.vela-dev`를 사용합니다. [권한 규칙](./docs/features/permission-rules.md)과 [작업 공간 체크포인트](./docs/features/checkpoints.md)를 참고하세요.

## 개발

Node.js 22.19 이상과 저장소에 고정된 pnpm 11.24.0이 필요합니다.

```sh
pnpm install
pnpm dev
```

`pnpm build`는 앱을 빌드하고 `pnpm test`는 타입 검사와 단위 테스트를 실행합니다. Electron UI를 확인하려면 `pnpm test:ui`를 실행하거나, 빌드한 다음 `pnpm test:smoke`를 실행하세요.

Vela는 Electron에 [Pi Agent SDK](https://github.com/earendil-works/pi)를 내장합니다. [개발 가이드](./docs/guides/development.md), [헤드리스 러너](./docs/guides/headless-runner.md), [프로젝트 문서](./docs/README.md)도 확인할 수 있습니다.

## 라이선스

[Apache-2.0](./LICENSE)
