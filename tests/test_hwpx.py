"""HTML → HWPX 변환 시험. 합성 문서로 build_hwpx.py와 verify.py를 함께 돌린다.

돌리기: python3 -I tests/test_hwpx.py
크롬이 없으면 그림이 든 문서 시험을, kordoc이 없으면 verify 시험을 건너뛰고 그 까닭을 찍는다.
"""
from __future__ import annotations

import os
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
import zipfile
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / "skills" / "hwpx" / "build_hwpx.py"
VERIFY = ROOT / "skills" / "hwpx" / "verify.py"
TEMPLATE = ROOT / "skills" / "report" / "template.html"
sys.path.insert(0, str(ROOT / "lib"))
import chrome  # noqa: E402

EXTRA_CSS = """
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
"""

PAGE1 = """<div class="page">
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
"""

PAGE2 = """<div class="page">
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
"""

PAGE3 = """<div class="page">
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
"""


def document(body: str) -> str:
    t = TEMPLATE.read_text(encoding="utf-8")
    return t[:t.index("</style>")] + EXTRA_CSS + "</style></head><body>\n" + body + "\n</body></html>"


def png(w: int, h: int) -> bytes:
    """위 절반 남색, 아래 절반 흰색 PNG."""
    raw = b"".join(b"\x00" + (b"\x1f\x38\x64" if y < h // 2 else b"\xff\xff\xff") * w for y in range(h))

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def has_chrome() -> bool:
    try:
        chrome.find_chrome()
        return True
    except SystemExit:
        return False


def has_kordoc() -> bool:
    home = Path.home()
    return bool(shutil.which("kordoc") or shutil.which("kordoc", path=os.pathsep.join([str(home / ".local" / "bin"), str(home / ".local")])))


def py(*args: Path | str) -> subprocess.CompletedProcess[str]:
    return subprocess.run([sys.executable, "-I", *map(str, args)], capture_output=True, text=True, encoding="utf-8")


class Hwpx(unittest.TestCase):
    def setUp(self) -> None:
        self.dir = Path(tempfile.mkdtemp(prefix="hangul-docs-test-"))
        self.addCleanup(shutil.rmtree, self.dir)

    def build(self, body: str) -> tuple[subprocess.CompletedProcess[str], Path]:
        src, out = self.dir / "doc.html", self.dir / "doc.hwpx"
        src.write_text(document(body), encoding="utf-8")
        return py(BUILD, src, out), out

    def test_full_document_has_every_text_and_cropped_picture(self) -> None:
        if not has_chrome():
            self.skipTest("크롬이 없어 그림이 든 문서 시험을 건너뜀")
        (self.dir / "pic.png").write_bytes(png(300, 200))
        r, out = self.build(PAGE1 + PAGE2 + PAGE3)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("images 2", r.stdout)
        with zipfile.ZipFile(out) as z:
            fig = z.read("BinData/image2.png")
        w, h = struct.unpack(">II", fig[16:24])
        self.assertAlmostEqual(w / h, 135 / 39.8, delta=0.1, msg="그림이 .im 틀(135mm×39.8mm)대로 잘려야 함")
        if not has_kordoc():
            self.skipTest("kordoc이 없어 verify를 건너뜀")
        v = py(VERIFY, self.dir / "doc.html", out)
        self.assertEqual(v.returncode, 0, v.stdout + v.stderr)
        self.assertIn("없는 것 0개", v.stdout)

    def test_verify_reports_missing_text(self) -> None:
        if not has_kordoc():
            self.skipTest("kordoc이 없어 verify를 건너뜀")
        body = PAGE1.replace('<p class="no">- 1 -</p></div>', '<p class="o"><span class="mk"></span>지워질 문장은 이것임</p></div>')
        r, out = self.build(body)
        self.assertEqual(r.returncode, 0, r.stderr)
        cut = self.dir / "cut.hwpx"
        with zipfile.ZipFile(out) as zin, zipfile.ZipFile(cut, "w", zipfile.ZIP_DEFLATED) as zout:
            for info in zin.infolist():
                data = zin.read(info)
                if info.filename == "Contents/section0.xml":
                    self.assertIn("지워질 문장은 이것임".encode(), data)
                    data = data.replace("지워질 문장은 이것임".encode(), "".encode())
                zout.writestr(info, data)
        v = py(VERIFY, self.dir / "doc.html", cut)
        self.assertEqual(v.returncode, 1, v.stdout + v.stderr)
        self.assertIn("빠짐: 지워질 문장은 이것임", v.stdout)

    def test_source_line_break_becomes_one_space(self) -> None:
        r, out = self.build(PAGE1.replace('<p class="no">', '<p class="o"><span class="mk"></span>\n  첫째 낱말\n  둘째 낱말\n</p><p class="no">'))
        self.assertEqual(r.returncode, 0, r.stderr)
        with zipfile.ZipFile(out) as z:
            sec = z.read("Contents/section0.xml").decode("utf-8")
        self.assertIn("<hp:t>첫째 낱말 둘째 낱말</hp:t>", sec)

    def test_refuses_to_overwrite_source(self) -> None:
        src = self.dir / "doc.html"
        src.write_text(document(PAGE1), encoding="utf-8")
        r = py(BUILD, src, src)
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(src.read_text(encoding="utf-8"), document(PAGE1))

    def test_unknown_block_fails_loudly(self) -> None:
        r, _ = self.build(PAGE1.replace('<p class="no">', '<div class="zzz">모르는 상자</div><p class="no">'))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("처리 못 한 블록", r.stderr)

    def test_unknown_inline_fails_loudly(self) -> None:
        r, _ = self.build(PAGE1.replace("요약 안 항목", "요약 안 <i>기울임</i> 항목"))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("처리 못 한 글 속 요소", r.stderr)

    def test_merged_cells_fail_loudly(self) -> None:
        r, _ = self.build(PAGE1.replace("<th>구분</th><th>내용</th>", '<th colspan="2">합친 머리</th>'))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("칸 합치기", r.stderr)


if __name__ == "__main__":
    unittest.main()
