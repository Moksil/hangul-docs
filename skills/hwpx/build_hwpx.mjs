import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { headless } from "../../lib/chrome.mjs";
import { Stop, runMain } from "../../lib/cli.mjs";
import { parseHtml, readHtml, unescapeHtml } from "../../lib/html.mjs";
import { zip } from "../../lib/zip.mjs";

const [SRC, OUT, TITLE_OVERRIDE] = process.argv.slice(2);

const MM = 7200 / 25.4;
function roundHalfEven(v) {
  const r = Math.round(v);
  return Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}
const mm = (v) => roundHalfEven(v * MM);
const pt = (v) => roundHalfEven(v * 100);
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

const PAGE_W = 59528;
const PAGE_H = 84188;
const MARGIN_X = mm(21);
const BW = PAGE_W - 2 * MARGIN_X;

const F_MYUNG = 0;
const F_GOTHIC = 1;
const F_HEAD = 2;
const FONTS = [
  ["휴먼명조", 'familyType="FCAT_MYUNGJO" weight="5" proportion="4" contrast="0" strokeVariation="1" armStyle="1" letterform="1" midline="1" xHeight="1"'],
  ["맑은 고딕", 'familyType="FCAT_GOTHIC" weight="5" proportion="3" contrast="2" strokeVariation="0" armStyle="0" letterform="2" midline="0" xHeight="4"'],
  ["HY헤드라인M", 'familyType="FCAT_GOTHIC" weight="6" proportion="0" contrast="0" strokeVariation="1" armStyle="1" letterform="1" midline="1" xHeight="1"'],
];

class Node {
  constructor(tag, attrs, parent = null) {
    this.tag = tag;
    this.attrs = attrs;
    this.parent = parent;
    this.children = [];
  }
  get cls() { return (this.attrs.class ?? "").split(/\s+/).filter(Boolean); }
  has(c) { return this.cls.includes(c); }
  elems() { return this.children.filter((c) => c instanceof Node); }
  text() { return this.children.map((c) => (typeof c === "string" ? c : c.tag === "br" ? "" : c.text())).join(""); }
  child(c) { return this.elems().find((e) => e.has(c)); }
  toString() { return `<${this.tag} class="${this.cls.join(" ")}">`; }
}

const VOID = new Set(["col", "br", "meta", "path", "rect", "line", "img", "hr", "input", "link"]);

function parseDom(htmlText) {
  const root = new Node("root", {});
  let cur = root;
  parseHtml(htmlText, {
    start(tag, attrs, selfClosing) {
      const n = new Node(tag, attrs, cur);
      cur.children.push(n);
      if (!selfClosing && !VOID.has(tag)) cur = n;
    },
    end(tag) {
      if (VOID.has(tag)) return;
      let n = cur;
      while (n !== root && n.tag !== tag) n = n.parent;
      if (n !== root) cur = n.parent;
    },
    text(t) { cur.children.push(t); },
  });
  return root;
}

function findAll(n, pred) {
  return n.elems().flatMap((c) => [...(pred(c) ? [c] : []), ...findAll(c, pred)]);
}

function known(n, ...classes) {
  const unknown = n.cls.filter((c) => !classes.includes(c));
  if (unknown.length) throw new Stop(`처리 못 한 class: ${n} 의 ${unknown.join(", ")}`);
}

function styleOf(n, name) {
  let value;
  for (const part of (n.attrs.style ?? "").split(";")) {
    const at = part.indexOf(":");
    if (at >= 0 && part.slice(0, at).trim() === name) value = part.slice(at + 1).trim();
  }
  return value;
}

function cssMm(v) {
  if (/^-?[\d.]+mm$/.test(v)) return parseFloat(v);
  if (v === "0" || v === "0px") return 0;
  throw new Stop(`처리 못 한 길이(mm로 쓰세요): ${v}`);
}

class Reg {
  constructor() { this.items = []; this.ids = new Map(); }
  get(item) {
    const key = JSON.stringify(item);
    if (!this.ids.has(key)) {
      this.ids.set(key, this.items.length);
      this.items.push(item);
    }
    return this.ids.get(key);
  }
}

const CHAR = new Reg();
const PARA = new Reg();
const BF = new Reg();
BF.get(null); // 0번은 쓰지 않는다(한글은 1번부터 센다)
const NOB = ["NONE", "0.1 mm", "#000000"];
const border = (left, right, top, bottom, fill = null) => BF.get({ left, right, top, bottom, fill });
const BF_NONE = border(NOB, NOB, NOB, NOB);

const cpr = (font = F_MYUNG, size = 12, { bold = false, ul = false, color = "#000000", sp = -2 } = {}) =>
  CHAR.get({ font, height: pt(size), bold, ul, color, sp });

const ppr = ({ align = "JUSTIFY", left = 0, intent = 0, prev = 0, nxt = 0, ls = 170, tab = 1, keep = 0 } = {}) =>
  PARA.get({ align, left, intent, prev, nxt, ls, tab, keep });

function charprXml({ font, height, bold, ul, color, sp }, i) {
  const all = (v) => ["hangul", "latin", "hanja", "japanese", "other", "symbol", "user"].map((l) => `${l}="${v}"`).join(" ");
  return `<hh:charPr id="${i}" height="${height}" textColor="${color}" shadeColor="none" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="${BF_NONE}">`
    + `<hh:fontRef ${all(font)}/><hh:ratio ${all(100)}/><hh:spacing ${all(sp)}/><hh:relSz ${all(100)}/><hh:offset ${all(0)}/>`
    + (bold ? "<hh:bold/>" : "")
    + `<hh:underline type="${ul ? "BOTTOM" : "NONE"}" shape="SOLID" color="#000000"/>`
    + '<hh:strikeout shape="NONE" color="#000000"/><hh:outline type="NONE"/><hh:shadow type="NONE" color="#C0C0C0" offsetX="10" offsetY="10"/></hh:charPr>';
}

function paraprXml({ align, left, intent, prev, nxt, ls, tab, keep }, i) {
  const m = `<hh:margin><hc:intent value="${intent}" unit="HWPUNIT"/><hc:left value="${left}" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/>`
    + `<hc:prev value="${prev}" unit="HWPUNIT"/><hc:next value="${nxt}" unit="HWPUNIT"/></hh:margin><hh:lineSpacing type="PERCENT" value="${ls}" unit="HWPUNIT"/>`;
  return `<hh:paraPr id="${i}" tabPrIDRef="${tab}" condense="0" fontLineHeight="0" snapToGrid="0" suppressLineNumbers="0" checked="0">`
    + `<hh:align horizontal="${align}" vertical="BASELINE"/><hh:heading type="NONE" idRef="0" level="0"/>`
    + `<hh:breakSetting breakLatinWord="KEEP_WORD" breakNonLatinWord="KEEP_WORD" widowOrphan="0" keepWithNext="${keep}" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/>`
    + '<hh:autoSpacing eAsianEng="0" eAsianNum="0"/>'
    + `<hp:switch><hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar">${m}</hp:case><hp:default>${m}</hp:default></hp:switch>`
    + `<hh:border borderFillIDRef="${BF_NONE}" offsetLeft="0" offsetRight="0" offsetTop="0" offsetBottom="0" connect="0" ignoreMargin="0"/></hh:paraPr>`;
}

function borderXml({ left, right, top, bottom, fill }, i) {
  const line = (n, [type, width, color]) => `<hh:${n} type="${type}" width="${width}" color="${color}"/>`;
  return `<hh:borderFill id="${i}" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0">`
    + '<hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>'
    + line("leftBorder", left) + line("rightBorder", right) + line("topBorder", top) + line("bottomBorder", bottom)
    + '<hh:diagonal type="SOLID" width="0.1 mm" color="#000000"/>'
    + (fill ? `<hc:fillBrush><hc:winBrush faceColor="${fill}" hatchColor="#000000" alpha="0"/></hc:fillBrush>` : "")
    + "</hh:borderFill>";
}

const esc = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function run(text, cid, nw = false) {
  const body = nw ? text.split(" ").map(esc).join("<hp:nbSpace/>") : esc(text);
  return `<hp:run charPrIDRef="${cid}"><hp:t>${body}</hp:t></hp:run>`;
}

const tabRun = (marker, cid, width) =>
  `<hp:run charPrIDRef="${cid}"><hp:t>${esc(marker)}<hp:tab width="${Math.max(width, 0)}" leader="0" type="1"/></hp:t></hp:run>`;

function emW(ch) {
  if (ch === " ") return 0.33;
  if (ch.codePointAt(0) < 0x2000) return /[\p{L}\p{N}]/u.test(ch) ? 0.55 : 0.35;
  return 1;
}
const textW = (s, size) => sum([...s].map(emW)) * pt(size);

let paraId = 1;
function para(ppid, runs, pageBreak = false) {
  paraId += 1;
  const body = runs.join("") || '<hp:run charPrIDRef="0"/>';
  return `<hp:p id="${paraId}" paraPrIDRef="${ppid}" styleIDRef="0" pageBreak="${pageBreak ? 1 : 0}" columnBreak="0" merged="0">${body}</hp:p>`;
}

const objectRun = (cid, xml) => `<hp:run charPrIDRef="${cid}">${xml}<hp:t></hp:t></hp:run>`;

const INLINE_TAGS = ["span", "b", "u", "br"];
const INLINE_CLASSES = ["mk", "dm", "n", "an", "em", "bd", "ok", "ck", "lb", "nw"];
const SKIPPED_CLASSES = ["mk", "dm", "n", "an"];

function inlineRuns(node, style) {
  const lines = [[]];
  collectRuns(node, style, lines);
  return lines.map(trimEnds);
}

function collectRuns(node, style, lines) {
  for (const c of node.children) {
    if (typeof c === "string") {
      lines.at(-1).push({ kind: "text", text: c.replace(/\s+/g, " "), style });
      continue;
    }
    if (!INLINE_TAGS.includes(c.tag) || c.cls.some((k) => !INLINE_CLASSES.includes(k))) {
      throw new Stop(`처리 못 한 글 속 요소: ${c} (부모 ${node})`);
    }
    if (c.tag === "br") { lines.push([]); continue; }
    if (SKIPPED_CLASSES.some((k) => c.has(k))) continue;
    if (c.has("lb")) { lines.at(-1).push({ kind: "label", text: c.text(), style }); continue; }
    const inner = { ...style };
    if (c.tag === "b" || c.has("em") || c.has("bd")) inner.bold = true;
    if (c.tag === "u" || c.has("em")) inner.ul = true;
    if (c.has("nw")) inner.nw = true;
    if (c.has("bd") && c.has("ok")) inner.color = "#1F3864";
    if (c.has("bd") && c.has("ck")) inner.color = "#A04A00";
    collectRuns(c, inner, lines);
  }
}

function trimEnds(items) {
  const blank = (it) => it.kind === "text" && !it.text.trim();
  const from = items.findIndex((it) => !blank(it));
  if (from < 0) return [];
  const kept = items.slice(from, items.findLastIndex((it) => !blank(it)) + 1);
  return kept.map((it, i) => {
    if (it.kind !== "text") return it;
    let { text } = it;
    if (i === 0) text = text.trimStart();
    if (i === kept.length - 1) text = text.trimEnd();
    return { ...it, text };
  });
}

const flat = (lines) => lines.flatMap((items, i) => (i ? [{ kind: "br", text: "", style: {} }, ...items] : items));

function renderRuns(items) {
  return items.flatMap(({ kind, text, style }) => {
    if (kind === "br") return ['<hp:run charPrIDRef="0"><hp:t><hp:lineBreak/></hp:t></hp:run>'];
    const { font, size, bold = false, ul = false, color = "#000000", nw = false } = style;
    const look = { bold, ul, color };
    if (kind === "text") return [run(text, cpr(font, size, look), nw)];
    // 라벨 글자 사이를 자간으로 벌려 4글자 폭에 맞춤(한글 자간 한도 50%)
    const chars = [...text];
    const last = chars.findLastIndex((ch) => ch.codePointAt(0) >= 0xac00);
    if (last < 0) throw new Stop(`라벨(.lb)에 한글이 없음: ${text}`);
    const hangul = chars.filter((ch) => ch.codePointAt(0) >= 0xac00).length;
    const endsWithHangul = last === chars.length - 1;
    const gaps = endsWithHangul ? hangul - 1 : hangul;
    const need = 4 - sum(chars.map(emW));
    const sp = gaps ? Math.min(50, roundHalfEven((need / gaps) * 100)) : 0;
    const cut = endsWithHangul ? last : last + 1;
    return [
      run(chars.slice(0, cut).join(""), cpr(font, size, { ...look, sp })),
      run(chars.slice(cut).join(""), cpr(font, size, look)),
    ];
  });
}

const TH_LINE = ["SOLID", "0.12 mm", "#000000"];
const THICK = ["SOLID", "0.4 mm", "#000000"];
let tableId = 1000;

/** 한글의 칸 높이는 최소값이라 한 줄 높이만 주고 내용대로 늘게 둔다. */
const minHeight = ({ size, ls, margin: [, , top, bottom] }) => Math.trunc((pt(size) * ls) / 100) + top + bottom;

function checkGrid(rows, widths) {
  const bad = rows.find((row) => !row.length || row.length !== widths.length);
  if (bad) throw new Stop(`표의 칸 수가 맞지 않음: 열 ${widths.length}개인 표에 칸이 ${bad.length}개인 줄이 있음(모든 줄과 <col>의 수를 맞추세요)`);
  if (!widths.every((w) => Number.isFinite(w) && w > 0)) throw new Stop("표의 열 폭을 정할 수 없음(<col>의 % 합이 100을 넘거나 .map의 칸이 3개가 아님)");
}

function tableXml(rows, widths, repeatHeader = false) {
  checkGrid(rows, widths);
  tableId += 1;
  let total = 0;
  const trs = rows.map((row, r) => {
    const height = Math.max(...row.map((cell) => cell.h || minHeight(cell)));
    total += height;
    return "<hp:tr>" + row.map(({ paras, bf, valign = "CENTER", header, margin: [l, rr, t, b] }, c) =>
      `<hp:tc name="" header="${header ? 1 : 0}" hasMargin="1" protect="0" editable="0" dirty="0" borderFillIDRef="${bf}">`
      + `<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="${valign}" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">`
      + paras.join("") + "</hp:subList>"
      + `<hp:cellAddr colAddr="${c}" rowAddr="${r}"/><hp:cellSpan colSpan="1" rowSpan="1"/>`
      + `<hp:cellSz width="${widths[c]}" height="${height}"/><hp:cellMargin left="${l}" right="${rr}" top="${t}" bottom="${b}"/></hp:tc>`).join("") + "</hp:tr>";
  });
  const xml = `<hp:tbl id="${tableId}" zOrder="0" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="${repeatHeader ? 1 : 0}" rowCnt="${rows.length}" colCnt="${widths.length}" cellSpacing="0" borderFillIDRef="${BF_NONE}" noAdjust="0">`
    + `<hp:sz width="${sum(widths)}" widthRelTo="ABSOLUTE" height="${total}" heightRelTo="ABSOLUTE" protect="0"/>`
    + '<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>'
    + '<hp:outMargin left="0" right="0" top="0" bottom="0"/><hp:inMargin left="0" right="0" top="0" bottom="0"/>'
    + trs.join("") + "</hp:tbl>";
  return { xml, height: total };
}

function host(tbl, { left = 0, prev = 0, pageBreak = false, prefix = "" } = {}) {
  const pp = ppr({ align: "LEFT", left, prev, ls: 100, tab: 0 });
  return para(pp, [objectRun(cpr(F_GOTHIC, 10), prefix + tbl)], pageBreak);
}

function colWidths(table, total) {
  const cols = findAll(table, (n) => n.tag === "col");
  if (!cols.length) {
    const n = findAll(table, (x) => x.tag === "tr")[0].elems().length;
    return Array(n).fill(Math.floor(total / n));
  }
  const fixed = cols.map((c) => {
    const m = /width:\s*([\d.]+)%/.exec(c.attrs.style ?? "");
    return m ? parseFloat(m[1]) / 100 : null;
  });
  const rest = 1 - sum(fixed.map((f) => f ?? 0));
  const free = fixed.filter((f) => f === null).length;
  const widths = fixed.map((f) => Math.trunc(total * (f || rest / free)));
  widths[widths.length - 1] += total - sum(widths);
  return widths;
}

function dataTable(table, total, ctx) {
  known(table, "t1", "cmp", "pol");
  const widths = colWidths(table, total);
  const trs = findAll(table, (n) => n.tag === "tr");
  const rows = trs.map((tr, r) => {
    known(tr, "key");
    const cells = tr.elems();
    return cells.map((td, c) => {
      known(td, "c");
      if (!["td", "th"].includes(td.tag) || td.attrs.rowspan || td.attrs.colspan) {
        throw new Stop(`처리 못 한 표 칸: <${td.tag} rowspan=${td.attrs.rowspan} colspan=${td.attrs.colspan}> (칸 합치기는 아직 옮기지 못함)`);
      }
      const header = td.tag === "th";
      let [size, ls, font, bold, valign] = [10.3, 135, F_GOTHIC, header, "CENTER"];
      let [mx, my] = [mm(1.8), mm(1.2)];
      let fill = header ? "#DDE4EE" : null;
      if (ctx.sum && table.has("t1")) { size = 10; mx = mm(1.5); }
      if (ctx.map) size = 9.5;
      if (table.has("t1") && !header && c === 0) bold = true;
      if (table.has("cmp")) {
        if (header) size = 9.5;
        else if (td.has("c")) { size = 9.5; bold = true; }
        else { size = 9.6; ls = 150; font = F_MYUNG; valign = "TOP"; my = mm(1.4); mx = mm(2); }
      }
      if (table.has("pol")) {
        if (header) fill = "#EEEEEE";
        else { size = 9.8; ls = 150; }
        if (tr.has("key")) { fill = "#E4E4E4"; size = 10.4; }
      }
      if (ctx.map && !header && c === 0) { fill = "#F2F2F2"; bold = true; }
      const bf = border(c === 0 ? NOB : TH_LINE, c === cells.length - 1 ? NOB : TH_LINE,
        r === 0 ? THICK : TH_LINE, r === trs.length - 1 ? THICK : TH_LINE, fill);
      const lines = inlineRuns(td, { font, size, bold });
      const pp = ppr({ align: header || td.has("c") ? "CENTER" : "JUSTIFY", ls, tab: 0 });
      return { paras: lines.map((items) => para(pp, renderRuns(items))), bf, valign, size, ls, margin: [mx, mx, my, my], header };
    });
  });
  checkGrid(rows, widths);
  return tableXml(rows, widths, rows[0][0].header);
}

let lastBottom = 0;
function collapse(top, bottom) {
  const prev = Math.max(top, lastBottom);
  lastBottom = bottom;
  return prev;
}
function marginTop(n, fallback) {
  const v = styleOf(n, "margin-top");
  return v === undefined ? fallback : mm(cssMm(v));
}

function h2(n, ctx, pb) {
  const size = ctx.sum ? 14 : 15;
  const top = mm(ctx.sum && !ctx.first ? 4.5 : 5);
  const hang = mm(4.8 + 3);
  const pp = ppr({ align: "LEFT", intent: -hang, prev: collapse(marginTop(n, top), mm(ctx.sum ? 1.2 : 1.5)), ls: 150, keep: 1 });
  const cid = cpr(F_HEAD, size, { sp: -3 });
  return [para(pp, [tabRun("□", cid, hang - pt(size)), run(n.text().trim(), cid)], pb)];
}

function h3(n, ctx, pb) {
  const pp = ppr({ align: "LEFT", left: mm(3), prev: collapse(marginTop(n, mm(2.5)), mm(0.5)), ls: 160, keep: 1 });
  return [para(pp, [run(n.text().trim(), cpr(F_GOTHIC, 12.5, { bold: true }))], pb)];
}

function marked(n, marker, { size, font, left, hang, margin }, pb) {
  const pp = ppr({ left: left - hang, intent: -hang, prev: collapse(marginTop(n, margin), margin) });
  const items = flat(inlineRuns(n, { font, size }));
  return [para(pp, [tabRun(marker, cpr(font, size), hang - textW(marker, size)), ...renderRuns(items)], pb)];
}

const pO = (n, ctx, pb) =>
  marked(n, "○", { size: ctx.sum ? 11.5 : 12, font: F_MYUNG, left: mm(8.9), hang: mm(5.9), margin: mm(ctx.sum ? 1 : 1.3) }, pb);
const pD = (n, ctx, pb) => marked(n, "–", { size: 11.5, font: F_MYUNG, left: mm(13.5), hang: mm(4.5), margin: mm(0.6) }, pb);

function pK(n, ctx, pb) {
  const figIndent = ctx.figIndent ?? 0;
  if (n.child("dm")) return marked(n, "※", { size: 10, font: F_GOTHIC, left: mm(13) + figIndent, hang: mm(4), margin: mm(0.8) }, pb);
  const left = mm(cssMm(styleOf(n, "padding-left") ?? "13mm")) + figIndent;
  const pp = ppr({ left: left - mm(4), intent: -mm(4), prev: collapse(marginTop(n, mm(0.8)), mm(0.8)) });
  return [para(pp, renderRuns(flat(inlineRuns(n, { font: F_GOTHIC, size: 10 }))), pb)];
}

function rawBox(n, ctx, pb) {
  const left = mm(13.5);
  const [size, ls] = [9.6, 150];
  const style = { font: F_MYUNG, size };
  known(n, "raw", "w2");
  const at = n.child("at");
  if (!at) throw new Stop("조문 상자(.raw)에 제목줄(.at)이 없음");
  const headText = `〈${at.attrs["data-k"] ?? ""}〉 ${at.text()}`;
  const head = para(ppr({ align: "LEFT", ls: 140, tab: 0 }), [run(headText, cpr(F_GOTHIC, 9.3, { bold: true }))]);
  const groups = [];
  let loose = null;
  for (const c of n.children) {
    if (c === at) { loose = null; continue; }
    if (c instanceof Node && c.has("ln")) { groups.push(c); loose = null; continue; }
    if (!loose) { loose = new Node("span", {}); groups.push(loose); }
    loose.children.push(c);
  }
  const body = groups.flatMap((ln) => {
    const items = flat(inlineRuns(ln, style));
    if (!ln.has("ln") && !items.some((it) => it.text.trim())) return [];
    const num = ln.child("n");
    if (ln.has("p") || !num) return [para(ppr({ ls, tab: 0 }), renderRuns(items))];
    const hang = Math.trunc(pt(size) * (n.has("w2") ? 1.8 : 1.3));
    const indent = ln.has("sub") ? Math.trunc(pt(size) * 1.3) : 0;
    const runs = [tabRun(num.text(), cpr(F_MYUNG, size), hang - textW(num.text(), size)), ...renderRuns(items)];
    return [para(ppr({ left: indent, intent: -hang, ls }), runs)];
  });
  const dbl = ["DOUBLE_SLIM", "0.5 mm", "#000000"];
  const gray = ["SOLID", "0.12 mm", "#999999"];
  const fill = "#F7F7F7";
  const { xml } = tableXml([
    [{ paras: [head], bf: border(NOB, NOB, dbl, gray, fill), size: 9.3, ls: 140, margin: [mm(3), mm(3), mm(1.6), mm(0.7)] }],
    [{ paras: body, bf: border(NOB, NOB, gray, dbl, fill), size, ls, margin: [mm(6), mm(3), mm(1.2), mm(1.6)] }],
  ], [BW - left]);
  return [host(xml, { left, prev: collapse(mm(1), mm(1.8)), pageBreak: pb })];
}

function plainTable(n, ctx, pb) {
  const left = !ctx.sum && ["t1", "cmp", "pol"].some((c) => n.has(c)) ? mm(3) : 0;
  const { xml } = dataTable(n, ctx.width - left, ctx);
  const [top, bottom] = ctx.sum ? [2.5, 2] : n.has("t1") ? [2, 3] : [3.5, 3.5];
  return [host(xml, { left, prev: collapse(mm(top), mm(bottom)), pageBreak: pb })];
}

function mapBlock(n, ctx, pb) {
  const left = mm(9);
  const width = BW - left;
  const middle = mm(14) + 2 * mm(1);
  const first = Math.trunc((width - middle) / 2.35);
  const widths = [first, middle, width - first - middle];
  const cells = n.elems().map((part, i) => {
    const place = { bf: BF_NONE, ls: 130, margin: [0, 0, 0, 0] };
    if (part.has("ar")) {
      const lines = inlineRuns(part, { font: F_GOTHIC, size: 9 });
      const pp = ppr({ align: "CENTER", ls: 130, tab: 0 });
      return { ...place, paras: lines.map((items) => para(pp, renderRuns(items))), size: 9 };
    }
    const cap = part.child("cap");
    const table = part.elems().find((c) => c.tag === "table");
    if (!cap || !table) throw new Stop(`연결표(.map) 칸에 이름(.cap)과 표가 있어야 함: ${part}`);
    const capPara = para(ppr({ align: "CENTER", ls: 130, nxt: mm(0.5), tab: 0 }), [run(cap.text(), cpr(F_GOTHIC, 9.5, { bold: true }))]);
    const { xml, height } = dataTable(table, widths[i], { ...ctx, map: true });
    const tablePara = para(ppr({ align: "LEFT", ls: 100, tab: 0 }), [objectRun(cpr(F_GOTHIC, 9.5), xml)]);
    return { ...place, paras: [capPara, tablePara], size: 9.5, h: height + pt(9.5) * 2 };
  });
  return [host(tableXml([cells], widths).xml, { left, prev: collapse(mm(2), mm(1)), pageBreak: pb })];
}

const SHOT_SELECTOR = "svg.seq, .fig > .im, .fig > img";
const isShot = (n) => (n.tag === "svg" && n.has("seq")) || (Boolean(n.parent?.has("fig")) && (n.has("im") || n.tag === "img"));

const SHOT_SCALE = 3;
const shotJs = (index) => `<style>html,body{background:#fff!important}body.hd-iso{visibility:hidden!important}
.hd-shot{visibility:visible!important;position:fixed!important;left:0!important;top:0!important;margin:0!important;z-index:2147483647!important;background:#fff!important}</style>
<script>addEventListener('load',()=>{const ts=[...document.querySelectorAll(${JSON.stringify(SHOT_SELECTOR)})];const I=${index};document.body.classList.add('hd-iso');
if(I<0){document.body.setAttribute('data-shots',JSON.stringify(ts.map(t=>{t.classList.add('hd-shot');const r=t.getBoundingClientRect();t.classList.remove('hd-shot');return [r.width,r.height]})))}
else{ts[I].classList.add('hd-shot')}})</script>`;

function shoot(page, baseDir, count) {
  const open = (index, ...flags) => headless(page.replaceAll("</body>", () => shotJs(index) + "</body>"), baseDir, "--virtual-time-budget=3000", ...flags);
  const m = /data-shots="([^"]*)"/.exec(open(-1, "--window-size=1200,1600", "--dump-dom"));
  if (!m) throw new Stop("그림 크기 재기 실패(크롬)");
  const sizes = JSON.parse(unescapeHtml(m[1]));
  if (sizes.length !== count) throw new Stop(`그림 수가 다름: 크롬 ${sizes.length}개, 변환기 ${count}개 (${SHOT_SELECTOR})`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hangul-docs-"));
  try {
    return sizes.map(([w, h], i) => {
      if (w < 1 || h < 1) throw new Stop(`${i + 1}번째 그림의 크기가 0임(${w}x${h}): 그림 파일 경로를 확인`);
      const file = path.join(dir, `shot${i}.png`);
      open(i, `--window-size=${Math.ceil(w)},${Math.ceil(h)}`, `--force-device-scale-factor=${SHOT_SCALE}`, `--screenshot=${file}`);
      return { png: fs.readFileSync(file), w, h };
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

const shots = new Map();
const images = [];

function picture(n, comment, { align, left, prev }, pb) {
  const { png, w: wpx, h: hpx } = shots.get(n);
  const k = images.push(png);
  const [cw, ch] = [png.readUInt32BE(16) * 75, png.readUInt32BE(20) * 75];
  const [w, h] = [mm((wpx * 25.4) / 96), mm((hpx * 25.4) / 96)];
  const id = 9400000 + k;
  const pic = `<hp:pic id="${id}" zOrder="${k}" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" href="" groupLevel="0" instid="${id}" reverse="0">`
    + `<hp:offset x="0" y="0"/><hp:orgSz width="${w}" height="${h}"/><hp:curSz width="${w}" height="${h}"/><hp:flip horizontal="0" vertical="0"/>`
    + `<hp:rotationInfo angle="0" centerX="${Math.floor(w / 2)}" centerY="${Math.floor(h / 2)}" rotateimage="1"/><hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:scaMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/></hp:renderingInfo>`
    + `<hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="${w}" y="0"/><hc:pt2 x="${w}" y="${h}"/><hc:pt3 x="0" y="${h}"/></hp:imgRect><hp:imgClip left="0" right="${cw}" top="0" bottom="${ch}"/>`
    + `<hp:inMargin left="0" right="0" top="0" bottom="0"/><hp:imgDim dimwidth="${cw}" dimheight="${ch}"/><hc:img binaryItemIDRef="image${k}" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/><hp:effects/>`
    + `<hp:sz width="${w}" widthRelTo="ABSOLUTE" height="${h}" heightRelTo="ABSOLUTE" protect="0"/>`
    + '<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>'
    + `<hp:outMargin left="0" right="0" top="0" bottom="0"/><hp:shapeComment>${esc(comment)}</hp:shapeComment></hp:pic>`;
  return para(ppr({ align, left, ls: 100, prev, tab: 0 }), [objectRun(cpr(F_GOTHIC, 10), pic)], pb);
}

function svgBlock(n, ctx, pb) {
  const title = n.elems().find((c) => c.tag === "title")?.text().trim();
  return [picture(n, title || "흐름도", { align: "CENTER", left: 0, prev: collapse(mm(2), mm(1)) }, pb)];
}

function figBlock(n, ctx, pb) {
  const out = [];
  let top = mm(1.5);
  for (const c of n.elems()) {
    const first = pb && !out.length;
    if (isShot(c)) {
      const img = c.tag === "img" ? c : findAll(c, (x) => x.tag === "img")[0];
      out.push(picture(c, img?.attrs.alt || "그림", { align: "LEFT", left: mm(8), prev: collapse(top, 0) }, first));
    } else if (c.tag === "p" && c.has("k")) {
      out.push(...pK(c, { ...ctx, figIndent: mm(8) }, first));
    } else {
      throw new Stop(`처리 못 한 그림 속 요소: ${c}`);
    }
    top = 0;
  }
  lastBottom = Math.max(lastBottom, mm(1));
  return out;
}

function attBlock(n, ctx, pb) {
  const [size, ls, hang] = [12, 160, mm(6)];
  const rows = [];
  let label = null;
  for (const c of n.elems()) {
    if (c.has("al")) { label = c.text().trim(); continue; }
    if (c.tag !== "ol") throw new Stop(`처리 못 한 붙임 속 요소: ${c}`);
    const place = { bf: BF_NONE, valign: "TOP", size, ls, margin: [0, 0, rows.length ? mm(2.5) : 0, 0] };
    const items = c.elems().map((li) => {
      if (li.tag !== "li") throw new Stop(`처리 못 한 붙임 목록 요소: ${li}`);
      const num = li.child("an")?.text().trim() ?? "";
      const runs = [tabRun(num, cpr(F_MYUNG, size), hang - textW(num, size)), ...renderRuns(flat(inlineRuns(li, { font: F_MYUNG, size })))];
      return para(ppr({ intent: -hang, ls }), runs);
    });
    const name = para(ppr({ align: "LEFT", ls, tab: 0 }), [run(label ?? "", cpr(F_MYUNG, size, { bold: true }))]);
    rows.push([{ ...place, paras: [name] }, { ...place, paras: items }]);
    label = null;
  }
  if (label !== null) throw new Stop(`붙임 이름(.al) 뒤에 목록(ol)이 없음: ${label}`);
  const left = mm(3);
  const { xml } = tableXml(rows, [mm(13), BW - left - mm(13)]);
  return [host(xml, { left, prev: collapse(mm(9), 0), pageBreak: pb })];
}

function refBlock(n, ctx, pb) {
  const [rn, rt] = [n.child("rn"), n.child("rt")];
  if (!rn || !rt || n.elems().length !== 2) throw new Stop(`참고 머리(.ref)는 .rn과 .rt 둘이어야 함: ${n.elems().join(" ")}`);
  const [num, title] = [rn.text().trim(), rt.text().trim()];
  const size = 11;
  const boxW = Math.trunc(textW(num, size) * 1.15) + 2 * mm(2.6);
  const line = ["SOLID", "0.3 mm", "#000000"];
  const box = tableXml([[{
    paras: [para(ppr({ align: "CENTER", ls: 130, tab: 0 }), [run(num, cpr(F_GOTHIC, size, { bold: true }))])],
    bf: border(line, line, line, line), size, ls: 130, margin: [mm(2.6), mm(2.6), mm(0.6), mm(0.6)],
  }]], [boxW]);
  const boxPara = para(ppr({ align: "LEFT", ls: 100, tab: 0 }), [objectRun(cpr(F_GOTHIC, size), box.xml)]);
  const titlePara = para(ppr({ align: "LEFT", ls: 130, tab: 0 }), [run(title, cpr(F_HEAD, 15, { sp: -3 }))]);
  const place = { bf: border(NOB, NOB, NOB, THICK), ls: 130, margin: [0, 0, 0, mm(1.8)] };
  const { xml } = tableXml([[{ ...place, paras: [boxPara], size }, { ...place, paras: [titlePara], size: 15 }]], [boxW + mm(3), BW - boxW - mm(3)]);
  return [host(xml, { prev: collapse(0, mm(2.5)), pageBreak: pb })];
}

function rightLine(n, size, top, bottom, pb) {
  const items = flat(inlineRuns(n, { font: F_GOTHIC, size }));
  return [para(ppr({ align: "RIGHT", prev: collapse(top, bottom), tab: 0 }), renderRuns(items), pb)];
}

function titleBlock(n, pb, prefix) {
  const p = para(ppr({ align: "CENTER", ls: 130, tab: 0 }), [run(TITLE_OVERRIDE || n.text().trim(), cpr(F_HEAD, 20, { sp: -4 }))]);
  const bf = border(NOB, NOB, ["SOLID", "1.0 mm", "#1F3864"], ["SOLID", "1.0 mm", "#6F86AD"]);
  const { xml } = tableXml([[{ paras: [p], bf, size: 20, ls: 130, margin: [0, 0, mm(3), mm(3)] }]], [BW]);
  lastBottom = mm(5);
  return [host(xml, { pageBreak: pb, prefix })];
}

function leadBlock(n, ctx, pb) {
  const [size, hang] = [10.3, mm(6)];
  const items = flat(inlineRuns(n, { font: F_GOTHIC, size }));
  const p = para(ppr({ intent: -hang }), [tabRun("◈", cpr(F_GOTHIC, size), hang - pt(size)), ...renderRuns(items)]);
  const bf = border(NOB, NOB, TH_LINE, TH_LINE, "#F3F5F9");
  const { xml } = tableXml([[{ paras: [p], bf, size, ls: 170, margin: [mm(2), mm(1), mm(1.5), mm(1.5)] }]], [BW]);
  return [host(xml, { prev: collapse(0, mm(2)), pageBreak: pb })];
}

function sumBlock(n, ctx, pb) {
  const paras = [para(ppr({ align: "CENTER", ls: 130, tab: 0 }), [run("【 요  약 】", cpr(F_GOTHIC, 10.5, { bold: true, sp: 0 }))])];
  const prev = collapse(mm(3), 0);
  n.elems().forEach((c, i) => paras.push(...block(c, { ...ctx, sum: true, width: BW - mm(12), first: i === 0 }, false)));
  const bf = border(TH_LINE, TH_LINE, TH_LINE, TH_LINE);
  const { xml } = tableXml([[{ paras, h: mm(120), bf, size: 11.5, ls: 170, valign: "TOP", margin: [mm(6), mm(6), mm(2), mm(5)] }]], [BW]);
  lastBottom = 0;
  return [host(xml, { prev, pageBreak: pb })];
}

const isPageNo = (n) => n.tag === "p" && n.has("no");
const BLOCKS = [
  ["h2", null, h2], ["h3", null, h3],
  ["p", "no", () => []], ["p", "lead", leadBlock], ["p", "o", pO], ["p", "d", pD], ["p", "k", pK],
  ["div", "raw", rawBox], ["div", "sum", sumBlock], ["div", "map", mapBlock], ["div", "fig", figBlock], ["div", "att", attBlock], ["div", "ref", refBlock],
  [null, "by", (n, ctx, pb) => rightLine(n, 10.5, mm(2), mm(5), pb)],
  [null, "unit", (n, ctx, pb) => rightLine(n, 9, mm(1), 0, pb)],
  ["table", null, plainTable], ["svg", "seq", svgBlock],
];

function block(n, ctx, pb) {
  const found = BLOCKS.find(([tag, cls]) => (!tag || n.tag === tag) && (!cls || n.has(cls)));
  if (!found) throw new Stop(`처리 못 한 블록: ${n}`);
  return found[2](n, ctx, pb);
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>';
const NS = 'xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core"';

const SEC_PREFIX = '<hp:secPr id="" textDirection="HORIZONTAL" spaceColumns="1134" tabStop="8000" tabStopVal="4000" tabStopUnit="HWPUNIT" outlineShapeIDRef="0" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="0">'
  + '<hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/><hp:startNum pageStartsOn="BOTH" page="0" pic="0" tbl="0" equation="0"/>'
  + '<hp:visibility hideFirstHeader="0" hideFirstFooter="0" hideFirstMasterPage="0" border="SHOW_ALL" fill="SHOW_ALL" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="0"/>'
  + `<hp:pagePr landscape="WIDELY" width="${PAGE_W}" height="${PAGE_H}" gutterType="LEFT_ONLY"><hp:margin header="0" footer="${mm(9)}" gutter="0" left="${MARGIN_X}" right="${MARGIN_X}" top="${mm(16)}" bottom="${mm(8)}"/></hp:pagePr>`
  + '<hp:footNotePr><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/><hp:noteLine length="-1" type="SOLID" width="0.12 mm" color="#000000"/><hp:noteSpacing betweenNotes="283" belowLine="567" aboveLine="850"/><hp:numbering type="CONTINUOUS" newNum="1"/><hp:placement place="EACH_COLUMN" beneathText="0"/></hp:footNotePr>'
  + '<hp:endNotePr><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/><hp:noteLine length="14692344" type="SOLID" width="0.12 mm" color="#000000"/><hp:noteSpacing betweenNotes="0" belowLine="567" aboveLine="850"/><hp:numbering type="CONTINUOUS" newNum="1"/><hp:placement place="END_OF_DOCUMENT" beneathText="0"/></hp:endNotePr>'
  + '<hp:pageBorderFill type="BOTH" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER"><hp:offset left="1417" right="1417" top="1417" bottom="1417"/></hp:pageBorderFill>'
  + '</hp:secPr><hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl>'
  + '<hp:ctrl><hp:pageNum pos="BOTTOM_CENTER" formatType="DIGIT" sideChar="-"/></hp:ctrl>';

function sectionXml(pages) {
  const out = pages.flatMap((page, pi) => {
    let firstBlock = true;
    lastBottom = 0;
    return page.elems().flatMap((n) => {
      const pb = firstBlock && pi > 0;
      if (!isPageNo(n)) firstBlock = false;
      return n.has("title") ? titleBlock(n, pb, pi === 0 ? SEC_PREFIX : "") : block(n, { width: BW }, pb);
    });
  });
  return `${XML}<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" ${NS} xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head">${out.join("")}</hs:sec>`;
}

function headerXml() {
  const langs = ["HANGUL", "LATIN", "HANJA", "JAPANESE", "OTHER", "SYMBOL", "USER"];
  const fonts = FONTS.map(([face, info], i) => `<hh:font id="${i}" face="${face}" type="TTF" isEmbedded="0"><hh:typeInfo ${info}/></hh:font>`).join("");
  const faces = langs.map((l) => `<hh:fontface lang="${l}" fontCnt="${FONTS.length}">${fonts}</hh:fontface>`).join("");
  return `${XML}<hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" ${NS} version="1.4" secCnt="1">`
    + '<hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/><hh:refList>'
    + `<hh:fontfaces itemCnt="${langs.length}">${faces}</hh:fontfaces>`
    + `<hh:borderFills itemCnt="${BF.items.length - 1}">${BF.items.slice(1).map((b, i) => borderXml(b, i + 1)).join("")}</hh:borderFills>`
    + `<hh:charProperties itemCnt="${CHAR.items.length}">${CHAR.items.map(charprXml).join("")}</hh:charProperties>`
    + '<hh:tabProperties itemCnt="2"><hh:tabPr id="0" autoTabLeft="0" autoTabRight="0"/><hh:tabPr id="1" autoTabLeft="1" autoTabRight="0"/></hh:tabProperties>'
    + '<hh:numberings itemCnt="0"/><hh:bullets itemCnt="0"/>'
    + `<hh:paraProperties itemCnt="${PARA.items.length}">${PARA.items.map(paraprXml).join("")}</hh:paraProperties>`
    + '<hh:styles itemCnt="1"><hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/></hh:styles>'
    + '</hh:refList><hh:compatibleDocument targetProgram="HWP201X"><hh:layoutCompatibility/></hh:compatibleDocument>'
    + '<hh:docOption><hh:linkinfo path="" pageInherit="1" footnoteInherit="0"/></hh:docOption></hh:head>';
}

function packageXml() {
  const pics = images.map((_, i) => `<opf:item id="image${i + 1}" href="BinData/image${i + 1}.png" media-type="image/png" isEmbeded="1"/>`).join("");
  return `${XML}<opf:package xmlns:opf="http://www.idpf.org/2007/opf/" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf" xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head">`
    + '<opf:metadata><opf:meta name="generator" content="kordoc"/></opf:metadata><opf:manifest>'
    + '<opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>'
    + '<opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/>' + pics
    + '</opf:manifest><opf:spine><opf:itemref idref="header" linear="no"/><opf:itemref idref="section0" linear="yes"/></opf:spine></opf:package>';
}

const CONTAINER = `${XML}<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf">`
  + '<ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/></ocf:rootfiles></ocf:container>';
const VERSION = `${XML}<hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" `
  + 'tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="0" buildNumber="1" os="1" xmlVersion="1.4" application="Hancom Office Hangul" appVersion="11, 0, 0, 0"/>';

runMain(() => {
  if (!OUT) throw new Stop("사용: node build_hwpx.mjs <원본.html> <결과.hwpx> [제목]");
  if (path.extname(OUT).toLowerCase() !== ".hwpx" || path.resolve(OUT) === path.resolve(SRC)) {
    throw new Stop(`결과 파일은 원본과 다른 .hwpx여야 함: ${OUT}`);
  }
  const page = readHtml(SRC);
  const root = parseDom(page);
  const pages = findAll(root, (n) => n.tag === "div" && n.has("page"));
  if (!pages.length) throw new Stop("쪽(div.page)이 없음");
  if (!pages[0].elems()[0]?.has("title")) throw new Stop("1쪽 첫 블록이 제목이 아님");
  const targets = findAll(root, isShot);
  if (targets.length) shoot(page, path.dirname(SRC), targets.length).forEach((s, i) => shots.set(targets[i], s));
  cpr();
  ppr();
  const section = sectionXml(pages);
  const tmp = `${OUT}.tmp`;
  fs.writeFileSync(tmp, zip([
    { name: "mimetype", data: "application/hwp+zip", store: true },
    { name: "version.xml", data: VERSION, store: true },
    { name: "META-INF/container.xml", data: CONTAINER },
    { name: "Contents/content.hpf", data: packageXml() },
    { name: "Contents/header.xml", data: headerXml() },
    { name: "Contents/section0.xml", data: section },
    ...images.map((data, i) => ({ name: `BinData/image${i + 1}.png`, data })),
    { name: "Preview/PrvText.txt", data: [...section.replace(/<[^>]+>/g, "")].slice(0, 1000).join("") },
  ]));
  fs.renameSync(tmp, OUT);
  console.log("ok", OUT, "paras", paraId, "charPr", CHAR.items.length, "paraPr", PARA.items.length, "bf", BF.items.length - 1, "images", images.length);
});
