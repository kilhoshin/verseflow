# VerseFlow

> 목회자·사역자가 설교와 PPT를 준비할 때, 가장 빠르게 성경을 대조·탐색하고
> **출처가 포함된 본문을 원클릭으로 복사**하는 초경량 웹 서비스.

빌드 도구 없는 순수 정적 웹앱입니다. 서버 비용 $0, 첫 방문 이후 100% 오프라인 동작.

```bash
npm run data    # 성경 데이터 내려받기 & 가공 (최초 1회, 약 30초)
npm run dev     # http://localhost:4173
```

---

## 구현된 기능

### ① 다국어 병렬 뷰어

번역본을 자유롭게 열고 닫으며 최대 6개까지 대조합니다.

**스크롤 동기화는 스크립트가 아니라 레이아웃으로 해결했습니다.** 한 절이 CSS Grid의
한 행(row)이고 각 번역본이 그 행의 셀이므로, 절 위치가 어긋날 수 없고 스크롤
이벤트를 흉내 낼 필요도 없습니다. 실제로 6개 번역본 중 98.6%의 장(1,189장 중
1,172장)이 절 수까지 완전히 일치하며, 어긋나는 절은 `—`로 표시됩니다.

화면이 좁아지면(760px 이하) 컬럼이 자동으로 세로 적층되고 각 본문에 번역본
라벨이 붙습니다.

### ② 스마트 복사

절을 클릭(범위 선택은 Shift+클릭 또는 드래그)하면 하단에 복사 독이 뜹니다.

| 형식 | 결과 |
| --- | --- |
| **출처 포함** | `"하나님이 세상을…" (요한복음 3:16 개역한글)` |
| **본문만** | `하나님이 세상을…` |
| **절번호** | `16 하나님이 세상을…` |

한영 병기 상태에서 복사하면 각 번역본이 **자기 언어의 책 이름**으로 인용됩니다:

```
"그 일 후에 하나님이 아브라함을 시험하시려고…" (창세기 22:1-3 개역한글)
"Some time later God tested Abraham and said to him…" (Genesis 22:1-3 BSB)
```

연속되지 않은 절을 골라도 인용이 `창세기 22:1-3, 7` 처럼 자동으로 묶입니다.

### ③ 인터랙티브 관련 성구

절 번호 옆 🔗 아이콘에 **마우스를 올리기만 하면** 관련 성구가 말풍선으로 뜹니다.
현재 첫 번째 컬럼 언어로 본문 미리보기까지 함께 표시합니다.

팝업의 성구를 클릭하면 **새 탭**이 열리는데 — 핵심은 여기입니다 —
기존 창의 번역본 구성이 그대로 복제됩니다. 개역한글+BSB로 보고 있었다면
새 탭도 개역한글+BSB 2열로 열리고 해당 절이 하이라이트됩니다.
기존 창의 설교 준비 맥락은 전혀 건드리지 않습니다.

### ④ 초고속 검색 (`Ctrl` + `K`)

- **주소 바로가기** — `요 3:16` · `창1` · `고전 13:4-7` · `요 3장 16절` ·
  `jn 3:16` · `1 corinthians 13` · `約翰福音 3` · `Juan 3:16`
  (한국어 축약어, 영어 약어, 그리고 열려 있는 모든 번역본의 원어 책 이름을 인식)
- **키워드 검색** — 실시간 전문 검색. `"독생자를 주셨으니"` 처럼 따옴표로 묶으면
  정확한 구절 검색, 띄어쓰기로 나열하면 AND 검색.
- `Enter` 이동 · `Ctrl`+`Enter` 새 탭

---

## URL 설계

모든 화면 상태가 쿼리스트링에 담기므로, 새 탭·북마크·공유가 전부 상태를 보존합니다.

```
/?book=GEN&chapter=22&verse=2&langs=krv,bsb&columns=2
```

| 파라미터 | 의미 |
| --- | --- |
| `book` | USFM 3글자 코드 (`GEN`, `JHN`, `1CO`…) 또는 1–66 순번 |
| `chapter` | 장 |
| `verse` | 로딩 시 자동 스크롤 & 하이라이트할 절 |
| `langs` | 번역본 id를 컬럼 순서대로 (`krv,bsb,cuv`) |
| `columns` | 레이아웃 유지용 컬럼 수 |

Vercel에서는 `/read?...` 경로도 같은 화면으로 동작합니다 (`vercel.json` 리라이트).

---

## 데이터

모두 저작권 프리 본문입니다. `public/data/` 에 정적 JSON으로 들어갑니다 (약 28MB).

| id | 번역본 | 언어 | 라이선스 | 출처 |
| --- | --- | --- | --- | --- |
| `krv` | 개역한글판 | 한국어 | Public Domain | getbible.net v2 |
| `bsb` | Berean Standard Bible | English | **CC0** | bolls.life |
| `web` | World English Bible | English | Public Domain | getbible.net v2 |
| `kjv` | King James Version | English | Public Domain | getbible.net v2 |
| `cuv` | 聖經和合本 (1919) | 中文 | Public Domain | getbible.net v2 |
| `rvr` | Reina-Valera 1909 | Español | Public Domain | getbible.net v2 |

상호참조는 [OpenBible.info Cross References](https://www.openbible.info/labs/cross-references/) (CC-BY)
34만 건에서 득표수 기준 상위 16개씩, 총 **285,978건**을 추렸습니다.

### 데이터 재생성

```bash
npm run data                          # 전체
node tools/build-data.mjs --only=krv   # 특정 번역본만
node tools/build-data.mjs --skip-xref  # 상호참조 제외
```

원본 다운로드는 `.cache/` 에 남으므로 재실행이 즉시 끝납니다.
`.cache/` 는 gitignore 대상이고, 가공 결과인 `public/data/` 는 **커밋해야 합니다**
(빌드 단계 없이 그대로 배포되는 정적 자산입니다).

---

## 오프라인 동작

두 겹으로 캐시합니다.

1. **IndexedDB** (`assets/js/store.js`) — 읽은 장·상호참조·매니페스트를 저장.
   RAM → IndexedDB → 네트워크 순으로 조회하며, 동시 요청은 합쳐집니다.
2. **Service Worker** (`sw.js`) — 앱 셸은 stale-while-revalidate,
   `data/**` 는 내용이 불변이므로 cache-first.

IndexedDB를 못 쓰는 환경(시크릿 모드 등)에서는 메모리 캐시로 조용히 강등되고
앱은 그대로 동작합니다.

---

## 배포

### Vercel

```bash
vercel --prod
```

`vercel.json` 이 `public/` 을 출력 디렉터리로 지정하고, `/read` 리라이트와
`data/**` 의 1년 immutable 캐시 헤더를 설정합니다. 빌드 명령은 없습니다.

### GitHub Pages

`public/` 디렉터리를 그대로 배포하면 됩니다 (Actions의 `upload-pages-artifact`
경로를 `public` 으로 지정). 서브패스(`/repo-name/`)에 올려도 모든 경로가
상대 경로라 그대로 동작합니다.

---

## 단축키

| 키 | 동작 |
| --- | --- |
| `Ctrl`+`K` 또는 `/` | 검색 |
| `←` `→` | 이전 / 다음 장 (책 경계를 넘어감) |
| `Ctrl`+`C` | 선택한 절을 출처와 함께 복사 |
| `Ctrl`+`A` | 현재 장 전체 선택 |
| `Esc` | 선택 해제 / 창 닫기 |
| `T` | 다크 · 라이트 전환 |
| `?` | 도움말 |

본문 위에서 마우스로 실제 텍스트를 드래그해 선택한 경우, `Ctrl`+`C` 는 브라우저
기본 복사에 양보합니다.

---

## 구조

```
public/
  index.html
  sw.js                    서비스 워커
  manifest.webmanifest     PWA
  assets/
    styles.css             디자인 토큰 · 전체 스타일
    js/
      app.js               컨트롤러 (렌더 · 이벤트 · 선택 · 팝업 · 팔레트)
      data.js              RAM → IndexedDB → 네트워크 3단 데이터 접근
      state.js             URL ↔ 상태 직렬화, localStorage 환경설정
      refs.js              주소 파싱 (요 3:16 / jn 3:16 / 約翰福音 3) · 인용 포맷
      search.js            전문 검색 · 하이라이트
      store.js             IndexedDB 래퍼
      copy.js              클립보드 포맷팅
  data/
    manifest.json          번역본 · 책 메타데이터
    <trans>/<1-66>.json    [[ "1절", "2절", … ], …]
    xref/<1-66>.json       { "장.절": [[책, 장, 시작절, 끝절?], …] }
tools/
  books.mjs                66권 정경 메타데이터 · 약어 테이블
  build-data.mjs           데이터 수집 · 가공
  serve.mjs                의존성 없는 로컬 정적 서버
vercel.json
```

프레임워크도 번들러도 없습니다. `public/` 을 그대로 서빙하면 끝입니다.
