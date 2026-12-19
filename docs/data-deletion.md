# 회원 탈퇴·완전 삭제 요청 처리 (운영자 수동 절차)

개인정보처리방침 4절의 절차를 운영자가 실제로 수행하는 방법이다. 앱에는 탈퇴·완전 삭제 기능이 없다.
이 문서는 절차 기록이며, 아래 SQL은 요청이 왔을 때 Supabase SQL Editor에서 운영자가 직접 실행한다.

## 0. 요청 확인
- 요청 메일 주소가 Supabase `auth.users`의 해당 계정 이메일과 같은지 확인한다. 다르면 처리하지 않고 본인 확인을 요청한다.
- 범위를 확인한다: (a) 계정까지 삭제(탈퇴) / (b) 연구자료만 삭제(계정 유지).
- 삭제 전에 연구자에게 앱의 **전체 백업(JSON)** 을 먼저 받아 두라고 안내한다. 삭제 후에는 복구할 수 없다.

## 1. 대상 확인 (읽기 전용)
```sql
select id, email, created_at from auth.users where email = 'REPLACE_WITH_EMAIL';
-- 이하 :uid 는 위 id
select count(*) from public.ai_wiki_materials where user_id = :uid;          -- 자료 행 (삭제됨 표시 포함)
select count(*) from public.ai_wiki_user_meta  where user_id = :uid;
select count(*) from public.ai_wiki_user_state where user_id = :uid;          -- 옛 단일 저장 행
select count(*) from storage.objects where bucket_id = 'ai-wiki-fulltext' and name like :uid || '/%';
```

## 2. Storage 파일 삭제 (먼저)
- 버킷 `ai-wiki-fulltext`의 `<user_id>/` 폴더 전체: 원문(`<user_id>/<material_id>.json`)과 종합 분석(`<user_id>/synthesis/...`).
- DB 행을 지워도 Storage 파일은 자동으로 지워지지 않는다. Supabase 대시보드 → Storage → `ai-wiki-fulltext` → 해당 폴더 선택 → 삭제(또는 Storage API로 목록 조회 후 remove). `storage.objects` 행을 SQL로 직접 지우지 않는다(실제 파일이 남을 수 있음).

## 3. DB 삭제
- (a) 탈퇴: 대시보드 → Authentication → Users → 해당 사용자 삭제. `ai_wiki_user_state`, `ai_wiki_user_meta`, `ai_wiki_materials`는 `on delete cascade`로 함께 지워진다.
- (b) 자료만 삭제(계정 유지): 연구자의 브라우저 탭을 모두 닫게 한 뒤 아래를 실행한다. 열린 탭이 있으면 이 기기 사본으로 다시 저장될 수 있다.
```sql
begin;
delete from public.ai_wiki_materials where user_id = :uid;
delete from public.ai_wiki_user_meta  where user_id = :uid;
delete from public.ai_wiki_user_state where user_id = :uid;
commit;
```
- 1단계 조회를 다시 실행해 모두 0인지 확인한다.

## 4. 운영자 백업 사본
- `ai_wiki_backup` 스키마의 백업 테이블(예: `user_state_20261108`, `user_state_pre_restore`)에 그 계정 행이 있으면 지운다.
```sql
delete from ai_wiki_backup.user_state_20261108   where user_id = :uid;
delete from ai_wiki_backup.user_state_pre_restore where user_id = :uid;
```
- 운영자가 내려받아 둔 JSON 백업 파일이 있으면 함께 지운다.
- Supabase 자체 자동 백업은 운영자가 지울 수 없다. 해당 서비스의 보관 주기에 따라 사라진다(방침에 명시).

## 5. 운영자가 지울 수 없는 것 (연구자에게 안내)
- **브라우저 저장소**: IndexedDB(앱 데이터 사본·원문·PDF 원본·종합 분석·OCR 캐시), localStorage, sessionStorage → 연구자가 브라우저의 사이트 데이터 삭제로 지운다. 쓰던 모든 기기에서 해야 한다.
- **Google Drive**: 연구자 본인 Drive의 ‘AI WIKI’ 폴더와 매칭한 PDF는 연구자 소유다. 연구자가 Drive에서 직접 지운다. 앱 접근 권한은 Google 계정 → 보안 → 타사 앱 연결에서 해제할 수 있다.
- **Anthropic·KCI 등 외부 서비스**: 각 서비스가 받은 요청 기록은 해당 서비스 정책을 따른다(연구자 본인 키로 보낸 요청).

## 6. 회신
- 처리한 항목(Storage 파일 수, DB 행 수, 백업 사본)과 연구자가 직접 지워야 할 항목(브라우저·Drive)을 메일로 회신한다.
