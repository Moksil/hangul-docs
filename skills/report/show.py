"""사용: python3 -I show.py <파일.html>

mac: 크롬에 이미 열린 탭이 있으면 새로고침만 하고(같은 파일 탭이 여럿이면 하나만 남김), 없으면 새 탭으로 연다.
그 밖의 OS: 크롬으로 연다(이미 열린 탭을 찾지 못한다).
"""
import os
import subprocess
import sys
import unicodedata
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "lib"))
from chrome import find_chrome  # noqa: E402

REUSE_TAB = '''on run argv
  set u1 to item 1 of argv
  set u2 to item 2 of argv
  set found to false
  tell application "Google Chrome"
    repeat with w in windows
      set n to count of tabs of w
      repeat with i from n to 1 by -1
        set t to tab i of w
        set x to URL of t
        if x is u1 or x is u2 or x starts with (u1 & "#") or x starts with (u2 & "#") or x starts with (u1 & "?") or x starts with (u2 & "?") then
          if found then
            close t
          else
            set found to true
            set keepW to w
            set keepT to t
          end if
        end if
      end repeat
    end repeat
    if found then
      tell keepT to reload
      set k to 0
      repeat with t in tabs of keepW
        set k to k + 1
        if id of t is id of keepT then set active tab index of keepW to k
      end repeat
      set index of keepW to 1
      activate
      return "reload"
    end if
  end tell
  return "none"
end run
'''


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    f = os.path.realpath(sys.argv[1])
    if sys.platform != "darwin":
        subprocess.Popen([find_chrome(), Path(f).as_uri()])
        print("새 탭")
        return
    urls = ["file://" + urllib.parse.quote(unicodedata.normalize(form, f)) for form in ("NFC", "NFD")]
    r = subprocess.run(["osascript", "-", *urls], input=REUSE_TAB, capture_output=True, text=True)
    if r.stdout.strip() == "reload":
        print("새로고침")
        return
    subprocess.run(["open", "-a", "Google Chrome", f], check=True)
    print("새 탭")


main()
