#!/usr/bin/env python3
"""Generate the localized README hero banners (assets/readme/hero.<lang>.svg).

Light banners are the default GitHub view. Dark banners sit beside them as
hero.<lang>.dark.svg for prefers-color-scheme. Run from anywhere:

    python3 assets/readme/source/build-hero.py
"""
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent

LANGS = {
    "en": dict(
        lang="en",
        fonts="-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',sans-serif",
        lines=("The desktop AI coding agent", "for your local repositories."),
        chips=("Plan first", "SubAgents", "Split view"),
        alt="Vela, the desktop AI coding agent for your local repositories",
    ),
    "zh-CN": dict(
        lang="zh-CN",
        fonts="-apple-system,BlinkMacSystemFont,'PingFang SC','Hiragino Sans GB','Microsoft YaHei','Noto Sans CJK SC',sans-serif",
        lines=("在本地代码仓库中工作的", "桌面 AI 编程助手"),
        chips=("先看方案", "子代理", "分屏工作台"),
        alt="Vela，在本地代码仓库中工作的桌面 AI 编程助手",
    ),
    "zh-TW": dict(
        lang="zh-TW",
        fonts="-apple-system,BlinkMacSystemFont,'PingFang TC','Microsoft JhengHei','Noto Sans CJK TC',sans-serif",
        lines=("在本機程式碼儲存庫中運作的", "桌面 AI 程式設計助理"),
        chips=("先看計畫", "子代理", "分割工作台"),
        alt="Vela，在本機程式碼儲存庫中運作的桌面 AI 程式設計助理",
    ),
    "ja": dict(
        lang="ja",
        fonts="-apple-system,BlinkMacSystemFont,'Hiragino Sans','Hiragino Kaku Gothic ProN','Yu Gothic','Meiryo','Noto Sans CJK JP',sans-serif",
        lines=("ローカルのリポジトリで働く", "デスクトップ AI コーディングエージェント"),
        chips=("計画してから実装", "SubAgents", "分割表示"),
        alt="Vela、ローカルのリポジトリで働くデスクトップ AI コーディングエージェント",
    ),
    "ko": dict(
        lang="ko",
        fonts="-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic','Noto Sans CJK KR',sans-serif",
        lines=("로컬 저장소에서 일하는", "데스크톱 AI 코딩 에이전트"),
        chips=("먼저 계획", "하위 에이전트", "분할 작업대"),
        alt="Vela, 로컬 저장소에서 일하는 데스크톱 AI 코딩 에이전트",
    ),
}

THEMES = {
    "light": dict(bg="#f5f8ff", card="#ffffff", ink="#12224a", body="#2b3a5c", muted="#6b7a99",
                  blue="#2563eb", sky="#93c5fd", line="#d9e4f7", chip="#ffffff", green="#12a36b", red="#e0432f",
                  select="#e8f0ff"),
    "dark": dict(bg="#0f1728", card="#162033", ink="#e8eefc", body="#c5d0e6", muted="#8ea0c0",
                 blue="#60a5fa", sky="#3b82f6", line="#2a3b5c", chip="#1b2740", green="#34d399", red="#f87171",
                 select="#1e3a5f"),
}

MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace"
MARK = (
    "M252.0 282.0L402.0 282.0L524.5 498.8C496.7 535.6 468.9 575.2 441.8 617.8Z",
    "M772.0 282.0L512.0 742.0L460.0 650.0C540.0 512.0 668.0 372.0 772.0 282.0Z",
)


def units(text: str) -> float:
    """Rough rendered width in em: CJK ≈ 1, Latin ≈ 0.56, spaces ≈ 0.3."""
    total = 0.0
    for ch in text:
        if ord(ch) > 0x2E80:
            total += 1.0
        elif ch == " ":
            total += 0.3
        else:
            total += 0.56
    return total


def mark(x, y, size, fill):
    scale = size / 460
    paths = "".join(f'<path d="{d}"/>' for d in MARK)
    return (
        f'<g transform="translate({x} {y}) scale({scale}) translate(-252 -282)" fill="{fill}">'
        f"{paths}</g>"
    )


def check(x, y, color):
    return f'<path d="M{x} {y} l5 5 l10 -11" fill="none" stroke="{color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>'


def build(cfg, theme) -> str:
    t = THEMES[theme]
    l1, l2 = cfg["lines"]
    max_w = 548
    size = min(32, max_w / max(units(l1), units(l2)))
    size = round(size, 1)

    chips, x = [], 64
    for text in cfg["chips"]:
        w = round(units(text) * 20 + 36)
        chips.append(
            f'<rect x="{x}" y="356" width="{w}" height="40" rx="20" fill="{t["chip"]}" stroke="{t["line"]}"/>'
            f'<text x="{x + w / 2}" y="383" text-anchor="middle" font-size="20" font-weight="600" fill="{t["body"]}">{text}</text>'
        )
        x += w + 12
    assert x - 12 <= 616, f"chips overflow in {cfg['lang']}: {x - 12}"

    nodes = [(0, t["sky"]), (1, t["blue"]), (2, t["sky"]), (3, t["blue"]), (4, t["blue"]), (5, t["sky"]), (6, t["blue"]), (7, t["blue"]), (8, t["sky"]), (9, t["blue"])]
    tl = []
    for i, color in nodes:
        cx = 676 + i * (432 / 9)
        if i == 6:
            tl.append(f'<circle cx="{cx:.1f}" cy="378" r="11" fill="{t["card"]}" stroke="{t["blue"]}" stroke-width="3"/>')
            tl.append(f'<circle cx="{cx:.1f}" cy="378" r="5" fill="{t["blue"]}"/>')
        else:
            tl.append(f'<circle cx="{cx:.1f}" cy="378" r="6" fill="{color}"/>')

    suffix = "" if theme == "light" else " · dark"
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="440" viewBox="0 0 1200 440" role="img" aria-labelledby="t d" xml:lang="{cfg["lang"]}" font-family="{cfg["fonts"]}">
  <title id="t">Vela</title>
  <desc id="d">{cfg["alt"]}. The board on the right shows compact tool rows, a SubAgents path tree and a trace timeline.{suffix}</desc>
  <rect width="1200" height="440" rx="26" fill="{t["bg"]}"/>
  <rect x=".5" y=".5" width="1199" height="439" rx="25.5" fill="none" stroke="{t["line"]}"/>

  <g id="title-block">
    {mark(64, 58, 42, t["ink"])}
    <text x="118" y="89" font-family="{MONO}" font-size="20" font-weight="600" letter-spacing="3" fill="{t["muted"]}">VELAHARNESS</text>
    <text x="60" y="226" font-size="132" font-weight="800" letter-spacing="-4" fill="{t["ink"]}">Vela</text>
    <text x="64" y="284" font-size="{size}" font-weight="600" fill="{t["body"]}">{l1}</text>
    <text x="64" y="{284 + round(size * 1.35)}" font-size="{size}" font-weight="600" fill="{t["body"]}">{l2}</text>
    {"".join(chips)}
  </g>

  <g id="project-board">
    <rect x="648" y="40" width="488" height="360" rx="20" fill="{t["card"]}" stroke="{t["line"]}"/>

    <g font-family="{MONO}" font-size="20" fill="{t["body"]}">
      <text x="676" y="88"><tspan fill="{t["blue"]}" font-weight="700">read</tspan>  filter-query.ts <tspan fill="{t["muted"]}">+1</tspan></text>
      <text x="676" y="126"><tspan fill="{t["blue"]}" font-weight="700">edit</tspan>  view-switch.ts <tspan fill="{t["green"]}" font-weight="700">+2</tspan> <tspan fill="{t["red"]}" font-weight="700">−1</tspan></text>
      <text x="676" y="164"><tspan fill="{t["blue"]}" font-weight="700">bash</tspan>  pnpm test</text>
    </g>
    {check(1086, 154, t["green"])}
    <path d="M676 192 H1108" stroke="{t["line"]}"/>

    <g font-family="{MONO}" font-size="20" fill="{t["body"]}">
      <text x="676" y="228" fill="{t["muted"]}">spawn_agent ×3</text>
      <path d="M690 244 V326 M690 258 H706 M690 291 H706 M690 326 H706" fill="none" stroke="{t["sky"]}" stroke-width="2" stroke-linecap="round"/>
      <text x="716" y="264">/root/routing</text>
      <rect x="708" y="274" width="392" height="34" rx="9" fill="{t["select"]}"/>
      <circle cx="728" cy="291" r="6" fill="{t["blue"]}"/>
      <text x="744" y="298" font-weight="700" fill="{t["ink"]}">/root/filters</text>
      <text x="716" y="332">/root/review</text>
    </g>
    {check(1086, 254, t["green"])}
    {check(1086, 322, t["green"])}

    <path d="M676 378 H1108" stroke="{t["sky"]}" stroke-width="2"/>
    {"".join(tl)}
  </g>
</svg>
'''


def main():
    for key, cfg in LANGS.items():
        light = OUT / f"hero.{key}.svg"
        dark = OUT / f"hero.{key}.dark.svg"
        light.write_text(build(cfg, "light"), encoding="utf-8")
        dark.write_text(build(cfg, "dark"), encoding="utf-8")
        print("wrote", light.name, dark.name)


if __name__ == "__main__":
    main()
