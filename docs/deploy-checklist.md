# 배포 전 백업 · 배포 후 롤백 절차 (feature/research-steps → main)

## 1. 배포 전 백업 (DB를 바꾸지 않는 방법 우선)
1. Production에 로그인 → 연구 설정 → **데이터 백업 · 복원 → 전체 백업(JSON)** 을 내려받는다.
   - 프로젝트·자료 204편(관점·서지 포함)·분석 결과·집필 원고가 들어간다. API 키·로그인 정보는 없다.
   - 종합 분석 본문을 불러오지 못한 건수가 안내되면 그 수를 기록한다.
2. 원문·PDF 원본: 원문 텍스트는 Supabase 비공개 Storage, PDF 원본은 각 기기 IndexedDB와 본인 Drive에 있다. 배포는 이들을 건드리지 않는다.
3. (선택, 운영자) Supabase 대시보드에서 프로젝트의 자동 백업 상태를 확인한다.
   - `supabase/manual/backup-user-state.sql`은 옛 단일 테이블(`ai_wiki_user_state`)만 복사한다. 변경분 저장으로 전환된 계정의 데이터(`ai_wiki_user_meta`, `ai_wiki_materials`)는 담지 않으므로, 이 SQL만으로는 백업이 되지 않는다.

## 2. 배포
- 병합 직전에 `src/pages/Privacy.tsx`의 `PRIVACY_EFFECTIVE_DATE`에 실제 배포일('YYYY-MM-DD')을 넣어 커밋한다 (개인정보처리방침 시행일).
- `origin/main`이 `6fe42e7`인지, 브랜치가 main 위에 fast-forward 가능한지 확인 → main fast-forward → 일반 push.
- Vercel Production 완료 후: 새 번들 이름, Supabase 주소(`rxymdtdeqtrxuscbbjpw`), `/api/claude` 비로그인 401 확인.

## 3. 롤백
- 대상: 직전 Production 배포(`6fe42e7`). Vercel → Deployments → 해당 배포 → **Promote to Production**(Instant Rollback). 코드 되돌림 커밋이나 force push는 하지 않는다.
- 주의: 이전 코드는 새로 생긴 필드를 모른다. 롤백 뒤 저장이 한 번 일어나면 아래 기록이 서버에서 사라진다 (기존 자료·원고 본문·분석은 그대로).
  - 원고: 이전 버전·승인 대기 수정안·통합 검토 결과·분량 목표·장 완료 표시
  - 자료: Drive PDF 매칭 연결, OCR 출처 기록 / 프로젝트: 연구 문제
- 그 기록이 필요하면 롤백 직후 **저장하기 전에** 새 버전에서 받아 둔 JSON 백업으로 다시 배포 후 복원한다.
- 데이터 자체를 되돌려야 할 때만 JSON 백업 복원을 쓴다 (복원은 백업 이후 변경을 덮어쓴다).
