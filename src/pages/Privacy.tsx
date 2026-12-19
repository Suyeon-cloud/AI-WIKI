import { Card, PageHeader } from '../components/ui';

/**
 * 개인정보처리방침 — 로그인 전후 모두 #privacy로 연다.
 * 현재 배포 코드에서 확인한 처리 내용과 운영자가 확정한 정책만 적는다. 공식 근거로 확인되지 않은 처리 지역 등은 '확정 전 항목'으로 밝힌다.
 * 수동 삭제 절차는 docs/data-deletion.md.
 * 처리 방식이 바뀌면 이 문서와 tests/verify.ts의 17-32 점검을 함께 고친다.
 */
/** 시행일 — 실제 Production 배포일을 배포 직전에 'YYYY-MM-DD'로 넣는다 (비어 있으면 '배포일에 시행'으로 표시) */
export const PRIVACY_EFFECTIVE_DATE = '2026-12-19';
export const PRIVACY_CONTACT = { name: '이수연', email: 'limsu02@hufs.ac.kr' } as const;

export const PRIVACY_SERVICES = ['Google 로그인', 'Supabase', 'Google Drive', 'Anthropic Claude API', 'KCI Open API', 'OpenAlex', 'Vercel', 'jsDelivr (OCR 엔진·언어 데이터)', '브라우저 저장소'] as const;

export function Privacy() {
  return (
    <div className="privacy">
      <PageHeader title="개인정보처리방침" desc="AI-WIKI가 어떤 정보를 어디에 저장하고 어떤 외부 서비스로 보내는지, 현재 서비스 코드 기준으로 설명합니다." />
      <p className="notice small">AI-WIKI는 {PRIVACY_CONTACT.name}이 개인 연구·교육 목적으로 개발·운영하는 웹앱이며, 한국외국어대학교가 공식 운영하는 서비스가 아닙니다.</p>

      <Card title="1. 수집하는 정보와 이용 목적">
        <table className="table compact privacy-table">
          <thead>
            <tr><th>정보</th><th>언제</th><th>목적</th></tr>
          </thead>
          <tbody>
            <tr><td>Google 계정의 이메일, 이름, 프로필 사진 주소</td><td>Google 로그인 시</td><td>본인 확인, 계정별 자료 구분, 화면의 계정 표시</td></tr>
            <tr><td>연구자가 입력·등록한 연구자료 (서지정보, 초록·본문, 연구자 관점·메모, 분석 결과, 집필 원고, 프로젝트 정보)</td><td>앱을 사용할 때</td><td>자료 관리, 분석, 논문 집필, 다른 기기에서 이어서 사용</td></tr>
            <tr><td>논문 원문 텍스트와 PDF 원본</td><td>연구자가 PDF를 등록할 때</td><td>원문 기반 분석, 원본 보관</td></tr>
            <tr><td>OCR 결과 텍스트 (쪽별 인식 결과와 연구자 수정본)</td><td>연구자가 OCR을 실행·수정할 때</td><td>스캔·글자 깨짐 PDF의 원문 만들기. 승인한 결과만 원문으로 저장</td></tr>
            <tr><td>Claude API 키, KCI 인증키 (연구자 본인 키)</td><td>연구자가 입력할 때</td><td>본인 키로 AI 분석·집필, KCI 논문 검색 요청</td></tr>
            <tr><td>Google Drive 접근 토큰</td><td>Drive를 연결할 때</td><td>본인 Drive에 자료·결과물 저장, 선택한 파일 가져오기, 연구자가 고른 폴더의 PDF 열람·제목 매칭</td></tr>
          </tbody>
        </table>
        <p className="muted small">주민등록번호 등 고유식별정보와 결제 정보는 받지 않습니다. 광고·방문 분석 도구는 쓰지 않습니다.</p>
      </Card>

      <Card title="2. 저장 위치">
        <ul className="privacy-list">
          <li><b>Supabase (계정 저장소):</b> 로그인 계정 정보와 연구자료·프로젝트·집필 데이터, 논문 원문 텍스트·종합 분석 결과(비공개 Storage)를 계정별로 저장합니다. 데이터베이스 접근 규칙(RLS)은 로그인한 본인 행·본인 폴더만 읽고 쓰도록 설정되어 있습니다.</li>
          <li><b>Google Drive (연구자 본인 Drive):</b> 연결한 경우에만 본인 Drive의 ‘AI WIKI’ 폴더에 자료 노트·PDF 원본·AI 생성 결과물(HWPX 등)을 저장합니다. 공개 공유 설정은 하지 않습니다. PDF 매칭을 승인하면 해당 Drive 파일의 ID·이름만 자료 정보에 저장하며(열람용), 파일 자체는 옮기거나 복사하지 않습니다.</li>
          <li>
            <b>브라우저 저장소 (이 기기):</b>
            <ul>
              <li>IndexedDB: 앱 데이터 사본, 논문 원문·PDF 원본, 종합 분석 결과, Obsidian 폴더 연결 정보</li>
              <li>IndexedDB (OCR): 쪽별 OCR 결과와 연구자 수정본(작업 중 캐시 — 승인해 원문으로 저장하기 전까지는 이 브라우저에만 있음), Tesseract.js가 내려받은 언어 데이터 캐시</li>
              <li>localStorage: AI 비용·모델 설정, Drive 폴더 위치, Obsidian 하위 폴더 이름, 이전 버전 앱 데이터</li>
              <li>sessionStorage: Google Drive 접근 토큰 (현재 탭에서만, 탭을 닫으면 브라우저가 지움)</li>
            </ul>
          </li>
          <li><b>Claude API 키·KCI 인증키:</b> 현재 탭의 메모리에만 두고 브라우저 저장소·계정 저장소에는 저장하지 않습니다. 새로고침하거나 탭을 닫거나 로그아웃하면 다시 입력해야 합니다.</li>
        </ul>
      </Card>

      <Card title="3. 외부 서비스로 보내는 정보">
        <table className="table compact privacy-table">
          <thead>
            <tr><th>서비스</th><th>보내는 정보</th><th>언제</th></tr>
          </thead>
          <tbody>
            <tr><td>Google (로그인)</td><td>Google 계정 로그인 요청</td><td>로그인할 때</td></tr>
            <tr><td>Supabase</td><td>계정 정보, 연구자료·원문·집필 데이터</td><td>로그인 후 저장·불러오기 때</td></tr>
            <tr><td>Google Drive API</td><td>저장할 파일, 가져올 파일 선택 정보, PDF 매칭 시 연구자가 고른 폴더의 PDF 목록(이름·크기·수정일) 요청, 원문 보기 때 해당 PDF 내용 요청 · 권한: 앱이 만든 파일 관리(drive.file), 파일 읽기(drive.readonly)</td><td>Drive를 연결해 저장·가져오기·PDF 매칭·원문 보기를 할 때</td></tr>
            <tr><td>Anthropic (Claude API)</td><td>연구자 본인 API 키, 분석·집필 요청 내용 (주제·키워드·연구자 관점, 자료의 서지·초록·원문 발췌, 원고 일부) — 앱 서버(Vercel)를 거쳐 전달</td><td>AI 분석·분류·집필을 실행할 때</td></tr>
            <tr><td>KCI Open API</td><td>연구자 본인 KCI 인증키, 검색어 — 앱 서버를 거쳐 전달</td><td>KCI 논문을 검색할 때</td></tr>
            <tr><td>OpenAlex</td><td>논문의 DOI 또는 제목·발행연도 (연구자 계정 정보는 보내지 않음) — 앱 서버에서 조회</td><td>공개 PDF 원문을 찾을 때</td></tr>
            <tr><td>jsDelivr (공개 CDN)</td><td>OCR 엔진(Tesseract.js 실행 파일)과 언어 데이터 파일 요청 — 쪽 이미지·OCR 결과·계정 정보는 보내지 않음 (OCR은 이 브라우저 안에서 처리)</td><td>OCR을 처음 실행할 때, 언어 데이터 캐시가 없을 때</td></tr>
            <tr><td>Vercel</td><td>웹앱 접속과 위 API 중계 요청 (로그인 확인용 Supabase 세션 토큰 포함)</td><td>앱을 사용할 때</td></tr>
          </tbody>
        </table>
        <p className="muted small">앱 서버는 Claude API 키·KCI 인증키를 저장하지 않고 요청마다 전달만 하며, 오류 메시지에도 키를 넣지 않도록 처리합니다. 각 외부 서비스가 받은 정보를 어떻게 보관하는지는 해당 서비스의 정책을 따릅니다.</p>
      </Card>

      <Card title="4. 보관 기간, 삭제와 연구자의 선택">
        <ul className="privacy-list">
          <li><b>보관 기간:</b> 계정 정보와 연구자료는 서비스를 이용하는 동안 보관하며, 삭제를 요청하면 아래 절차로 처리합니다. 자동으로 정해진 기간이 지나 지우는 기능은 없습니다.</li>
          <li><b>앱 안의 삭제(논리적 삭제):</b> 자료를 삭제하면 화면과 앱 데이터에서 빠지고, 계정 저장소에는 ‘삭제됨’ 표시가 남는 방식으로 기록됩니다 (행 자체를 지우지 않음).</li>
          <li><b>완전 삭제·회원 탈퇴:</b> 앱에는 탈퇴·완전 삭제 기능이 없습니다. 아래 문의 이메일로 요청하면 운영자가 확인 후 계정 저장소(Supabase)의 계정·연구자료 행과 원문·종합 분석 파일, 운영자가 만든 백업 사본을 직접 지우고 결과를 회신합니다. Supabase가 자체적으로 보관하는 백업은 해당 서비스의 보관 정책에 따라 사라지며, 운영자가 따로 지울 수 없습니다.</li>
          <li>운영자는 연구자 브라우저에 저장된 데이터와 연구자 본인 Drive의 파일을 지울 수 없습니다. 이들은 연구자가 직접 지웁니다.</li>
          <li>자료의 원문을 삭제하면 이 기기의 원문·PDF 원본과 계정 저장소의 원문 파일을 함께 지웁니다.</li>
          <li>Google Drive에 저장한 파일은 연구자 본인 Drive에 있으며, 앱에서 지우지 않습니다. Drive에서 직접 관리합니다.</li>
          <li>Drive 연결 해제 시 Google에 토큰 폐기를 요청하고 이 탭의 토큰을 지웁니다.</li>
          <li>브라우저 저장소의 데이터는 브라우저의 사이트 데이터 삭제로 지울 수 있습니다.</li>
          <li>연구 설정에서 전체 데이터를 JSON 파일로 백업해 내려받을 수 있습니다.</li>
          <li>Claude API 키·KCI 인증키 입력은 선택이며, 입력하지 않으면 AI 기능·KCI 검색만 쓸 수 없습니다.</li>
        </ul>
      </Card>

      <Card title="5. 처리 지역과 국외 이전">
        <p className="small">아래 서비스로 보내는 정보는 국외에서 처리·보관될 수 있습니다. 모두 연구자가 해당 기능을 쓸 때 HTTPS로 전송됩니다. 확인하지 못한 항목은 ‘확인 전’으로 적었습니다.</p>
        <table className="table compact privacy-table">
          <thead>
            <tr><th>이전받는 자 (국가)</th><th>이전 항목</th><th>목적</th><th>보유 기간</th><th>거부 방법 (거부 시 영향)</th></tr>
          </thead>
          <tbody>
            <tr><td>Supabase (아일랜드, eu-west-1)</td><td>계정 정보, 연구자료·원문·집필 데이터</td><td>계정별 저장·불러오기</td><td>서비스 이용 기간 (삭제 요청 시 4절 절차)</td><td>로그인하지 않음 (앱을 쓸 수 없음)</td></tr>
            <tr><td>Vercel (미국, 워싱턴 D.C. iad1)</td><td>웹앱 접속, 앱 서버가 중계하는 요청 (AI·KCI·OpenAlex 요청 내용, 본인 키, 로그인 세션 토큰)</td><td>웹앱 제공, 외부 API 중계</td><td>앱 서버 실행 기록(런타임 로그)은 Hobby 요금제 기준 1시간 (Vercel 문서). 그 밖의 기록은 확인 전</td><td>앱을 쓰지 않음</td></tr>
            <tr><td>Anthropic (미국 저장, 처리 지역은 연구자 조직 설정)</td><td>본인 API 키, 분석·집필 요청 내용</td><td>AI 분석·분류·집필</td><td>Anthropic 정책에 따름 (확인 전)</td><td>API 키를 입력하지 않음 (AI 기능 사용 불가)</td></tr>
            <tr><td>Google (전 세계 서버, Google 정책상 거주 국가 밖에서 처리될 수 있음)</td><td>로그인 요청, Drive 파일·폴더 목록·PDF 요청</td><td>로그인, Drive 저장·열람</td><td>Google 정책에 따름 (확인 전)</td><td>Drive를 연결하지 않음 (Drive 기능 사용 불가). 로그인은 필수</td></tr>
            <tr><td>OpenAlex / Impactstory, Inc. (국가 확인 전)</td><td>논문 DOI 또는 제목·발행연도 (계정 정보 없음, 앱 서버에서 요청하므로 연구자 IP 주소는 전달되지 않음)</td><td>공개 원문 찾기</td><td>요청 기록은 3개월 뒤 삭제 (OpenAlex 방침)</td><td>공개 원문 찾기를 쓰지 않음</td></tr>
            <tr><td>jsDelivr (전 세계 CDN, 국가 확인 전)</td><td>OCR 엔진·언어 데이터 파일 요청 (브라우저의 IP 주소가 CDN에 전달됨)</td><td>OCR 실행 파일 받기</td><td>jsDelivr 정책상 필요한 기간 동안 (구체 기간 확인 전)</td><td>OCR을 쓰지 않음</td></tr>
          </tbody>
        </table>
        <ul className="privacy-list">
          <li><b>Anthropic 처리 지역:</b> 앱은 처리 지역(inference_geo)을 따로 지정하지 않습니다. Anthropic 문서상 기본값은 가능한 모든 지역에서 처리(global)이며, 저장 지역(workspace geo)은 현재 미국만 제공됩니다.</li>
          <li>
            <b>이전받는 자의 개인정보 문의처 (각 사 공식 방침 기준):</b>
            <ul>
              <li>Supabase Pte. Ltd.: privacy@supabase.com</li>
              <li>Vercel Inc.: privacy@vercel.com, Privacy Request Center (datarequest.vercel.com/privacy)</li>
              <li>Anthropic PBC: privacy@anthropic.com · 국내대리인 앤트로픽코리아 유한회사 (anthropic_privacy@kimchang.com)</li>
              <li>Google LLC: Google 개인정보처리방침의 문의 페이지 (support.google.com/policies)</li>
              <li>Impactstory, Inc. (OpenAlex): privacy@openalex.org</li>
              <li>jsDelivr: 공식 개인정보 문의처 확인 전</li>
            </ul>
          </li>
          <li><b>KCI Open API:</b> 국내 기관(한국연구재단) 서비스이나, 요청은 미국의 앱 서버(Vercel)를 거쳐 전달됩니다. KCI 쪽 기록 보유 기간은 확인 전입니다.</li>
        </ul>
      </Card>

      <Card title="6. 책임자와 문의, 시행일">
        <ul className="privacy-list">
          <li><b>개발·운영 및 개인정보 보호 책임자:</b> {PRIVACY_CONTACT.name}</li>
          <li><b>문의·삭제 요청:</b> <a href={`mailto:${PRIVACY_CONTACT.email}`}>{PRIVACY_CONTACT.email}</a></li>
          <li><b>시행일:</b> {PRIVACY_EFFECTIVE_DATE || '이 버전의 Production 배포일'}</li>
          <li><b>변경 고지:</b> 방침이 바뀌면 이 페이지를 고치고 시행일을 갱신합니다.</li>
        </ul>
      </Card>

      <Card title="7. 확정 전 항목">
        <p className="small">다음 사항은 공식 근거로 아직 확인하지 못했으며, 확인되면 이 문서에 추가합니다.</p>
        <ul className="privacy-list">
          <li>국외 이전의 법적 근거(개인정보 보호법 제28조의8 제1항 각 호 중 해당 근거)</li>
          <li>Vercel의 런타임 로그 외 기록(요청 기록 등) 보유 기간</li>
          <li>Anthropic·Google이 받은 요청의 보유 기간, Google의 구체 처리 국가</li>
          <li>OpenAlex·jsDelivr의 처리 국가, jsDelivr의 구체 보유 기간과 개인정보 문의처, KCI의 요청 기록 보유 기간</li>
        </ul>
      </Card>
    </div>
  );
}
