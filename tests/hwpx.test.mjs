import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { findChrome } from "../lib/chrome.mjs";
import { crc32, zip } from "../lib/zip.mjs";

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const BUILD = at("../skills/hwpx/build_hwpx.mjs");
const VERIFY = at("../skills/hwpx/verify.mjs");
const TEMPLATE = fs.readFileSync(at("../skills/report/template.html"), "utf8");
const NO_BROWSER = (() => {
  try {
    findChrome();
    return false;
  } catch (e) {
    return e.message;
  }
})();

const EXTRA_CSS = `
.fig{margin:1.5mm 0 1mm 8mm}
.fig .im{width:135mm;height:39.8mm;overflow:hidden}
.fig img{display:block;width:135mm}
.att{display:grid;grid-template-columns:13mm 1fr;row-gap:2.5mm;margin:9mm 0 0 3mm;font-size:12pt;line-height:1.6}
.att ol{margin:0;padding:0;list-style:none}
.att li{padding-left:6mm;text-indent:-6mm}
.att .an{display:inline-block;width:6mm;text-indent:0}
.ref{display:flex;align-items:center;gap:3mm;margin:0 0 2.5mm;padding-bottom:1.8mm;border-bottom:2px solid #000}
.ref .rn{border:1.2px solid #000;padding:.6mm 2.6mm;font-weight:700;font-size:11pt}
.ref .rt{font-size:15pt}
.nw{white-space:nowrap}
`;

const PAGE1 = `<div class="page">
<div class="title">시험 문서 제목</div>
<p class="by">시험부 · 2026. 1. 1.</p>
<p class="lead"><span class="dm">◈</span>변환기 시험을 위한 합성 문서임</p>
<div class="sum">
<h2><span class="mk"></span>요약 절</h2>
<p class="o"><span class="mk"></span><span class="lb"><span>대</span><span>상</span></span> : 요약 안 항목</p>
<table class="t1"><colgroup><col style="width:25%"><col></colgroup>
<tr><th>구분</th><th>내용</th></tr>
<tr><td class="c"><span class="bd ok">가능</span> 2종</td><td>요약 표 칸<br>칸 둘째 줄</td></tr>
<tr><td class="c"><span class="bd ck">확인</span> 1종</td><td>요약 표 둘째 행</td></tr>
</table>
</div>
<p class="no">- 1 -</p></div>
`;

const PAGE2 = `<div class="page">
<h2><span class="mk"></span>본문 절</h2>
<h3>1. 소제목</h3>
<p class="o"><span class="mk"></span>동그라미 항목 <span class="em">강조 글</span> 끝</p>
<p class="o"><span class="mk"></span>지워질 문장은 이것임</p>
<p class="d"><span class="dm">–</span>줄표 항목 <span class="nw">붙여 쓸 말</span> 끝<br>줄 바꿈 뒤 글</p>
<p class="k"><span class="dm">※</span>주석 줄</p>
<p class="unit">(단위: 건)</p>
<table class="t1"><tr><th>항목</th><th>값</th></tr><tr><td class="c">첫 항목</td><td><b><u>굵은 밑줄</u></b> 값</td></tr></table>
<div class="map">
<div><div class="cap">왼쪽 표</div><table><tr><th>번호</th><th>내용</th></tr><tr><td class="c">101</td><td class="c">왼쪽 값</td></tr></table></div>
<div class="ar">번호로<br>연결<br>↔</div>
<div><div class="cap">오른쪽 표</div><table><tr><th>번호</th><th>이름</th></tr><tr><td class="c">101</td><td class="c">오른쪽 값</td></tr></table></div>
</div>
<svg class="seq" viewBox="0 0 300 100" xmlns="http://www.w3.org/2000/svg"><title>시험 흐름도</title>
<rect x="10" y="10" width="120" height="40" fill="#fff" stroke="#000"/><text x="20" y="35">상자 글</text></svg>
<div class="raw w2"><span class="at" data-k="내부규정">「시험 규정」 제1조(목적)</span><span class="ln"><span class="n">①</span>첫째 항 원문</span><span class="ln sub"><span class="n">1.</span>호 원문</span><span class="ln p">번호 없는 원문</span> 바로 쓴 원문</div>
<div class="fig"><div class="im"><img src="pic.png" alt="시험 그림"></div><p class="k">※ 출처: 시험 그림</p></div>
<p class="no">- 2 -</p></div>
`;

const PAGE3 = `<div class="page">
<div class="ref"><span class="rn">참고 1</span><span class="rt">참고 제목</span></div>
<table class="cmp"><colgroup><col style="width:12%"><col style="width:44%"><col></colgroup>
<tr><th>구분</th><th>옛 조문</th><th>현행 조문</th></tr>
<tr><td class="c">근거</td><td>옛 글 <u>바뀐 말</u></td><td>새 글 <u>바뀐 말</u></td></tr>
</table>
<table class="pol"><colgroup><col style="width:9%"><col><col style="width:8%"></colgroup>
<tr><th>연도</th><th>정책</th><th>기관</th></tr>
<tr><td class="c">25</td><td>정책 한 줄</td><td class="c">기관</td></tr>
<tr class="key"><td class="c"><b>26</b></td><td>핵심 정책<br>둘째 줄</td><td class="c">기관</td></tr>
</table>
<div class="att"><div class="al">붙임</div><ol><li><span class="an">1.</span>첫 붙임 1부.</li><li><span class="an">2.</span>둘째 붙임 1부.</li></ol><div class="al">참고</div><ol><li><span class="an">1.</span>참고 목록(3쪽)</li></ol></div>
<p class="no">- 3 -</p></div>
`;

const PAGE_NO = '<p class="no">';

function document(body) {
  return `${TEMPLATE.slice(0, TEMPLATE.indexOf("</style>"))}${EXTRA_CSS}</style></head><body>\n${body}\n</body></html>`;
}

function png(w, h) {
  const chunk = (kind, data) => {
    const body = Buffer.concat([Buffer.from(kind, "latin1"), data]);
    const len = Buffer.alloc(4);
    const crc = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2], 8);
  const row = (rgb) => Buffer.from([0, ...Array(w).fill(rgb).flat()]);
  const rows = Array.from({ length: h }, (_, y) => row(y < h / 2 ? [0x1f, 0x38, 0x64] : [255, 255, 255]));
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

function unzip(file) {
  const b = fs.readFileSync(file);
  const end = b.lastIndexOf("PK\x05\x06", undefined, "latin1");
  const entries = [];
  for (let n = b.readUInt16LE(end + 10), p = b.readUInt32LE(end + 16); n > 0; n--) {
    const nameLen = b.readUInt16LE(p + 28);
    const name = b.toString("utf8", p + 46, p + 46 + nameLen);
    const local = b.readUInt32LE(p + 42);
    const from = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const raw = b.subarray(from, from + b.readUInt32LE(p + 20));
    const store = b.readUInt16LE(p + 10) === 0;
    entries.push({ name, store, data: store ? raw : zlib.inflateRawSync(raw) });
    p += 46 + nameLen + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return entries;
}

const read = (file, name) => unzip(file).find((e) => e.name === name).data;
const run = (...args) => spawnSync(process.execPath, args, { encoding: "utf8" });

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hangul-docs-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const src = path.join(dir, "doc.html");
  const out = path.join(dir, "doc.hwpx");
  const build = (body) => {
    fs.writeFileSync(src, document(body));
    return run(BUILD, src, out);
  };
  return { dir, src, out, build };
}

test("모든 요소가 든 문서는 빠진 글 없이 옮겨지고 그림은 틀대로 잘린다", { skip: NO_BROWSER }, (t) => {
  const { dir, src, out, build } = workspace(t);
  fs.writeFileSync(path.join(dir, "pic.png"), png(300, 200));
  const r = build(PAGE1 + PAGE2 + PAGE3);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /images 2/);
  const fig = read(out, "BinData/image2.png");
  const ratio = fig.readUInt32BE(16) / fig.readUInt32BE(20);
  assert.ok(Math.abs(ratio - 135 / 39.8) < 0.1, `그림이 .im 틀(135mm×39.8mm)대로 잘려야 함: ${ratio}`);
  const v = run(VERIFY, src, out);
  assert.equal(v.status, 0, v.stdout + v.stderr);
  assert.match(v.stdout, /없는 것 0개/);
});

test("verify는 HWPX에서 빠진 글을 알린다", (t) => {
  const { dir, src, out, build } = workspace(t);
  const gone = "지워질 문장은 이것임";
  const r = build(PAGE1.replace(PAGE_NO, `<p class="o"><span class="mk"></span>${gone}</p>${PAGE_NO}`));
  assert.equal(r.status, 0, r.stderr);
  const cut = path.join(dir, "cut.hwpx");
  fs.writeFileSync(cut, zip(unzip(out).map((e) => {
    if (e.name !== "Contents/section0.xml") return e;
    const xml = e.data.toString("utf8");
    assert.ok(xml.includes(gone));
    return { ...e, data: Buffer.from(xml.replace(gone, "")) };
  })));
  const v = run(VERIFY, src, cut);
  assert.equal(v.status, 1, v.stdout + v.stderr);
  assert.ok(v.stdout.includes(`빠짐: ${gone}`));
});

test("소스의 줄바꿈은 빈칸 하나가 된다", (t) => {
  const { out, build } = workspace(t);
  const r = build(PAGE1.replace(PAGE_NO, `<p class="o"><span class="mk"></span>\n  첫째 낱말\n  둘째 낱말\n</p>${PAGE_NO}`));
  assert.equal(r.status, 0, r.stderr);
  assert.ok(read(out, "Contents/section0.xml").toString("utf8").includes("<hp:t>첫째 낱말 둘째 낱말</hp:t>"));
});

test("원본 HTML을 덮어쓰지 않는다", (t) => {
  const { src } = workspace(t);
  fs.writeFileSync(src, document(PAGE1));
  assert.notEqual(run(BUILD, src, src).status, 0);
  assert.equal(fs.readFileSync(src, "utf8"), document(PAGE1));
});

for (const [name, from, to, message] of [
  ["모르는 블록", PAGE_NO, `<div class="zzz">모르는 상자</div>${PAGE_NO}`, "처리 못 한 블록"],
  ["모르는 글 속 요소", "요약 안 항목", "요약 안 <i>기울임</i> 항목", "처리 못 한 글 속 요소"],
  ["칸 합치기", "<th>구분</th><th>내용</th>", '<th colspan="2">합친 머리</th>', "칸 합치기"],
  ["칸이 모자란 줄", "<th>구분</th><th>내용</th>", "<th>구분</th>", "칸 수가 맞지 않음"],
  ["칸이 없는 줄", "<tr><th>구분</th>", "<tr></tr><tr><th>구분</th>", "칸 수가 맞지 않음"],
  ["모자란 col", '<col style="width:25%"><col>', "<col>", "칸 수가 맞지 않음"],
  ["폭이 0이 되는 col", '<col style="width:25%"><col>', '<col style="width:0%"><col style="width:100%">', "열 폭을 정할 수 없음"],
  ["모르는 문자 이름", "요약 안 항목", "요약 &foo; 항목", "처리 못 한 문자 이름"],
]) {
  test(`${name}에서는 까닭을 보이고 멈춘다`, (t) => {
    const { out, build } = workspace(t);
    const r = build(PAGE1.replace(from, to));
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes(message), r.stderr);
    assert.ok(!fs.existsSync(out));
  });
}

test("UTF-8이 아닌 HTML은 깨진 채 옮기지 않고 멈춘다", (t) => {
  const { src, out } = workspace(t);
  const cp949Ga = Buffer.from([0xb0, 0xa1]);
  const [before, after] = document(PAGE1).split("요약 안 항목");
  fs.writeFileSync(src, Buffer.concat([Buffer.from(before), cp949Ga, Buffer.from(after)]));
  const r = run(BUILD, src, out);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /UTF-8이 아닌/);
  assert.ok(!fs.existsSync(out));
});

test("문자 참조는 브라우저처럼 푼다", (t) => {
  const { src, out, build } = workspace(t);
  const r = build(PAGE1.replace("요약 안 항목", "가&#150;나 &amp끝 &#xAC00; &amp;foo;"));
  assert.equal(r.status, 0, r.stderr);
  assert.ok(read(out, "Contents/section0.xml").toString("utf8").includes("가–나 &amp;끝 가 &amp;foo;"));
  const v = run(VERIFY, src, out);
  assert.equal(v.status, 0, v.stdout + v.stderr);
});
