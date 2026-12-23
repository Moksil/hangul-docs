import fs from "node:fs";
import { Stop } from "./cli.mjs";

const NAMED = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009",
  zwnj: "\u200c", zwj: "\u200d", shy: "\u00ad", middot: "·", bull: "•", hellip: "…", ndash: "–", mdash: "—",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", times: "×", divide: "÷", plusmn: "±",
  minus: "−", deg: "°", sect: "§", para: "¶", copy: "©", reg: "®", trade: "™", larr: "←", uarr: "↑", rarr: "→",
  darr: "↓", harr: "↔", lArr: "⇐", rArr: "⇒", hArr: "⇔", le: "≤", ge: "≥", ne: "≠", asymp: "≈", infin: "∞",
  sum: "∑", radic: "√", frac12: "½", frac14: "¼", frac34: "¾", sup2: "²", sup3: "³", micro: "µ", yen: "¥",
  cent: "¢", pound: "£", euro: "€", permil: "‰", prime: "′", Prime: "″", loz: "◊", dagger: "†", Dagger: "‡",
};

export function readHtml(file) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(fs.readFileSync(file));
  } catch (e) {
    if (e.code !== "ERR_ENCODING_INVALID_ENCODED_DATA") throw e;
    throw new Stop(`UTF-8이 아닌 파일입니다. UTF-8로 다시 저장하세요: ${file}`);
  }
}

const WINDOWS_1252_FROM_0X80 = "€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ";

function fromCode(code) {
  return WINDOWS_1252_FROM_0X80[code - 0x80] ?? String.fromCodePoint(code);
}

function stopUnknownName(whole) {
  throw new Stop(`처리 못 한 문자 이름: ${whole} (그 글자를 그대로 쓰거나 &#숫자;로 바꾸세요)`);
}

export function unescapeHtml(s, onUnknownName = stopUnknownName) {
  return s.replace(/&(?:#x([0-9a-f]+);?|#(\d+);?|([a-z][a-z0-9]*);|(amp|lt|gt|quot|nbsp))/gi, (whole, hex, dec, name, bareName) => {
    if (hex) return fromCode(parseInt(hex, 16));
    if (dec) return fromCode(Number(dec));
    const key = name ?? bareName.toLowerCase();
    return Object.hasOwn(NAMED, key) ? NAMED[key] : onUnknownName(whole);
  });
}

const ATTR = /\s*([^\s"'>/=][^\s>/=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/y;

export function parseHtml(s, on) {
  let i = 0;
  let from = 0;
  const flush = (to) => { if (to > from) on.text(unescapeHtml(s.slice(from, to))); };
  while ((i = s.indexOf("<", i)) >= 0) {
    const skipTo = s.startsWith("<!--", i) ? "-->" : /[!?/]/.test(s[i + 1] ?? "") ? ">" : null;
    if (skipTo) {
      flush(i);
      const end = s.indexOf(skipTo, i);
      if (end < 0) throw new Stop(`닫히지 않은 태그: ${s.slice(i, i + 40)}`);
      const close = /^<\/([a-z][^\s>]*)/i.exec(s.slice(i, end));
      if (close) on.end(close[1].toLowerCase());
      i = from = end + skipTo.length;
      continue;
    }
    const open = /^<([a-z][^\s/>]*)/i.exec(s.slice(i, i + 64));
    if (!open) { i++; continue; }
    flush(i);
    const tag = open[1].toLowerCase();
    const attrs = {};
    let at = i + open[0].length;
    while (s[at] !== ">") {
      if (at >= s.length) throw new Stop(`닫히지 않은 태그: ${s.slice(i, i + 40)}`);
      ATTR.lastIndex = at;
      const m = ATTR.exec(s);
      if (m) {
        attrs[m[1].toLowerCase()] = unescapeHtml(m[2] ?? m[3] ?? m[4] ?? "");
        at = ATTR.lastIndex;
      } else at++;
    }
    on.start(tag, attrs, s[at - 1] === "/");
    i = from = at + 1;
    if (tag === "style" || tag === "script") {
      const rest = s.slice(i).search(new RegExp(`</${tag}`, "i"));
      if (rest < 0) throw new Stop(`닫히지 않은 <${tag}>`);
      if (rest > 0) on.text(s.slice(i, i + rest));
      i = from = i + rest;
    }
  }
  flush(s.length);
}
