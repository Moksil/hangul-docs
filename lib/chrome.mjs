import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Stop, isMain, runMain } from "./cli.mjs";

export const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
export const MAC_EDGE = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";
const WIN_ROOTS = ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"];
const WIN_APPS = [["Google", "Chrome", "Application", "chrome.exe"], ["Microsoft", "Edge", "Application", "msedge.exe"]];
const LINUX_NAMES = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"];
const TIMEOUT_SEC = 120;

function isFile(p) {
  return fs.statSync(p, { throwIfNoEntry: false })?.isFile() ?? false;
}

function candidates(platform, env) {
  if (platform === "darwin") return [MAC_CHROME, MAC_EDGE];
  if (platform === "win32") {
    return WIN_APPS.flatMap((app) => WIN_ROOTS.filter((k) => env[k]).map((k) => path.win32.join(env[k], ...app)));
  }
  const dirs = (env.PATH ?? "").split(":").filter(Boolean);
  return LINUX_NAMES.flatMap((name) => dirs.map((d) => path.posix.join(d, name)));
}

export function findChrome(platform = process.platform, env = process.env, exists = isFile) {
  if (env.CHROME) {
    if (exists(env.CHROME)) return env.CHROME;
    throw new Stop(`환경변수 CHROME의 파일이 없습니다: ${env.CHROME}`);
  }
  const places = candidates(platform, env);
  const found = places.find((p) => exists(p));
  if (found) return found;
  const looked = platform === "darwin" || platform === "win32" ? places : LINUX_NAMES;
  throw new Stop(`크롬도 Edge도 찾지 못했습니다. 찾아본 곳: ${looked.join(", ")}\n`
    + "크롬을 깔거나, 환경변수 CHROME에 크롬(또는 Edge) 실행 파일 경로를 넣으세요.");
}

export function headless(htmlText, baseDir, ...flags) {
  const base = `<base href="${pathToFileURL(path.resolve(baseDir)).href}/">`;
  const text = /<head[^>]*>/i.test(htmlText) ? htmlText.replace(/<head[^>]*>/i, (m) => m + base) : base + htmlText;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hangul-docs-"));
  try {
    const page = path.join(dir, "page.html");
    fs.writeFileSync(page, text);
    const r = spawnSync(findChrome(), ["--headless", "--disable-gpu", "--hide-scrollbars", ...flags, pathToFileURL(page).href],
      { timeout: TIMEOUT_SEC * 1000, maxBuffer: 1 << 30, windowsHide: true });
    if (r.error?.code === "ETIMEDOUT") {
      throw new Stop(`크롬 헤드리스가 ${TIMEOUT_SEC}초 안에 끝나지 않음(첫 실행 창·프로필 잠금 등): ${flags.join(" ")}`);
    }
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Stop(`크롬 헤드리스 실행 실패(코드 ${r.status}): ${r.stderr.toString("utf8").slice(-500)}`);
    return r.stdout.toString("utf8");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (isMain(import.meta.url)) runMain(() => console.log(findChrome()));
