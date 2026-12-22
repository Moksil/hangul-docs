"""크롬 찾기와 헤드리스 실행. report(check·show)와 hwpx(build_hwpx)가 같이 쓴다.

스크립트는 python3 -I로 불려 제 폴더가 sys.path에 없다. 부르는 쪽은 __file__ 기준으로 이 폴더를 넣고 import한다.
바로 돌리면(python3 -I chrome.py) 찾은 크롬 경로를 찍는다. SKILL.md의 PDF 뽑기처럼 크롬을 직접 부를 때 쓴다.
"""
from __future__ import annotations

import ntpath
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Callable, Mapping
from pathlib import Path

MAC = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
WIN_ROOTS = ("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA")
TIMEOUT = 120
LINUX_NAMES = ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser")


def candidates(platform: str, env: Mapping[str, str], which: Callable[[str], str | None]) -> list[str]:
    if platform == "darwin":
        return [MAC]
    if platform == "win32":
        return [ntpath.join(env[k], "Google", "Chrome", "Application", "chrome.exe") for k in WIN_ROOTS if env.get(k)]
    return [p for p in map(which, LINUX_NAMES) if p]


def find_chrome(platform: str = sys.platform, env: Mapping[str, str] = os.environ,
                isfile: Callable[[str], bool] = os.path.isfile, which: Callable[[str], str | None] = shutil.which) -> str:
    """환경변수 CHROME이 있으면 그것, 없으면 OS마다 늘 깔리는 자리에서 크롬을 찾는다. 못 찾으면 멈춘다."""
    forced = env.get("CHROME")
    if forced:
        if isfile(forced):
            return forced
        raise SystemExit(f"환경변수 CHROME의 파일이 없습니다: {forced}")
    found = candidates(platform, env, which)
    for c in found:
        if isfile(c):
            return c
    raise SystemExit("크롬을 찾지 못했습니다. 찾아본 곳: " + (", ".join(found) or ", ".join(LINUX_NAMES))
                     + "\n크롬을 깔거나, 환경변수 CHROME에 크롬(또는 Edge) 실행 파일 경로를 넣으세요.")


def headless(html_text: str, base_dir: Path, *flags: str) -> str:
    """html_text를 임시 파일로 써 헤드리스 크롬으로 열고 표준 출력을 돌려준다.

    <base>를 넣어 원본 폴더 기준 상대 경로(그림 등)가 그대로 살게 한다. 임시 파일은 원본 폴더에 두지 않는다.
    """
    base = f'<base href="{Path(base_dir).resolve().as_uri()}/">'
    text, n = re.subn(r"<head[^>]*>", lambda m: m.group(0) + base, html_text, count=1, flags=re.I)
    if n == 0:
        text = base + html_text
    with tempfile.TemporaryDirectory() as d:
        page = Path(d, "page.html")
        page.write_text(text, encoding="utf-8")
        try:
            r = subprocess.run([find_chrome(), "--headless", "--disable-gpu", "--hide-scrollbars", *flags, page.as_uri()],
                               capture_output=True, timeout=TIMEOUT)
        except subprocess.TimeoutExpired:
            raise SystemExit(f"크롬 헤드리스가 {TIMEOUT}초 안에 끝나지 않음(첫 실행 창·프로필 잠금 등): {' '.join(flags)}") from None
    if r.returncode != 0:
        raise SystemExit(f"크롬 헤드리스 실행 실패(코드 {r.returncode}): {r.stderr.decode('utf-8', 'replace')[-500:]}")
    return r.stdout.decode("utf-8", "replace")


if __name__ == "__main__":
    print(find_chrome())
