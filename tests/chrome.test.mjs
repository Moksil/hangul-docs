import assert from "node:assert/strict";
import { test } from "node:test";
import { MAC_CHROME, MAC_EDGE, findChrome } from "../lib/chrome.mjs";

const WIN_ENV = {
  ProgramFiles: "C:\\Program Files",
  "ProgramFiles(x86)": "C:\\Program Files (x86)",
  LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local",
};
const WIN_X86 = "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe";
const WIN_LOCAL = "C:\\Users\\me\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe";
const WIN_EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const CUSTOM = "D:\\apps\\chrome.exe";
const LINUX_ENV = { PATH: "/usr/local/bin:/usr/bin" };

for (const [name, platform, env, files, expected] of [
  ["mac 크롬", "darwin", {}, [MAC_EDGE, MAC_CHROME], MAC_CHROME],
  ["mac에 크롬이 없으면 Edge", "darwin", {}, [MAC_EDGE], MAC_EDGE],
  ["Windows Program Files (x86)", "win32", WIN_ENV, [WIN_X86], WIN_X86],
  ["Windows 사용자 폴더 크롬이 Edge보다 먼저", "win32", WIN_ENV, [WIN_EDGE, WIN_LOCAL], WIN_LOCAL],
  ["Windows에 크롬이 없으면 Edge", "win32", WIN_ENV, [WIN_EDGE], WIN_EDGE],
  ["Linux는 PATH에서", "linux", LINUX_ENV, ["/usr/bin/chromium"], "/usr/bin/chromium"],
  ["환경변수 CHROME이 먼저", "win32", { ...WIN_ENV, CHROME: CUSTOM }, [CUSTOM, WIN_X86], CUSTOM],
]) {
  test(name, () => assert.equal(findChrome(platform, env, (p) => files.includes(p)), expected));
}

for (const [name, platform, env, files, hints] of [
  ["CHROME의 파일이 없으면 그 경로를 알린다", "darwin", { CHROME: "/nope/chrome" }, [MAC_CHROME], ["/nope/chrome"]],
  ["Windows에 없으면 찾아본 곳과 방법을 알린다", "win32", WIN_ENV, [], [WIN_LOCAL, WIN_EDGE, "CHROME"]],
  ["Linux에 없으면 찾아본 명령을 알린다", "linux", LINUX_ENV, [], ["google-chrome"]],
]) {
  test(name, () => assert.throws(() => findChrome(platform, env, (p) => files.includes(p)),
    (e) => hints.every((h) => e.message.includes(h))));
}
