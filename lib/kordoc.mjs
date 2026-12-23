import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Stop, isMain, runMain } from "./cli.mjs";

const SPEC = fileURLToPath(new URL("./kordoc/", import.meta.url));
const MANIFESTS = ["package.json", "package-lock.json"];
const VERSION = JSON.parse(fs.readFileSync(path.join(SPEC, "package.json"), "utf8")).dependencies.kordoc;
const CACHE = path.join(os.homedir(), ".cache", "hangul-docs");
const HOME = path.join(CACHE, `kordoc-${VERSION}`);
const CLI = path.join("node_modules", "kordoc", "dist", "cli.js");

const HOUR_MS = 60 * 60 * 1000;
const MOVE_TRIES = 20;
const MOVE_WAIT_MS = 500;

const isInstalled = () => fs.existsSync(path.join(HOME, CLI));
const remove = (dir) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function removeAbandonedInstalls() {
  for (const name of fs.readdirSync(CACHE).filter((n) => n.startsWith("install-"))) {
    const dir = path.join(CACHE, name);
    const stat = fs.statSync(dir, { throwIfNoEntry: false });
    if (stat && Date.now() - stat.mtimeMs > HOUR_MS) remove(dir);
  }
}

function moveIntoPlace(tmp) {
  for (let left = MOVE_TRIES; ; left--) {
    try {
      fs.renameSync(tmp, HOME);
      return;
    } catch (e) {
      const otherSessionFinished = isInstalled();
      if (otherSessionFinished) return;
      if (left === 0) throw new Stop(`kordoc을 ${HOME}에 옮기지 못했습니다(${e.code}). 잠시 뒤 다시 하세요.`);
      remove(HOME);
      // Windows에서는 백신·색인기가 막 받은 파일을 잡고 있으면 폴더 이름을 잠깐 바꿀 수 없다.
      sleep(MOVE_WAIT_MS);
    }
  }
}

function install() {
  if (Number(process.versions.node.split(".")[0]) < 20) {
    throw new Stop(`Node.js 20 이상이 있어야 합니다(지금 ${process.versions.node}).`);
  }
  console.error(`kordoc ${VERSION}을 처음 한 번 받습니다: ${HOME}`);
  fs.mkdirSync(CACHE, { recursive: true });
  removeAbandonedInstalls();
  const tmp = fs.mkdtempSync(path.join(CACHE, "install-"));
  try {
    for (const f of MANIFESTS) fs.copyFileSync(path.join(SPEC, f), path.join(tmp, f));
    // Windows의 npm은 npm.cmd라 셸을 거쳐야 돈다. 명령 글은 고정이고 경로는 cwd로만 준다.
    const r = spawnSync("npm ci --omit=dev --ignore-scripts --no-audit --no-fund", { cwd: tmp, shell: true, encoding: "utf8", windowsHide: true });
    if (r.status !== 0 || !fs.existsSync(path.join(tmp, CLI))) {
      throw new Stop(`kordoc을 받지 못했습니다(npm 코드 ${r.status}). 인터넷과 npm 설정을 확인하세요.\n${(r.stderr ?? "").slice(-800)}`);
    }
    moveIntoPlace(tmp);
  } finally {
    remove(tmp);
  }
}

export function kordoc(args, options = {}) {
  if (!isInstalled()) install();
  const r = spawnSync(process.execPath, [path.join(HOME, CLI), ...args], { encoding: "utf8", maxBuffer: 1 << 30, windowsHide: true, ...options });
  if (r.error) throw r.error;
  return r;
}

if (isMain(import.meta.url)) runMain(() => { process.exitCode = kordoc(process.argv.slice(2), { stdio: "inherit" }).status ?? 1; });
