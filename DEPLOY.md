# Cosmetic Box v0.3 배포 가이드

## 배포 전에 딱 한 가지
이 폴더의 `config.js`는 자리표시자입니다.
로컬에서 정상 로그인되는 **현재 사용 중인 `config.js`** 로 반드시 교체하세요.

## GitHub Pages 권장 구조
리포지토리 루트에 아래 파일을 둡니다.

- `.nojekyll`
- `index.html`
- `styles.css`
- `app.js`
- `config.js` ← 로컬에서 정상 작동 중인 파일

아래 파일은 보관용이며 사이트 실행에는 필수가 아닙니다.

- `README.md`
- `DEPLOY.md`
- `config.example.js`
- `supabase-setup.sql`

## GitHub Pages 켜기
1. GitHub에서 새 저장소를 만듭니다.
2. 위 파일을 저장소 루트에 업로드합니다.
3. **Settings → Pages** 로 이동합니다.
4. **Build and deployment → Source → Deploy from a branch** 를 선택합니다.
5. Branch는 `main`, Folder는 `/(root)`를 선택하고 Save 합니다.
6. 배포된 Pages 주소에서 로그인합니다.

## 배포 후 확인
- 첫 번째 계정 로그인 가능
- 첫 번째 계정의 기존 화장품/위시리스트 표시
- 이미지 표시
- 새 화장품 + 이미지 업로드
- 로그아웃 후 두 번째 계정 로그인
- 첫 번째 계정 데이터가 두 번째 계정에서 보이지 않음
- 두 번째 계정 데이터도 첫 번째 계정에서 보이지 않음
- 모바일에서 로그인/등록/검색/수정/삭제 가능

## 캐시
`index.html`에서 CSS/JS/config에 `?v=0.3.0` 버전 문자열을 붙였습니다.
파일을 바꾼 뒤 GitHub Pages에 예전 코드가 남아 보이면 `Ctrl + Shift + R`로 강력 새로고침하세요.

## 보안 메모
`config.js`에는 Supabase Project URL과 Publishable Key만 넣습니다.
`service_role` 또는 secret key는 절대 넣지 마세요.
RLS가 켜져 있어야 사용자 데이터가 계정별로 분리됩니다.
