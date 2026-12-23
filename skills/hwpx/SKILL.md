---
name: hwpx
description: 'report 스킬로 만든 한글풍 A4 HTML 보고서를 HWPX(한글 파일)로 옮기고, 거꾸로 읽어 빠진 글이 없는지 확인한다. 흐름도(svg.seq)와 그림(.fig)은 크롬으로 찍어 PNG로 넣는다. 쓸 때: report HTML을 "HWPX로", "한글 파일로", "hwp로" 달라고 할 때. report 꼴이 아닌 HTML(웹 페이지 등)은 옮기지 못한다.'
---

# HTML → HWPX

`build_hwpx.mjs`가 report 스킬의 `template.html` 꼴 HTML을 HWPX로 옮기고, `verify.mjs`가 그 HWPX를 kordoc으로 다시 읽어 HTML의 글이 다 들어갔는지 견준다.

## 흐름

1. 결과 이름은 원본 HTML과 같은 폴더·같은 이름의 `.hwpx`로 한다. 그 이름의 파일이 이미 있으면 사용자가 한글에서 고친 파일일 수 있으니 덮어쓰지 않고, 덮어쓸지 새 이름으로 할지 사용자에게 묻는다.
2. 옮기기:
   ```bash
   node "${CLAUDE_SKILL_DIR}/build_hwpx.mjs" "<원본.html>" "<결과.hwpx>" ["제목"]
   ```
   - 마지막 줄이 `ok <결과> paras … images N`이어야 한다. N은 흐름도와 그림 수다.
   - 제목을 주면 1쪽 제목 띠의 글을 그것으로 바꾼다(HTML 제목이 한글에서 두 줄로 넘칠 때 줄인 제목).
   - 흐름도·그림이 있으면 크롬이나 Edge가 있어야 한다. 못 찾으면 환경변수 `CHROME`에 실행 파일 경로를 넣는다.
3. 확인:
   ```bash
   node "${CLAUDE_SKILL_DIR}/verify.mjs" "<원본.html>" "<결과.hwpx>" ["제목"]
   ```
   - `구조 검증 통과`와 `HWPX에 없는 것 0개`가 나와야 끝난다. build에 제목을 줬으면 여기에도 같은 제목을 준다.
   - 종료 코드 1이면 `빠짐:` 줄의 글이 HWPX에 없다. 변환기가 그 요소를 버린 것이니 `build_hwpx.mjs`를 고치거나, 고칠 수 없으면 사용자에게 빠진 글을 알린다. 빠진 채로 넘기지 않는다.
4. 쪽 모양은 모양을 바꿨을 때만 본다: `node "${CLAUDE_PLUGIN_ROOT}/lib/kordoc.mjs" render "<결과.hwpx>" --format png -d "<임시 폴더>" --pages 1-3` 뒤 Read로 그림을 본다. 본 뒤 지운다.
   - kordoc 그리기는 한글 프로그램과 글꼴·줄 바꿈이 달라 쪽이 하나쯤 밀릴 수 있다. 쪽 나눔은 report 스킬의 `check.mjs`(HTML) 값을 기준으로 한다.
5. 사용자에게 결과 경로, 그림 수, verify 결과를 알리고, 한글 프로그램에서 열어 마지막으로 봐 달라고 한다. 이 스킬은 한글 프로그램 없이 파일을 만든다.

## 옮기는 요소

- 블록: `.title`, `.lead`, `.by`(작성 부서·날짜, 오른쪽), `.unit`(표 단위, 오른쪽), `h2`, `h3`, `p.o`·`p.d`·`p.k`, `p.no`(쪽번호는 HWPX가 스스로 매김), `table`(`t1`·`cmp`·`pol`, `tr.key`, `td.c`, `colgroup`의 % 폭), `.sum`, `.map`(`.cap`·`.ar`), `.raw`(`.at` `data-k`, `.ln`·`.ln.p`·`.ln.sub`, `.n`, `w2`, `.ln` 밖에 바로 쓴 원문), `svg.seq`, `.fig`(`.im` 자르기 틀 또는 `img`, 아래 `p.k`), `.att`(`.al`, `ol > li`, `.an`), `.ref`(`.rn`·`.rt`).
- 글 속: `b`, `u`, `br`(같은 문단 안 줄 바꿈), `.em`, `.bd.ok`·`.bd.ck`, `.lb`(콜론 맞춤 라벨), `.nw`(줄 안 바뀌게, 묶음 빈칸), `.mk`·`.dm`(기호, 변환기가 다시 그림).
- 모르는 블록·글 속 요소와 칸 합치기(`rowspan`·`colspan`)는 버리지 않고 `처리 못 한 …`으로 멈춘다. 그때는 HTML을 위 꼴로 바꾸거나, `build_hwpx.mjs`에 그 요소를 더하고 `tests/hwpx.test.mjs`의 합성 문서에도 넣는다.
- 흐름도와 그림은 크롬이 HTML에 그린 그대로 3배 해상도 PNG로 찍어 넣는다. `.im`의 `overflow:hidden` 자르기도 찍힌 모양에 그대로 들어간다. 그림 파일은 HTML 폴더 기준 상대 경로로 둔다.
- 흐름도 안의 글은 그림으로 들어가 verify가 견주지 않는다(몇 자인지만 찍는다).
- 글꼴·크기·여백은 `template.html` 값으로 고정이다. 보고서에서 CSS를 바꿨으면(예: 본문 글꼴) HWPX는 그것을 따라가지 않는다.

## 준비물

- Node.js 20 이상이 있어야 한다. `node --version`이 없거나 20보다 낮으면 사용자에게 한 번 묻고 깐다: Windows `winget install OpenJS.NodeJS.LTS`, mac `brew install node`, 둘 다 안 되면 https://nodejs.org 설치 파일. 깐 뒤에도 `node`가 안 보이면 Claude Code를 새로 연다.
- verify와 render가 쓰는 kordoc은 처음 부를 때 저절로 받는다(npm, 약 400MB). 첫 verify는 시간 제한을 10분으로 넉넉히 준다.

## 변환기를 고친 뒤

```bash
node --test "${CLAUDE_PLUGIN_ROOT}/tests/chrome.test.mjs" "${CLAUDE_PLUGIN_ROOT}/tests/hwpx.test.mjs"
```

`hwpx.test.mjs`는 합성 문서로 모든 요소를 옮기고 verify가 0인지, 글을 지운 HWPX에서 verify가 멈추는지, 모르는 요소에서 변환이 멈추는지 본다. 크롬도 Edge도 없으면 그림이 든 시험을 건너뛰고 까닭을 찍는다.
