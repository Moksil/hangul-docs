---
name: read
description: 'HWP·HWPX·PDF·DOCX·XLSX(와 이미지 OCR) 문서를 kordoc으로 마크다운으로 바꿔 읽는다. 표는 마크다운 표로, 칸 합치기(rowspan)는 HTML 표로 살린다. 쓸 때: 한글 파일(.hwp·.hwpx)이나 오피스·PDF 문서를 읽고 요약·인용·대조할 때.'
---

# 문서 읽기(kordoc)

한글·오피스 문서는 **kordoc**(npm)으로 마크다운으로 바꿔서 읽는다.

## 읽기

받은 파일은 작업 폴더(임시 폴더)에 따로 복사해서 변환한다. 원본 폴더에 결과를 만들지 않는다.

```bash
kordoc "<파일.hwp>" -o "<임시 폴더>/out.md"   # HWP3~5, HWPX, PDF, XLSX, DOCX, 이미지(OCR)
kordoc a.hwp b.pdf -d "<임시 폴더>"           # 여러 파일
```

그다음 `out.md`를 Read로 읽는다.

- 표를 마크다운 표로, 칸 합치기(rowspan)는 HTML 표로 살린다. `--format chunks`(RAG용), `-p 1-3`(쪽 범위)도 있다.
- 진행 메시지를 없애려면 `--silent`, 그림 파일을 뽑지 않으려면 `--no-images`.
- 쪽 모양(배치·그림)을 봐야 하면 `kordoc render "<파일.hwpx>" --format png -d "<임시 폴더>" --pages 1-2` 뒤 Read로 그림을 본다.
- HWPX 구조가 맞는지는 `kordoc validate "<파일.hwpx>"`로 본다.

## kordoc 찾기·깔기

- PATH에 없으면 `~/.local`에 깔려 있는지 본다. mac·linux는 `~/.local/bin/kordoc`이라 `export PATH="$HOME/.local/bin:$PATH"` 뒤 쓴다. Windows npm은 bin 폴더 없이 `%USERPROFILE%\.local\kordoc.cmd`에 둔다.
- 깔 때: 사용자에게 알리고 `npm install -g --prefix "$HOME/.local" kordoc@4.26.3`. Node.js 20 이상이 있어야 한다. 다른 판을 쓰려면 `npm audit`과 GitHub 보안권고를 보고 고른다.
- 설치 때 onnxruntime-node postinstall이 npm allow-scripts에 막혀 안 돌아도 HWP·HWPX·PDF 변환은 된다.

## 하지 않는 것

- 예전 방법 hwp5txt(pyhwp)는 표 내용을 `<표>`로 버려서 쓰지 않는다.
- HWPX 글자 고치기는 patch보다 압축 안 XML을 직접 치환하는 쪽이 안전하다(문단 수가 바뀌면 patch가 깨진다).
- report HTML을 HWPX로 만드는 일은 hwpx 스킬(`hangul-docs:hwpx`)이 한다.
