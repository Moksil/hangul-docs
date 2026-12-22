"""한글풍 A4 HTML 보고서(.page 단위) -> HWPX.

사용: python3 -I build_hwpx.py <원본.html> <결과.hwpx> [제목]
제목을 주면 HTML의 .title 대신 그 제목을 쓴다(제목은 여기 한 곳만 바꾸면 된다).
흐름도(svg.seq)와 그림(.fig 안 .im·img)은 헤드리스 크롬으로 HTML에 보이는 그대로 찍어 PNG로 넣는다.
모르는 요소를 만나면 멈춘다(글이 조용히 빠지지 않게).
"""
import html
import json
import math
import os
import re
import struct
import sys
import tempfile
import zipfile
from html.parser import HTMLParser
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "lib"))
from chrome import headless  # noqa: E402

if len(sys.argv) < 3:
    raise SystemExit(__doc__)
SRC, OUT = sys.argv[1], sys.argv[2]
if Path(OUT).suffix.lower() != ".hwpx" or Path(OUT).resolve() == Path(SRC).resolve():
    raise SystemExit(f"결과 파일은 원본과 다른 .hwpx여야 함: {OUT}")
TITLE_OVERRIDE = sys.argv[3] if len(sys.argv) > 3 else None

MM = 7200 / 25.4
def mm(v): return int(round(v * MM))
def pt(v): return int(round(v * 100))

PAGE_W, PAGE_H = 59528, 84188
ML = MR = mm(21)
BW = PAGE_W - ML - MR

F_MYUNG, F_GOTHIC, F_HEAD = 0, 1, 2
FONTS = [("휴먼명조", 'familyType="FCAT_MYUNGJO" weight="5" proportion="4" contrast="0" strokeVariation="1" armStyle="1" letterform="1" midline="1" xHeight="1"'),
         ("맑은 고딕", 'familyType="FCAT_GOTHIC" weight="5" proportion="3" contrast="2" strokeVariation="0" armStyle="0" letterform="2" midline="0" xHeight="4"'),
         ("HY헤드라인M", 'familyType="FCAT_GOTHIC" weight="6" proportion="0" contrast="0" strokeVariation="1" armStyle="1" letterform="1" midline="1" xHeight="1"')]


# ---------------- DOM ----------------
class Node:
    def __init__(self, tag, attrs, parent=None):
        self.tag, self.attrs, self.parent, self.children = tag, dict(attrs), parent, []
    @property
    def cls(self): return (self.attrs.get("class") or "").split()
    def has(self, c): return c in self.cls
    def elems(self): return [c for c in self.children if isinstance(c, Node)]
    def text(self):
        return "".join(c if isinstance(c, str) else ("" if c.tag == "br" else c.text()) for c in self.children)

VOID = {"col", "br", "meta", "path", "rect", "line", "img", "hr", "input", "link"}
class P(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("root", {}); self.cur = self.root
    def handle_starttag(self, tag, attrs):
        n = Node(tag, attrs, self.cur); self.cur.children.append(n)
        if tag not in VOID: self.cur = n
    def handle_startendtag(self, tag, attrs):
        self.cur.children.append(Node(tag, attrs, self.cur))
    def handle_endtag(self, tag):
        if tag in VOID: return
        n = self.cur
        while n is not self.root and n.tag != tag: n = n.parent
        if n is not self.root: self.cur = n.parent
    def handle_data(self, d):
        self.cur.children.append(d)

def find_all(n, pred, out=None):
    out = [] if out is None else out
    for c in n.elems():
        if pred(c): out.append(c)
        find_all(c, pred, out)
    return out

def known(n, classes):
    """표·상자 요소에 이 변환기가 모르는 class가 있으면 멈춘다(모양이 조용히 빠지지 않게)."""
    unknown = set(n.cls) - classes
    if unknown:
        raise SystemExit(f"처리 못 한 class: <{n.tag} class={sorted(unknown)}>")

def style_of(n):
    st = {}
    for part in (n.attrs.get("style") or "").split(";"):
        if ":" in part:
            k, v = part.split(":", 1); st[k.strip()] = v.strip()
    return st

def css_mm(v):
    v = v.strip()
    if v.endswith("mm"): return float(v[:-2])
    if v in ("0", "0px"): return 0.0
    raise ValueError(v)


# ---------------- registries ----------------
class Reg:
    def __init__(self): self.items, self.ids = [], {}
    def get(self, key):
        if key not in self.ids:
            self.ids[key] = len(self.items); self.items.append(key)
        return self.ids[key]

CHAR = Reg()   # (font, size, bold, underline, color, spacing)
PARA = Reg()   # (align, left, intent, prev, next, linesp, tab, keepnext)
BF = Reg()     # (left, right, top, bottom, fill) ; border=(type,width,color)
BF.items.append(None); BF.ids[None] = 0  # id 0 unused (Hancom ids start at 1)
NOB = ("NONE", "0.1 mm", "#000000")
BF_NONE = BF.get((NOB, NOB, NOB, NOB, None))

def cpr(font=F_MYUNG, size=12, bold=False, ul=False, color="#000000", sp=-2):
    return CHAR.get((font, int(round(size * 100)), bool(bold), bool(ul), color, sp))

def ppr(align="JUSTIFY", left=0, intent=0, prev=0, nxt=0, ls=170, tab=1, keep=0):
    return PARA.get((align, left, intent, prev, nxt, ls, tab, keep))

def charpr_xml(i, k):
    font, h, bold, ul, color, sp = k
    langs = ("hangul", "latin", "hanja", "japanese", "other", "symbol", "user")
    a = lambda v: " ".join(f'{l}="{v}"' for l in langs)
    return (f'<hh:charPr id="{i}" height="{h}" textColor="{color}" shadeColor="none" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="{BF_NONE}">'
            f'<hh:fontRef {a(font)}/><hh:ratio {a(100)}/><hh:spacing {a(sp)}/><hh:relSz {a(100)}/><hh:offset {a(0)}/>'
            + ("<hh:bold/>" if bold else "")
            + f'<hh:underline type="{"BOTTOM" if ul else "NONE"}" shape="SOLID" color="#000000"/>'
            '<hh:strikeout shape="NONE" color="#000000"/><hh:outline type="NONE"/><hh:shadow type="NONE" color="#C0C0C0" offsetX="10" offsetY="10"/></hh:charPr>')

def parapr_xml(i, k):
    align, left, intent, prev, nxt, ls, tab, keep = k
    m = (f'<hh:margin><hc:intent value="{intent}" unit="HWPUNIT"/><hc:left value="{left}" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/>'
         f'<hc:prev value="{prev}" unit="HWPUNIT"/><hc:next value="{nxt}" unit="HWPUNIT"/></hh:margin><hh:lineSpacing type="PERCENT" value="{ls}" unit="HWPUNIT"/>')
    return (f'<hh:paraPr id="{i}" tabPrIDRef="{tab}" condense="0" fontLineHeight="0" snapToGrid="0" suppressLineNumbers="0" checked="0">'
            f'<hh:align horizontal="{align}" vertical="BASELINE"/><hh:heading type="NONE" idRef="0" level="0"/>'
            f'<hh:breakSetting breakLatinWord="KEEP_WORD" breakNonLatinWord="KEEP_WORD" widowOrphan="0" keepWithNext="{keep}" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/>'
            '<hh:autoSpacing eAsianEng="0" eAsianNum="0"/>'
            f'<hp:switch><hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar">{m}</hp:case><hp:default>{m}</hp:default></hp:switch>'
            f'<hh:border borderFillIDRef="{BF_NONE}" offsetLeft="0" offsetRight="0" offsetTop="0" offsetBottom="0" connect="0" ignoreMargin="0"/></hh:paraPr>')

def bf_xml(i, k):
    l, r, t, b, fill = k
    br = lambda n, v: f'<hh:{n} type="{v[0]}" width="{v[1]}" color="{v[2]}"/>'
    f = (f'<hc:fillBrush><hc:winBrush faceColor="{fill}" hatchColor="#000000" alpha="0"/></hc:fillBrush>' if fill else "")
    return (f'<hh:borderFill id="{i}" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0">'
            '<hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>'
            + br("leftBorder", l) + br("rightBorder", r) + br("topBorder", t) + br("bottomBorder", b)
            + '<hh:diagonal type="SOLID" width="0.1 mm" color="#000000"/>' + f + "</hh:borderFill>")


# ---------------- text runs ----------------
def esc(s): return html.escape(s, quote=False)

def run(text, cid, nw=False):
    # .nw(white-space:nowrap): 빈칸을 묶음 빈칸으로 바꿔 그 자리에서 줄이 바뀌지 않게
    body = "<hp:nbSpace/>".join(esc(p) for p in text.split(" ")) if nw else esc(text)
    return f'<hp:run charPrIDRef="{cid}"><hp:t>{body}</hp:t></hp:run>'

def tab_run(marker, cid, width):
    return f'<hp:run charPrIDRef="{cid}"><hp:t>{esc(marker)}<hp:tab width="{max(width, 0)}" leader="0" type="1"/></hp:t></hp:run>'

def em_w(ch):
    o = ord(ch)
    if ch == " ": return 0.33
    if o < 0x2000: return 0.55 if ch.isalnum() else 0.35
    return 1.0

def text_w(s, size): return sum(em_w(c) for c in s) * pt(size)

PID = [1]
def para(ppid, runs_xml, page_break=False):
    PID[0] += 1
    pb = ' pageBreak="1"' if page_break else ' pageBreak="0"'
    body = "".join(runs_xml) or f'<hp:run charPrIDRef="0"/>'
    return f'<hp:p id="{PID[0]}" paraPrIDRef="{ppid}" styleIDRef="0"{pb} columnBreak="0" merged="0">{body}</hp:p>'

INLINE_TAGS = {"span", "b", "u", "br"}
INLINE_CLASSES = {"mk", "dm", "n", "an", "em", "bd", "ok", "ck", "lb", "nw"}

def inline_runs(node, st, out=None):
    """node 자식들을 [(text, style)] 문단 목록(br로 나뉨)으로."""
    top = out is None
    out = [[]] if top else out
    for c in node.children:
        if isinstance(c, str):
            t = re.sub(r"\s+", " ", c)
            if t: out[-1].append((t, dict(st)))
            continue
        unknown = set(c.cls) - INLINE_CLASSES
        if c.tag not in INLINE_TAGS or unknown:
            raise SystemExit(f"처리 못 한 글 속 요소: <{c.tag} class={c.cls}> (부모 <{node.tag} class={node.cls}>)")
        if c.tag == "br": out.append([]); continue
        if c.has("mk") or c.has("dm") or c.has("n") or c.has("an"): continue
        s2 = dict(st)
        if c.tag == "b": s2["bold"] = True
        if c.tag == "u": s2["ul"] = True
        if c.has("em"): s2["bold"] = True; s2["ul"] = True
        if c.has("nw"): s2["nw"] = True
        if c.has("bd"):
            s2["bold"] = True
            if c.has("ok"): s2["color"] = "#1F3864"
            if c.has("ck"): s2["color"] = "#A04A00"
        if c.has("lb"):
            out[-1].append(("\x00LB" + c.text(), dict(st))); continue
        inline_runs(c, s2, out)
    if top:
        out = [trim_ends(items) for items in out]
    return out

def trim_ends(items):
    """문단 맨 앞·끝 빈칸을 지운다(브라우저처럼 소스 줄바꿈은 글 사이에서만 빈칸 하나)."""
    items = list(items)
    while items and not items[0][0].startswith("\x00") and not items[0][0].lstrip():
        items.pop(0)
    while items and not items[-1][0].startswith("\x00") and not items[-1][0].rstrip():
        items.pop()
    if items and not items[0][0].startswith("\x00"):
        items[0] = (items[0][0].lstrip(), items[0][1])
    if items and not items[-1][0].startswith("\x00"):
        items[-1] = (items[-1][0].rstrip(), items[-1][1])
    return items

BR = "\x00BR"
def flat(plist):
    """br로 나뉜 문단 목록을 한 문단으로(br 자리는 줄 바꿈)."""
    out = []
    for i, items in enumerate(plist):
        if i: out.append((BR, {}))
        out += items
    return out

def render_runs(items):
    xs = []
    for t, s in items:
        if t == BR:
            xs.append(f'<hp:run charPrIDRef="0"><hp:t><hp:lineBreak/></hp:t></hp:run>')
            continue
        base = dict(font=s.get("font", F_MYUNG), size=s.get("size", 12), bold=s.get("bold", False),
                    ul=s.get("ul", False), color=s.get("color", "#000000"))
        if t.startswith("\x00LB"):
            lab = t[3:]
            # 라벨 글자 사이를 자간으로 벌려 4글자 폭에 맞춤(한글 자간 한도 50%)
            hg = [j for j, ch in enumerate(lab) if ord(ch) >= 0xAC00]
            gaps = len(hg) - 1 if hg[-1] == len(lab) - 1 else len(hg)
            need = 4.0 - sum(em_w(c) for c in lab)
            per = min(50, int(round(need / gaps * 100))) if gaps else 0
            k = (hg[-1] if hg[-1] == len(lab) - 1 else hg[-1] + 1)
            xs.append(run(lab[:k], cpr(sp=per, **base)))
            xs.append(run(lab[k:], cpr(sp=-2, **base)))
            continue
        xs.append(run(t, cpr(sp=-2, **base), s.get("nw", False)))
    return xs


# ---------------- tables ----------------
TH_LINE = ("SOLID", "0.12 mm", "#000000")
THICK = ("SOLID", "0.4 mm", "#000000")
TBL_ID = [1000]

def est_h(paras_text, width, size, ls, mt, mb):
    lines = 1  # 한글의 칸 높이는 최소값이라 한 줄 높이만 주고 내용대로 늘게 둔다
    return int(lines * pt(size) * ls / 100) + mt + mb

def tbl_xml(rows, widths, inner=(0, 0, 0, 0), repeat_header=False):
    """rows: [[cell]], cell=dict(paras=[xml], texts=[str], bf, valign, size, ls, margin=(l,r,t,b), span)."""
    TBL_ID[0] += 1
    nr, nc = len(rows), len(widths)
    trs, total_h = [], 0
    for r, row in enumerate(rows):
        hs = []
        for c, cell in enumerate(row):
            l, rr, t, b = cell["margin"]
            hs.append(cell.get("h") or est_h(cell["texts"], widths[c] - l - rr, cell["size"], cell["ls"], t, b))
        h = max(hs); total_h += h
        tcs = []
        for c, cell in enumerate(row):
            l, rr, t, b = cell["margin"]
            tcs.append(f'<hp:tc name="" header="{1 if cell.get("header") else 0}" hasMargin="1" protect="0" editable="0" dirty="0" borderFillIDRef="{cell["bf"]}">'
                       f'<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="{cell.get("valign", "CENTER")}" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">'
                       + "".join(cell["paras"]) + '</hp:subList>'
                       f'<hp:cellAddr colAddr="{c}" rowAddr="{r}"/><hp:cellSpan colSpan="1" rowSpan="1"/>'
                       f'<hp:cellSz width="{widths[c]}" height="{h}"/><hp:cellMargin left="{l}" right="{rr}" top="{t}" bottom="{b}"/></hp:tc>')
        trs.append("<hp:tr>" + "".join(tcs) + "</hp:tr>")
    W = sum(widths)
    il, ir, it, ib = inner
    return (f'<hp:tbl id="{TBL_ID[0]}" zOrder="0" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="{1 if repeat_header else 0}" rowCnt="{nr}" colCnt="{nc}" cellSpacing="0" borderFillIDRef="{BF_NONE}" noAdjust="0">'
            f'<hp:sz width="{W}" widthRelTo="ABSOLUTE" height="{total_h}" heightRelTo="ABSOLUTE" protect="0"/>'
            '<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>'
            f'<hp:outMargin left="0" right="0" top="0" bottom="0"/><hp:inMargin left="{il}" right="{ir}" top="{it}" bottom="{ib}"/>'
            + "".join(trs) + "</hp:tbl>"), total_h

def host(tbl, left=0, prev=0, nxt=0, page_break=False, align="LEFT", prefix=""):
    pp = ppr(align=align, left=left, prev=prev, nxt=nxt, ls=100, tab=0)
    return para(pp, [f'<hp:run charPrIDRef="{cpr(F_GOTHIC, 10)}">{prefix}{tbl}<hp:t></hp:t></hp:run>'], page_break)

def col_widths(tnode, total):
    cols = find_all(tnode, lambda n: n.tag == "col")
    if not cols:
        ncols = len(find_all(tnode, lambda n: n.tag == "tr")[0].elems())
        return [total // ncols] * ncols
    fixed = []
    for c in cols:
        m = re.search(r"width:\s*([\d.]+)%", c.attrs.get("style") or "")
        fixed.append(float(m.group(1)) / 100 if m else None)
    rest = 1 - sum(f for f in fixed if f)
    nfree = sum(1 for f in fixed if f is None)
    ws = [int(total * (f if f else rest / nfree)) for f in fixed]
    ws[-1] += total - sum(ws)
    return ws

def data_table(tnode, total, ctx):
    """table / t1 / cmp / pol / map 안 작은 표."""
    tcls = tnode.cls
    known(tnode, {"t1", "cmp", "pol"})
    in_sum = ctx.get("sum")
    widths = col_widths(tnode, total)
    trs = find_all(tnode, lambda n: n.tag == "tr")
    nr = len(trs)
    rows = []
    for r, tr in enumerate(trs):
        known(tr, {"key"})
        cells = tr.elems(); nc = len(cells)
        row = []
        for c, td in enumerate(cells):
            known(td, {"c"})
            if td.tag not in ("td", "th") or td.attrs.get("rowspan") or td.attrs.get("colspan"):
                raise SystemExit(f"처리 못 한 표 칸: <{td.tag} rowspan={td.attrs.get('rowspan')} colspan={td.attrs.get('colspan')}>"
                                 " (칸 합치기는 아직 옮기지 못함)")
            is_th = td.tag == "th"
            size, ls, font, bold, valign = 10.3, 135, F_GOTHIC, is_th, "CENTER"
            align = "CENTER" if is_th or td.has("c") else "JUSTIFY"
            mt = mb = mm(1.2); ml = mr = mm(1.8)
            fill = "#DDE4EE" if is_th else None
            if in_sum and "t1" in tcls: size = 10; ml = mr = mm(1.5)
            if "map" in ctx: size = 9.5
            if "t1" in tcls and not is_th and c == 0: bold = True
            if "cmp" in tcls:
                if is_th: size = 9.5
                elif td.has("c"): size, bold = 9.5, True
                else: size, ls, font, valign = 9.6, 150, F_MYUNG, "TOP"; mt = mb = mm(1.4); ml = mr = mm(2)
            if "pol" in tcls:
                if is_th: fill = "#EEEEEE"
                else: size, ls = 9.8, 150
                if tr.has("key"): fill, size = "#E4E4E4", 10.4
            if "map" in ctx and not is_th and c == 0:
                fill, bold = "#F2F2F2", True
            top = THICK if r == 0 else TH_LINE
            bot = THICK if r == nr - 1 else TH_LINE
            left = NOB if c == 0 else TH_LINE
            right = NOB if c == nc - 1 else TH_LINE
            bf = BF.get((left, right, top, bot, fill))
            st = dict(font=font, size=size, bold=bold)
            plist = inline_runs(td, st)
            pp = ppr(align=align, ls=ls, tab=0)
            paras = [para(pp, render_runs(items)) for items in plist]
            texts = ["".join(t for t, _ in items) for items in plist]
            row.append(dict(paras=paras, texts=texts, bf=bf, valign=valign, size=size, ls=ls,
                            margin=(ml, mr, mt, mb), header=is_th))
        rows.append(row)
    return tbl_xml(rows, widths, repeat_header=rows[0][0]["header"])


# ---------------- blocks ----------------
LAST = [0]
def vm(top, bottom):
    """CSS 세로 여백 겹침: 앞 블록 아래 여백과 이 블록 위 여백 중 큰 값만."""
    prev = max(top, LAST[0]); LAST[0] = bottom
    return prev
def mt_override(n, default):
    st = style_of(n)
    return mm(css_mm(st["margin-top"])) if "margin-top" in st else default

def h2(n, ctx, pb):
    size = 14 if ctx.get("sum") else 15
    prev = mm(4.5 if ctx.get("sum") else 5)
    if ctx.get("sum") and ctx.get("first"): prev = mm(5)
    prev = mt_override(n, prev)
    hang = mm(4.8 + 3)
    pp = ppr(align="LEFT", left=0, intent=-hang, prev=vm(prev, mm(1.5 if not ctx.get("sum") else 1.2)), ls=150, keep=1)
    cid = cpr(F_HEAD, size, sp=-3)
    return [para(pp, [tab_run("□", cid, hang - pt(size))] + [run(n.text().strip(), cid)], pb)]

def h3(n, ctx, pb):
    pp = ppr(align="LEFT", left=mm(3), prev=vm(mt_override(n, mm(2.5)), mm(0.5)), ls=160, keep=1)
    return [para(pp, [run(n.text().strip(), cpr(F_GOTHIC, 12.5, bold=True))], pb)]

def marked(n, marker, size, font, left, hang, margin, pb, ls=170):
    prev = mt_override(n, margin)
    pp = ppr(left=left - hang, intent=-hang, prev=vm(prev, margin), ls=ls)
    st = dict(font=font, size=size)
    items = flat(inline_runs(n, st))
    xs = [tab_run(marker, cpr(font, size), hang - text_w(marker, size))] + render_runs(items)
    return [para(pp, xs, pb)]

def p_o(n, ctx, pb):
    size = 11.5 if ctx.get("sum") else 12
    return marked(n, "○", size, F_MYUNG, mm(8.9), mm(5.9), mm(1 if ctx.get("sum") else 1.3), pb)

def p_d(n, ctx, pb):
    return marked(n, "–", 11.5, F_MYUNG, mm(13.5), mm(4.5), mm(0.6), pb)

def p_k(n, ctx, pb):
    st = style_of(n)
    off = ctx.get("off", 0)  # .fig 안의 ※ 줄은 그림 들여쓰기만큼 더 들어간다
    if n.find_dm():
        return marked(n, "※", 10, F_GOTHIC, mm(13) + off, mm(4), mm(0.8), pb, ls=170)
    left = mm(css_mm(st.get("padding-left", "13mm"))) + off
    pp = ppr(left=left - mm(4), intent=-mm(4), prev=vm(mt_override(n, mm(0.8)), mm(0.8)), ls=170)
    items = flat(inline_runs(n, dict(font=F_GOTHIC, size=10)))
    items = [(t.lstrip() if i == 0 else t, s) for i, (t, s) in enumerate(items)]
    return [para(pp, render_runs(items), pb)]
Node.find_dm = lambda self: any(isinstance(c, Node) and c.has("dm") for c in self.children)

def raw_box(n, ctx, pb):
    left = mm(13.5)
    W = BW - left
    size, ls = 9.6, 150
    known(n, {"raw", "w2"})
    at = next((c for c in n.elems() if c.has("at")), None)
    if at is None:
        raise SystemExit("조문 상자(.raw)에 제목줄(.at)이 없음")
    head_txt = "〈" + at.attrs.get("data-k", "") + "〉 " + at.text()
    hp = ppr(align="LEFT", ls=140, tab=0)
    head = [para(hp, [run(head_txt, cpr(F_GOTHIC, 9.3, bold=True))])]
    nw = 1.8 if n.has("w2") else 1.3
    body, texts = [], []
    # .ln 밖에 바로 쓴 원문(예: template.html의 "원문 그대로")은 이어진 것끼리 한 문단으로
    groups, loose = [], []
    for c in n.children:
        if isinstance(c, Node) and (c.has("ln") or c is at):
            if loose: groups.append(loose); loose = []
            if c is not at: groups.append(c)
        else:
            loose.append(c)
    if loose: groups.append(loose)
    for ln in groups:
        if isinstance(ln, list):
            wrap = Node("span", {}); wrap.children = ln
            items = flat(inline_runs(wrap, dict(font=F_MYUNG, size=size)))
            text = "".join(t for t, _ in items).strip()
            if not text: continue
            items = [(t.lstrip() if i == 0 else t, s) for i, (t, s) in enumerate(items)]
            body.append(para(ppr(ls=ls, tab=0), render_runs(items)))
            texts.append(text)
            continue
        items = flat(inline_runs(ln, dict(font=F_MYUNG, size=size)))
        num = next((c for c in ln.elems() if c.has("n")), None)
        if ln.has("p") or num is None:
            body.append(para(ppr(ls=ls, tab=0), render_runs(items)))
        else:
            hang = int(pt(size) * nw)
            lft = int(pt(size) * 1.3) if ln.has("sub") else 0
            ntxt = num.text()
            xs = [tab_run(ntxt, cpr(F_MYUNG, size), hang - text_w(ntxt, size))] + render_runs(items)
            body.append(para(ppr(left=lft, intent=-hang, ls=ls), xs))
        texts.append("".join(t for t, _ in items))
    dbl = ("DOUBLE_SLIM", "0.5 mm", "#000000")
    gray = ("SOLID", "0.12 mm", "#999999")
    fill = "#F7F7F7"
    rows = [[dict(paras=head, texts=[head_txt], bf=BF.get((NOB, NOB, dbl, gray, fill)), size=9.3, ls=140,
                  margin=(mm(3), mm(3), mm(1.6), mm(0.7)))],
            [dict(paras=body, texts=texts, bf=BF.get((NOB, NOB, gray, dbl, fill)), size=size, ls=ls,
                  margin=(mm(6), mm(3), mm(1.2), mm(1.6)))]]
    x, _ = tbl_xml(rows, [W])
    return [host(x, left=left, prev=vm(mm(1), mm(1.8)), page_break=pb)]

def plain_table(n, ctx, pb):
    off = mm(3) if (n.has("t1") or n.has("cmp") or n.has("pol")) else 0
    total = ctx["width"] - off
    if ctx.get("sum"): off, total = 0, ctx["width"]
    x, _ = data_table(n, total, ctx)
    prev, nxt = (mm(2.5), mm(2)) if ctx.get("sum") else ((mm(2), mm(3)) if n.has("t1") else (mm(3.5), mm(3.5)))
    return [host(x, left=off, prev=vm(prev, nxt), page_break=pb)]

def map_block(n, ctx, pb):
    left = mm(9)
    W = BW - left
    gap = mm(1)
    unit = (W - mm(14) - 2 * gap) / 2.35
    widths = [int(unit), mm(14) + 2 * gap, 0]
    widths[2] = W - widths[0] - widths[1]
    cells = []
    for i, part in enumerate(n.elems()):
        if part.has("ar"):
            lines = [t for t in part.text().split("\n")]
            plist = inline_runs(part, dict(font=F_GOTHIC, size=9))
            pp = ppr(align="CENTER", ls=130, tab=0)
            paras = [para(pp, render_runs(items)) for items in plist]
            cells.append(dict(paras=paras, texts=["".join(t for t, _ in it) for it in plist], size=9, ls=130))
        else:
            cap = next(c for c in part.elems() if c.has("cap"))
            tb = next(c for c in part.elems() if c.tag == "table")
            cp = para(ppr(align="CENTER", ls=130, nxt=mm(0.5), tab=0), [run(cap.text(), cpr(F_GOTHIC, 9.5, bold=True))])
            x, h = data_table(tb, widths[i], dict(ctx, map=True))
            tp = para(ppr(align="LEFT", ls=100, tab=0), [f'<hp:run charPrIDRef="{cpr(F_GOTHIC, 9.5)}">{x}<hp:t></hp:t></hp:run>'])
            cells.append(dict(paras=[cp, tp], texts=[cap.text()], size=9.5, ls=130, h=h + pt(9.5) * 2))
    for c in cells:
        c.update(bf=BF_NONE, margin=(0, 0, 0, 0))
    x, _ = tbl_xml([cells], widths)
    return [host(x, left=left, prev=vm(mm(2), mm(1)), page_break=pb)]

# ---------------- pictures ----------------
# 흐름도(svg.seq)와 그림(.fig 바로 아래 .im·img)은 크롬이 HTML에 그린 그대로 찍는다.
# .im의 overflow:hidden 자르기도 찍힌 모양에 그대로 들어가서, HWPX 자르기 속성(imgClip)은 쓰지 않는다.
SHOT_SELECTOR = "svg.seq, .fig > .im, .fig > img"
def is_shot(n):
    return (n.tag == "svg" and n.has("seq")) or (n.parent is not None and n.parent.has("fig") and (n.has("im") or n.tag == "img"))

SHOT_SCALE = 3  # CSS px 1개를 PNG 3px로(150mm 폭이면 약 290dpi)
SHOT_JS = r'''<style>html,body{background:#fff!important}body.hd-iso{visibility:hidden!important}
.hd-shot{visibility:visible!important;position:fixed!important;left:0!important;top:0!important;margin:0!important;z-index:2147483647!important;background:#fff!important}</style>
<script>addEventListener('load',()=>{const ts=[...document.querySelectorAll(SEL)];const I=IDX;document.body.classList.add('hd-iso');
if(I<0){document.body.setAttribute('data-shots',JSON.stringify(ts.map(t=>{t.classList.add('hd-shot');const r=t.getBoundingClientRect();t.classList.remove('hd-shot');return [r.width,r.height]})))}
else{ts[I].classList.add('hd-shot')}})</script>'''

def shoot(src, count):
    """그림 자리 count개를 문서 순서대로 찍어 [(png, 폭px, 높이px)]로. 폭·높이는 CSS px(96dpi)."""
    page = src.read_text(encoding="utf-8")
    js = SHOT_JS.replace("SEL", json.dumps(SHOT_SELECTOR))
    dom = headless(page.replace("</body>", js.replace("IDX", "-1") + "</body>"), src.parent,
                   "--virtual-time-budget=3000", "--window-size=1200,1600", "--dump-dom")
    m = re.search(r'data-shots="([^"]*)"', dom)
    if not m:
        raise SystemExit("그림 크기 재기 실패(크롬)")
    sizes = json.loads(html.unescape(m.group(1)))
    if len(sizes) != count:
        raise SystemExit(f"그림 수가 다름: 크롬 {len(sizes)}개, 변환기 {count}개 ({SHOT_SELECTOR})")
    out = []
    with tempfile.TemporaryDirectory() as d:
        for i, (w, h) in enumerate(sizes):
            png = Path(d, f"shot{i}.png")
            if w < 1 or h < 1:
                raise SystemExit(f"{i + 1}번째 그림의 크기가 0임({w}x{h}): 그림 파일 경로를 확인")
            headless(page.replace("</body>", js.replace("IDX", str(i)) + "</body>"), src.parent,
                     "--virtual-time-budget=3000", f"--window-size={math.ceil(w)},{math.ceil(h)}",
                     f"--force-device-scale-factor={SHOT_SCALE}", f"--screenshot={png}")
            out.append((png.read_bytes(), w, h))
    return out

IMG = {}
SHOTS = {}  # id(노드) -> (png, 폭px, 높이px)
def picture(n, comment, align, left, prev, pb):
    data, wpx, hpx = SHOTS[id(n)]
    k = len(IMG) + 1
    key = f"image{k}"
    IMG[key] = data
    pw, ph = struct.unpack(">II", data[16:24])
    w, h = mm(wpx * 25.4 / 96), mm(hpx * 25.4 / 96)
    pid = 9400000 + k
    pic = (f'<hp:pic id="{pid}" zOrder="{k}" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" href="" groupLevel="0" instid="{pid}" reverse="0">'
           f'<hp:offset x="0" y="0"/><hp:orgSz width="{w}" height="{h}"/><hp:curSz width="{w}" height="{h}"/><hp:flip horizontal="0" vertical="0"/>'
           f'<hp:rotationInfo angle="0" centerX="{w//2}" centerY="{h//2}" rotateimage="1"/><hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:scaMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/></hp:renderingInfo>'
           f'<hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="{w}" y="0"/><hc:pt2 x="{w}" y="{h}"/><hc:pt3 x="0" y="{h}"/></hp:imgRect><hp:imgClip left="0" right="{pw*75}" top="0" bottom="{ph*75}"/>'
           f'<hp:inMargin left="0" right="0" top="0" bottom="0"/><hp:imgDim dimwidth="{pw*75}" dimheight="{ph*75}"/><hc:img binaryItemIDRef="{key}" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/><hp:effects/>'
           f'<hp:sz width="{w}" widthRelTo="ABSOLUTE" height="{h}" heightRelTo="ABSOLUTE" protect="0"/>'
           '<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>'
           f'<hp:outMargin left="0" right="0" top="0" bottom="0"/><hp:shapeComment>{esc(comment)}</hp:shapeComment></hp:pic>')
    return para(ppr(align=align, left=left, ls=100, prev=prev, tab=0), [f'<hp:run charPrIDRef="{cpr(F_GOTHIC, 10)}">{pic}<hp:t></hp:t></hp:run>'], pb)

def svg_block(n, ctx, pb):
    title = next((c.text().strip() for c in n.elems() if c.tag == "title"), "")
    return [picture(n, title or "흐름도", "CENTER", 0, vm(mm(2), mm(1)), pb)]

def fig_block(n, ctx, pb):
    """.fig: 그림(.im 자르기 틀 또는 img) 아래 ※ 출처 줄. margin 1.5mm 0 1mm 8mm."""
    out, top = [], mm(1.5)
    for c in n.elems():
        if is_shot(c):
            img = c if c.tag == "img" else next((x for x in find_all(c, lambda x: x.tag == "img")), None)
            alt = (img.attrs.get("alt") or "") if img else ""
            out.append(picture(c, alt or "그림", "LEFT", mm(8), vm(top, 0), pb and not out))
        elif c.tag == "p" and c.has("k"):
            out += p_k(c, dict(ctx, off=mm(8)), pb and not out)
        else:
            raise SystemExit(f"처리 못 한 그림 속 요소: <{c.tag} class={c.cls}>")
        top = 0
    LAST[0] = max(LAST[0], mm(1))
    return out

def att_block(n, ctx, pb):
    """.att 붙임·참고 목록: 13mm 이름 칸(.al) | 번호(.an) 6mm 내어쓴 항목(ol li). 칸 나눔을 표 하나로."""
    size, ls = 12, 160
    rows, label = [], None
    for c in n.elems():
        if c.has("al"):
            label = c.text().strip(); continue
        if c.tag != "ol":
            raise SystemExit(f"처리 못 한 붙임 속 요소: <{c.tag} class={c.cls}>")
        top = mm(2.5) if rows else 0
        paras, texts = [], []
        for li in c.elems():
            if li.tag != "li":
                raise SystemExit(f"처리 못 한 붙임 목록 요소: <{li.tag} class={li.cls}>")
            an = next((x for x in li.elems() if x.has("an")), None)
            num = an.text().strip() if an else ""
            items = flat(inline_runs(li, dict(font=F_MYUNG, size=size)))
            xs = [tab_run(num, cpr(F_MYUNG, size), mm(6) - text_w(num, size))] + render_runs(items)
            paras.append(para(ppr(intent=-mm(6), ls=ls), xs))
            texts.append(num + "".join(t for t, _ in items))
        lab = label or ""
        rows.append([dict(paras=[para(ppr(align="LEFT", ls=ls, tab=0), [run(lab, cpr(F_MYUNG, size, bold=True))])],
                          texts=[lab], bf=BF_NONE, valign="TOP", size=size, ls=ls, margin=(0, 0, top, 0)),
                     dict(paras=paras, texts=texts, bf=BF_NONE, valign="TOP", size=size, ls=ls, margin=(0, 0, top, 0))])
        label = None
    if label is not None:
        raise SystemExit(f"붙임 이름(.al) 뒤에 목록(ol)이 없음: {label}")
    left = mm(3)
    x, _ = tbl_xml(rows, [mm(13), BW - left - mm(13)])
    return [host(x, left=left, prev=vm(mm(9), 0), page_break=pb)]

def ref_block(n, ctx, pb):
    """.ref 참고 머리: 테두리 상자 번호(.rn) + 3mm + 제목(.rt), 아래 2px 줄."""
    rn = next((c for c in n.elems() if c.has("rn")), None)
    rt = next((c for c in n.elems() if c.has("rt")), None)
    if rn is None or rt is None or len(n.elems()) != 2:
        raise SystemExit(f"참고 머리(.ref)는 .rn과 .rt 둘이어야 함: {[c.cls for c in n.elems()]}")
    rn_txt, rt_txt = rn.text().strip(), rt.text().strip()
    rn_size = 11
    box_w = int(text_w(rn_txt, rn_size) * 1.15) + 2 * mm(2.6)
    box_line = ("SOLID", "0.3 mm", "#000000")
    box, _ = tbl_xml([[dict(paras=[para(ppr(align="CENTER", ls=130, tab=0), [run(rn_txt, cpr(F_GOTHIC, rn_size, bold=True))])],
                            texts=[rn_txt], bf=BF.get((box_line, box_line, box_line, box_line, None)), size=rn_size, ls=130,
                            margin=(mm(2.6), mm(2.6), mm(0.6), mm(0.6)))]], [box_w])
    cells = [dict(paras=[para(ppr(align="LEFT", ls=100, tab=0), [f'<hp:run charPrIDRef="{cpr(F_GOTHIC, rn_size)}">{box}<hp:t></hp:t></hp:run>'])],
                  texts=[rn_txt], size=rn_size, ls=130),
             dict(paras=[para(ppr(align="LEFT", ls=130, tab=0), [run(rt_txt, cpr(F_HEAD, 15, sp=-3))])],
                  texts=[rt_txt], size=15, ls=130)]
    for c in cells:
        c.update(bf=BF.get((NOB, NOB, NOB, THICK, None)), margin=(0, 0, 0, mm(1.8)))
    x, _ = tbl_xml([cells], [box_w + mm(3), BW - box_w - mm(3)])
    return [host(x, prev=vm(0, mm(2.5)), page_break=pb)]

def right_line(n, size, top, bottom, pb):
    """.by(작성 부서·날짜)·.unit(표 단위): 맑은 고딕 오른쪽 맞춤 한 줄."""
    items = flat(inline_runs(n, dict(font=F_GOTHIC, size=size)))
    return [para(ppr(align="RIGHT", prev=vm(top, bottom), ls=170, tab=0), render_runs(items), pb)]

def title_block(n, ctx, pb, prefix):
    t = TITLE_OVERRIDE or n.text().strip()
    cp = para(ppr(align="CENTER", ls=130, tab=0), [run(t, cpr(F_HEAD, 20, sp=-4))])
    bf = BF.get((NOB, NOB, ("SOLID", "1.0 mm", "#1F3864"), ("SOLID", "1.0 mm", "#6F86AD"), None))
    x, _ = tbl_xml([[dict(paras=[cp], texts=[t], bf=bf, size=20, ls=130, margin=(0, 0, mm(3), mm(3)))]], [BW])
    LAST[0] = mm(5)
    return [host(x, page_break=pb, prefix=prefix)]

def lead_block(n, ctx, pb):
    hang = mm(6)
    items = flat(inline_runs(n, dict(font=F_GOTHIC, size=10.3)))
    pp = ppr(left=0, intent=-hang, ls=170)
    p = para(pp, [tab_run("◈", cpr(F_GOTHIC, 10.3), hang - pt(10.3))] + render_runs(items))
    thin = ("SOLID", "0.12 mm", "#000000")
    bf = BF.get((NOB, NOB, thin, thin, "#F3F5F9"))
    x, _ = tbl_xml([[dict(paras=[p], texts=["".join(t for t, _ in items)], bf=bf, size=10.3, ls=170,
                          margin=(mm(2), mm(1), mm(1.5), mm(1.5)))]], [BW])
    return [host(x, prev=vm(0, mm(2)), page_break=pb)]

def sum_block(n, ctx, pb):
    inner_w = BW - mm(12)
    sctx = dict(ctx, sum=True, width=inner_w)
    paras = [para(ppr(align="CENTER", ls=130, prev=0, nxt=0, tab=0), [run("【 요  약 】", cpr(F_GOTHIC, 10.5, bold=True, sp=0))])]
    outer_prev = vm(mm(3), 0)
    LAST[0] = 0
    first = True
    for c in n.elems():
        sctx["first"] = first
        paras += block(c, sctx, False)
        first = False
    thin = ("SOLID", "0.12 mm", "#000000")
    bf = BF.get((thin, thin, thin, thin, None))
    x, _ = tbl_xml([[dict(paras=paras, texts=[""], h=mm(120), bf=bf, size=11.5, ls=170, valign="TOP",
                          margin=(mm(6), mm(6), mm(2), mm(5)))]], [BW])
    LAST[0] = 0
    return [host(x, prev=outer_prev, page_break=pb)]

def block(n, ctx, pb):
    if n.tag == "h2": return h2(n, ctx, pb)
    if n.tag == "h3": return h3(n, ctx, pb)
    if n.tag == "p" and n.has("no"): return []
    if n.tag == "p" and n.has("lead"): return lead_block(n, ctx, pb)
    if n.tag == "p" and n.has("o"): return p_o(n, ctx, pb)
    if n.tag == "p" and n.has("d"): return p_d(n, ctx, pb)
    if n.tag == "p" and n.has("k"): return p_k(n, ctx, pb)
    if n.tag == "div" and n.has("raw"): return raw_box(n, ctx, pb)
    if n.tag == "div" and n.has("sum"): return sum_block(n, ctx, pb)
    if n.tag == "div" and n.has("map"): return map_block(n, ctx, pb)
    if n.tag == "div" and n.has("fig"): return fig_block(n, ctx, pb)
    if n.tag == "div" and n.has("att"): return att_block(n, ctx, pb)
    if n.tag == "div" and n.has("ref"): return ref_block(n, ctx, pb)
    if n.has("by"): return right_line(n, 10.5, mm(2), mm(5), pb)
    if n.has("unit"): return right_line(n, 9, mm(1), 0, pb)
    if n.tag == "table": return plain_table(n, ctx, pb)
    if n.tag == "svg" and n.has("seq"): return svg_block(n, ctx, pb)
    raise SystemExit(f"처리 못 한 블록: <{n.tag} class={n.cls}>")


# ---------------- assemble ----------------
def sec_prefix():
    return ('<hp:secPr id="" textDirection="HORIZONTAL" spaceColumns="1134" tabStop="8000" tabStopVal="4000" tabStopUnit="HWPUNIT" outlineShapeIDRef="0" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="0">'
            '<hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/><hp:startNum pageStartsOn="BOTH" page="0" pic="0" tbl="0" equation="0"/>'
            '<hp:visibility hideFirstHeader="0" hideFirstFooter="0" hideFirstMasterPage="0" border="SHOW_ALL" fill="SHOW_ALL" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="0"/>'
            f'<hp:pagePr landscape="WIDELY" width="{PAGE_W}" height="{PAGE_H}" gutterType="LEFT_ONLY"><hp:margin header="0" footer="{mm(9)}" gutter="0" left="{ML}" right="{MR}" top="{mm(16)}" bottom="{mm(8)}"/></hp:pagePr>'
            '<hp:footNotePr><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/><hp:noteLine length="-1" type="SOLID" width="0.12 mm" color="#000000"/><hp:noteSpacing betweenNotes="283" belowLine="567" aboveLine="850"/><hp:numbering type="CONTINUOUS" newNum="1"/><hp:placement place="EACH_COLUMN" beneathText="0"/></hp:footNotePr>'
            '<hp:endNotePr><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/><hp:noteLine length="14692344" type="SOLID" width="0.12 mm" color="#000000"/><hp:noteSpacing betweenNotes="0" belowLine="567" aboveLine="850"/><hp:numbering type="CONTINUOUS" newNum="1"/><hp:placement place="END_OF_DOCUMENT" beneathText="0"/></hp:endNotePr>'
            '<hp:pageBorderFill type="BOTH" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER"><hp:offset left="1417" right="1417" top="1417" bottom="1417"/></hp:pageBorderFill>'
            '</hp:secPr><hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl>'
            '<hp:ctrl><hp:pageNum pos="BOTTOM_CENTER" formatType="DIGIT" sideChar="-"/></hp:ctrl>')

def main():
    sys.stdout.reconfigure(encoding="utf-8")
    p = P(); p.feed(open(SRC, encoding="utf-8").read())
    pages = find_all(p.root, lambda n: n.tag == "div" and n.has("page"))
    if not pages:
        raise SystemExit("쪽(div.page)이 없음")
    targets = find_all(p.root, is_shot)
    if targets:
        SHOTS.update(zip(map(id, targets), shoot(Path(SRC), len(targets))))
    cpr(F_MYUNG, 12)  # charPr 0 = 본문
    ppr()             # paraPr 0
    out = []
    for pi, pg in enumerate(pages):
        first_block = True
        LAST[0] = 0
        for n in pg.elems():
            pb = first_block and pi > 0
            if n.has("title"):
                out += title_block(n, {"width": BW}, pb, sec_prefix() if pi == 0 else "")
            else:
                out += block(n, {"width": BW}, pb)
            if not (n.tag == "p" and n.has("no")):
                first_block = False
    if not pages[0].elems()[0].has("title"):
        raise SystemExit("1쪽 첫 블록이 제목이 아님")
    sec = ('<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" '
           'xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" '
           'xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head">' + "".join(out) + "</hs:sec>")

    langs = ("HANGUL", "LATIN", "HANJA", "JAPANESE", "OTHER", "SYMBOL", "USER")
    ff = "".join(f'<hh:fontface lang="{l}" fontCnt="{len(FONTS)}">' + "".join(
        f'<hh:font id="{i}" face="{f}" type="TTF" isEmbedded="0"><hh:typeInfo {ti}/></hh:font>' for i, (f, ti) in enumerate(FONTS)) + "</hh:fontface>" for l in langs)
    bfs = "".join(bf_xml(i, k) for i, k in enumerate(BF.items) if k is not None)
    chs = "".join(charpr_xml(i, k) for i, k in enumerate(CHAR.items))
    pps = "".join(parapr_xml(i, k) for i, k in enumerate(PARA.items))
    head = ('<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" '
            'xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" version="1.4" secCnt="1">'
            '<hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/><hh:refList>'
            f'<hh:fontfaces itemCnt="{len(langs)}">{ff}</hh:fontfaces>'
            f'<hh:borderFills itemCnt="{len(BF.items) - 1}">{bfs}</hh:borderFills>'
            f'<hh:charProperties itemCnt="{len(CHAR.items)}">{chs}</hh:charProperties>'
            '<hh:tabProperties itemCnt="2"><hh:tabPr id="0" autoTabLeft="0" autoTabRight="0"/><hh:tabPr id="1" autoTabLeft="1" autoTabRight="0"/></hh:tabProperties>'
            '<hh:numberings itemCnt="0"/><hh:bullets itemCnt="0"/>'
            f'<hh:paraProperties itemCnt="{len(PARA.items)}">{pps}</hh:paraProperties>'
            '<hh:styles itemCnt="1"><hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/></hh:styles>'
            '</hh:refList><hh:compatibleDocument targetProgram="HWP201X"><hh:layoutCompatibility/></hh:compatibleDocument>'
            '<hh:docOption><hh:linkinfo path="" pageInherit="1" footnoteInherit="0"/></hh:docOption></hh:head>')
    hpf = ('<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><opf:package xmlns:opf="http://www.idpf.org/2007/opf/" '
           'xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf" xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head">'
           '<opf:metadata><opf:meta name="generator" content="kordoc"/></opf:metadata><opf:manifest>'
           '<opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>'
           '<opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/>'
           + "".join(f'<opf:item id="{k}" href="BinData/{k}.png" media-type="image/png" isEmbeded="1"/>' for k in IMG)
           + '</opf:manifest><opf:spine><opf:itemref idref="header" linear="no"/><opf:itemref idref="section0" linear="yes"/></opf:spine></opf:package>')
    container = ('<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container" '
                 'xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" '
                 'media-type="application/hwpml-package+xml"/></ocf:rootfiles></ocf:container>')
    version = ('<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" '
               'tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="0" buildNumber="1" os="1" xmlVersion="1.4" application="Hancom Office Hangul" appVersion="11, 0, 0, 0"/>')
    prv = re.sub(r"<[^>]+>", "", sec)[:1000]
    tmp = OUT + ".tmp"
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr(zipfile.ZipInfo("mimetype"), "application/hwp+zip", compress_type=zipfile.ZIP_STORED)
        z.writestr(zipfile.ZipInfo("version.xml"), version, compress_type=zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml", container)
        z.writestr("Contents/content.hpf", hpf)
        z.writestr("Contents/header.xml", head)
        z.writestr("Contents/section0.xml", sec)
        for k, d in IMG.items(): z.writestr(f"BinData/{k}.png", d)
        z.writestr("Preview/PrvText.txt", prv)
    os.replace(tmp, OUT)
    print("ok", OUT, "paras", PID[0], "charPr", len(CHAR.items), "paraPr", len(PARA.items), "bf", len(BF.items) - 1, "images", len(IMG))

main()
