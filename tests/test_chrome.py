"""크롬 찾기 시험. 돌리기: python3 -I tests/test_chrome.py"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
from chrome import MAC, find_chrome  # noqa: E402

WIN_ENV = {
    "ProgramFiles": r"C:\Program Files",
    "ProgramFiles(x86)": r"C:\Program Files (x86)",
    "LOCALAPPDATA": r"C:\Users\me\AppData\Local",
}
WIN_X86 = r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
WIN_LOCAL = r"C:\Users\me\AppData\Local\Google\Chrome\Application\chrome.exe"


def only(*paths: str):
    return lambda p: p in paths


def no_which(_: str) -> None:
    return None


class FindChrome(unittest.TestCase):
    def test_mac(self) -> None:
        self.assertEqual(find_chrome("darwin", {}, only(MAC), no_which), MAC)

    def test_windows_program_files_x86(self) -> None:
        self.assertEqual(find_chrome("win32", WIN_ENV, only(WIN_X86), no_which), WIN_X86)

    def test_windows_local_app_data(self) -> None:
        self.assertEqual(find_chrome("win32", WIN_ENV, only(WIN_LOCAL), no_which), WIN_LOCAL)

    def test_linux_which(self) -> None:
        which = {"chromium": "/usr/bin/chromium"}.get
        self.assertEqual(find_chrome("linux", {}, only("/usr/bin/chromium"), which), "/usr/bin/chromium")

    def test_env_chrome_wins(self) -> None:
        env = {**WIN_ENV, "CHROME": r"D:\edge\msedge.exe"}
        self.assertEqual(find_chrome("win32", env, only(r"D:\edge\msedge.exe", WIN_X86), no_which), r"D:\edge\msedge.exe")

    def test_env_chrome_missing_file_fails(self) -> None:
        with self.assertRaises(SystemExit) as e:
            find_chrome("darwin", {"CHROME": "/nope/chrome"}, only(MAC), no_which)
        self.assertIn("/nope/chrome", str(e.exception))

    def test_nothing_found_fails_with_places_and_hint(self) -> None:
        with self.assertRaises(SystemExit) as e:
            find_chrome("win32", WIN_ENV, only(), no_which)
        self.assertIn(WIN_LOCAL, str(e.exception))
        self.assertIn("CHROME", str(e.exception))

    def test_linux_nothing_found_names_commands(self) -> None:
        with self.assertRaises(SystemExit) as e:
            find_chrome("linux", {}, only(), no_which)
        self.assertIn("google-chrome", str(e.exception))


if __name__ == "__main__":
    unittest.main()
