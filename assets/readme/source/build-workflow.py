#!/usr/bin/env python3
"""Generate localized README workflow diagrams using SVG text only."""
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent

LANGS = {
    "en": dict(lang="en", fonts="-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',sans-serif",
               title="From request to review",
               steps=(("1", "Ask", ("Describe the change in a", "repo or worktree.")),
                      ("2", "Plan", ("Approve the steps before", "files change.")),
                      ("3", "Run", ("SubAgents, tools and the", "workbench stay visible.")),
                      ("4", "Review", ("Inspect diffs, traces and", "cost before you commit.")))),
    "zh-CN": dict(lang="zh-CN", fonts="-apple-system,BlinkMacSystemFont,'PingFang SC','Hiragino Sans GB','Microsoft YaHei','Noto Sans CJK SC',sans-serif",
                  title="从提出任务到审查改动",
                  steps=(("1", "提出", ("在仓库或 worktree 里", "说明要改什么。")),
                         ("2", "方案", ("先批准步骤，", "再改文件。")),
                         ("3", "执行", ("子代理、工具调用", "和工作台都看得到。")),
                         ("4", "审查", ("提交前核对 diff、", "轨迹和费用。")))),
    "zh-TW": dict(lang="zh-TW", fonts="-apple-system,BlinkMacSystemFont,'PingFang TC','Microsoft JhengHei','Noto Sans CJK TC',sans-serif",
                  title="從提出任務到審查變更",
                  steps=(("1", "提出", ("在儲存庫或 worktree 裡", "說明要改什麼。")),
                         ("2", "計畫", ("先核准步驟，", "再改檔案。")),
                         ("3", "執行", ("子代理、工具呼叫", "與工作台都看得到。")),
                         ("4", "審查", ("提交前核對 diff、", "軌跡與費用。")))),
    "ja": dict(lang="ja", fonts="-apple-system,BlinkMacSystemFont,'Hiragino Sans','Hiragino Kaku Gothic ProN','Yu Gothic','Meiryo','Noto Sans CJK JP',sans-serif",
               title="依頼からレビューまで",
               steps=(("1", "依頼", ("リポジトリや worktree で", "変更内容を伝えます。")),
                      ("2", "計画", ("ファイルを変える前に", "手順を承認します。")),
                      ("3", "実行", ("サブエージェントや", "作業内容を確認できます。")),
                      ("4", "レビュー", ("コミット前に差分、", "トレース、費用を見ます。")))),
    "ko": dict(lang="ko", fonts="-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic','Noto Sans CJK KR',sans-serif",
               title="요청부터 검토까지",
               steps=(("1", "요청", ("저장소나 worktree에서", "바꿀 내용을 설명합니다.")),
                      ("2", "계획", ("파일을 바꾸기 전에", "단계를 승인합니다.")),
                      ("3", "실행", ("하위 에이전트와", "작업대를 확인합니다.")),
                      ("4", "검토", ("커밋 전에 diff, 트레이스,", "비용을 살펴봅니다.")))),
}

THEMES = {
    "light": dict(bg="#f5f8ff", card="#ffffff", ink="#12224a", body="#2b3a5c", blue="#2563eb", line="#d9e4f7"),
    "dark": dict(bg="#0f1728", card="#162033", ink="#e8eefc", body="#c5d0e6", blue="#60a5fa", line="#2a3b5c"),
}


def build(cfg, theme):
    t = THEMES[theme]
    cards = []
    for i, (num, title, lines) in enumerate(cfg["steps"]):
        x = 36 + i * 286
        body = "".join(
            f'<text x="{x + 20}" y="{168 + n * 22}" font-size="15" fill="{t["body"]}">{line}</text>'
            for n, line in enumerate(lines)
        )
        cards.append(f'''
    <rect x="{x}" y="78" width="262" height="168" rx="18" fill="{t["card"]}" stroke="{t["line"]}"/>
    <circle cx="{x + 32}" cy="114" r="16" fill="{t["blue"]}"/>
    <text x="{x + 32}" y="120" text-anchor="middle" font-size="16" font-weight="700" fill="#ffffff">{num}</text>
    <text x="{x + 58}" y="120" font-size="22" font-weight="700" fill="{t["ink"]}">{title}</text>
    {body}''')
        if i < 3:
            cards.append(f'<path d="M{x + 262} 162 H{x + 286}" stroke="{t["blue"]}" stroke-width="2"/>')
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="280" viewBox="0 0 1200 280" role="img" aria-labelledby="t d" xml:lang="{cfg["lang"]}" font-family="{cfg["fonts"]}">
  <title id="t">{cfg["title"]}</title>
  <desc id="d">{cfg["title"]}</desc>
  <rect width="1200" height="280" rx="24" fill="{t["bg"]}"/>
  <rect x=".5" y=".5" width="1199" height="279" rx="23.5" fill="none" stroke="{t["line"]}"/>
  <text x="36" y="48" font-size="22" font-weight="700" fill="{t["ink"]}">{cfg["title"]}</text>
  {"".join(cards)}
</svg>
'''


def main():
    for key, cfg in LANGS.items():
        (OUT / f"workflow.{key}.svg").write_text(build(cfg, "light"), encoding="utf-8")
        (OUT / f"workflow.{key}.dark.svg").write_text(build(cfg, "dark"), encoding="utf-8")
        print("wrote workflow", key)


if __name__ == "__main__":
    main()
