"""사용: python3 -I verify.py <원본.html> <결과.hwpx> [제목]

1. kordoc validate로 HWPX 구조를 본다.
2. kordoc으로 HWPX를 마크다운으로 뽑고, HTML의 보이는 글이 빠짐없이 들어갔는지 견준다.
   공백과 마크다운 기호를 지우고, HTML 글 조각(문단·표 칸·목록 항목, br로 나뉨)을 HTML 차례대로 HWPX 글에서 찾는다.
   앞 조각을 찾은 자리 뒤에서만 찾으므로, 같은 말이 두 번 나오면 HWPX에도 두 번 있어야 한다.
   쪽번호(.no), 기호(.mk·.dm), style·script, 흐름도(svg) 안 글은 견주지 않는다. 흐름도는 그림으로 들어가기 때문이다.
build_hwpx.py에 제목을 줬으면 여기에도 같은 제목을 준다.
빠진 글이 있으면 그 글을 보이고 종료 코드 1로 끝난다.
"""
from __future__ import annotations

import html
import re
import shutil
import subprocess
import sys
import tempfile
from html.parser import HTMLParser
from pathlib import Path

VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
BLOCK = {"p", "div", "li", "ol", "ul", "table", "thead", "tbody", "tr", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6", "br", "svg"}
HIDDEN_CLASSES = {"no", "mk", "dm"}
HIDDEN_TAGS = {"style", "script", "head", "title"}
INSTALL = 'npm install -g --prefix "$HOME/.local" kordoc@4.26.3   (Node.js 20 이상이 있어야 한다)'


class Chunks(HTMLParser):
    """HTML의 보이는 글을 블록 경계(와 br)마다 조각으로 나눈다. 흐름도 svg 안 글은 따로 모은다."""

    def __init__(self, title: str | None) -> None:
        super().__init__(convert_charrefs=True)
        self.title = title
        self.stack: list[tuple[str, bool, bool, bool]] = []  # (tag, 숨김, svg 안, 제목)
        self.chunks: list[str] = []
        self.svg_text: list[str] = []
        self.cur: list[str] = []

    def flush(self) -> None:
        t = "".join(self.cur)
        if t.strip():
            self.chunks.append(t)
        self.cur = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        cls = set((dict(attrs).get("class") or "").split())
        hidden, in_svg, in_title = self.stack[-1][1:] if self.stack else (False, False, False)
        if tag in BLOCK:
            self.flush()
        if tag in VOID:
            return
        is_title = "title" in cls and self.title is not None
        if is_title:
            self.chunks.append(self.title)
        self.stack.append((tag, hidden or tag in HIDDEN_TAGS or bool(cls & HIDDEN_CLASSES), in_svg or tag == "svg",
                           in_title or is_title))

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in BLOCK:
            self.flush()

    def handle_endtag(self, tag: str) -> None:
        if tag in VOID:
            return
        if tag in BLOCK:
            self.flush()
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                break

    def handle_data(self, data: str) -> None:
        if not self.stack:
            return
        _, hidden, in_svg, in_title = self.stack[-1]
        if hidden or in_title:
            return
        (self.svg_text if in_svg else self.cur).append(data)


def norm(s: str) -> str:
    """공백·마크다운 기호를 지운 글(HTML 쪽과 HWPX 쪽에 똑같이 쓴다)."""
    return re.sub(r"[\s#*|_>`~\\\-]", "", s)


def kordoc() -> list[str]:
    home = Path.home()
    found = shutil.which("kordoc") or shutil.which("kordoc", path=f"{home / '.local' / 'bin'}{';' if sys.platform == 'win32' else ':'}{home / '.local'}")
    if not found:
        raise SystemExit(f"kordoc을 찾지 못했습니다(PATH, ~/.local/bin, ~/.local). 깔기:\n  {INSTALL}")
    if sys.platform == "win32" and found.lower().endswith((".cmd", ".bat")):
        # .cmd는 cmd.exe가 인자를 다시 읽어 경로 속 & ^ % 가 명령이 된다. npm 꾸러미 진입 파일을 node로 바로 부른다
        cli = Path(found).parent / "node_modules" / "kordoc" / "dist" / "cli.js"
        node = shutil.which("node")
        if not (node and cli.is_file()):
            raise SystemExit(f"Windows에서 kordoc 진입 파일을 찾지 못했습니다(node, {cli}). 깔기:\n  {INSTALL}")
        return [node, str(cli)]
    return [found]


def run(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace")


def hwpx_text(exe: list[str], hwpx: Path) -> str:
    with tempfile.TemporaryDirectory() as d:
        md = Path(d, "out.md")
        r = run(*exe, str(hwpx), "--silent", "--no-images", "-o", str(md))
        if r.returncode != 0 or not md.exists():
            raise SystemExit(f"kordoc 읽기 실패(코드 {r.returncode}): {r.stderr.strip()[-500:]}")
        text = md.read_text(encoding="utf-8")
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", text)
    return html.unescape(re.sub(r"</?[A-Za-z][^>]*>", " ", text))


def missing_chunks(chunks: list[str], hwpx: str) -> list[str]:
    """HWPX는 HTML과 같은 차례로 쓰이므로, 조각마다 앞 조각이 끝난 자리 뒤에서 가장 먼저 나오는 곳을 찾는다.
    가장 이른 자리를 고르면 뒤 조각이 쓸 자리를 빼앗지 않는다(찾을 수 있는 차례 배치가 있으면 반드시 찾는다)."""
    text, at, missing = norm(hwpx), 0, []
    for c in chunks:
        k = norm(c)
        i = text.find(k, at) if k else at
        if i < 0:
            missing.append(c)
        else:
            at = i + len(k)
    return missing


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) < 3:
        raise SystemExit(__doc__)
    src, hwpx = Path(sys.argv[1]), Path(sys.argv[2])
    title = sys.argv[3] if len(sys.argv) > 3 else None
    exe = kordoc()

    r = run(*exe, "validate", str(hwpx))
    print((r.stdout + r.stderr).strip())
    if r.returncode != 0:
        raise SystemExit(1)

    p = Chunks(title)
    p.feed(src.read_text(encoding="utf-8"))
    p.flush()
    chunks = [re.sub(r"\s+", " ", c).strip() for c in p.chunks]
    missing = missing_chunks(chunks, hwpx_text(exe, hwpx))
    svg_chars = len(norm("".join(p.svg_text)))
    print(f"HTML 글 조각 {len(chunks)}개({sum(len(norm(c)) for c in chunks)}자) 중 HWPX에 없는 것 {len(missing)}개"
          + (f" / 흐름도 그림 속 글 {svg_chars}자는 그림으로 들어가 견주지 않음" if svg_chars else ""))
    for c in missing:
        print("  빠짐:", c[:80])
    if missing:
        raise SystemExit(1)


main()
