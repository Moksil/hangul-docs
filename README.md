# hangul-docs

한국 공공기관·회사에서 쓰는 한글(HWP) 문서를 Claude Code에서 읽고 만드는 스킬 세 개입니다. 한글 프로그램 없이 돌아갑니다.

*Three Claude Code skills for Korean office documents: read HWP, HWPX, PDF, DOCX and XLSX files as Markdown, write an A4 HTML report that looks like a Hangul (HWP) document, and convert that report to HWPX. The skills and their output are in Korean.*

| 스킬 | 하는 일 |
| --- | --- |
| `read` | HWP·HWPX·PDF·DOCX·XLSX와 이미지를 마크다운으로 바꿔 읽습니다. 표도 살립니다. |
| `report` | 한글로 만든 보고서처럼 보이는 A4 HTML을 만듭니다. 쪽 넘침과 짧게 끊긴 줄을 크롬으로 잽니다. |
| `hwpx` | `report`로 만든 HTML을 HWPX로 옮기고, 다시 읽어 빠진 글이 없는지 확인합니다. |

## 쓰는 예

- "이 공고문.hwp 읽고 신청 자격만 정리해 줘"
- "이 내용을 한글 보고서 모양으로 만들어 줘"
- "방금 만든 보고서를 한글 파일로 바꿔 줘"

`hwpx`는 `report`의 `template.html` 꼴 HTML만 옮깁니다. 일반 웹 페이지는 옮기지 못하고, 모르는 요소를 만나면 멈춥니다.

## 필요한 것

| 프로그램 | 쓰는 곳 | 비고 |
| --- | --- | --- |
| Python 3.9 이상 | `report`, `hwpx` | 표준 라이브러리만 씁니다. |
| Google Chrome | `report`, 그림이 든 `hwpx` | 다른 곳에 깔았거나 Edge를 쓰려면 환경변수 `CHROME`에 실행 파일 경로를 넣습니다. |
| [kordoc](https://github.com/chrisryugj/kordoc) | `read`, `hwpx` 확인 | 다른 사람이 만든 MIT 라이선스 npm 패키지입니다. Node.js 20 이상이 있어야 합니다. |

kordoc은 플러그인에 들어 있지 않으니 직접 깝니다. 아래는 이 플러그인을 시험한 판입니다.

```bash
npm install -g --prefix "$HOME/.local" kordoc@4.26.3
```

Windows PowerShell에서는 이렇게 칩니다.

```powershell
npm install -g --prefix "$HOME\.local" kordoc@4.26.3
```

휴먼명조와 HY헤드라인M 글꼴은 들어 있지 않습니다. 이 글꼴이 없는 PC에서는 비슷한 글꼴로 보이고 줄 바꿈이 달라질 수 있습니다.

## 설치

Claude Code 2.1.275 이상에서 한 줄로 설치합니다.

```
/plugin install hangul-docs --marketplace Moksil/hangul-docs
```

그보다 낮은 버전에서는 두 줄로 나눠 칩니다.

```
/plugin marketplace add Moksil/hangul-docs
/plugin install hangul-docs@hangul-docs
```

설치한 뒤 `/reload-plugins`를 치거나 Claude Code를 새로 열면 쓸 수 있습니다. 새 버전은 자동으로 받지 않습니다. `/plugin`의 Marketplaces 탭에서 자동 업데이트를 켜거나, 터미널에서 이렇게 받습니다.

```bash
claude plugin marketplace update hangul-docs
claude plugin update hangul-docs@hangul-docs
```

## 데이터와 외부 통신

- 이 플러그인의 스크립트는 문서를 밖으로 보내지 않습니다. 서버도 사용 기록 수집도 없습니다. 변환은 모두 PC 안에서 합니다.
- Claude가 읽은 문서 내용은 Claude Code의 다른 대화처럼 Claude에게 전달됩니다.
- kordoc은 이미지나 스캔 문서를 OCR로 읽을 때 처음 한 번 huggingface.co에서 모델을 내려받습니다. 문서를 올리지는 않습니다. 환경변수 `KORDOC_OFFLINE=1`을 넣으면 이 접속도 막습니다.
- kordoc을 깔 때는 npm 저장소에 접속합니다.
- 크롬은 보고서 HTML을 열 때 씁니다. 템플릿은 외부 주소를 부르지 않지만, HTML에 외부 그림 주소를 넣으면 크롬이 그 주소에 접속합니다.

## PC에서 실행하는 것

- `report`는 다 쓴 HTML을 크롬에 띄웁니다. mac에서는 AppleScript로 크롬의 탭 주소를 살펴 같은 파일 탭을 새로고침하고, 같은 파일의 중복 탭은 닫습니다. 처음에 macOS가 크롬 제어 권한을 물을 수 있습니다.
- `report`의 줄 검사와 `hwpx`의 그림 넣기는 화면 없는 크롬을 잠깐 실행합니다. 임시 파일은 끝나면 지웁니다.
- 결과 파일은 정한 폴더에만 씁니다.

## 시험

```bash
python3 -I tests/test_chrome.py
python3 -I tests/test_hwpx.py
```

크롬이나 kordoc이 없으면 그것이 필요한 시험은 건너뛰고 까닭을 보여 줍니다.

## 라이선스

MIT. `LICENSE` 파일을 보세요.
