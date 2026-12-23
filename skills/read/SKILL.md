---
name: read
description: 'HWP·HWPX·PDF·DOCX·XLSX(와 이미지 OCR) 문서를 kordoc으로 마크다운으로 바꿔 읽는다. 표는 마크다운 표로, 칸 합치기(rowspan)는 HTML 표로 살린다. 쓸 때: 한글 파일(.hwp·.hwpx)이나 오피스·PDF 문서를 읽고 요약·인용·대조할 때.'
---

# 문서 읽기(kordoc)

한글·오피스 문서는 **kordoc**(npm)으로 마크다운으로 바꿔서 읽는다.

## 읽기

받은 파일은 작업 폴더(임시 폴더)에 따로 복사해서 변환한다. 원본 폴더에 결과를 만들지 않는다.

```bash
node "${CLAUDE_PLUGIN_ROOT}/lib/kordoc.mjs" "<파일.hwp>" -o "<임시 폴더>/out.md"   # HWP3~5, HWPX, PDF, XLSX, DOCX, 이미지(OCR)
node "${CLAUDE_PLUGIN_ROOT}/lib/kordoc.mjs" a.hwp b.pdf -d "<임시 폴더>"   # 여러 파일
```

그다음 `out.md`를 Read로 읽는다.

- 표를 마크다운 표로, 칸 합치기(rowspan)는 HTML 표로 살린다. `--format chunks`(RAG용), `-p 1-3`(쪽 범위)도 있다.
- 진행 메시지를 없애려면 `--silent`, 그림 파일을 뽑지 않으려면 `--no-images`.
- 쪽 모양(배치·그림)을 봐야 하면 `node "${CLAUDE_PLUGIN_ROOT}/lib/kordoc.mjs" render "<파일.hwpx>" --format png -d "<임시 폴더>" --pages 1-2` 뒤 Read로 그림을 본다.
- HWPX 구조가 맞는지는 `node "${CLAUDE_PLUGIN_ROOT}/lib/kordoc.mjs" validate "<파일.hwpx>"`로 본다.

## 준비물

- Node.js 20 이상이 있어야 한다. `node --version`이 없거나 20보다 낮으면 사용자에게 한 번 묻고 깐다: Windows `winget install OpenJS.NodeJS.LTS`, mac `brew install node`, 둘 다 안 되면 https://nodejs.org 설치 파일. 깐 뒤에도 `node`가 안 보이면 Claude Code를 새로 연다.
- kordoc은 처음 부를 때 `~/.cache/hangul-docs`에 저절로 받는다(npm, 약 400MB). 몇 분 걸릴 수 있으니 첫 명령은 시간 제한을 10분으로 넉넉히 주고, 받는 중이라고 사용자에게 알린다. 따로 깔지 않는다.
- 이미지·스캔 문서를 OCR로 읽으면 처음 한 번 huggingface.co에서 모델을 더 받는다.

## 하지 않는 것

- 예전 방법 hwp5txt(pyhwp)는 표 내용을 `<표>`로 버려서 쓰지 않는다.
- HWPX 글자 고치기는 patch보다 압축 안 XML을 직접 치환하는 쪽이 안전하다(문단 수가 바뀌면 patch가 깨진다).
- report HTML을 HWPX로 만드는 일은 hwpx 스킬(`hangul-docs:hwpx`)이 한다.
