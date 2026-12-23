import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { MAC_CHROME, findChrome } from "../../lib/chrome.mjs";
import { Stop, runMain } from "../../lib/cli.mjs";

const REUSE_TAB = `on run argv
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
`;

runMain(() => {
  if (!process.argv[2]) throw new Stop("사용: node show.mjs <파일.html>");
  const file = fs.realpathSync(process.argv[2]);
  const browser = findChrome();
  if (browser !== MAC_CHROME) {
    spawn(browser, [pathToFileURL(file).href], { detached: true, stdio: "ignore" }).unref();
    console.log("새 탭");
    return;
  }
  const urls = ["NFC", "NFD"].map((form) => "file://" + file.normalize(form).split("/").map(encodeURIComponent).join("/"));
  const r = spawnSync("osascript", ["-", ...urls], { input: REUSE_TAB, encoding: "utf8" });
  if (r.stdout.trim() === "reload") {
    console.log("새로고침");
    return;
  }
  const opened = spawnSync("open", ["-a", "Google Chrome", file], { encoding: "utf8" });
  if (opened.status !== 0) throw new Stop(`크롬으로 열지 못함: ${opened.stderr}`);
  console.log("새 탭");
});
