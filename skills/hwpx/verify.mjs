import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Stop, runMain } from "../../lib/cli.mjs";
import { parseHtml, readHtml, unescapeHtml } from "../../lib/html.mjs";
import { kordoc } from "../../lib/kordoc.mjs";

const VOID = new Set("area base br col embed hr img input link meta source track wbr".split(" "));
const BLOCK = new Set("p div li ol ul table thead tbody tr td th h1 h2 h3 h4 h5 h6 br svg".split(" "));
const HIDDEN_CLASSES = ["no", "mk", "dm"];
const HIDDEN_TAGS = new Set(["style", "script", "head", "title"]);

function readChunks(htmlText, title) {
  const chunks = [];
  const stack = [];
  let svgText = "";
  let cur = "";
  const flush = () => {
    const t = cur.replace(/\s+/g, " ").trim();
    if (t) chunks.push(t);
    cur = "";
  };
  parseHtml(htmlText, {
    start(tag, attrs, selfClosing) {
      if (BLOCK.has(tag)) flush();
      if (selfClosing || VOID.has(tag)) return;
      const cls = (attrs.class ?? "").split(/\s+/);
      const up = stack.at(-1);
      const isTitle = title !== undefined && cls.includes("title");
      if (isTitle) chunks.push(title);
      stack.push({
        tag,
        hidden: Boolean(up?.hidden) || HIDDEN_TAGS.has(tag) || HIDDEN_CLASSES.some((c) => cls.includes(c)),
        inSvg: Boolean(up?.inSvg) || tag === "svg",
        inTitle: Boolean(up?.inTitle) || isTitle,
      });
    },
    end(tag) {
      if (VOID.has(tag)) return;
      if (BLOCK.has(tag)) flush();
      const i = stack.findLastIndex((s) => s.tag === tag);
      if (i >= 0) stack.length = i;
    },
    text(t) {
      const up = stack.at(-1);
      if (!up || up.hidden || up.inTitle) return;
      if (up.inSvg) svgText += t;
      else cur += t;
    },
  });
  flush();
  return { chunks, svgText };
}

const norm = (s) => s.replace(/[\s#*|_>`~\\-]/g, "");
const length = (s) => [...s].length;

function hwpxText(hwpx) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hangul-docs-"));
  try {
    const md = path.join(dir, "out.md");
    const r = kordoc([hwpx, "--silent", "--no-images", "-o", md]);
    if (r.status !== 0 || !fs.existsSync(md)) throw new Stop(`kordoc 읽기 실패(코드 ${r.status}): ${r.stderr.trim().slice(-500)}`);
    const text = fs.readFileSync(md, "utf8").replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/<\/?[A-Za-z][^>]*>/g, " ");
    return unescapeHtml(text, (whole) => whole);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

function missingChunks(chunks, hwpx) {
  const text = norm(hwpx);
  let at = 0;
  return chunks.filter((c) => {
    const key = norm(c);
    const i = text.indexOf(key, at);
    if (i >= 0) at = i + key.length;
    return i < 0;
  });
}

runMain(() => {
  const [src, hwpx, title] = process.argv.slice(2);
  if (!hwpx) throw new Stop("사용: node verify.mjs <원본.html> <결과.hwpx> [제목]");
  const r = kordoc(["validate", hwpx]);
  console.log((r.stdout + r.stderr).trim());
  if (r.status !== 0) throw new Stop("HWPX 구조 검증 실패");
  const { chunks, svgText } = readChunks(readHtml(src), title);
  const missing = missingChunks(chunks, hwpxText(hwpx));
  const total = chunks.reduce((n, c) => n + length(norm(c)), 0);
  const svgChars = length(norm(svgText));
  console.log(`HTML 글 조각 ${chunks.length}개(${total}자) 중 HWPX에 없는 것 ${missing.length}개`
    + (svgChars ? ` / 흐름도 그림 속 글 ${svgChars}자는 그림으로 들어가 견주지 않음` : ""));
  for (const c of missing) console.log("  빠짐:", [...c].slice(0, 80).join(""));
  if (missing.length) process.exitCode = 1;
});
