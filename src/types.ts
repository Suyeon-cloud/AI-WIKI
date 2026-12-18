export type SourceType = 'PDF' | 'Web' | 'YouTube' | 'HWPX' | 'Markdown' | 'TXT' | 'JSON';
export type Para = 'Projects' | 'Areas' | 'Resources' | 'Archives';
export type Origin = '원본 자료' | 'AI 생성 자료';
export type BibStatus = '서지정보 확인 필요' | '서지정보 입력됨';
/** 연구자 본인의 관점 작성 상태. AI 문장을 자동으로 '검토 완료'로 바꾸지 않는다. */
export type ViewStatus = '미작성' | '작성 중' | '검토 완료';

/** 논문 활용 위치 */
export const USAGE_SECTIONS = ['선행연구', '이론적 배경', '콘텐츠 설계', '개발 방법', '분석·논의', '기타'] as const;
export type UsageSection = (typeof USAGE_SECTIONS)[number];

/** 관점 작성 완료 여부 — 연구자가 직접 쓴 '나의 관점'이 있으면 완료 */
export const hasMyView = (m: { myView?: string }) => !!m.myView?.trim();

/** 저장 데이터 구조 버전. v1 = 기존 'ai-wiki:v1' 저장 형식 */
export const SCHEMA_VERSION = 3;

export interface Analysis {
  summary: string;
  topic: string;
  keywords: string[];
  relevance: number;
  rationale: string;
  connection: string;
  insights: string[];
  citationCandidate: string;
  // v3: Claude 실제 분석 결과
  method?: string; // 연구 방법
  findings?: string; // 주요 결과
  limitations?: string; // 한계
  usageIdea?: string; // 내 논문에서 쓸 위치·방법 제안
  model?: string;
  analyzedAt?: string;
  // v4: 분석 근거·캐시·비용
  basis?: AnalysisBasis; // 초록 기반 / 원문 기반
  cacheKey?: string; // 근거·분석 기준·모델이 같으면 다시 호출하지 않는다
  scope?: string; // 실제로 읽은 범위 (원문의 어느 장·절인지)
  evidence?: AnalysisEvidence[]; // 원문 근거 인용 (로컬에서 원문 일치 확인)
  usage?: { inputTokens: number; outputTokens: number; costUsd: number };
  sources?: { hash: string; sectionIds: string[] }; // 분석에 실제로 보낸 원문 절 (원문 해시 기준)
  viewHash?: string; // 분석할 때 쓴 프로젝트 기본 관점의 지문 (없으면 기록 이전 결과)
  // v5: 사용자 수정본 (AI 원본 필드는 그대로 두고 따로 저장)
  edits?: AnalysisEdits;
  editedAt?: string;
}

/** 사용자가 고친 항목만 담는다. 없는 항목은 AI 원본을 쓴다. */
export type AnalysisEdits = Partial<Pick<Analysis, 'summary' | 'topic' | 'rationale' | 'method' | 'findings' | 'connection' | 'limitations' | 'usageIdea' | 'citationCandidate' | 'insights' | 'keywords'>>;

export type AnalysisBasis = 'abstract' | 'fulltext';
export interface AnalysisEvidence {
  section: string;
  quote: string;
  point?: string;
  pages?: string;
  verified: boolean;
  match?: 'exact' | 'similar' | 'none';
}

/** 원문은 별도 보관소(IndexedDB·Storage)에 있고, 자료에는 이 요약만 남긴다 */
export interface FullTextInfo {
  hash: string;
  fileName: string;
  pages: number;
  chars: number;
  sections: number;
  savedAt: string;
  cloud: boolean;
  extractorVersion?: number; // 2부터 한글 CMap 적용 (낮거나 없으면 다시 추출 권장)
  quality?: { level: 'good' | 'low'; reasons: string[] }; // 추출 품질 점검 결과
  /** 원본 PDF를 어떻게 얻었는지: 'manual' 연구자 직접 등록 · 'oa' 공개 원문 자동 확보 (없으면 이전 기록 — pdfSource로 판단) */
  origin?: 'manual' | 'oa';
  /** 직접 등록한 원본 PDF 파일의 SHA-256 (Drive 중복 확인·원본 교체 확인용) */
  pdfSha256?: string;
  /** 직접 등록한 원본 PDF의 Drive 업로드 기록 (공개 원문 확보 기록 pdfSource와 따로) */
  drive?: { fileId?: string; at?: string; message?: string };
  /** OCR로 만든 원문이면 그 출처 (엔진·언어·OCR한 쪽·PDF 글자 추출 쪽·빈 쪽·연구자 수정 쪽). 없으면 PDF 글자 추출 원문 */
  ocr?: {
    engine: 'tesseract.js';
    langs: ('kor' | 'chi_sim' | 'chi_tra' | 'eng')[];
    /** OCR한 쪽 ('1-3, 5') */
    pages: string;
    pageCount: number;
    pdfTextPages: number;
    emptyPages: number;
    /** 텍스트 없는 쪽이 남은 부분 원문 */
    partial: boolean;
    edited: number;
    at: string;
  };
}

export interface TranscriptSummary {
  points: string[];
  segments: { time: string; text: string }[];
}

export interface Material {
  id: string;
  title: string;
  sourceType: SourceType;
  origin: Origin;
  topic: string;
  keywords: string[];
  relevance: number; // 1~5
  para: Para;
  createdAt: string; // ISO
  url?: string;
  youtubeId?: string;
  fileName?: string;
  fileSize?: number;
  mimeType?: string;
  content?: string; // 가져온 텍스트/노트 본문
  isSample?: boolean;
  analysis?: Analysis; // Demo 분석 결과
  myView?: string; // 사용자가 직접 작성
  transcript?: TranscriptSummary; // Demo 자막 요약
  bibStatus: BibStatus;
  bib?: Bib; // 사용자가 원문에서 확인해 직접 입력
  citationIncluded: boolean;
  // ── v2 추가 필드 (모두 선택 — 기존 v1 자료와 호환) ──
  updatedAt?: string; // ISO, 마지막 수정 시각 (가져오기 충돌 판단에 사용)
  viewStatus?: ViewStatus; // 내 관점 작성 상태
  researchMemo?: string; // 연구 메모 (AI 요약과 별개로 연구자가 작성)
  researchLink?: string; // 내 연구와의 연결
  usage?: UsageSection[]; // 논문 활용 위치 (복수 선택)
  external?: ExternalLinks; // 외부 연결 정보 (Drive/Obsidian 연동 단계에서 사용)
  // ── v3 추가 필드 ──
  projectId?: string; // 소속 연구 프로젝트(라이브러리 폴더). 없으면 '미분류'
  abstract?: string; // 초록 (논문 PDF·KCI 검색 등에서 얻음)
  fulltext?: FullTextInfo; // 등록한 PDF 원문의 요약 정보 (원문 텍스트는 자료 JSON에 넣지 않음)
  importedFrom?: 'KCI PDF' | 'KCI Open API' | 'PDF' | 'Google Drive' | 'Obsidian' | '직접 입력';
  // ── 자료 자동 분류 (AI 최초 판단과 연구자 최종 판단을 따로 보관) ──
  triage?: MaterialTriage;
  // ── 공개 원문 PDF 확보 기록 ──
  pdfSource?: PdfSource;
  /** Drive에 이미 있던 PDF를 제목 매칭으로 연결한 기록 (연구자 승인 시에만 저장, 열람용 — 원문 추출·분석 상태와 무관) */
  drivePdf?: DrivePdfLink;
  // ── 다수 논문 종합 분석용 비교 카드 (목적·방법·대상·결과·한계) ──
  compare?: CompareCard;
}

export const PDF_STATUSES = ['pending', 'found', 'saved', 'mismatch', 'restricted', 'not_found', 'error'] as const;
export type PdfStatus = (typeof PDF_STATUSES)[number];
export const PDF_PROVIDERS = ['openalex', 'unpaywall', 'semantic_scholar', 'crossref', 'manual'] as const;
export type PdfProvider = (typeof PDF_PROVIDERS)[number];
/** 원문 일치 확인: DOI 일치 · 제목 일치 · 확인 필요 · 불일치 */
export const PDF_MATCHES = ['doi', 'title', 'review', 'mismatch'] as const;
export type PdfMatch = (typeof PDF_MATCHES)[number];
/** 제목 검색 결과: 명확히 1건 · 동명 논문 등 여러 건 · 정보 부족 · 불일치 · 후보 없음 */
export const PDF_SEARCH_RESULTS = ['clear', 'multiple', 'insufficient', 'mismatch', 'none'] as const;
export type PdfSearchResult = (typeof PDF_SEARCH_RESULTS)[number];
export interface PdfCandidate {
  openalexId: string;
  doi?: string;
  title: string;
  year?: number;
}
/** 공개 원문 탐색·저장 기록 (원문 텍스트는 fulltext, PDF 파일은 연구자 Drive에 보관) */
export interface DrivePdfLink {
  fileId: string;
  /** 연결 당시 Drive 파일 이름 */
  name: string;
  /** 매칭 방식: 제목 정확 일치 · 유사 · 연구자 직접 선택 */
  match: 'exact' | 'similar' | 'manual';
  linkedAt: string;
}

export interface PdfSource {
  status: PdfStatus;
  provider?: PdfProvider; // 원문 위치를 알려 준 곳
  doi?: string; // 확인에 쓴 DOI
  pdfUrl?: string; // 공개 PDF 주소
  landingUrl?: string; // 논문 소개 페이지 (직접 등록 안내용)
  license?: string; // 예: cc-by
  oaStatus?: string; // 예: gold · green · hybrid · bronze
  sha256?: string; // 받은 PDF 파일 해시 (중복·변경 확인)
  bytes?: number;
  driveFileId?: string; // 연구자 Drive에 새로 만든 파일
  checkedAt: string; // 마지막 확인 시각
  savedAt?: string; // 원문 저장 시각
  message?: string; // 실패·제한 사유
  match?: PdfMatch; // 원문 일치 확인 결과
  // 확보 단계별 결과 (따로 기록해 실패한 단계만 다시 시도)
  extractOk?: boolean; // 본문 추출·원문 저장 성공 여부
  extractMessage?: string;
  driveOk?: boolean; // Drive 업로드 성공 여부 (미연결이면 없음)
  driveMessage?: string;
  // 제목 검색으로 찾은 경우 (서지정보는 바꾸지 않고 여기에만 기록)
  lookup?: 'doi' | 'title';
  openalexId?: string; // 찾은 OpenAlex 작업 ID
  foundTitle?: string;
  foundYear?: number;
  searchResult?: PdfSearchResult;
  candidates?: PdfCandidate[]; // 연구자 확인용 후보 (최대 5개)
}

export const TRIAGE_TIERS = ['핵심', '보조', '관련성 낮음', '판단 보류'] as const;
export type TriageTier = (typeof TRIAGE_TIERS)[number];
/** 판단 보류 이유: 자료 정보가 부족해서인지, 정보는 있지만 판단이 애매해서인지 */
export const HOLD_REASONS = ['정보 부족', '판단 애매'] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];
export type TriageBasis = 'analysis' | 'abstract' | 'content' | 'title';

/** AI(또는 AI 없이 사전 분류)의 최초 판단 — 연구자가 고쳐도 그대로 남긴다 */
export interface TriageAi {
  tier: TriageTier;
  score: number; // 0~100
  topics: string[];
  reason: string;
  holdReason?: HoldReason;
  basis: TriageBasis; // 판단에 쓴 정보
  pre?: boolean; // AI를 부르지 않고 정보 부족으로 사전 분류
  key: string; // 재사용 판단용 지문 (자료 내용·주제 목록·관점·모델·버전)
  viewHash: string;
  model?: string;
  at: string;
}
/** 연구자의 최종 판단 */
export interface TriageFinal {
  tier: TriageTier;
  topics: string[];
  selected: boolean; // 논문에 쓸 자료로 최종 선택
  note?: string;
  at: string;
}
export interface MaterialTriage {
  ai?: TriageAi;
  final?: TriageFinal;
}

/** 참고문헌 자료 유형 */
export type RefType = 'journal' | 'book' | 'chapter' | 'thesis' | 'report' | 'web' | 'video';

/**
 * 서지정보. author·year·publisher는 v1부터 있던 필드로 그대로 유지한다.
 * v2부터 자료 유형과 저자 목록·학술지·권호·쪽·DOI 등을 추가했다 (모두 선택).
 */
export interface Bib {
  author: string; // 표시용 저자 문자열 (authors를 '; '로 연결). v1 자료는 이 값만 있음
  year: string; // 'YYYY', 'YYYYa', 'n.d.'
  publisher: string; // 출판사 · 학위수여기관 · 발행기관 (v1: '학술지/발행처')
  type?: RefType;
  authors?: string[]; // 한 명씩. 영문 개인 저자는 '성, 이름' 형식
  title?: string; // 원문 제목 (비우면 자료 제목 사용)
  container?: string; // 학술지명 · 수록 도서명 · 웹사이트명 · 플랫폼
  volume?: string;
  issue?: string;
  pages?: string; // '45-67' 또는 논문 번호
  edition?: string;
  editors?: string[];
  place?: string; // 출판지
  degree?: '석사' | '박사';
  doi?: string; // '10.xxxx/...' 형식으로 저장
  url?: string; // 비우면 자료 URL 사용
  accessed?: string; // 검색일 YYYY-MM-DD
}

export interface ExternalLinks {
  driveFileId?: string;
  driveModifiedAt?: string;
  driveSyncedAt?: string;
  obsidianPath?: string;
  obsidianSyncedAt?: string;
}

export interface ResearchSettings {
  topic: string;
  keywords: string[]; // 5개
  overview: string;
  defaultView: string;
}

export interface DraftVersion {
  id: string;
  at: string;
  label: string;
  text: string;
}

export interface WritingState {
  docType: string;
  depth: string;
  length: number;
  outline: string[];
  selectedSection: string;
  text: string;
  feedback: string[];
  history: DraftVersion[];
}

/** 연구 프로젝트 = 논문 주제 단위. 라이브러리 폴더 · Obsidian/Drive 폴더와 1:1로 대응한다. */
export interface Project {
  id: string;
  name: string; // 폴더 이름으로도 사용
  topic: string; // 논문 주제
  keywords: string[];
  overview: string; // 연구 목적·범위
  /** 연구 문제 (설계 단계, 한 줄에 하나 · 선택) */
  questions?: string;
  defaultView: string;
  status: ProjectStatus;
  createdAt: string;
  updatedAt: string;
  // 학위논문 정보 (AI 집필 · HWPX 표지에 사용)
  degree: '석사' | '박사';
  department: string; // 학과
  advisor: string; // 지도교수
  student: string; // 성명 (국문)
  studentEn: string; // 성명 (영문)
  departmentEn: string;
  // 외부 폴더 생성 기록
  driveFolderId?: string;
  driveCreatedAt?: string;
  obsidianPath?: string;
  obsidianCreatedAt?: string;
  /** 자료 자동 분류에 쓰는 주제 목록 (연구자가 고칠 수 있음) */
  triageTopics?: string[];
  /** 전체 분석 대상 (없음 = 아직 정하지 않음 → 전체, [] = 모두 해제) */
  analysisPicks?: string[];
  /** 분석 대상을 마지막으로 정한 시각 (이후 추가된 자료 안내용) */
  analysisPicksAt?: string;
}
export const PROJECT_STATUSES = ['진행 중', '집필 중', '완료', '보류'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** 프로젝트 이력 (생성 · 자료 추가 · 분석 · 집필 · 폴더 생성 등) */
export interface ProjectEvent {
  id: string;
  projectId: string;
  at: string;
  kind: '생성' | '수정' | '자료' | '분석' | '집필' | '내보내기' | '연동' | '저장';
  text: string;
}

export const AI_OUTPUT_KINDS = ['전체 분석', '개별 분석', '종합 분석', '목차 제안', '집필 초안', '학위논문 HWPX', '학술지논문 HWPX'] as const;
export type AiOutputKind = (typeof AI_OUTPUT_KINDS)[number];

/**
 * AI가 만든 결과물. 연구자료(원본) 라이브러리와 섞지 않고 따로 보관한다.
 * Google Drive에는 프로젝트의 'AI 생성' 폴더에 따로 저장한다.
 */
export interface AiOutput {
  id: string;
  projectId: string;
  kind: AiOutputKind;
  title: string;
  createdAt: string;
  model: string;
  content: string; // Markdown
  materialIds: string[]; // 근거로 쓴 자료
  viewHash?: string; // 만들 때 쓴 프로젝트 기본 관점의 지문
  driveFileId?: string;
  driveSyncedAt?: string;
  obsidianPath?: string;
}

/** 외대 학위논문 집필 상태 (프로젝트별) */
export interface ThesisChapter {
  id: string;
  title: string; // 'Ⅰ. 서론'
  sections: string[]; // '1. 연구의 필요성 및 목적'
  text: string; // 본문 (절 제목은 '## 1. ...' 형식으로 포함)
  citedIds?: string[]; // AI가 이 장을 쓸 때 인용했다고 알린 자료 id (없으면 기록 없음 — 이전 원고)
  /** 연구자가 직접 '작성 완료'로 표시한 장 (글자 수로 판정하지 않음) */
  done?: boolean;
}
export interface ThesisDraft {
  projectId: string;
  titleKo: string;
  subtitle: string;
  titleEn: string;
  submitYear: string;
  submitMonth: string;
  chapters: ThesisChapter[];
  abstractKo: string;
  abstractEn: string;
  keywordsEn: string;
  materialIds: string[]; // 집필 근거 자료 (참고문헌 목록에도 사용)
  updatedAt: string;
  // 논문 유형별 원고 (없으면 학위논문)
  docType?: PaperType;
  journalName?: string; // 투고 학술지명
  affiliation?: string; // 저자 소속
  /** 다른 유형으로 전환할 때 보관해 두는 원고 — 유형을 바꿔도 원고가 섞이거나 사라지지 않게 한다 */
  stash?: Pick<ThesisDraft, 'chapters' | 'abstractKo' | 'abstractEn' | 'keywordsEn'>;
  /** 논문 그림·표 (종합 분석 당시 비교표·그림에서 등록). 본문은 [[표:id]]로 참조, 번호는 자동 */
  figures?: ThesisFigure[];
  /** 집필에 연계할 종합 분석 결과. 이전 기준 결과는 연구자가 확인(ackKey)했을 때만 사용 */
  synthesisLink?: { id: string; ackKey?: string };
  /** 본문을 바꾸기 직전 상태 (AI 재작성 승인·제안 반영·버전 복원 전). 장마다 최근 5개 */
  history?: ChapterVersion[];
  /** 승인 대기 중인 AI 수정안 (기존 장 재작성·초록) — 승인 전에는 본문·초록을 바꾸지 않음 */
  drafts?: PendingDraft[];
  /** 통합 검토 결과 (조각별 결과는 같은 내용이면 재사용) */
  review?: IntegrationReview;
  /** 연구자가 정한 분량 목표 (예상 쪽수 기준, 예: 70~80쪽) */
  pageGoal?: { min?: number; max?: number };
}
export interface ChapterVersion { id: string; chapterId: string; title: string; text: string; citedIds?: string[]; at: string; reason: string }
export interface PendingDraft {
  id: string;
  kind: 'chapter' | 'abstract';
  chapterId?: string;
  text?: string;
  citedIds?: string[];
  todo?: string[];
  abstractKo?: string;
  abstractEn?: string;
  keywordsEn?: string;
  titleEn?: string;
  /** 수정안을 만들 때의 원고 해시 (그 뒤 원고가 바뀌었으면 비교 창에서 알림) */
  baseHash: string;
  model: string;
  at: string;
}
export type ReviewIssueType = '연결성' | '논리' | '중복' | '용어' | '인용' | '일관성';
export interface ReviewIssue { type: ReviewIssueType; quote: string; problem: string; suggestion: string; replacement?: string; basis: string }
export interface ReviewChunkResult { summary: string; terms: string[]; claims: string[]; issues: ReviewIssue[] }
export interface ReviewSummary {
  overall: string;
  crossIssues: { type: ReviewIssueType; chapters: string[]; problem: string; suggestion: string; basis: string }[];
  consistency: { purpose: string; questions: string; method: string; results: string };
}
export interface IntegrationReview {
  chunks: Record<string, ReviewChunkResult & { chapterId: string; label: string; at: string; model: string }>;
  summary?: ReviewSummary & { key: string; at: string; model: string };
  /** 제안별 연구자 결정 */
  decisions: Record<string, 'applied' | 'dismissed'>;
}
export interface ThesisFigure {
  id: string;
  kind: '표' | '그림';
  caption: string;
  /** 배치한 장 (없으면 배치 전 — 번호·목차에서 빠짐) */
  chapterId?: string;
  format: 'markdown' | 'svg';
  /** 등록 당시 내용 (종합 분석 당시 기준으로 고정) */
  content: string;
  /** 출처·주석 (캡션 아래 등에 쓸 문구) */
  note?: string;
  source: { synthesisId: string; synthesisTitle: string; view: string; snapshotAt: string; stale?: string[]; filterNote?: string };
  createdAt: string;
  updatedAt: string;
}
export type PaperType = '학위논문' | '학술지논문';

export interface AppState {
  materials: Material[];
  /** v2까지의 연구 설정. v3부터는 프로젝트가 대신하며, 새 프로젝트 기본값으로만 쓴다. */
  settings: ResearchSettings;
  writing: WritingState;
  selectedId: string | null;
  projects: Project[];
  currentProjectId: string | null;
  events: ProjectEvent[];
  aiOutputs: AiOutput[];
  theses: ThesisDraft[];
  /** 다수 논문 종합 분석 목록 (본문은 비공개 Storage·IndexedDB에, 여기에는 목록용 요약만) */
  syntheses?: SynthesisMeta[];
  /** 삭제된 프로젝트·초기화로 지울 종합 분석 파일 (정리 실패 시 다음에 다시 시도 — 고아 파일 방지) */
  synthesisTrash?: SynthesisTrash[];
}

/**
 * 화면 주소(#이름). 연구 절차 5단계: design(설계) → collect(자료 수집·조사, #library 포함) → analysis(자료 분석)
 * → writing(챕터 집필) → compose(통합 집필). 예전 주소 #references는 자료 수집·조사의 '서지정보' 탭으로 연다.
 */
export type PageKey =
  | 'home'
  | 'dashboard'
  | 'design'
  | 'collect'
  | 'library'
  | 'analysis'
  | 'writing'
  | 'compose'
  | 'references'
  | 'settings'
  | 'privacy';

/* ───────── 다수 논문 종합 분석 (STEP 08) ───────── */

export const COMPARE_FIELDS = ['purpose', 'method', 'subjects', 'results', 'limitations'] as const;
export type CompareField = (typeof COMPARE_FIELDS)[number];
/** 근거 문구가 원문과 맞는지 (원문 대조) */
export const EVIDENCE_MATCHES = ['exact', 'similar', 'none', 'unchecked'] as const;
export type EvidenceMatchState = (typeof EVIDENCE_MATCHES)[number];
/** 그 근거가 주장을 실제로 뒷받침하는지 (문구 일치와 별개) */
export const EVIDENCE_SUPPORTS = ['supports', 'partial', 'contradicts', 'unrelated', 'unchecked'] as const;
export type EvidenceSupport = (typeof EVIDENCE_SUPPORTS)[number];

export interface EvidenceRef {
  materialId: string;
  quote?: string;
  section?: string;
  pages?: string;
  /** 문구 일치: 원문 확인 · 유사 · 원문 없음/불일치 · 확인 전 */
  match: EvidenceMatchState;
  /** 주장 뒷받침: 지지 · 일부 · 반대 · 무관 · 확인 전 */
  support: EvidenceSupport;
  /** 뒷받침 판단을 누가 했는지 */
  checkedBy?: 'ai' | 'researcher';
  /** 근거 출처: 원문 · 초록 · 비교 카드 · 개별 분석 (초록과 원문 구분) */
  source?: 'fulltext' | 'abstract' | 'card' | 'analysis';
}

/** 항목 근거 성격: 논문에 명시(인용 확인) · 기존 개별 분석 요약 · AI 추론 */
export type CompareBasis = 'stated' | 'summary' | 'inferred';
/** 비교 카드: 항목별 값과 근거. 기존 개별 분석에서 가져온 값과 AI가 보충한 값을 구분 */
export interface CompareCard {
  fields: Partial<Record<CompareField, { text: string; from: 'analysis' | 'ai' | 'researcher'; basis: CompareBasis; evidence: EvidenceRef[] }>>;
  /** 자료에서 확인할 수 없어 비워 둔 항목 (정보 부족 — 지어내지 않음) */
  missing?: CompareField[];
  /** 연구자 수정본 (항목별, AI·분석 원본은 그대로) */
  edits?: Partial<Record<CompareField, { text: string; at: string }>>;
  /** 재사용 지문 (자료 내용·분석 수정본·원문·관점·모델·버전) */
  key: string;
  viewHash: string;
  model?: string;
  at: string;
}

export const CLAIM_KINDS = ['supported', 'inference', 'insufficient'] as const;
/** 주장 성격: 근거로 뒷받침 · 추론 · 근거 부족 */
export type ClaimKind = (typeof CLAIM_KINDS)[number];
export interface Claim {
  id: string;
  text: string;
  kind: ClaimKind;
  evidence: EvidenceRef[];
  /** 논문 내용에서 나온 주장인지, 연구자의 해석(기본 관점·나의 관점·연구 메모)에 기댄 주장인지 */
  basis?: 'papers' | 'researcher';
  /** 최종 주장이 이어받은 주제별 주장 id (중간 결과의 근거 유지) */
  from?: string[];
}
export const SYNTH_SECTIONS = ['overview', 'commonalities', 'differences', 'trends', 'gaps', 'differentiation', 'questions'] as const;
export type SynthSection = (typeof SYNTH_SECTIONS)[number];
export type SynthesisResult = Record<SynthSection, Claim[]>;
/** 연구자 수정본 (주장 id별, AI 원본은 그대로) */
export interface ClaimEdit {
  text?: string;
  kind?: ClaimKind;
  evidence?: EvidenceRef[];
  note?: string;
  hidden?: boolean;
  at: string;
}
export interface SynthesisProgress {
  cards: { done: string[]; total: number };
  topics: { done: string[]; total: number };
  final: boolean;
}
export const SYNTH_STATUSES = ['running', 'partial', 'done', 'failed'] as const;
export type SynthesisStatus = (typeof SYNTH_STATUSES)[number];
/** 기준 지문을 이루는 부분 (무엇이 바뀌었는지 보여 주기 위해 따로 보관) */
export interface CriteriaParts {
  targets: string;
  view: string;
  topics: string;
  sources: string;
  engine: string;
}
/** 종합 분석 본문 (Storage·IndexedDB에 저장) */
export interface SynthesisDoc {
  version: 1;
  id: string;
  projectId: string;
  createdAt: string;
  updatedAt: string;
  /** 저장할 때마다 1씩 증가 — 다른 창·기기의 덮어쓰기 방지 */
  revision: number;
  criteriaKey: string;
  criteriaParts: CriteriaParts;
  materialIds: string[];
  model: string;
  promptVersion: number;
  status: SynthesisStatus;
  progress: SynthesisProgress;
  /** 주제별 중간 결과 (분할 분석) */
  topicResults: { topic: string; materialIds: string[]; result: Partial<SynthesisResult> }[];
  /** 최종 결과 (AI 원본) */
  result: SynthesisResult;
  edits: Record<string, ClaimEdit>;
  usage?: { inputTokens: number; outputTokens: number; costUsd: number };
  /** 분석 당시 자료·분류 기준 (비교표·그림은 이것만 사용 — 현재 데이터와 섞지 않음). 08-C 이전 결과에는 없음 */
  snapshot?: SynthSnapshot;
}
/** 비교표 칸: 화면 값(연구자 수정본 우선)과 근거 성격, 원본 근거 */
export interface SynthSnapField {
  text: string;
  basis: CompareBasis | 'researcher';
  evidence: EvidenceRef[];
}
export interface SynthSnapItem {
  id: string;
  title: string;
  /** 'YYYY' (서지 연도에서 확인된 경우만) */
  year?: string;
  authors?: string;
  tier?: TriageTier;
  /** 분류 주제 (연구자 판단 우선, 여러 개) */
  topics: string[];
  by?: '연구자' | 'AI';
  /** 없는 칸 = 정보 부족 */
  fields: Partial<Record<CompareField, SynthSnapField>>;
  source: 'fulltext' | 'abstract' | 'none';
}
export interface SynthSnapshot {
  at: string;
  /** 당시 프로젝트 분류 주제 목록 (순서 유지) */
  topics: string[];
  items: SynthSnapItem[];
}
/** 프로젝트 JSON에 두는 목록용 요약 */
export interface SynthesisMeta {
  id: string;
  projectId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
  criteriaKey: string;
  criteriaParts: CriteriaParts;
  materialCount: number;
  model: string;
  status: SynthesisStatus;
  /** 본문 지문 (불러올 때 손상·다른 판본 확인) */
  hash: string;
  /** 클라우드 저장 여부 (false면 이 기기에만 — 다시 올리기 대상) */
  cloud: boolean;
  storagePath: string;
}
export interface SynthesisTrash {
  id: string;
  projectId: string;
  storagePath: string;
  at: string;
}
