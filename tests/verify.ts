/**
 * AI WIKI 데이터·서식 검증 스크립트.  실행: npm run verify
 * 브라우저 없이 src/lib의 실제 코드를 그대로 호출해 확인한다.
 *  1. 저장 데이터 (v1 변환, 손상 데이터 보존, 자동 저장 중지)
 *  2. 전체 백업·복원 왕복
 *  3. 가져오기 계획 (추가·갱신·충돌·중복·오류)
 *  4. Markdown 교류 (내 관점·서지정보·본문 분리, 실제 Obsidian 노트)
 *  5. 참고문헌 서식 (유형별 필수 항목, APA·Chicago·MLA·국내 일반형)
 * 서식 예시 중 한글 저자 자료는 검증용 가상 자료다.
 */
import { buildBackup, normBib, normalizeMaterial, normalizeSettings, parseFullState, planImport, resolveImport } from '../src/lib/data';
import { parseImportFile, readClipNote, readTranscriptNote } from '../src/lib/importers';
import { materialToMarkdown, materialToText, markdownToHtml } from '../src/lib/utils';
import { checkBib, formatCitation, sameAuthorYear, segsToHtml, segsToText, sortForStyle, type CitationStyle } from '../src/lib/citation';
import { CORRUPT_PREFIX, LEGACY_KEY_V1, STORAGE_KEY, loadState, saveState, type StorageLike } from '../src/lib/persist';
import { DEFAULT_WRITING, SAMPLE_MATERIALS } from '../src/data/sample';
import { nextRecoveryAcks, recoveryAckKey, recoveryKey, visibleRecovery, type RecoveryCopy } from '../src/lib/idb-store';
import { checkCitations, extractCitations, matchCitation } from '../src/lib/cite-check';
import { normalizeAiOutput, normalizeEvent, normalizeProject, normalizeThesis } from '../src/lib/projects';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXTRA_PAGES, LEGACY_PAGES, NAV, navKeyOf, pageOfHash } from '../src/lib/nav';
import { DRIVE_BLOCKED_TEXT, NO_PDF, ZOOM_STEPS, canvasRatio, clampPage, driveViewUrl, findInPages, fitWidthScale, nextZoom, pdfViewPlan, renderWindow, spanHits } from '../src/lib/pdf-view';
import { driveMatchTargets, linkedDriveFileIds, matchDrivePdfs, normTitle, planDriveLinks, titleSimilarity as driveTitleSimilarity } from '../src/lib/drive-match';
import { cleanOcrText, composeOcrPages, defaultLangs, formatRanges, langKey, ocrFullTextInfo, ocrInfo, ocrNotice, ocrScale, parsePages, planOcrRun } from '../src/lib/ocr';
import { HISTORY_CHARS, draftIsStale, chapterHash as chHash, addsFacts, applyIssues, approveChapterDraft, chapterStatus, estimateReview, issueRows, pushHistory, putDraft, restoreVersion, reviewChunks, splitChapter, summaryKey, versionsOf, HISTORY_PER_CHAPTER } from '../src/lib/integration-review';
import { DEGREE_MIN, bodyGrid, chapterLines, estimatePages, pageStatus } from '../src/lib/page-estimate';
import { REF_GROUP_ORDER, groupReferences, planReferences } from '../src/lib/reference-list';
import { checkView, viewBlockReason, viewHash, viewState } from '../src/lib/base-view';
import { TRIAGE_BATCH, TRIAGE_BATCH_INPUT_TOKENS, effectiveTriage, filterTriage, finalOnStaleView, finalSelectedIds, matchTriage, needsRejudge, parseTriageBatch, perCallOverLimit, planTriage, reviewNeeded, runTriage, triageSource, triageSummary, triageViewState, withAiTriage, withFinalTriage, withResearcherEdit, withoutFinalTriage, type TriageGenerate } from '../src/lib/triage';
import type { TriageAi } from '../src/types';
import { addedSincePicks, picksPatch, restorePicks } from '../src/lib/analysis-picks';
import { materialDoi, normPdfSource, planPdfFetch, withPdfSource } from '../src/lib/pdf-source';
import { checkOaPdfs, manualLinks, pdfDois, requestOaPdf, verifyPdfIdentity, type OaResponse } from '../src/lib/oa-pdf';
import { acquireState, acquireSummary, driveUploader, filterAcquire, planAcquire, runAcquire, type AcquireDeps, isManualFulltext, pdfDriveState, needsDrive, manualDriveUpload, MANUAL_NO_LOCAL, MANUAL_LOOKUP_ERROR, DRIVE_LINKED_SKIP } from '../src/lib/pdf-acquire';
import { canLink, matchPdfFiles, reattachAndUpload, reattachTargets, type PickedPdf } from '../src/lib/pdf-reattach';
import { PERSIST_DENIED, ensurePersistentStorage } from '../src/lib/storage-persist';
import { matchCandidates, requestOaSearch, titleSimilarity, type SearchResponse } from '../src/lib/oa-search';
import { PDF_STATUS_LABEL } from '../src/lib/pdf-source';
import { applySaveRecord, changedProjects, eventLabel, formatSave, MAX_EVENTS, parseSave, recordSaves, type SaveChange } from '../src/lib/project-history';
import { SaveLoop } from '../src/lib/save-loop';
import { analyzeTemplate, listZip, readZipEntry, TEMPLATE_LIMITS, TemplateError, toHwpxTemplate } from '../src/lib/hwpx-template';
import { checkFootnotes, segmentLine, splitNotes } from '../src/lib/footnotes';
import { clipAbstract, clipYear, defaultEnrichFields, enrichPatch, planEnrichment, reviewReasons, summarizeSelection, type ClipFile, type EnrichField } from '../src/lib/clip-enrich';
import { matchBibQuery, matchRefType } from '../src/lib/bib-search';
import { TranscriptError, buildTranscriptNote, dedupeCues, formatTime, groupSegments, parseVtt, pickTrack, ytdlpError, type YtInfo } from '../src/lib/yt-transcript';
import { joinItems } from '../src/lib/pdf-text';
import { editedKeys, isEmptyValue, latestEdited, normEdits, originalOf, revertEdit, setEdit, withEdits } from '../src/lib/analysis-edits';
import { type FullTextDoc, assessQuality, buildFullText, docHash, evidenceMarkdown, evidenceMatch, fixChapterLine, manualSelection, roleOf, sectionsInPages, structureWarnings, estimateTokens, fullTextMeta, queryTerms, sectionsBlock, selectSections, validDoc, verifyEvidence } from '../src/lib/fulltext';
import { DEFAULT_COST, costUsd, estimate, normCost, usageCost } from '../src/lib/ai-cost';
import { thesisContext } from '../src/lib/prompts';
import { PAPER_MAX_TOKENS, autoSectionIds, cacheHit, collectionRequest, compactBlock, finishPaper, paperCacheKey, paperRequest, writingEvidence } from '../src/lib/paper-analysis';
import { planTranscriptEnrich, summarizeTranscript, transcriptPatch, type YtField } from '../src/lib/yt-enrich';
import { buildThesisHwpx, figureListOrder, colWidths, splitTallRows, thesisXml, zipStore, type HwpxFigure, type ThesisDoc } from '../src/lib/hwpx';
import sampleThesis from '../.claude/skills/hufs-thesis-writing/examples/sample-thesis.json';
import type { Analysis, AppState, FullTextInfo, Bib, CompareCard, Material, Project, SynthesisDoc, ThesisChapter, ThesisFigure } from '../src/types';
import { claimSupport, effectiveResult, emptyResult, newSynthesisDoc, normClaim, normCompare, normSynthesisDoc, orphanPaths, rehomeSyntheses, revertClaimEdit, setClaimEdit, synthesisCriteria, synthesisPath, synthesisState, trashProjectSyntheses } from '../src/lib/synthesis';
import { createSynthesisStore, SynthesisConflictError } from '../src/lib/synthesis-store';
import { compareMaxTokens, effectiveCompare, parseCompareBatch, planCompare, runCompare, setCompareEdit } from '../src/lib/compare';
import { MAX_OUTPUT_TOKENS, isOutputLimit, limitUsage, overflowReserveUsd, raisedLimit } from '../src/lib/output-limit';
import { compactCompareRows, pngSize, tableRowsOf, captionChapters, checkFigures, figureLists, figureListsMarkdown, figureNumbers, resolveRefs } from '../src/lib/figures';
import { chapterRole, chapterTerms, citeKey, figureRefsBlock, linkInfo, recommendForChapter, synthesisWritingBlock } from '../src/lib/writing-link';
import { barSvg, checkPartition, filterItems, methodDistribution, subjectDistribution, synthesisMarkdown, tableCsv, tableMarkdown, tierDistribution, topicList, upset, upsetSvg, venn, vennSvg, yearDistribution, UNCLASSIFIED } from '../src/lib/synth-viz';
import { FINAL_INPUT_TOKENS, FINAL_OUT_TOKENS, FINAL_SCHEMA, TOPIC_OUT_TOKENS, TOPIC_SCHEMA, finalSections, GROUP_MAX, coverageOf, finalContent, fitFinalContent, groupByTopic, materialBlock, planSynthesis, runSynthesis, verifyClaims } from '../src/lib/synthesize';
import obsidianNote from './fixtures/obsidian-real-note.md';
import v1Storage from './fixtures/v1-storage.json';

const v1StorageText = JSON.stringify(v1Storage); // localStorage에 들어 있던 문자열 형태

/* ───────── 최소 테스트 도구 ───────── */

let failed = 0;
let passed = 0;
function ok(cond: unknown, msg: string, detail?: unknown) {
  if (cond) {
    passed++;
    console.log(`  ok    ${msg}`);
  } else {
    failed++;
    console.log(`  FAIL  ${msg}`);
    if (detail !== undefined) console.log('        ', typeof detail === 'string' ? detail : JSON.stringify(detail, null, 2));
  }
}
function eq(actual: unknown, expected: unknown, msg: string) {
  // JSON object member order is not data; array order remains significant.
  const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item);
  const a = canonical(actual);
  const e = canonical(expected);
  ok(a === e, msg, a === e ? undefined : `expected ${e}\n         actual   ${a}`);
}
const section = (t: string) => console.log(`\n■ ${t}`);
const file = (name: string, text: string) => new File([text], name);

async function materialsOf(name: string, text: string) {
  const r = await parseImportFile(file(name, text));
  if (r.kind !== 'materials') throw new Error(`${name}: 자료 파일로 인식되지 않음`);
  return r.items;
}

class MemoryStorage implements StorageLike {
  map = new Map<string, string>();
  failWrites = false;
  constructor(init: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(init)) this.map.set(k, v);
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  get length() {
    return this.map.size;
  }
  setItem(k: string, v: string) {
    if (this.failWrites) {
      const e = new Error('quota');
      e.name = 'QuotaExceededError';
      throw e;
    }
    this.map.set(k, v);
  }
}

const initial = (): AppState => ({
  materials: SAMPLE_MATERIALS.map((m) => normalizeMaterial(m)!),
  settings: parseFullState({ materials: [] }).state.settings,
  writing: DEFAULT_WRITING,
  selectedId: null,
  projects: [],
  currentProjectId: null,
  events: [],
  aiOutputs: [],
  theses: [],
});

const journalBib: Bib = {
  type: 'journal',
  author: '',
  authors: ['Mayer, Richard E.', 'Moreno, Roxana'],
  year: '2003',
  publisher: '',
  title: 'Nine ways to reduce cognitive load in multimedia learning',
  container: 'Educational Psychologist',
  volume: '38',
  issue: '1',
  pages: '43-52',
  doi: '10.1207/S15326985EP3801_6',
};
const mat = (bib: Bib | undefined, extra: Partial<Material> = {}) =>
  normalizeMaterial({ id: extra.id ?? 'm1', title: '자료 제목', sourceType: 'PDF', bib, citationIncluded: true, ...extra })!;
const cite = (m: Material, s: CitationStyle) => {
  const segs = formatCitation(m, s);
  return segs ? segsToText(segs) : null;
};

/* ───────── 1. 저장 데이터 ───────── */

async function storageTests() {
  section('1. 저장 데이터 — v1 변환 · 손상 데이터 · 자동 저장 중지');

  const v1 = new MemoryStorage({ [LEGACY_KEY_V1]: v1StorageText });
  const r1 = loadState(v1, initial);
  const s1 = r1.state;
  eq(s1.materials.map((m) => m.id), ['sample-01', 'user-web-1'], 'v1 자료 2건이 ID 그대로 유지');
  ok(s1.materials[0].myView && s1.materials[0].viewStatus === '작성 중' && s1.materials[1].viewStatus === '미작성', 'v1 내 관점 유지, 관점 없는 자료는 미작성');
  ok(s1.materials[0].analysis?.insights[0] === '인사이트 1' && s1.materials[0].isSample, '분석 결과·샘플 표시 유지');
  eq(s1.materials[0].bib?.authors, ['홍길동'], 'v1 서지정보(저자) 유지');
  ok(s1.materials[0].bib?.publisher === '한국콘텐츠학회논문지' && s1.materials[0].citationIncluded, 'v1 발행처·참고문헌 선택 유지');
  ok(s1.materials[0].bibStatus === '서지정보 확인 필요', "v1 서지정보는 유형이 없어 '확인 필요'로 표시 (완성 인용처럼 보이지 않음)");
  ok(s1.writing.text === '작성 중인 초안' && s1.writing.history.length === 1 && s1.settings.overview === '개요' && s1.selectedId === 'sample-01', '설정·집필 상태·선택 유지');
  ok(!r1.blockSave && r1.notices.some((n) => n.text.includes('옮겼습니다')), '변환 안내 표시');
  saveState(v1, s1);
  ok(v1.getItem(LEGACY_KEY_V1) === v1StorageText && v1.getItem(STORAGE_KEY), '저장 후에도 v1 원본은 그대로, v2 키에 새로 저장');
  const again = loadState(v1, initial);
  eq(again.state, s1, 'v2로 저장한 상태를 다시 읽으면 동일');

  const corruptRaw = '{"schemaVersion":2,"materials":[{"id":"x"'; // 잘린 JSON
  const st2 = new MemoryStorage({ [STORAGE_KEY]: corruptRaw });
  const r2 = loadState(st2, initial, 1700000000000);
  ok(st2.getItem(`${CORRUPT_PREFIX}1700000000000`) === corruptRaw && r2.corruptKey, '손상된 저장 데이터 원본을 별도 키에 그대로 보관');
  ok(!r2.blockSave && r2.notices.some((n) => n.kind === 'error'), '보관에 성공하면 오류 안내 후 계속 사용');
  ok(st2.getItem(STORAGE_KEY) === corruptRaw, '읽기 단계에서는 원본 키를 덮어쓰지 않음');
  const r2b = loadState(st2, initial, 1700000009999); // 개발 모드 이중 초기화·새로고침 반복
  ok(r2b.corruptKey === r2.corruptKey && [...st2.map.keys()].filter((k) => k.startsWith(CORRUPT_PREFIX)).length === 1, '같은 손상 원본은 한 번만 보관 (반복 로드 시 사본 중복 없음)');

  const st3 = new MemoryStorage({ [STORAGE_KEY]: corruptRaw });
  st3.failWrites = true;
  const r3 = loadState(st3, initial);
  ok(r3.blockSave && r3.notices.some((n) => n.text.includes('자동 저장을 중지')), '보관도 실패하면 자동 저장 중지');
  ok(st3.getItem(STORAGE_KEY) === corruptRaw, '자동 저장 중지 상태에서 원본 유지');

  const st4 = new MemoryStorage({ [STORAGE_KEY]: '{"no":"materials"}', [LEGACY_KEY_V1]: v1StorageText });
  const r4 = loadState(st4, initial);
  ok(r4.state.materials.length === 2 && r4.notices.some((n) => n.text.includes('v1')), '형식이 맞지 않는 v2 대신 v1 자료를 불러옴 (v2 원본은 보관)');

  const full = new MemoryStorage();
  full.failWrites = true;
  const sr = saveState(full, s1);
  ok(!sr.ok && sr.reason === '브라우저 저장 공간 부족', '저장 공간 부족을 실패로 보고', sr);
  ok(loadState(null, initial).blockSave, '저장소 접근 불가 시 자동 저장 중지');
}

/* ───────── 2. 백업·복원 ───────── */

async function backupTests() {
  section('2. 전체 백업 → 복원 왕복');
  const base = loadState(new MemoryStorage({ [LEGACY_KEY_V1]: v1StorageText }), initial).state;
  const state: AppState = {
    ...base,
    materials: [
      { ...base.materials[0], bib: normBib({ ...journalBib, editors: ['편집자'] }), researchMemo: '메모', transcript: { points: ['p'], segments: [{ time: '00:01', text: 't' }] } },
      base.materials[1],
    ],
  };
  const restored = await parseImportFile(file('backup.json', JSON.stringify(buildBackup(state))));
  ok(restored.kind === 'backup', '전체 백업 파일로 인식');
  if (restored.kind === 'backup') {
    eq(restored.backup.state, parseFullState(JSON.parse(JSON.stringify(state))).state, '복원 결과가 백업 직전 상태와 동일 (자료·설정·집필·선택)');
    eq(restored.backup.state.materials[0].bib, state.materials[0].bib, '확장 서지정보(유형·권호·쪽·DOI·편저자) 보존');
    ok(restored.backup.hasWriting && restored.backup.hasSettings, '설정·집필 포함 표시');
  }
  const old = await parseImportFile(file('old.json', JSON.stringify({ app: 'AI WIKI', settings: base.settings, materials: base.materials })));
  ok(old.kind === 'backup' && !old.backup.hasWriting, '기존 v1 전체 JSON 백업도 인식 (집필 상태 없음 표시)');
  const future = parseImportFile(file('f.json', JSON.stringify({ kind: 'ai-wiki-backup', schemaVersion: 99, materials: [] })));
  ok(await future.then(() => false, (e: Error) => e.message.includes('새로운 버전')), '더 새로운 버전 백업은 거부');
}

/* ───────── 3. 가져오기 계획 ───────── */

async function planTests() {
  section('3. 가져오기 미리보기 — 추가·갱신·충돌·중복·오류');
  const cur = mat(journalBib, { myView: '관점', analysis: { summary: 'S', topic: '', keywords: [], relevance: 4, rationale: '', connection: '', insights: [], citationCandidate: '' } });
  eq(planImport([cur], await materialsOf('one.json', JSON.stringify(cur))).items.map((i) => i.status), ['same'], '같은 자료 JSON 재가져오기 = 변경 없음');
  const later = new Date(Date.parse(cur.updatedAt!) + 60000).toISOString();
  const part = planImport([cur], await materialsOf('p.json', JSON.stringify({ id: 'm1', title: '새 제목', updatedAt: later })));
  ok(part.items[0].status === 'update' && part.items[0].incoming.myView === '관점' && part.items[0].incoming.analysis && part.items[0].incoming.bib?.volume === '38', '일부 필드만 있는 갱신은 나머지(관점·분석·서지) 유지');
  const older = planImport([cur], await materialsOf('o.json', JSON.stringify({ id: 'm1', title: '옛 제목', updatedAt: '2000-01-01T00:00:00Z' })));
  ok(older.items[0].status === 'conflict', '현재 자료가 더 최근이면 충돌');
  ok(resolveImport(older.items, 'keep', 'skip').update.length === 0, '충돌 기본값 = 현재 유지');
  ok(resolveImport(older.items, 'overwrite', 'skip').update[0]?.title === '옛 제목', '충돌 → 덮어쓰기 선택');
  ok(resolveImport(older.items, 'copy', 'skip').add[0]?.id !== 'm1', '충돌 → 사본 추가 선택 (새 ID)');
  const web = mat(undefined, { id: 'w', sourceType: 'Web', url: 'https://x.com/p/' });
  ok(planImport([web], [{ partial: { title: '다른 제목', sourceType: 'Web', url: 'https://x.com/p' }, source: 's', fallbackTitle: 'x' }]).items[0].status === 'duplicate', 'ID가 달라도 같은 URL이면 중복 의심');
  const twice = planImport([], [
    { partial: { id: 'z', title: 'a', sourceType: 'TXT' }, source: '1', fallbackTitle: 'a' },
    { partial: { id: 'z', title: 'b', sourceType: 'TXT' }, source: '2', fallbackTitle: 'b' },
  ]);
  ok(twice.items.length === 1 && twice.items[0].incoming.title === 'b' && twice.errors.length === 1, '한 번에 같은 ID가 두 번 오면 마지막 항목만 사용하고 알림');

  const bad: [string, string, string][] = [
    ['bad.json', '{oops', 'JSON 문법 오류'],
    ['empty.md', '  ', '빈 파일'],
    ['x.pdf', 'a', '지원하지 않는 형식'],
    ['open.md', '---\ntitle: a\n', '닫히지 않았습니다'],
    ['num.json', '42', '자료 객체가 아님'],
  ];
  for (const [n, t, expect] of bad) {
    const msg = await parseImportFile(file(n, t)).then(() => '(오류 없음)', (e: Error) => e.message);
    ok(msg.includes(expect), `오류 처리: ${n} → ${msg}`);
  }
  const mixed = await parseImportFile(file('arr.json', JSON.stringify([{ title: 'ok' }, 'str', null])));
  ok(mixed.kind === 'materials' && mixed.items.length === 1 && mixed.errors.length === 2, '배열 중 잘못된 항목만 오류로 분리');
}

/* ───────── 4. Markdown ───────── */

async function markdownTests() {
  section('4. Markdown 교류 — 내 관점·서지정보·본문 분리');
  const content = '본문 첫 줄\n\n## 내 관점\n\n본문 속에 같은 제목이 있음\n\n```md\n## 연구 메모\n코드 속 제목\n```';
  const m = mat({ ...journalBib, editors: undefined }, {
    content,
    myView: '내 관점 본문\n\n### 소제목\n\n- 관점 안의 목록',
    researchMemo: '연구 메모 내용',
    keywords: ['모션그래픽', '인지부하'],
    analysis: { summary: 'S', topic: '', keywords: [], relevance: 4, rationale: '', connection: '', insights: ['i'], citationCandidate: '' },
  });
  const md = materialToMarkdown(m);
  const [it] = await materialsOf('note.md', md);
  const p = it.partial;
  ok(p.id === 'm1', 'ID 보존 → 같은 자료로 인식');
  eq(p.content, content, "본문 안의 '## 내 관점'·코드 블록 속 제목이 있어도 본문이 그대로 유지");
  eq(p.myView, m.myView, '내 관점(소제목·목록 포함) 복원');
  eq(p.researchMemo, '연구 메모 내용', '연구 메모 복원');
  eq(normBib(p.bib), m.bib, '확장 서지정보 전체 복원');
  ok(p.citationIncluded === true && p.keywords?.join() === '모션그래픽,인지부하', '참고문헌 선택·태그 복원');
  ok(planImport([m], [it]).items[0].status === 'same', '내보낸 노트를 그대로 다시 가져오면 변경 없음');

  const crlf = await materialsOf('crlf.md', md.replace(/\n/g, '\r\n'));
  ok(crlf[0].partial.myView?.replace(/\r/g, '') === m.myView && crlf[0].partial.content?.replace(/\r/g, '') === content, 'Windows 줄바꿈(CRLF) 노트도 동일하게 분리');

  const edited = md.replace('내 관점 본문', 'Obsidian에서 고친 관점').replace(/updated: "[^"]+"/, `updated: "${new Date(Date.now() + 60000).toISOString()}"`);
  const up = planImport([m], await materialsOf('note.md', edited)).items[0];
  ok(up.status === 'update' && up.incoming.myView?.startsWith('Obsidian에서 고친 관점') && up.incoming.analysis?.insights[0] === 'i', 'Obsidian에서 관점 수정 → 갱신, 분석 결과는 유지');

  const emptyView = await materialsOf('e.md', materialToMarkdown(mat(undefined)));
  ok(emptyView[0].partial.myView === undefined, '빈 관점 안내문(주석)은 관점으로 저장하지 않음');
  ok(!markdownToHtml(materialToMarkdown(mat(undefined))).includes('&lt;!--'), 'HTML 출력에는 안내 주석이 보이지 않음');

  const oldMd = '---\ntitle: "따옴표 \\"제목\\""\nsource_type: Web\norigin: 원본 자료\npara: Areas\nrelevance: 4\ntags: ["가", "나"]\nurl: https://example.com/a\ncreated: 2026-10-05\nauthor: 홍길동\nyear: 2024\npublisher: 출판사\nexported_from: AI WIKI\n---\n\n# 제목\n\n- 주제: x\n\n## 본문\n\n내용\n\n## 내 관점\n\n옛 관점\n';
  const [o] = await materialsOf('old.md', oldMd);
  ok(o.partial.title === '따옴표 "제목"' && o.partial.content === '내용' && o.partial.myView === '옛 관점' && o.partial.bib?.authors?.[0] === '홍길동', '1차 버전이 내보낸 Markdown도 호환');

  section('4-1. 실제 Obsidian 형식 노트 (tests/fixtures/obsidian-real-note.md)');
  for (const [label, text] of [['LF', obsidianNote], ['CRLF', obsidianNote.replace(/\r?\n/g, '\r\n')]] as const) {
    const [n] = await materialsOf('obsidian-real-note.md', text);
    const q = n.partial;
    const c = (q.content ?? '').replace(/\r/g, '');
    ok(q.title === 'Nine Ways to Reduce Cognitive Load in Multimedia Learning', `[${label}] 제목은 코드 블록 속 '#'이 아닌 H1에서`);
    eq(q.keywords, ['선행연구', '멀티미디어학습', 'cognitive-load', '인지부하'], `[${label}] 속성 tags + 본문 #태그 (코드 블록 속 태그 제외)`);
    ok((q.myView ?? '').replace(/\r/g, '').startsWith('모션그래픽 자막에') && q.myView!.includes('### 활용 아이디어') && !q.myView!.includes('관련 노트'), `[${label}] '## 내 관점'은 다음 ## 제목 전까지만 (### 소제목 포함)`, q.myView);
    ok(c.includes('## 관련 노트') && c.includes('[[중국 드라마 문화 요소]]'), `[${label}] 관점 뒤의 다른 섹션은 본문에 남음`);
    ok(c.includes('```markdown\n# 코드 블록 속 제목은 노트 제목이 아님\n## 내 관점\n코드 예시'), `[${label}] 코드 블록 속 '## 내 관점'은 분리하지 않음`);
    ok(c.includes('> [!note] 요약') && c.includes('[[Sweller 인지부하 이론|인지부하 이론]]') && c.includes('![[figure-1.png]]'), `[${label}] 콜아웃·위키링크·임베드 보존`);
    eq(q.bib?.authors, ['Mayer, Richard E.', 'Moreno, Roxana'], `[${label}] author 목록 속성 → 저자`);
    ok(q.bib?.type === 'journal' && q.bib.container === 'Educational Psychologist' && q.bib.year === '2003' && q.bib.volume === '38' && q.bib.pages === '43-52', `[${label}] journal·year·volume·pages 속성 → 서지정보`);
    ok(q.bib?.doi === '10.1207/S15326985EP3801_6', `[${label}] DOI URL → DOI 정규화`);
    ok(q.url === 'https://www.tandfonline.com/doi/abs/10.1207/S15326985EP3801_6' && q.fileName === 'obsidian-real-note.md' && !q.id, `[${label}] url 속성, 파일명 기록, ID 없음(새 자료)`);
    ok(q.createdAt && !Number.isNaN(Date.parse(q.createdAt)), `[${label}] created 속성 → 등록일`);
    const nm = normalizeMaterial(q, 'x')!;
    ok(nm.bibStatus === '서지정보 입력됨', `[${label}] 필수 서지 항목이 모두 있어 '입력됨'`, checkBib(nm));
    ok(cite({ ...nm, bib: { ...nm.bib!, title: undefined } }, 'APA 7')?.startsWith('Mayer, R. E., & Moreno, R. (2003). Nine Ways'), `[${label}] 가져온 서지로 APA 서식 생성`);
  }
}

/* ───────── 5. 참고문헌 서식 ───────── */

function citationTests() {
  section('5. 참고문헌 서식 — 유형별 필수 항목 · 4개 양식');
  const j = mat(journalBib);
  eq(cite(j, 'APA 7'), 'Mayer, R. E., & Moreno, R. (2003). Nine ways to reduce cognitive load in multimedia learning. Educational Psychologist, 38(1), 43–52. https://doi.org/10.1207/S15326985EP3801_6', 'APA 7 학술지 (2인, DOI)');
  eq(formatCitation(j, 'APA 7')?.filter((s) => typeof s !== 'string'), [{ i: 'Educational Psychologist' }, { i: '38' }], 'APA 7 학술지명·권 기울임');
  eq(cite(j, 'Chicago'), 'Mayer, Richard E., and Roxana Moreno. 2003. “Nine ways to reduce cognitive load in multimedia learning.” Educational Psychologist 38 (1): 43–52. https://doi.org/10.1207/S15326985EP3801_6.', 'Chicago 저자-연도 학술지');
  eq(cite(j, 'MLA 9'), 'Mayer, Richard E., and Roxana Moreno. “Nine ways to reduce cognitive load in multimedia learning.” Educational Psychologist, vol. 38, no. 1, 2003, pp. 43–52, https://doi.org/10.1207/S15326985EP3801_6.', 'MLA 9 학술지');
  eq(cite(j, '국내 학술지 일반형'), 'Mayer, Richard E.·Moreno, Roxana, 「Nine ways to reduce cognitive load in multimedia learning」, 『Educational Psychologist』 38(1), 2003, 43-52쪽. DOI: https://doi.org/10.1207/S15326985EP3801_6', '국내 일반형 학술지');

  const kj = mat({ type: 'journal', author: '', authors: ['홍길동', '김철수'], year: '2024', publisher: '한국콘텐츠학회', title: '모션그래픽 자막의 문화 정보 전달 연구', container: '한국콘텐츠학회논문지', volume: '24', issue: '3', pages: '45-67' });
  eq(cite(kj, '국내 학술지 일반형'), '홍길동·김철수, 「모션그래픽 자막의 문화 정보 전달 연구」, 『한국콘텐츠학회논문지』 24(3), 한국콘텐츠학회, 2024, 45-67쪽.', '국내 일반형 — 한글 저자 (가상 자료)');
  eq(cite(kj, 'APA 7'), '홍길동, 김철수 (2024). 모션그래픽 자막의 문화 정보 전달 연구. 한국콘텐츠학회논문지, 24(3), 45–67.', 'APA 7 — 한글 저자는 이름 그대로, & 없이');

  const book = mat({ type: 'book', author: '', authors: ['Mayer, Richard E.'], year: '2021', publisher: 'Cambridge University Press', title: 'Multimedia learning', edition: '3', place: 'Cambridge' });
  eq(cite(book, 'APA 7'), 'Mayer, R. E. (2021). Multimedia learning (3rd ed.). Cambridge University Press.', 'APA 7 단행본 (판)');
  eq(cite(book, 'Chicago'), 'Mayer, Richard E. 2021. Multimedia learning. 3rd ed. Cambridge: Cambridge University Press.', 'Chicago 단행본 (출판지)');
  eq(cite(book, 'MLA 9'), 'Mayer, Richard E. Multimedia learning. 3rd ed., Cambridge University Press, 2021.', 'MLA 9 단행본');
  eq(cite(book, '국내 학술지 일반형'), 'Mayer, Richard E., 『Multimedia learning』 제3판, Cambridge: Cambridge University Press, 2021.', '국내 일반형 단행본');

  const chap = mat({ type: 'chapter', author: '', authors: ['Sweller, John'], year: '2005', publisher: 'Cambridge University Press', title: 'Implications of cognitive load theory for multimedia learning', container: 'The Cambridge handbook of multimedia learning', editors: ['Mayer, Richard E.'], pages: '19-30' });
  eq(cite(chap, 'APA 7'), 'Sweller, J. (2005). Implications of cognitive load theory for multimedia learning. In R. E. Mayer (Ed.), The Cambridge handbook of multimedia learning (pp. 19–30). Cambridge University Press.', 'APA 7 편저 수록 장');
  ok(checkBib(chap).warnings.some((w) => w.includes('출판지')), 'Chicago용 출판지는 권장 항목으로 안내');

  const thesis = mat({ type: 'thesis', author: '', authors: ['이수연'], year: '2026', publisher: '한국외국어대학교', title: 'AI 모션그래픽 기반 한중문화콘텐츠 개발 연구', degree: '석사' });
  eq(cite(thesis, 'APA 7'), '이수연 (2026). AI 모션그래픽 기반 한중문화콘텐츠 개발 연구 [석사학위논문, 한국외국어대학교].', 'APA 7 한글 학위논문 (가상 자료)');
  eq(cite(thesis, '국내 학술지 일반형'), '이수연, 「AI 모션그래픽 기반 한중문화콘텐츠 개발 연구」, 한국외국어대학교 석사학위논문, 2026.', '국내 일반형 학위논문');

  const web = mat({ type: 'web', author: '', authors: ['한국콘텐츠진흥원'], year: 'n.d.', publisher: '', title: '콘텐츠 산업 동향', container: 'KOCCA', accessed: '2026-10-11' }, { url: 'https://www.kocca.kr/report' });
  eq(cite(web, '국내 학술지 일반형'), '한국콘텐츠진흥원, 「콘텐츠 산업 동향」, KOCCA, 연도 미상. https://www.kocca.kr/report (검색일: 2026.10.11)', '국내 일반형 웹 문서 (자료 URL 사용, 검색일)');
  eq(cite(web, 'MLA 9'), '한국콘텐츠진흥원. “콘텐츠 산업 동향.” KOCCA, www.kocca.kr/report. Accessed 11 Oct. 2026.', 'MLA 9 웹 문서 (n.d. 생략, 접속일)');

  const video = mat({ type: 'video', author: '', authors: ['채널명'], year: '2025', publisher: '', title: '중국 드라마 속 문화 표현', container: 'YouTube' }, { url: 'https://www.youtube.com/watch?v=abcdefghijk' });
  eq(cite(video, 'APA 7'), '채널명 (2025). 중국 드라마 속 문화 표현 [동영상]. YouTube. https://www.youtube.com/watch?v=abcdefghijk', 'APA 7 영상');

  const authors = (n: number) => Array.from({ length: n }, (_, i) => `Last${i + 1}, First`);
  const many = (n: number) => mat({ ...journalBib, authors: authors(n) });
  ok(cite(many(3), 'APA 7')?.startsWith('Last1, F., Last2, F., & Last3, F. (2003)'), 'APA 7 저자 3명');
  ok(cite(many(21), 'APA 7')?.startsWith('Last1, F., Last2, F.') && cite(many(21), 'APA 7')!.includes('Last19, F., . . . Last21, F. (2003)'), 'APA 7 저자 21명 이상 (19명 … 마지막 저자)');
  ok(cite(many(3), 'MLA 9')?.startsWith('Last1, First, et al. “'), 'MLA 9 저자 3명 이상 et al.');
  ok(cite(many(3), 'Chicago')?.startsWith('Last1, First, First Last2, and First Last3. 2003.'), 'Chicago 저자 3명');

  const noVol = mat({ ...journalBib, volume: undefined });
  ok(formatCitation(noVol, 'APA 7') === null && checkBib(noVol).missing.includes('권') && noVol.bibStatus === '서지정보 확인 필요', '필수 항목(권)이 없으면 서식을 만들지 않고 확인 필요');
  const legacy = mat({ author: '홍길동', year: '2024', publisher: '발행처' });
  ok(legacy.bibStatus === '서지정보 확인 필요' && checkBib(legacy).missing[0] === '자료 유형 미지정', 'v1 서지정보(유형 없음)는 확인 필요');
  ok(checkBib(mat({ ...journalBib, year: '2003년' })).missing.some((x) => x.includes('연도 형식')), '연도 형식 오류 감지');
  ok(checkBib(mat({ ...journalBib, doi: 'abc' })).missing.some((x) => x.includes('DOI')), 'DOI 형식 오류 감지');
  ok(checkBib(mat({ ...journalBib, year: 'n.d.' })).missing.some((x) => x.includes('n.d. 불가')), '학술지 논문에는 n.d. 불가');
  ok(checkBib(mat({ ...journalBib, authors: ['Richard Mayer'] })).warnings.some((w) => w.includes("'성, 이름'")), "쉼표 없는 영문 이름은 '성, 이름' 형식 안내");
  ok(segsToHtml(formatCitation(j, 'APA 7')!).includes('<i>Educational Psychologist</i>'), 'HTML 내보내기에서 기울임 유지');

  const sorted = sortForStyle([mat(journalBib, { id: 'a' }), mat({ ...kj.bib! }, { id: 'b' }), mat({ ...book.bib!, authors: ['Anderson, A.'] }, { id: 'c' })], '국내 학술지 일반형');
  eq(sorted.map((m) => m.id), ['b', 'c', 'a'], '국내 일반형 정렬: 한글 저자 먼저, 이후 영문 성 순');
  eq(sortForStyle([mat(journalBib, { id: 'a' }), mat({ ...book.bib!, authors: ['Anderson, A.'] }, { id: 'c' })], 'APA 7').map((m) => m.id), ['c', 'a'], 'APA 정렬: 첫 저자 성 순');
  eq(sameAuthorYear([mat(journalBib, { id: 'a' }), mat(journalBib, { id: 'b' })]), ['Mayer, Richard E.; Moreno, Roxana (2003)'], '같은 저자·연도 자료 감지 (2003a/b 안내용)');
}

function recoveryAckTests() {
  console.log('\n[6] 복구 사본 확인 기록');
  const copy = (user: string, id: string, savedAt: string) => ({ key: recoveryKey(user, id), version: 1, savedAt, state: {} as AppState }) as RecoveryCopy;
  const a1 = copy('user-a', 'tab1', '2026-11-08T05:00:00.000Z');
  const a2 = copy('user-a', 'tab2', '2026-11-08T06:00:00.000Z');
  eq(visibleRecovery([a1, a2], []).map((c) => c.key), [a1.key, a2.key], '확인 기록이 없으면(읽기 실패 포함) 모든 사본을 안내');
  const acks = nextRecoveryAcks([], [a1, a2], [a1, a2]);
  eq(visibleRecovery([a1, a2], acks), [], '확인한 사본은 안내에서 제외');
  const a1Again = { ...a1, savedAt: '2026-11-08T07:00:00.000Z' };
  eq(visibleRecovery([a1Again, a2], acks).map((c) => c.key), [a1.key], '같은 사본이 다시 저장되면(savedAt 변경) 다시 안내');
  const a3 = copy('user-a', 'tab3', '2026-11-08T08:00:00.000Z');
  eq(visibleRecovery([a1, a2, a3], acks).map((c) => c.key), [a3.key], '새로 생긴 사본은 안내');
  eq(nextRecoveryAcks(acks, [a3], [a2, a3]), [{ key: a2.key, savedAt: a2.savedAt }, { key: a3.key, savedAt: a3.savedAt }], '이미 없어진 사본의 기록은 정리하고 남은 사본의 기록은 유지');
  eq(nextRecoveryAcks(acks, [a1Again], [a1Again, a2]), [{ key: a2.key, savedAt: a2.savedAt }, { key: a1.key, savedAt: a1Again.savedAt }], '다시 확인하면 새 savedAt으로 바뀜(중복 기록 없음)');
  ok(recoveryAckKey('user-a') !== recoveryAckKey('user-b'), '확인 기록은 계정마다 따로 저장');
  const b1 = copy('user-b', 'tab1', a1.savedAt);
  eq(visibleRecovery([b1], acks).map((c) => c.key), [b1.key], '다른 계정의 확인 기록은 적용되지 않음');
  ok(!recoveryAckKey('user-a').startsWith('ai-wiki:cloud-draft:user-a:'), '확인 기록 키는 복구 사본으로 읽히지 않음');
  ok(acks.every((a) => !('state' in a)), '확인 기록에는 key·savedAt만 저장(사본 내용 복제 없음)');
}

function citeCheckTests() {
  console.log('\n[7] 본문 인용 점검');
  const m = (id: string, authors: string[], year: string): Material =>
    ({ ...normalizeMaterial({ id, title: `자료 ${id}`, sourceType: 'PDF' })!, bib: { author: authors.join('; '), authors, year, publisher: '' } }) as Material;
  const mats = [
    m('hong', ['홍길동'], '2020'),
    m('mayer', ['Mayer, Richard E.', 'Moreno, Roxana'], '2003'),
    m('smith', ['Smith, J.', 'Doe, A.', 'Roe, B.'], '2021'),
    m('wang', ['王小明'], '2018'),
    m('kim1', ['Kim, Minsu'], '2019'),
    m('lee-a', ['Lee, Ara'], '2023a'),
    m('lee-b', ['Lee, Ara'], '2023b'),
    m('park1', ['박지민'], '2022'),
    m('park2', ['박지민'], '2022'),
  ];
  const one = (text: string) => extractCitations(text).map((c) => matchCitation(c, mats));
  const ids = (text: string) => one(text).map((c) => `${c.status}:${c.ids.join('+')}`);

  eq(ids('선행연구가 있다(홍길동, 2020).'), ['matched:hong'], '괄호형 한글 인용');
  eq(ids('홍길동(2020)은 이를 지적했다.'), ['matched:hong'], '서술형 한글 인용');
  eq(ids('(홍길동 외, 2020)'), ['matched:hong'], "'외' 인용");
  eq(ids('(Mayer & Moreno, 2003)'), ['matched:mayer'], '영문 두 저자 괄호형');
  eq(ids('Smith et al. (2021) found'), ['matched:smith'], '영문 et al. 서술형');
  eq(ids('王小明(2018)指出'), ['matched:wang'], '중국어 서술형');
  eq(ids('(王小明 等, 2018)'), ['matched:wang'], '중국어 等 괄호형');
  eq(ids('(Kim, 2019, p. 12)'), ['matched:kim1'], '쪽 번호가 붙은 인용');
  eq(ids('(홍길동, 2020; Kim, 2019)'), ['matched:hong', 'matched:kim1'], '한 괄호 안 여러 인용');
  eq(ids('(Lee, 2023b)'), ['matched:lee-b'], '2023a/b 표기가 자료와 일치하면 연결');
  eq(one('(박지민, 2022)').map((c) => c.status), ['ambiguous'], '같은 저자·연도 자료가 여럿이면 확인 필요 (동명 저자)');
  eq(one('(박지민, 2022a)').map((c) => c.status), ['ambiguous'], '2022a로 인용했지만 자료에 a/b 표기가 없으면 확인 필요');
  eq(one('(홍길동, 2019)').map((c) => [c.status, !!c.note]), [['unmatched', true]], '저자는 있으나 연도가 다르면 연결하지 않고 이유 표시');
  eq(one('(박영희, 2015)').map((c) => c.status), ['unmatched'], '목록에 없는 저자는 연결되지 않음');
  eq(extractCitations('2020년 기준(2020년)으로 집계했다(N=120).').length, 0, '연도만 있는 괄호·숫자 괄호는 인용으로 보지 않음');

  const chapters = [
    { id: 'c1', title: 'Ⅰ. 서론', sections: [], text: '홍길동(2020)은 … (Mayer & Moreno, 2003). 선행연구(2020)에 따르면 … (박영희, 2015) (박지민, 2022)', citedIds: ['hong', 'smith'] },
    { id: 'c2', title: 'Ⅱ. 이론', sections: [], text: 'Smith et al. (2021)' },
  ];
  const refIds = new Set(['hong', 'smith', 'wang', 'park1']);
  const basisIds = new Set(['hong', 'smith', 'wang', 'park1', 'mayer']);
  const r = checkCitations(chapters, mats, refIds, basisIds);
  eq(r.citedNotInRefs.map((x) => [x.material.id, x.reason]), [['mayer', '서지 미완성']], '본문에 인용됐지만 참고문헌에 없는 자료와 이유');
  eq(r.refsNotCited.map((x) => x.id), ['wang'], '참고문헌에만 있는 자료 (후보로 걸린 자료는 단정하지 않음)');
  eq(r.unmatched.map((c) => c.raw), ['(박영희, 2015)'], '자료와 연결되지 않는 괄호형 인용');
  eq(r.needsCheck.map((c) => c.status).sort(), ['ambiguous', 'unmatched'], "서술형 비인용 의심('선행연구(2020)')과 동명 저자는 확인 필요");
  eq(r.aiMismatch.map((x) => [x.chapterId, x.missingInText.map((y) => y.id), x.notInAi.map((y) => y.id)]), [['c1', ['smith'], ['mayer']]], 'AI 인용 기록과 본문 차이 (기록이 있는 장만)');

  const loaded = normalizeThesis({ projectId: 'p', titleKo: 't', chapters: [{ id: 'a', title: 'Ⅰ', text: 'x', citedIds: ['hong'] }, { id: 'b', title: 'Ⅱ', text: 'y' }] });
  eq(loaded?.chapters.map((c) => c.citedIds), [['hong'], undefined], '장별 citedIds는 저장·복원되고, 이전 원고는 필드 없이 그대로');
}

async function footnoteTests() {
  console.log('\n[8] 각주');
  const s = splitNotes('본문입니다.[^1]\n[^1]: 첫 각주\n[^1]: 다시 정의\n[^a]:   두 번째  ');
  eq([s.body, [...s.defs], s.duplicates], ['본문입니다.[^1]', [['1', '첫 각주'], ['a', '두 번째']], ['1']], '정의 줄 분리·중복 정의 기록(처음 정의 사용)');
  const defs = new Map([['1', '각주 하나'], ['b', '각주 둘']]);
  eq(segmentLine('앞[^1] 뒤[^b]', defs), [{ text: '앞' }, { note: '각주 하나' }, { text: ' 뒤' }, { note: '각주 둘' }], '문단을 글자/각주 조각으로 나눔');
  eq(segmentLine('정의 없는 표시[^9]', defs), [{ text: '정의 없는 표시[^9]' }], '정의 없는 표시는 글자로 남김');
  eq(segmentLine('[^1]로 시작', defs), [{ note: '각주 하나' }, { text: '로 시작' }], '문단 맨 앞 각주');

  const chk = checkFootnotes([
    { title: 'Ⅰ', text: '가[^1] 나[^1] 다[^x] 라[^e]\n[^1]: 내용\n[^1]: 중복\n[^u]: 안 씀\n[^e]:' },
    { title: 'Ⅱ', text: '각주 없음' },
  ]);
  eq(chk.count, 2, '각주로 바뀌는 표시 수(정의 없는·빈 표시 제외)');
  eq(chk.issues.map((x) => `${x.label}:${x.kind}`).sort(), ['1:여러 번 참조', '1:중복 정의', 'e:내용 없음', 'u:사용되지 않음', 'x:정의 없음'].sort(), '정의 없음·중복·미사용·빈 내용·여러 번 참조 경고');

  // HWPX: 실제 각주 객체, 문서 전체 연속 번호, 고유 instId, 이스케이프
  const doc = {
    ...(sampleThesis as unknown as ThesisDoc),
    chapters: [
      { title: 'Ⅰ. 서론', text: '첫 문장이다.[^1] 중간[^2] 끝.\n## 1. 배경[^1]\n[^1]: A & B <C> "인용"\n[^2]: 두 번째' },
      { title: 'Ⅱ. 본론', text: '다음 장 문장.[^1]\n정의 없는 표시[^9] 유지\n[^1]: 세 번째' },
    ],
  };
  for (const docType of ['학위논문', '학술지논문'] as const) {
    const { section, header } = thesisXml({ ...doc, docType });
    const notes = [...section.matchAll(/<hp:footNote number="(\d+)" suffixChar="41" instId="(\d+)">/g)];
    eq(notes.map((m) => m[1]), ['1', '2', '3', '4'], `${docType}: 각주 4개, 문서 전체 연속 번호`);
    eq(new Set(notes.map((m) => m[2])).size, 4, `${docType}: instId가 모두 다름`);
    eq([...section.matchAll(/<hp:autoNum num="(\d+)" numType="FOOTNOTE">/g)].map((m) => m[1]), ['1', '2', '3', '4'], `${docType}: 각주 번호 필드`);
    ok(section.includes('paraPrIDRef="10" styleIDRef="15"') && section.includes('<hp:run charPrIDRef="3"><hp:ctrl><hp:autoNum'), `${docType}: 골격의 각주 스타일(15)·문단(10)·글자(3) 사용`);
    ok(header.includes('<hh:style id="15" type="PARA"') && header.includes('<hh:paraPr id="10"') && header.includes('<hh:charPr id="3"'), `${docType}: 참조하는 스타일·모양이 header에 있음`);
    ok(section.includes('<hp:t> A &amp; B &lt;C&gt; &quot;인용&quot;</hp:t>') && !section.includes('<C>'), `${docType}: 각주 내용 특수문자 이스케이프`);
    ok(section.includes('<hp:t>첫 문장이다.</hp:t><hp:ctrl><hp:footNote number="1"') && section.includes('<hp:t> 끝.</hp:t>'), `${docType}: 문장 중간 각주 앞뒤 글자 분리`);
    ok(/<\/hp:footNote><\/hp:ctrl><hp:t\/><\/hp:run>/.test(section), `${docType}: 문단 끝 각주 뒤 빈 글자(한글 저장 형식)`);
    ok(!section.includes('[^1]') && !section.includes('[^2]') && !section.includes('세 번째</hp:t></hp:run></hp:p><hp:p'), `${docType}: 각주 표시와 정의 줄은 본문 문단으로 남지 않음`);
    ok(section.includes('정의 없는 표시[^9] 유지'), `${docType}: 정의 없는 표시는 글자 그대로`);
    eq((section.match(/<hp:footNote /g) ?? []).length, (section.match(/<\/hp:footNote>/g) ?? []).length, `${docType}: 각주 태그 짝이 맞음`);
  }
  ok(!thesisXml({ ...doc, docType: '학위논문' }).section.includes('    1. 배경[^1]'), '목차의 절 제목에서 각주 표시 제거');

  // 각주가 없는 원고는 기존과 같은 HWPX 바이트 (main 0780824 기준값)
  const when = new Date('2026-01-15T12:00:00Z');
  const sha = async (d: ThesisDoc) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buildThesisHwpx(d, when)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const base = sampleThesis as unknown as ThesisDoc;
  // 학위논문 기준값: STEP 09-B에서 예시 원고(제목 3줄·부제목 2줄)의 겉표지가 쪽을 넘던 것을 빈 줄만 줄여 맞추면서 바뀜.
  // 글자 줄·순서는 그대로임을 아래 '양식 유무' 비교와 표지 쪽 맞춤 검사에서 확인한다.
  eq(await sha({ ...base, docType: '학위논문' }), '937d2d779e53b6300765ecb896904d46f4126ba31cdd4949c91e0ea75236a895', '각주 없는 학위논문 HWPX 기준 출력 (표지 쪽 맞춤 · 서식 7 초록 간격 반영)');
  eq(await sha({ ...base, docType: '학술지논문', journal: '시험용 학술지', affiliation: '시험용 소속' }), 'b39f54d5d395447bbc8f2562b34668bb97c3261ae6f7471f5091486bfd9582c7', '각주 없는 학술지논문 HWPX는 기존 출력과 동일');
}

function saveHistoryTests() {
  console.log('\n[9] 프로젝트별 저장 이력');
  const proj = (id: string) => ({ id, name: id, topic: '', keywords: [], overview: '', defaultView: '', status: '진행 중', createdAt: 'x', updatedAt: 'x', degree: '석사', department: '', advisor: '', student: '', studentEn: '', departmentEn: '' }) as unknown as AppState['projects'][number];
  const mat = (id: string, projectId: string, title = id) => ({ ...normalizeMaterial({ id, title, sourceType: 'PDF', createdAt: '2026-01-01T00:00:00.000Z' })!, projectId });
  const base: AppState = {
    materials: [mat('m1', 'P1'), mat('m2', 'P1'), mat('m3', 'P2')],
    settings: {} as AppState['settings'], writing: {} as AppState['writing'], selectedId: null,
    projects: [proj('P1'), proj('P2')], currentProjectId: 'P1', events: [], aiOutputs: [],
    theses: [{ projectId: 'P1', titleKo: 't', subtitle: '', titleEn: '', submitYear: '2026', submitMonth: '12', chapters: [], abstractKo: '', abstractEn: '', keywordsEn: '', materialIds: [], updatedAt: 'a' }],
  };
  const ids = (cs: SaveChange[]) => cs.map((c) => c.projectId);

  eq(changedProjects(base, base), [], '변경 없음 → 기록 없음');
  eq(changedProjects(base, { ...base, settings: { ...base.settings }, selectedId: 'm1', currentProjectId: 'P2' }), [], '프로젝트와 무관한 변경(설정·선택)만 → 기록 없음');
  eq(changedProjects(base, { ...base, events: [{ id: 'e', projectId: 'P1', at: '2026-01-01T00:00:00.000Z', kind: '저장', text: '저장 — 원고' }] }), [], '이력만 바뀐 저장 → 기록 없음 (반복 저장 차단)');
  eq(changedProjects(base, { ...base, materials: base.materials.map((m) => ({ ...m })) }), [], '객체만 새로 만들고 내용이 같으면(복원 등) 기록 없음');
  const added = changedProjects(base, { ...base, materials: [mat('m9', 'P1'), ...base.materials] });
  eq(added, [{ projectId: 'P1', counts: { added: 1, updated: 0, removed: 0, draft: false, outputs: 0, info: false } }], '자료 추가 → 그 프로젝트만');
  eq(changedProjects(base, { ...base, materials: base.materials.map((m) => (m.id === 'm2' ? { ...m, title: '수정' } : m)) })[0].counts.updated, 1, '자료 수정');
  eq(changedProjects(base, { ...base, materials: base.materials.filter((m) => m.id !== 'm1') })[0].counts.removed, 1, '자료 삭제');
  eq(ids(changedProjects(base, { ...base, materials: base.materials.map((m) => (m.id === 'm1' ? { ...m, projectId: 'P2' } : m)) })), ['P1', 'P2'], '자료를 다른 프로젝트로 옮기면 양쪽 모두');
  eq(changedProjects(base, { ...base, theses: [{ ...base.theses[0], abstractKo: '초록', updatedAt: 'b' }] })[0].counts.draft, true, '원고 변경');
  eq(changedProjects(base, { ...base, aiOutputs: [{ id: 'o1', projectId: 'P2', kind: '전체 분석', title: 'x', createdAt: 'x', model: 'm', content: 'c', materialIds: [] }] }), [{ projectId: 'P2', counts: { added: 0, updated: 0, removed: 0, draft: false, outputs: 1, info: false } }], 'AI 결과물 추가');
  eq(changedProjects(base, { ...base, projects: [{ ...base.projects[0], topic: '새 주제' }, base.projects[1]] })[0].counts.info, true, '프로젝트 정보 수정');
  eq(changedProjects(base, { ...base, projects: [base.projects[1]], materials: base.materials.filter((m) => m.projectId !== 'P1') }), [], '삭제된 프로젝트는 기록하지 않음');

  const c = { added: 2, updated: 1, removed: 0, draft: true, outputs: 0, info: false };
  eq(formatSave(c), '저장 — 자료 추가 2건, 자료 수정 1건, 원고', '요약 문구');
  eq(parseSave(formatSave(c)), c, '요약 문구 ↔ 숫자 왕복');
  eq(parseSave('자료를 추가했습니다.'), null, '다른 이력 문구는 묶지 않음');
  eq([eventLabel({ kind: '저장', text: formatSave(c) }), eventLabel({ kind: '자료', text: '저장 — 그대로' }), eventLabel({ kind: '저장', text: '직접 쓴 문구' })], ['자료 추가 2건, 자료 수정 1건, 원고', '저장 — 그대로', '직접 쓴 문구'], "화면 표시: '저장' 이력만 앞의 '저장 — '를 빼고 보여 줌 (저장 데이터는 그대로)");

  let n = 0;
  const id = () => `ev${++n}`;
  const t0 = '2026-01-01T09:00:00.000Z';
  const one = recordSaves([], [{ projectId: 'P1', counts: c }], t0, id);
  eq(one.map((e) => [e.id, e.kind, e.at, e.text]), [['ev1', '저장', t0, '저장 — 자료 추가 2건, 자료 수정 1건, 원고']], "새 '저장' 이력");
  const other = { id: 'x', projectId: 'P1', at: '2026-01-01T09:01:00.000Z', kind: '자료' as const, text: '자료를 추가했습니다.' };
  const t1 = '2026-01-01T09:05:00.000Z';
  const merged = recordSaves([other, ...one], [{ projectId: 'P1', counts: { ...c, added: 1, draft: false, info: true } }], t1, id);
  eq(merged.map((e) => [e.id, e.at, e.text]), [['ev1', t1, '저장 — 자료 추가 3건, 자료 수정 2건, 원고, 프로젝트 정보'], ['x', other.at, other.text]], '10분 안 같은 프로젝트 저장은 하나로 묶고 맨 앞으로 (같은 id)');
  const t2 = '2026-01-01T09:15:01.000Z';
  eq(recordSaves(merged, [{ projectId: 'P1', counts: c }], t2, id).filter((e) => e.kind === '저장').length, 2, '10분이 지나면 새 이력');
  eq(recordSaves(one, [{ projectId: 'P2', counts: c }], t1, id).map((e) => e.projectId), ['P2', 'P1'], '다른 프로젝트는 따로 기록');
  const full = Array.from({ length: MAX_EVENTS }, (_, i) => ({ id: `old${i}`, projectId: 'P2', at: t0, kind: '자료' as const, text: 't' }));
  const capped = recordSaves(full, [{ projectId: 'P1', counts: c }], t1, id);
  eq([capped.length, capped[0].kind, capped[capped.length - 1].id], [MAX_EVENTS, '저장', `old${MAX_EVENTS - 2}`], '전체 500건 제한 유지');

  // 저장 성공 → 기록 → 기록만 바뀐 다음 저장은 다시 기록하지 않는 흐름
  const s1 = { ...base, materials: [mat('m9', 'P1'), ...base.materials] };
  const ch1 = changedProjects(base, s1);
  const s2 = { ...s1, events: recordSaves(s1.events, ch1, t0, id) };
  eq([ch1.length, changedProjects(s1, s2).length], [1, 0], '기록 후 다음 저장에서 반복 기록이 생기지 않음');
  eq(normalizeEvent({ id: 'e', projectId: 'P1', at: t0, kind: '저장', text: '저장 — 원고' })?.kind, '저장', "'저장' 이력 종류가 불러오기에서 유지됨");
}

async function saveLoopTests() {
  console.log('\n[10] 저장 → 이력 등록 → 이력 저장 통합 흐름 (가짜 저장 엔진, 서버 접속 없음)');
  const proj = (id: string) => ({ id, name: id, topic: '', keywords: [], overview: '', defaultView: '', status: '진행 중', createdAt: 'x', updatedAt: 'x', degree: '석사', department: '', advisor: '', student: '', studentEn: '', departmentEn: '' }) as unknown as AppState['projects'][number];
  const mat = (id: string, projectId: string) => ({ ...normalizeMaterial({ id, title: id, sourceType: 'PDF', createdAt: '2026-01-01T00:00:00.000Z' })!, projectId });
  const boot = (): AppState => ({
    materials: [mat('m1', 'P1'), mat('m2', 'P2')],
    settings: {} as AppState['settings'], writing: {} as AppState['writing'], selectedId: null,
    projects: [proj('P1'), proj('P2')], currentProjectId: 'P1', events: [], aiOutputs: [],
    theses: [{ projectId: 'P2', titleKo: 't', subtitle: '', titleEn: '', submitYear: '2026', submitMonth: '12', chapters: [], abstractKo: '', abstractEn: '', keywordsEn: '', materialIds: [], updatedAt: 'a' }],
  });
  const tick = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); };

  class FakeEngine {
    saves: AppState[] = [];
    failNext = 0;
    gate: Promise<void> | null = null;
    async save(s: AppState) {
      if (this.gate) await this.gate;
      if (this.failNext > 0) { this.failNext--; throw new Error('가짜 저장 실패'); }
      this.saves.push(s);
    }
  }
  /** CloudStore와 같은 순서: 변경 → 저장 대기열 → 성공 시 이력 기록(일반 변경처럼 다시 저장) */
  class Harness {
    state: AppState;
    edits = 0;
    saved = 0;
    error: string | null = null;
    clock = '2026-01-01T09:00:00.000Z';
    private n = 0;
    loop: SaveLoop;
    constructor(public engine: FakeEngine, b = boot()) {
      this.state = b;
      this.loop = new SaveLoop(engine, b, {
        isMounted: () => true,
        onSaved: (edits, changes) => {
          this.saved = Math.max(this.saved, edits);
          if (changes.length) this.change((s) => applySaveRecord(s, changes, this.clock, () => `ev${++this.n}`));
        },
        onError: (m) => { this.error = m; },
      });
    }
    change(fn: (s: AppState) => AppState) {
      this.state = fn(this.state);
      this.edits++;
      void this.loop.enqueue(this.state, this.edits);
    }
    retry() { this.loop.resume(); this.error = null; void this.loop.enqueue(this.state, this.edits); }
    saveEvents() { return this.state.events.filter((e) => e.kind === '저장'); }
  }
  const addMat = (id: string, p: string) => (s: AppState) => ({ ...s, materials: [mat(id, p), ...s.materials] });

  // 1. 정상: 저장 성공 → 이력 1건 → 이력 저장 1번 → 멈춤
  {
    const eng = new FakeEngine();
    const h = new Harness(eng);
    const before = h.state;
    h.change(addMat('n1', 'P1'));
    await tick();
    eq([eng.saves.length, h.saveEvents().length, h.saved === h.edits], [2, 1, true], '저장 성공 → 이력 1건 → 이력 저장 1번 후 대기 상태');
    ok(eng.saves[1].events.some((e) => e.kind === '저장' && e.projectId === 'P1'), '이력이 서버 저장 내용에 포함됨');
    await tick();
    eq(eng.saves.length, 2, '추가 저장이 더 생기지 않음 (무한 반복 없음)');
    const last = h.state;
    ok(last.materials.find((m) => m.id === 'm2') === before.materials.find((m) => m.id === 'm2') && last.theses === before.theses && last.projects === before.projects && last.settings === before.settings && last.aiOutputs === before.aiOutputs, '다른 프로젝트(P2) 자료·원고·프로젝트·설정은 그대로');
    eq(h.state.events.map((e) => e.projectId), ['P1'], '이력은 바뀐 프로젝트(P1)에만');
  }

  // 2. 저장 실패 → 기록 없음 → 재시도 성공 시 그동안의 변경을 한 번에 기록
  {
    const eng = new FakeEngine();
    eng.failNext = 1;
    const h = new Harness(eng);
    h.change(addMat('n1', 'P1'));
    await tick();
    eq([eng.saves.length, h.saveEvents().length, !!h.error], [0, 0, true], '저장 실패 → 이력 없음, 오류 표시');
    h.change(addMat('n2', 'P1'));
    await tick();
    eq(eng.saves.length, 0, '실패 후에는 다시 시도 전까지 저장하지 않음');
    h.retry();
    await tick();
    eq([eng.saves.length, h.saveEvents().length, h.saveEvents()[0]?.text], [2, 1, '저장 — 자료 추가 2건'], '재시도 성공 → 실패 동안의 변경을 이력 1건으로');
  }

  // 3. 이력 저장 실패 → 재시도 → 이력 중복·반복 없음
  {
    const eng2 = new FakeEngine();
    const h2 = new Harness(eng2);
    const origSave = eng2.save.bind(eng2);
    let calls = 0;
    eng2.save = async (s: AppState) => { calls++; if (calls === 2) throw new Error('이력 저장 실패'); return origSave(s); };
    h2.change(addMat('n1', 'P1'));
    await tick();
    eq([eng2.saves.length, h2.saveEvents().length, !!h2.error], [1, 1, true], '이력 저장 실패 → 화면 이력 1건, 오류 표시');
    h2.retry();
    await tick();
    eq([eng2.saves.length, h2.saveEvents().length], [2, 1], '재시도로 이력 저장 → 이력 중복 없음');
    ok(eng2.saves[1].events.filter((e) => e.kind === '저장').length === 1, '서버에 저장된 이력도 1건');
    await tick();
    eq(eng2.saves.length, 2, '재시도 뒤 반복 저장 없음');
  }

  // 4. 저장 중 추가 수정 → 각각 정확히 기록
  {
    const eng = new FakeEngine();
    let open!: () => void;
    eng.gate = new Promise((r) => { open = r; });
    const h = new Harness(eng);
    h.change(addMat('n1', 'P1'));
    await tick();
    h.change((s) => ({ ...s, theses: s.theses.map((t) => (t.projectId === 'P2' ? { ...t, abstractKo: '초록', updatedAt: 'b' } : t)) }));
    eng.gate = null;
    open();
    await tick();
    eq(h.saveEvents().map((e) => [e.projectId, e.text]).sort(), [['P1', '저장 — 자료 추가 1건'], ['P2', '저장 — 원고']], '저장 중 생긴 다른 프로젝트 수정도 따로 기록');
    const final = eng.saves[eng.saves.length - 1];
    ok(final.materials.some((m) => m.id === 'n1') && final.theses[0].abstractKo === '초록' && final.events.length === 2, '마지막 서버 저장에 모든 변경과 이력 포함');
    const n = eng.saves.length;
    await tick();
    eq(eng.saves.length, n, '추가 저장 없음');
  }

  // 5. 10분 안 저장은 하나로, 10분 뒤는 새 이력
  {
    const eng = new FakeEngine();
    const h = new Harness(eng);
    h.change(addMat('n1', 'P1'));
    await tick();
    h.clock = '2026-01-01T09:05:00.000Z';
    h.change(addMat('n2', 'P1'));
    await tick();
    eq(h.saveEvents().map((e) => [e.at, e.text]), [['2026-01-01T09:05:00.000Z', '저장 — 자료 추가 2건']], '10분 안 두 번 저장 → 이력 1건으로 묶임');
    h.clock = '2026-01-01T09:16:00.000Z';
    h.change(addMat('n3', 'P1'));
    await tick();
    eq(h.saveEvents().length, 2, '10분 뒤 저장 → 새 이력');
    ok(h.saved === h.edits && !h.error, '모든 변경 저장 완료');
  }
}

async function templateTests() {
  console.log('\n[11] 양식 HWPX 분석 (가상 파일: 정상·오류·악성 입력)');
  const enc = new TextEncoder();
  const deflate = async (data: Uint8Array) => {
    const s = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  };
  type Ent = { name: string; data: Uint8Array; deflate?: boolean; size?: number; flags?: number };
  /** 시험용 ZIP 작성기: 크기·플래그를 일부러 틀리게 넣을 수 있다 */
  const zip = async (ents: Ent[]) => {
    const locals: Uint8Array[] = [];
    const centrals: Uint8Array[] = [];
    let offset = 0;
    for (const e of ents) {
      const body = e.deflate ? await deflate(e.data) : e.data;
      const name = enc.encode(e.name);
      const size = e.size ?? e.data.length;
      const lh = new Uint8Array(30 + name.length);
      const dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true); dv.setUint16(6, e.flags ?? 0, true); dv.setUint16(8, e.deflate ? 8 : 0, true);
      dv.setUint32(18, body.length, true); dv.setUint32(22, size, true); dv.setUint16(26, name.length, true); lh.set(name, 30);
      const ch = new Uint8Array(46 + name.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(8, e.flags ?? 0, true); cv.setUint16(10, e.deflate ? 8 : 0, true);
      cv.setUint32(20, body.length, true); cv.setUint32(24, size, true); cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true); ch.set(name, 46);
      locals.push(lh, body); centrals.push(ch);
      offset += lh.length + body.length;
    }
    const cdSize = centrals.reduce((n, c) => n + c.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, ents.length, true); ev.setUint16(10, ents.length, true); ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
    const parts = [...locals, ...centrals, end];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  };
  const rejects = async (name: string, bytes: Uint8Array, pattern: RegExp, msg: string) => {
    try { await analyzeTemplate(name, bytes); ok(false, msg, '오류가 나지 않음'); }
    catch (e) { ok(e instanceof TemplateError && pattern.test(e.message), msg, e instanceof Error ? e.message : String(e)); }
  };

  // 정상: 이 앱이 만든 학위논문 HWPX(한글에서 열리는 형식)를 양식으로 사용
  const thesis = buildThesisHwpx({ ...(sampleThesis as unknown as ThesisDoc), docType: '학위논문' }, new Date('2026-01-15T12:00:00Z'));
  const a = await analyzeTemplate('학위논문 양식.hwpx', thesis);
  eq(a.mapping.map((m) => [m.role, m.style?.engName ?? null]), [['chapter', 'Outline 1'], ['section', 'Outline 2'], ['subsection', 'Outline 3'], ['body', 'Body'], ['reference', null], ['footnote', 'Footnote']], '스타일 자동 연결 (참고문헌 스타일이 없으면 내장 서식 대체)');
  eq([a.page?.widthMm, a.page?.heightMm, a.page?.margins.left, a.page?.margins.right], [190, 260, 30, 20], '쪽 설정 읽기 (19×26cm, 좌 30·우 20mm)');
  eq(a.footnote, { numberType: 'DIGIT', suffix: ')' }, '각주 번호 설정 읽기');
  ok(a.counts.styles > 10 && a.counts.charPr > 0 && a.counts.paraPr > 0 && a.styles.every((s) => s.refsOk), '스타일·글자·문단 모양 수와 참조 확인');

  // 정상: 압축(deflate)된 HWPX도 같은 결과
  const files = new Map<string, Uint8Array>();
  const { header, section } = thesisXml({ ...(sampleThesis as unknown as ThesisDoc), docType: '학술지논문' });
  files.set('mimetype', enc.encode('application/hwp+zip'));
  const deflated = await zip([{ name: 'mimetype', data: files.get('mimetype')! }, { name: 'Contents/header.xml', data: enc.encode(header), deflate: true }, { name: 'Contents/section0.xml', data: enc.encode(section), deflate: true }]);
  const b = await analyzeTemplate('학술지 양식.hwpx', deflated);
  eq([b.page?.widthMm, b.page?.heightMm, b.mapping.filter((m) => m.style).length], [210, 297, 5], '압축된 양식도 읽기 (A4, 연결 5개)');

  // 이름이 한글뿐인 양식 + 참고문헌 스타일 있음 + 참조가 틀린 스타일
  const hdr = (styles: string) => `<?xml version="1.0" encoding="UTF-8"?><hh:head xmlns:hh="x"><hh:fontfaces><hh:fontface lang="HANGUL"/></hh:fontfaces><hh:charProperties itemCnt="1"><hh:charPr id="0" height="1000"/></hh:charProperties><hh:paraProperties itemCnt="2"><hh:paraPr id="0"/><hh:paraPr id="1"/></hh:paraProperties><hh:styles>${styles}</hh:styles></hh:head>`;
  const sec = '<hs:sec xmlns:hs="x"><hp:secPr><hp:pagePr landscape="WIDELY" width="59528" height="84186"><hp:margin header="4252" footer="4252" gutter="0" left="8504" right="8504" top="5668" bottom="4252"/></hp:pagePr><hp:footNotePr><hp:autoNumFormat type="DIGIT" suffixChar=")"/></hp:footNotePr></hp:secPr></hs:sec>';
  const ko = await zip([{ name: 'mimetype', data: enc.encode('application/hwp+zip') }, { name: 'Contents/header.xml', data: enc.encode(hdr('<hh:style id="0" type="PARA" name="바탕글" paraPrIDRef="0" charPrIDRef="0"/><hh:style id="1" type="PARA" name="참고문헌" paraPrIDRef="1" charPrIDRef="0"/><hh:style id="2" type="PARA" name="개요 1" paraPrIDRef="9" charPrIDRef="0"/><hh:style id="3" type="PARA" name="R&amp;D 주석" paraPrIDRef="0" charPrIDRef="0"/>')) }, { name: 'Contents/section0.xml', data: enc.encode(sec) }]);
  const c = await analyzeTemplate('ko.hwpx', ko);
  eq(c.mapping.map((m) => [m.role, m.style?.name ?? null]), [['chapter', null], ['section', null], ['subsection', null], ['body', '바탕글'], ['reference', '참고문헌'], ['footnote', null]], '한글 이름 연결, 참조가 틀린 스타일은 연결하지 않음');
  ok(c.warnings.some((w) => w.includes('개요 1')) && c.styles.some((s) => s.name === 'R&D 주석'), '참조 오류 경고, XML 엔티티는 글자로 해석');
  eq([c.page?.widthMm, c.page?.heightMm], [210, 297], '쪽 크기 HWPUNIT → mm 변환');

  // 오류·악성 입력
  await rejects('양식.docx', thesis, /\.hwpx 파일만/, '.hwpx가 아닌 확장자 거부');
  await rejects('큰.hwpx', new Uint8Array(TEMPLATE_LIMITS.fileBytes + 1), /5MB/, '5MB 초과 거부');
  await rejects('가짜.hwpx', enc.encode('이건 ZIP이 아닙니다'.repeat(10)), /ZIP/, 'ZIP이 아닌 파일 거부');
  await rejects('m.hwpx', await zip([{ name: 'Contents/header.xml', data: enc.encode(header) }]), /mimetype/, 'mimetype 없음 거부');
  await rejects('m2.hwpx', await zip([{ name: 'mimetype', data: enc.encode('application/zip') }]), /mimetype 불일치/, 'HWPX가 아닌 mimetype 거부');
  await rejects('h.hwpx', await zip([{ name: 'mimetype', data: enc.encode('application/hwp+zip') }]), /header\.xml/, 'header.xml 없음 거부');
  await rejects('t.hwpx', await zip([{ name: '../evil.xml', data: enc.encode('x') }]), /경로/, '상위 폴더 경로(../) 항목 거부');
  await rejects('e.hwpx', await zip([{ name: 'mimetype', data: enc.encode('application/hwp+zip'), flags: 1 }]), /암호화/, '암호화 항목 거부');
  await rejects('d.hwpx', await zip([{ name: 'mimetype', data: enc.encode('application/hwp+zip') }, { name: 'Contents/header.xml', data: enc.encode('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa">]><hh:head>&a;</hh:head>') }]), /DOCTYPE|ENTITY/, 'DOCTYPE·ENTITY(엔티티 폭탄·외부 엔티티) 거부');
  await rejects('r.hwpx', await zip([{ name: 'mimetype', data: enc.encode('application/hwp+zip') }, { name: 'Contents/header.xml', data: enc.encode('<hh:head/>'), size: 5_000_000 }]), /압축률|크기/, '선언 크기 대비 비정상 압축률 거부');
  await rejects('b.hwpx', await zip([{ name: 'mimetype', data: enc.encode('application/hwp+zip') }, { name: 'Contents/header.xml', data: new Uint8Array(TEMPLATE_LIMITS.xmlBytes + 1024), deflate: true, size: 50_000 }]), /압축을 푼 크기|실제 크기/, '선언보다 크게 풀리는 압축 폭탄 거부');
  await rejects('s.hwpx', await zip([{ name: 'mimetype', data: enc.encode('application/hwp+zip') }, { name: 'Contents/header.xml', data: enc.encode('<hh:head/>'), size: 3 }]), /실제 크기/, '선언 크기와 실제 크기 불일치 거부');
  await rejects('n.hwpx', await zip(Array.from({ length: TEMPLATE_LIMITS.entries + 1 }, (_, i) => ({ name: `f${i}.txt`, data: enc.encode('x') }))), /항목이 너무 많/, '항목 수 초과 거부');
  await rejects('u.hwpx', await zip([{ name: 'mimetype', data: enc.encode('application/hwp+zip') }, { name: 'Contents/header.xml', data: new Uint8Array([0x3c, 0xff, 0xfe, 0x3e]) }]), /UTF-8/, '잘못된 UTF-8 거부');
  await rejects('x.hwpx', await zip([{ name: 'mimetype', data: enc.encode('application/hwp+zip') }, { name: 'Contents/header.xml', data: enc.encode('<html>hello</html>') }]), /HWPX 형식/, 'HWPX 머리말이 아닌 XML 거부');
}

async function templateOutputTests() {
  console.log('\n[12] 양식 스타일·쪽 설정을 HWPX 출력에 적용 (가상 양식)');
  const enc = new TextEncoder();
  const tplHeader = (opts: { footnote: boolean; borderFill?: boolean }) =>
    '<?xml version="1.0" encoding="UTF-8"?><hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" version="1.4" secCnt="1"><hh:refList>' +
    '<hh:fontfaces itemCnt="1"><hh:fontface lang="HANGUL" fontCnt="1"><hh:font id="0" face="함초롬바탕" type="TTF" isEmbedded="0"/></hh:fontface></hh:fontfaces>' +
    (opts.borderFill === false ? '' : '<hh:borderFills itemCnt="1"><hh:borderFill id="1" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0"/></hh:borderFills>') +
    '<hh:charProperties itemCnt="3"><hh:charPr id="0" height="1000" textColor="#000000"><hh:fontRef hangul="0"/></hh:charPr><hh:charPr id="5" height="1400" textColor="#000000"><hh:fontRef hangul="0"/></hh:charPr><hh:charPr id="9" height="900" textColor="#000000"><hh:fontRef hangul="0"/></hh:charPr></hh:charProperties>' +
    '<hh:paraProperties itemCnt="3"><hh:paraPr id="0" tabPrIDRef="0"><hh:align horizontal="JUSTIFY" vertical="BASELINE"/></hh:paraPr><hh:paraPr id="7" tabPrIDRef="0"><hh:align horizontal="CENTER" vertical="BASELINE"/></hh:paraPr><hh:paraPr id="12" tabPrIDRef="0"><hh:align horizontal="JUSTIFY" vertical="BASELINE"/></hh:paraPr></hh:paraProperties>' +
    '<hh:styles itemCnt="4"><hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/>' +
    '<hh:style id="3" type="PARA" name="개요 1" engName="Outline 1" paraPrIDRef="7" charPrIDRef="5" nextStyleIDRef="0" langID="1042" lockForm="0"/>' +
    (opts.footnote ? '<hh:style id="8" type="PARA" name="각주" engName="Footnote" paraPrIDRef="12" charPrIDRef="9" nextStyleIDRef="8" langID="1042" lockForm="0"/>' : '') +
    '<hh:style id="9" type="PARA" name="참고문헌" engName="" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="9" langID="1042" lockForm="0"/></hh:styles></hh:refList></hh:head>';
  // 한국외대 서식 안내 파일과 같은 150×220mm, 좌우 20·위 20·아래 15mm
  const tplSection = '<?xml version="1.0" encoding="UTF-8"?><hs:sec xmlns:hs="x" xmlns:hp="y"><hp:p id="0"><hp:run charPrIDRef="0"><hp:secPr id="" outlineShapeIDRef="0" memoShapeIDRef="0" masterPageCnt="0"><hp:pagePr landscape="WIDELY" width="42520" height="62362" gutterType="LEFT_ONLY"><hp:margin header="0" footer="2835" gutter="0" left="5669" right="5669" top="5669" bottom="4252"/></hp:pagePr><hp:footNotePr><hp:autoNumFormat type="DIGIT" suffixChar=")"/></hp:footNotePr></hp:secPr></hp:run></hp:p></hs:sec>';
  const asFile = (header: string) => zipStore([{ name: 'mimetype', data: enc.encode('application/hwp+zip') }, { name: 'Contents/header.xml', data: enc.encode(header) }, { name: 'Contents/section0.xml', data: enc.encode(tplSection) }]);
  const doc: ThesisDoc = {
    ...(sampleThesis as unknown as ThesisDoc),
    docType: '학위논문',
    chapters: [
      { title: 'Ⅰ. 서론', text: '첫 문장이다.[^1]\n## 1. 배경\n본문 둘째 문단.\n[^1]: 첫 각주' },
      { title: 'Ⅱ. 본론', text: '다음 장.[^1]\n[^1]: 둘째 각주' },
    ],
  };
  const ids = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<hh:${tag} id="(\\d+)"`, 'g'))].map((m) => m[1]);
  const refs = (xml: string, attr: string) => [...new Set([...xml.matchAll(new RegExp(`${attr}="(\\d+)"`, 'g'))].map((m) => m[1]))];
  const paraOf = (section: string, text: string) => section.match(new RegExp(`<hp:p id="\\d+" paraPrIDRef="(\\d+)" styleIDRef="(\\d+)"[^>]*><hp:run charPrIDRef="(\\d+)"><hp:t>${text}`))?.slice(1);

  // 1) 스타일만 적용, 쪽 설정은 기존 유지 (기본값)
  const a = await analyzeTemplate('양식.hwpx', asFile(tplHeader({ footnote: true })));
  ok(a.styleApply.ok, '(준비) 가상 양식은 스타일 적용 가능');
  const t1 = toHwpxTemplate(a, { styles: true, page: false })!;
  const x1 = thesisXml(doc, t1);
  const charIds = ids(x1.header, 'charPr');
  const paraIds = ids(x1.header, 'paraPr');
  eq([new Set(charIds).size === charIds.length, new Set(paraIds).size === paraIds.length], [true, true], '덧붙인 글자·문단 모양 id가 양식 id와 겹치지 않음');
  eq([Math.min(...charIds.slice(3).map(Number)), Math.min(...paraIds.slice(3).map(Number))], [10, 13], '새 id는 양식 id 최댓값 다음부터 (불연속 id 대응)');
  eq([x1.header.match(/<hh:charProperties itemCnt="(\d+)"/)?.[1], x1.header.match(/<hh:paraProperties itemCnt="(\d+)"/)?.[1]], [String(charIds.length), String(paraIds.length)], 'itemCnt가 실제 개수와 일치');
  ok(refs(x1.section, 'charPrIDRef').every((r) => charIds.includes(r)) && refs(x1.section, 'paraPrIDRef').every((r) => paraIds.includes(r)), '본문의 모든 글자·문단 모양 참조가 header에 있음');
  ok(refs(x1.section, 'styleIDRef').every((r) => r === '0' || ids(x1.header.replace(/<hh:style /g, '<hh:style- '), 'style-').includes(r) || ['3', '8', '9'].includes(r)), '본문의 스타일 참조가 양식에 있는 스타일');
  const chapterParas = [...x1.section.matchAll(/<hp:p id="\d+" paraPrIDRef="(\d+)" styleIDRef="(\d+)"[^>]*><hp:run charPrIDRef="(\d+)"><hp:t>Ⅰ\. 서론/g)].map((m) => m.slice(1));
  eq(chapterParas, [[paraOf(x1.section, 'Ⅰ. 서론')![0], '0', paraOf(x1.section, 'Ⅰ. 서론')![2]], ['7', '3', '5']], '목차의 장 제목은 내장 서식, 본문 장 제목 → 양식 "개요 1" 스타일');
  eq(paraOf(x1.section, '본문 둘째 문단'), ['0', '0', '0'], '본문 → 양식 "바탕글" 스타일');
  ok(x1.section.includes('paraPrIDRef="12" styleIDRef="8" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="9"><hp:ctrl><hp:autoNum num="1"'), '각주 → 양식 "각주" 스타일');
  const cover = paraOf(x1.section, '한국외국어대학교 대학원');
  ok(!!cover && cover[1] === '0' && paraIds.slice(3).includes(cover[0]) && charIds.slice(3).includes(cover[2]), '표지 문단은 내장 서식 유지');
  eq(paraOf(x1.section, '1. 배경')?.[1], '0', '연결되지 않은 역할(절 제목)은 내장 서식');
  ok(x1.section.includes('outlineShapeIDRef="0"'), '양식에 개요 번호가 없으면 구역 설정이 없는 id를 가리키지 않음');
  ok(x1.section.includes('width="53858" height="73701"'), '쪽 설정을 고르지 않으면 기존 19×26cm 유지');
  eq((x1.section.match(/<hp:footNote /g) ?? []).length, 2, '각주 2개 유지');
  eq([(x1.section.match(/<hp:p /g) ?? []).length, (x1.section.match(/<\/hp:p>/g) ?? []).length].reduce((p, c) => p - c), 0, '문단 태그 짝이 맞음');
  const textsOf = (ps: { text: string }[]) => ps.map((p) => p.text).filter(Boolean).join('|');
  ok(textsOf(x1.ps) === textsOf(thesisXml(doc).ps), '본문·표지·참고문헌 글자 줄과 순서는 양식 유무와 무관하게 같음 (빈 줄 수만 지면에 맞춰 다를 수 있음)');

  // 2) 쪽 설정도 적용 (사용자가 고른 경우)
  const x2 = thesisXml(doc, toHwpxTemplate(a, { styles: true, page: true }));
  ok(x2.section.includes('<hp:pagePr landscape="WIDELY" width="42520" height="62362" gutterType="LEFT_ONLY"><hp:margin header="0" footer="2835" gutter="0" left="5669" right="5669" top="5669" bottom="4252"/>'), '쪽 설정을 고르면 양식 용지·여백(150×220mm) 적용');
  const x3 = thesisXml(doc, toHwpxTemplate(a, { styles: false, page: true }));
  ok(x3.section.includes('width="42520"') && x3.header === thesisXml(doc).header, '쪽 설정만 고르면 기존 서식(header) 그대로');

  // 3) 양식에 각주 스타일이 없으면 각주 모양을 덧붙여 사용
  const b = await analyzeTemplate('각주없음.hwpx', asFile(tplHeader({ footnote: false })));
  const x4 = thesisXml(doc, toHwpxTemplate(b, { styles: true, page: false }));
  const m4 = x4.section.match(/<hp:subList [^>]*><hp:p id="0" paraPrIDRef="(\d+)" styleIDRef="0" [^>]*><hp:run charPrIDRef="(\d+)">/);
  ok(!!m4 && ids(x4.header, 'paraPr').includes(m4[1]) && ids(x4.header, 'charPr').includes(m4[2]) && x4.header.includes(`<hh:charPr id="${m4![2]}" height="900"`), '각주 스타일이 없으면 덧붙인 9pt 각주 모양 사용');

  // 4) 적용할 수 없는 양식·아무것도 고르지 않음 → 기존 출력과 바이트 동일
  const c = await analyzeTemplate('불완전.hwpx', asFile(tplHeader({ footnote: true, borderFill: false })));
  eq([c.styleApply.ok, toHwpxTemplate(c, { styles: true, page: false })], [false, undefined], '필수 요소가 없는 양식은 스타일 적용 안 함');
  const when = new Date('2026-01-15T12:00:00Z');
  const same = (x: Uint8Array, y: Uint8Array) => x.length === y.length && x.every((v, i) => v === y[i]);
  ok(same(buildThesisHwpx(doc, when, toHwpxTemplate(a, { styles: false, page: false })), buildThesisHwpx(doc, when)), '양식을 골라도 적용 항목이 없으면 기존 출력과 바이트 동일');
}

async function coverFitTests() {
  console.log('\n[13] 양식 적용 시 겉표지·속표지 쪽 넘침 방지 (190×260mm 규격 기준 추정)');
  const enc = new TextEncoder();
  // 실제 공식 양식처럼 글꼴이 다른 양식 (각주·참고문헌 스타일 없음)
  const header = '<?xml version="1.0" encoding="UTF-8"?><hh:head xmlns:hh="h" version="1.4" secCnt="1"><hh:refList>' +
    '<hh:fontfaces itemCnt="1"><hh:fontface lang="HANGUL" fontCnt="1"><hh:font id="0" face="한양신명조" type="TTF" isEmbedded="0"/></hh:fontface></hh:fontfaces>' +
    '<hh:borderFills itemCnt="1"><hh:borderFill id="1" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0"/></hh:borderFills>' +
    '<hh:charProperties itemCnt="1"><hh:charPr id="0" height="900" textColor="#000000"><hh:fontRef hangul="0"/></hh:charPr></hh:charProperties>' +
    '<hh:paraProperties itemCnt="1"><hh:paraPr id="0" tabPrIDRef="0"><hh:align horizontal="CENTER" vertical="BASELINE"/></hh:paraPr></hh:paraProperties>' +
    '<hh:styles itemCnt="1"><hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/></hh:styles></hh:refList></hh:head>';
  const section = '<?xml version="1.0" encoding="UTF-8"?><hs:sec xmlns:hs="x" xmlns:hp="y"><hp:p id="0"><hp:run charPrIDRef="0"><hp:secPr id=""><hp:pagePr landscape="WIDELY" width="42520" height="62362" gutterType="LEFT_ONLY"><hp:margin header="0" footer="2835" gutter="0" left="5669" right="5669" top="5669" bottom="4252"/></hp:pagePr><hp:footNotePr><hp:autoNumFormat type="DIGIT" suffixChar=")"/></hp:footNotePr></hp:secPr></hp:run></hp:p></hs:sec>';
  const a = await analyzeTemplate('양식.hwpx', zipStore([{ name: 'mimetype', data: enc.encode('application/hwp+zip') }, { name: 'Contents/header.xml', data: enc.encode(header) }, { name: 'Contents/section0.xml', data: enc.encode(section) }]));
  const tpl = toHwpxTemplate(a, { styles: true, page: false });

  /** 쪽별 세로 길이 추정 (mm): 줄 간격 160%, 한글·한자 1em·그 밖 0.5em, 양식 글꼴은 10% 넓게, 본문 폭 140mm */
  const pages = (x: { header: string; section: string }, widthFactor: number) => {
    const size = new Map([...x.header.matchAll(/<hh:charPr id="(\d+)" height="(\d+)"/g)].map((m) => [m[1], Number(m[2]) / 100]));
    const ps = [...x.section.matchAll(/<hp:p id="\d+" paraPrIDRef="\d+" styleIDRef="\d+" pageBreak="(\d)"[^>]*><hp:run charPrIDRef="(\d+)">(?:<hp:t>([^<]*)<\/hp:t>|<hp:t\/>)/g)];
    const out: number[] = [];
    for (const [, pb, c, t] of ps) {
      if (pb === '1' || !out.length) out.push(0);
      const pt = size.get(c) ?? 10;
      const em = [...(t ?? '')].reduce((n, ch) => n + (/[가-힣㐀-鿿]/.test(ch) ? 1 : 0.5), 0);
      const lines = Math.max(1, Math.ceil((em * pt * 0.3528 * widthFactor) / 140));
      out[out.length - 1] += lines * pt * 1.6 * 0.3528;
    }
    return out;
  };
  const BODY = 260 - 35 - 30; // 190×260mm 규격: 위 30+머리말 5, 아래 15+꼬리말 15
  const spacedName = [...(sampleThesis as unknown as ThesisDoc).student].join('     ');
  const base = { ...(sampleThesis as unknown as ThesisDoc), docType: '학위논문' as const };
  const long = { ...base, titleKo: '생성형 인공지능을 활용한 한중 문화콘텐츠 기반 모션그래픽 교육 프로그램의 설계와 효과에 관한 실증적 연구', subtitle: '중국 드라마 속 언어와 문화 요소를 중심으로 한 대학 중국어 교육 현장 적용과 학습자 인식 분석' };
  eq([long.titleKo.length >= 55, long.subtitle.length >= 45], [true, true], '(준비) 긴 제목·부제목');

  // 양식 없는 출력: 겉표지·속표지·심사청구서·인정서가 각각 한 쪽에 들어가야 함 (저자명이 다음 쪽으로 넘어가지 않게)
  const titles = [
    ['1줄 제목', '한중 문화콘텐츠 교육 연구', ''],
    ['2줄 제목', '생성형 인공지능을 활용한 한중 문화콘텐츠 기반 모션그래픽 교육 연구', ''],
    ['3줄 제목+2줄 부제목', long.titleKo, long.subtitle],
    ['4줄 제목+부제목', long.titleKo + ' 및 대학 중국어 교육 현장의 학습자 인식에 관한 종합적 분석과 후속 과제', long.subtitle],
  ] as const;
  for (const [label, titleKo, subtitle] of titles)
    for (const degree of ['석사', '박사'] as const) {
      const doc = { ...base, titleKo, subtitle, degree };
      const x = thesisXml(doc);
      const p = pages(x, 1);
      const lastFront = 4; // 겉표지·속표지·심사청구서·인정서
      ok(p.slice(0, lastFront).every((h) => h <= BODY), `양식 없음 ${label}·${degree}: 표지·속표지·심사청구서·인정서 ${p.slice(0, lastFront).map((h) => h.toFixed(0)).join('/')}mm ≤ ${BODY}mm`);
      const firstPages = x.section.split('pageBreak="1"');
      ok(firstPages[0].includes(`<hp:t>${spacedName}</hp:t>`) && firstPages[1].includes(`<hp:t>${spacedName}</hp:t>`), `양식 없음 ${label}·${degree}: 겉표지·속표지마다 저자명이 같은 쪽에 있음`);
    }
  {
    // 짧은 제목은 빈 줄을 줄이지 않음 (기존 배치 유지)
    const short = thesisXml({ ...base, titleKo: '한중 문화콘텐츠 교육 연구', subtitle: '' });
    const cover = short.ps.slice(0, short.ps.findIndex((pp, i) => i > 0 && pp.pageBreak));
    eq(cover.filter((pp) => !pp.text).length, 17, '짧은 제목: 겉표지 빈 줄 17개(원래 배치) 그대로');
  }
  for (const [label, doc] of [['예시 제목', base], ['긴 제목·부제목', long]] as const) {
    const p = pages(thesisXml(doc, tpl), 1.1);
    ok(p[0] <= BODY - 8 && p[1] <= BODY - 8, `양식 적용 ${label}: 겉표지 ${p[0].toFixed(1)}mm·속표지 ${p[1].toFixed(1)}mm가 ${BODY}mm 안에 한 줄 이상 여유`);
  }

  const x = thesisXml(long, tpl);
  const gapId = x.header.match(/<hh:charPr id="(\d+)" height="800"/g)?.slice(-1)[0]?.match(/id="(\d+)"/)?.[1];
  const firstTwo = x.section.split('pageBreak="1"').slice(0, 2).join('');
  const gapParas = [...firstTwo.matchAll(new RegExp(`<hp:run charPrIDRef="${gapId}">(<hp:t\\/>|<hp:t>[^<]*</hp:t>)`, 'g'))];
  eq([gapParas.length, gapParas.every((m) => m[1] === '<hp:t/>')], [34, true], '겉표지·속표지의 빈 줄 34개만 8pt로 (글자가 있는 줄은 그대로)');
  ok(x.section.includes(`<hp:t>${long.titleKo}</hp:t>`) && x.section.includes(`<hp:t>-${long.subtitle}-</hp:t>`), '제목·부제목 그대로');
  eq((x.section.match(new RegExp(`charPrIDRef="${gapId}"`, 'g')) ?? []).length, 34, '심사청구서·인정서·본문·참고문헌의 줄에는 적용하지 않음');
  eq(thesisXml(long, tpl).ps.map((p) => p.text).filter(Boolean), thesisXml(long).ps.map((p) => p.text).filter(Boolean), '쪽 순서와 글자 내용은 양식 유무와 같음 (빈 줄 수만 다를 수 있음)');

  const j = thesisXml({ ...long, docType: '학술지논문' }, tpl);
  const count = (h: string) => (h.match(/<hh:charPr /g) ?? []).length;
  eq(count(j.header), count(x.header) - 1, '학술지 출력에는 표지 빈 줄용 글자 모양을 추가하지 않음');
  const when = new Date('2026-01-15T12:00:00Z');
  const same = (u: Uint8Array, v: Uint8Array) => u.length === v.length && u.every((b, i) => b === v[i]);
  ok(same(buildThesisHwpx(long, when), buildThesisHwpx(long, when, undefined)), '양식 미선택 출력은 변화 없음');
}

/* ───────── 14. Obsidian 웹 클리퍼 논문 정보 보완 (가상 노트) ───────── */

const clipNote = (o: { source: string; published?: string; body: string; extra?: string }) =>
  `---\ntitle: "가상 논문"\nsource: "${o.source}"\nauthor:\n  - "[[가상저자]]"\npublished: ${o.published ?? '2024'}\ncreated: 2026-01-01\ndescription: "짧은 설명"\ntags:\n  - "clippings"\n${o.extra ?? ''}---\n${o.body}`;
const LANG_MENU = '- 한국어\n- 영어\n- 일본어\n- 힌디어';
const KO1 = '본 연구는 가상의 자료를 이용하여 생성형 인공지능 기반 교육 프로그램의 효과를 검증하였다.';
const KO2 = '연구 결과 학습자의 몰입도와 이해도가 유의하게 향상되었다(p<.05).';
const EN1 = 'This virtual study examines a generative AI based program (pilot) and reports its effects.';
const rissBody = (label: string, abs = true) =>
  `# 가상 논문\n\n- ${label}: 가상 정보\n- 기타 항목\n\n` +
  (abs
    ? `국문 초록 (Abstract)\n\n[한국어](#)\n\n${LANG_MENU}\n\n[영어](#)\n\n${LANG_MENU}\n\n${KO1}\n\n${KO2}\n\n번역하기\n\n${KO1.slice(0, 20)}\n\n${KO1}\n\n${KO2}\n\n[더보기](#)\n\n` +
      `다국어 초록 (Multilingual Abstract)\n\n[영어](#)\n\n${LANG_MENU}\n\n[한국어](#)\n\n${LANG_MENU}\n\n${EN1.replace('(pilot)', '\\(pilot\\)')}\n\n번역하기\n\n${EN1.slice(0, 30)}\n\n${EN1}\n\n[더보기](#)\n\n`
    : '') +
  `목차 (Table of Contents)\n\n- Ⅰ. 서론 1\n- Ⅱ. 이론적 배경 5\n`;
const RISS_T = 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09&control_no=abc123def&keyword=%EA%B0%80%EC%83%81';
const RISS_J = 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=1a0202e37d52c72d&control_no=j123&keyword=x';
const KCI_U = 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART000123&utm=x';
const kciBody = `[본문 바로가기](#contents)\n\nHOME > 논문 > 논문 상세\n\n# 가상 논문\n\n## 초록 열기/닫기 버튼\n\n${KO1}\n\n${EN1}\n\n## 키워드열기/닫기 버튼\n\n가상키워드\n\n이 키워드로 연구동향 분석\n\n,\n\n둘째키워드\n\n이 키워드로 연구동향 분석\n\n#### 피인용 횟수\n\n- **KCI** 0회\n`;
const DBPIA_U = 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE00000001&from=search';
const dbpiaBody = (kind: string, abs = true) =>
  `[메뉴 건너뛰기](#dpMain)\n\n## 논문 기본 정보\n\n${kind}\n\n가상 학회지 1권 1호\n\n` +
  (abs ? `## 초록·키워드\n\n${KO1}\n\n${KO2}\n\n[#가상 키워드](https://www.dbpia.co.kr/search/topSearch?searchOption=keyword&query=x) [#AI](https://www.dbpia.co.kr/search/topSearch?query=AI) [#XR (Extended)](https://www.dbpia.co.kr/search/topSearch?query=XR+(Extended))\n\n` : '') +
  `## 참고문헌 (3)\n\n참고문헌이 궁금하신가요?\n로그인하면 **전체 자료(3편)** 를 확인할 수 있어요.\n`;

async function clipTests() {
  section('14. Obsidian 웹 클리퍼 노트 → 논문 유형·URL·연도·초록 (가상 노트)');
  // 유형 판별
  const rt = readClipNote(clipNote({ source: RISS_T, body: rissBody('학위논문사항') }))!;
  eq([rt.site, rt.type, rt.url, rt.year], ['riss', 'thesis', 'https://www.riss.kr/search/detail/DetailView.do?p_mat_type=be54d9b8bc7cdb09&control_no=abc123def', '2024'], 'RISS 학위논문: 유형·URL(검색어 제거)·연도');
  eq(readClipNote(clipNote({ source: RISS_J, body: rissBody('학술지명') }))?.type, 'journal', 'RISS 국내 학술지 → journal');
  const unknown = readClipNote(clipNote({ source: RISS_T.replace('be54d9b8bc7cdb09', 'ffffffffffffffff'), body: rissBody('학위논문사항') }))!;
  eq([unknown.type, /확인되지 않은 RISS 유형 코드\(ffffffffffffffff\)/.test(unknown.typeNote)], [undefined, true], '확인되지 않은 RISS 유형 코드 → 미분류 (사유 기록)');
  const mismatch = readClipNote(clipNote({ source: RISS_T, body: rissBody('학술지명') }))!;
  eq([mismatch.type, /맞지 않음/.test(mismatch.typeNote)], [undefined, true], 'RISS 유형 코드와 서지 항목 불일치 → 미분류');
  const noCode = readClipNote(clipNote({ source: 'https://www.riss.kr/search/detail/DetailView.do?control_no=1', body: rissBody('학위논문사항') }))!;
  eq(noCode.type, undefined, 'RISS 유형 코드 없음 → 미분류');
  const k = readClipNote(clipNote({ source: KCI_U, body: kciBody }))!;
  eq([k.type, k.url], ['journal', 'https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId=ART000123'], 'KCI 논문 상세 → journal, URL은 논문 ID만');
  eq(readClipNote(clipNote({ source: KCI_U, body: kciBody.replace('HOME > 논문 > 논문 상세', '') }))?.type, undefined, 'KCI 상세 페이지 표시 없음 → 미분류');
  const d = readClipNote(clipNote({ source: DBPIA_U, published: '2023-05-01', body: dbpiaBody('학술저널') }))!;
  eq([d.type, d.url, d.year], ['journal', 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE00000001', '2023'], 'DBpia 학술저널 → journal, 날짜형 published → 연도');
  eq(readClipNote(clipNote({ source: DBPIA_U, body: dbpiaBody('학위논문') }))?.type, 'thesis', "DBpia '학위논문' 표시 → thesis");
  eq(readClipNote(clipNote({ source: DBPIA_U, body: dbpiaBody('학술대회') }))?.type, undefined, 'DBpia 학술대회 → 미분류');
  eq(readClipNote(clipNote({ source: DBPIA_U, body: dbpiaBody('') }))?.type, undefined, 'DBpia 자료 유형 표시 없음 → 미분류');
  eq([clipYear('2024'), clipYear('2024-5-01T00:00:00+09:00'), clipYear('abcd'), clipYear('1800'), clipYear(undefined)], ['2024', '2024', undefined, undefined, undefined], 'published → 연도 (형식·범위 검사)');
  eq(readClipNote(clipNote({ source: 'https://example.com/a', body: '본문' })), undefined, 'RISS·KCI·DBpia가 아닌 출처 → 대상 아님');

  // 초록 추출·잡음 제거
  eq(rt.abstract, [KO1, KO2, EN1].join('\n\n'), 'RISS: 언어 메뉴·번역하기·잘린 미리보기·반복·더보기 제거, 국문+다국어, \\( 이스케이프 해제');
  eq(k.abstract, [KO1, EN1].join('\n\n'), 'KCI: 열기/닫기 제목 제외, 키워드 구간 전까지');
  eq(d.abstract, [KO1, KO2].join('\n\n'), 'DBpia: 초록·키워드 구간, 키워드 태그 링크·참고문헌·로그인 문구 제외');
  const noisy = [rt, k, d].map((c) => c.abstract ?? '').join('\n');
  ok(!/번역하기|\]\(#|^- (한국어|영어)$|이 키워드로|열기\/닫기|로그인하면/m.test(noisy), '추출한 초록에 사이트 화면 문구 없음');
  const noAbs = readClipNote(clipNote({ source: RISS_T, body: rissBody('학위논문사항', false) }))!;
  eq([noAbs.abstract, noAbs.abstractWarn, noAbs.type], [undefined, '초록 구간 없음', 'thesis'], '초록 표지 없음 → 초록 없음(경고), 유형은 판별');
  eq(readClipNote(clipNote({ source: DBPIA_U, body: dbpiaBody('학술저널', false) }))?.abstractWarn, '초록 구간 없음', 'DBpia 초록 구간 없음 → 경고');
  const onlyMulti = readClipNote(clipNote({ source: RISS_J, body: rissBody('학술지명').replace(/국문 초록 \(Abstract\)[\s\S]*?\[더보기\]\(#\)\n\n/, '') }))!;
  eq(onlyMulti.abstract, EN1, 'RISS 국문 초록 없이 다국어 초록만 있는 노트');
  const longAbs = clipAbstract('kci', `## 초록\n\n${'가'.repeat(13000)}\n\n## 키워드\n`);
  ok(!!longAbs.abstract && /확인 필요/.test(longAbs.warn ?? ''), '비정상적으로 긴 초록 → 경고 (자동 반영 안 함)');
  eq(clipAbstract('kci', '## 초록\n\n짧음\n\n## 키워드\n'), { warn: '초록이 너무 짧음' }, '너무 짧은 초록 → 반영 안 함');

  section('14-1. 기존 자료와 파일명+크기 1:1 매칭 · 빈 필드만 보완');
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  const A = clipNote({ source: RISS_T, body: rissBody('학위논문사항') });
  const B = clipNote({ source: KCI_U, body: kciBody });
  const C = clipNote({ source: DBPIA_U, published: '2023-05-01', body: dbpiaBody('학술저널') });
  const exported = materialToMarkdown(mat(undefined, { title: '내보낸 노트', fileName: undefined }));
  const md = (over: Partial<Material>): Material =>
    mat({ author: '가상저자', year: '', publisher: '' }, { sourceType: 'Markdown', content: '원래 본문', myView: '내 관점', researchMemo: '연구 메모', researchLink: '연결', ...over });
  const mA = md({ id: 'mA', title: '자료 A', fileName: 'a.md', fileSize: bytes(A) });
  const mSize = md({ id: 'mB', title: '크기 다른 자료', fileName: 'b.md', fileSize: bytes(B) + 1 });
  const mC1 = md({ id: 'mC1', title: '같은 파일 1', fileName: 'c.md', fileSize: bytes(C) });
  const mC2 = md({ id: 'mC2', title: '같은 파일 2', fileName: 'c.md', fileSize: bytes(C) });
  const mD = md({ id: 'mD', title: '값 있는 자료', fileName: 'd.md', fileSize: bytes(B), url: 'https://example.com/kept', abstract: '기존 초록', bib: { author: '가상저자', year: '', publisher: '가상출판', type: 'thesis' } });
  const mPdf = mat(undefined, { id: 'mP', title: 'PDF 자료', sourceType: 'PDF', fileName: 'e.md', fileSize: bytes(A) });
  const mFull = md({ id: 'mF', title: '모두 채운 자료', fileName: 'g.md', fileSize: bytes(C), url: 'https://www.dbpia.co.kr/journal/articleDetail?nodeId=NODE00000001', abstract: [KO1, KO2].join('\n\n'), bib: { author: '가상저자', year: '2023', publisher: '', type: 'journal' } });
  const mExp = md({ id: 'mE', title: '앱 노트', fileName: 'h.md', fileSize: bytes(exported) });
  const materials = [mA, mSize, mC1, mC2, mD, mPdf, mFull, mExp];
  const files: ClipFile[] = [
    { name: 'a.md', size: bytes(A), text: A },
    { name: 'b.md', size: bytes(B), text: B },
    { name: 'c.md', size: bytes(C), text: C },
    { name: 'd.md', size: bytes(B), text: B },
    { name: 'e.md', size: bytes(A), text: A },
    { name: 'f.md', size: bytes(A), text: A },
    { name: 'f.md', size: bytes(A), text: A },
    { name: 'g.md', size: bytes(C), text: C },
    { name: 'h.md', size: bytes(exported), text: exported },
    { name: 'z.txt', size: 3, text: 'abc' },
  ];
  const plan = planEnrichment(materials, files, readClipNote);
  eq(plan.rows.map((r) => [r.file.name, r.material.id]), [['a.md', 'mA'], ['d.md', 'mD']], '파일명+크기가 1:1로 맞는 자료만 보완 대상');
  eq(plan.skipped.map((s) => [s.name, s.reason]), [
    ['b.md', 'size-mismatch'], ['c.md', 'dup-material'], ['e.md', 'no-material'], ['f.md', 'dup-file'], ['f.md', 'dup-file'],
    ['g.md', 'nothing'], ['h.md', 'not-clip'], ['z.txt', 'not-md'],
  ], '불일치·중복·PDF 자료·앱 노트·채울 것 없음은 모두 제외 (사유별)');
  const rowA = plan.rows[0];
  eq(rowA.changes.map((c) => c.field), ['url', 'type', 'year', 'abstract'], '빈 필드 4개 모두 보완 후보');
  const rowD = plan.rows[1];
  eq([rowD.changes.map((c) => c.field), rowD.conflicts.map((c) => [c.field, c.before])], [['year'], [['url', 'https://example.com/kept'], ['type', 'thesis'], ['abstract', '기존 초록']]], '값이 있는 필드는 충돌로만 표시하고 빈 연도만 보완');

  const pA = enrichPatch(mA, rowA.changes);
  const afterA = { ...mA, ...pA };
  eq(Object.keys(pA).sort(), ['abstract', 'bib', 'url'], 'patch는 url·abstract·bib만');
  eq(afterA.bib, { author: '가상저자', authors: ['가상저자'], year: '2024', publisher: '', type: 'thesis' }, 'bib는 기존 저자 유지 + 유형·연도만 채움');
  eq([afterA.content, afterA.myView, afterA.researchMemo, afterA.researchLink, afterA.title, afterA.fileName, afterA.fileSize], [mA.content, '내 관점', '연구 메모', '연결', '자료 A', 'a.md', bytes(A)], '본문·내 관점·메모·연결·제목·파일 정보 보존');
  const pD = enrichPatch(mD, rowD.changes);
  eq(pD, { bib: { author: '가상저자', authors: ['가상저자'], year: '2024', publisher: '가상출판', type: 'thesis' } }, '충돌 필드는 바꾸지 않고 기존 bib 항목 유지');
  eq(enrichPatch(mA, rowA.changes.filter((c) => c.field === 'type')), { bib: { ...mA.bib, type: 'thesis' } }, '승인한 필드만 반영 (선택 해제한 필드 제외)');
  eq(enrichPatch({ ...mA, url: 'https://filled.example' }, rowA.changes).url, undefined, '반영 직전에 채워진 필드는 덮어쓰지 않음');
  const again = planEnrichment([afterA, ...materials.slice(1)], files.slice(0, 1), readClipNote);
  eq([again.rows.length, again.skipped.map((s) => s.reason)], [0, ['nothing']], '보완 후 다시 실행해도 변경 없음 (중복 반영 없음)');
  const noAbsNote = clipNote({ source: RISS_T, body: rissBody('학위논문사항', false) });
  const warnRow = planEnrichment([md({ id: 'w', fileName: 'w.md', fileSize: bytes(noAbsNote) })], [{ name: 'w.md', size: bytes(noAbsNote), text: noAbsNote }], readClipNote).rows[0];
  eq(warnRow.changes.map((c) => c.field), ['url', 'type', 'year'], '초록을 못 찾은 노트는 초록 없이 나머지만 후보');

  section('14-2. 새 Obsidian 가져오기에도 같은 매핑');
  const [ni] = await materialsOf('a.md', A);
  eq([ni.partial.url, ni.partial.bib?.type, ni.partial.bib?.year, ni.partial.abstract], [rt.url, 'thesis', '2024', rt.abstract], '웹 클리퍼 노트 가져오기: URL·유형·연도·초록');
  ok((ni.partial.content ?? '').includes('국문 초록 (Abstract)') && ni.partial.fileName === 'a.md' && ni.partial.fileSize === bytes(A), '가져온 본문(content)·파일 정보는 기존 방식 그대로');
  const [gen] = await materialsOf('g.md', '---\ntitle: 일반 클립\nsource: https://example.com/post\npublished: 2021-03-04\n---\n본문');
  eq([gen.partial.url, gen.partial.bib?.type, gen.partial.abstract], ['https://example.com/post', undefined, undefined], '일반 웹 클립: source → URL만, 유형·초록 추정 안 함');
  const [explicit] = await materialsOf('x.md', clipNote({ source: KCI_U, body: kciBody, extra: 'url: https://example.com/mine\nyear: 2019\nref_type: book\n' }));
  eq([explicit.partial.url, explicit.partial.bib?.year, explicit.partial.bib?.type], ['https://example.com/mine', '2019', 'book'], '노트에 url·year·ref_type이 있으면 그 값 우선');
  const [noWarn] = await materialsOf('n.md', clipNote({ source: DBPIA_U, body: dbpiaBody('학술저널', false) }));
  eq(noWarn.partial.abstract, undefined, '초록 경고가 있으면 가져오기에서도 초록 비움');
  eq(readClipNote(exported), undefined, 'AI WIKI가 내보낸 노트는 웹 클리퍼 매핑 대상 아님');

  section('14-3. 안전 후보 · 수동 검토 구분, 저장 전 요약');
  const rowOf = (text: string, over: Partial<Material> = {}) =>
    planEnrichment([md({ id: over.id ?? 'x', fileName: 'x.md', fileSize: bytes(text), ...over })], [{ name: 'x.md', size: bytes(text), text }], readClipNote).rows[0];
  const kciWith = (abs: string) => clipNote({ source: KCI_U, body: kciBody.replace(`${KO1}\n\n${EN1}`, abs) });
  eq(reviewReasons(rowA), [], '모든 조건 통과 → 안전 후보');
  eq([...defaultEnrichFields(rowA)], ['url', 'type', 'year', 'abstract'], '안전 후보는 모든 필드 기본 선택');
  eq(reviewReasons(warnRow), ['abstract-missing'], '초록 없음 → 검토');
  const conf = rowOf(clipNote({ source: DBPIA_U, body: dbpiaBody('학술대회') }));
  eq(reviewReasons(conf), ['type-unclassified'], '유형 미분류 → 검토');
  eq(reviewReasons(rowOf(clipNote({ source: DBPIA_U, body: dbpiaBody('학술대회') }), { bib: { author: '가상저자', year: '', publisher: '', type: 'book' } })), [], '자료에 유형이 이미 있으면 미분류 사유 아님');
  const long8 = rowOf(kciWith('가'.repeat(9000)));
  eq([reviewReasons(long8), defaultEnrichFields(long8).has('abstract')], [['abstract-8000'], false], '초록 8천 자 이상 → 검토, 초록 기본 제외');
  eq(reviewReasons(rowOf(kciWith('가'.repeat(13000)))), ['abstract-long'], '초록 1만2천 자 초과 → 과도하게 김 (8천 자 사유와 중복 표시 안 함)');
  eq(reviewReasons(rowOf(kciWith('짧은 초록'))), ['abstract-short'], '초록 너무 짧음 → 검토');
  eq(reviewReasons(rowOf(kciWith('가'.repeat(9000)), { abstract: '기존 초록' })), [], '자료에 초록이 이미 있으면 초록 사유 아님');
  const yr = rowOf(A, { bib: { author: '가상저자', year: '2000', publisher: '' } });
  eq([reviewReasons(yr), yr.changes.some((c) => c.field === 'year')], [['year-conflict'], false], '기존 연도와 다름 → 검토 (연도는 바꾸지 않음)');
  eq(reviewReasons(rowOf(A, { bib: { author: '가상저자', year: '', publisher: '', type: 'journal' } })), ['type-conflict'], '기존 유형과 다름 → 검토');

  const rs = [rowA, warnRow, long8];
  const fieldsOf = Object.fromEntries(rs.map((r) => [r.material.id, defaultEnrichFields(r)]));
  const safeOnly = new Set(rs.filter((r) => !reviewReasons(r).length).map((r) => r.material.id));
  eq(summarizeSelection(rs, safeOnly, fieldsOf), { count: 1, review: 0, byField: { url: 1, type: 1, year: 1, abstract: 1 } }, '안전 후보만 선택: 검토 대상 제외, 필드별 변경 수');
  eq(summarizeSelection(rs, new Set(rs.map((r) => r.material.id)), fieldsOf), { count: 3, review: 2, byField: { url: 3, type: 3, year: 3, abstract: 1 } }, '전체 선택: 검토 포함 수와 기본 제외된 초록 반영');
  eq(summarizeSelection(rs, new Set(['mA']), { mA: new Set<EnrichField>(['type']) }).byField, { url: 0, type: 1, year: 0, abstract: 0 }, '선택 해제한 필드는 변경 수에서 제외');
  eq(summarizeSelection(rs, new Set(['mA']), { mA: new Set<EnrichField>() }).count, 0, '필드를 모두 뺀 자료는 건수에서 제외');
}

/* ───────── 15. 참고문헌 후보 검색·서지 유형 필터 ───────── */

function bibSearchTests() {
  section('15. 참고문헌 후보 검색 (제목·저자·연도) · 서지 유형 필터');
  const thesis = mat({ author: '가상저자', authors: ['홍길동', 'Kim, Minsu'], year: '2024', publisher: '가상대학교', type: 'thesis', title: '생성형 AI 교육 프로그램 연구' }, { id: 't1', title: '자료 제목 A', sourceType: 'Markdown' });
  const journal = mat({ author: '이몽룡', year: '2021', publisher: '', type: 'journal' }, { id: 'j1', title: 'Motion Graphics in Class', sourceType: 'PDF' });
  const untyped = mat(undefined, { id: 'u1', title: '유형 없는 자료', sourceType: 'Web' });
  const all = [thesis, journal, untyped];
  const ids = (f: (m: Material) => boolean) => all.filter(f).map((m) => m.id);
  eq(ids((m) => matchBibQuery(m, '')), ['t1', 'j1', 'u1'], '빈 검색어 → 전체');
  eq(ids((m) => matchBibQuery(m, '자료 제목')), ['t1'], '자료 제목 (낱말 모두 포함)');
  eq(ids((m) => matchBibQuery(m, '교육 프로그램')), ['t1'], '서지 제목도 검색');
  eq(ids((m) => matchBibQuery(m, '홍길동')), ['t1'], '저자 목록 검색');
  eq(ids((m) => matchBibQuery(m, 'kim')), ['t1'], '영문 저자 대소문자 무시');
  eq(ids((m) => matchBibQuery(m, '이몽룡 2021')), ['j1'], '저자 + 연도 함께');
  eq(ids((m) => matchBibQuery(m, '2024')), ['t1'], '연도 검색');
  eq(ids((m) => matchBibQuery(m, '이몽룡 2024')), [], '낱말 하나라도 없으면 제외');
  eq(ids((m) => matchBibQuery(m, '가상대학교')), [], '발행처 등 다른 항목은 검색 대상 아님');
  eq(ids((m) => matchRefType(m, '전체')), ['t1', 'j1', 'u1'], "서지 유형 '전체'");
  eq(ids((m) => matchRefType(m, 'thesis')), ['t1'], '서지 유형 학위논문');
  eq(ids((m) => matchRefType(m, 'journal')), ['j1'], '서지 유형 학술지 논문');
  eq(ids((m) => matchRefType(m, '미지정')), ['u1'], "서지 유형 '미지정' = bib.type 없음");
  eq([thesis.sourceType, thesis.bib?.type], ['Markdown', 'thesis'], '검색·필터는 자료를 바꾸지 않음 (원본 형식·서지 유형 그대로)');
}

/* ───────── 16. YouTube 자막 → Markdown · 기존 자료 보완 (가상 영상) ───────── */

const VID = 'AbCdEfGhIj1';
const MANUAL_VTT = 'WEBVTT\nKind: captions\nLanguage: ko\n\nNOTE 가상 자막\n\n1\n00:00:01.000 --> 00:00:03.500\n안녕하세요 &amp; 반갑습니다\n\n00:00:04.000 --> 00:00:06.000\n<i>오늘은</i> 가상 강의입니다\n\n00:00:35.000 --> 00:00:37.000\n두 번째 문단입니다\n\n01:02:03.000 --> 01:02:05.000\n한 시간 뒤 문장\n';
const AUTO_VTT =
  'WEBVTT\nKind: captions\nLanguage: ko\n\n' +
  '00:00:00.000 --> 00:00:02.000 align:start position:0%\n첫<00:00:00.500><c> 문장</c>\n\n' +
  '00:00:02.000 --> 00:00:02.010 align:start position:0%\n첫 문장\n \n\n' +
  '00:00:02.010 --> 00:00:04.000 align:start position:0%\n첫 문장\n둘째<00:00:02.500><c> 문장</c>\n\n' +
  '00:00:04.000 --> 00:00:04.010 align:start position:0%\n둘째 문장\n \n\n' +
  '00:00:04.010 --> 00:00:06.000 align:start position:0%\n둘째 문장\n셋째 문장\n';
const ytInfo = (over: Partial<YtInfo> = {}): YtInfo => ({
  id: VID, title: '가상 강의: 생성형 AI', channel: '가상 채널', upload_date: '20240315', language: 'ko',
  subtitles: { ko: [{ ext: 'vtt' }], en: [{ ext: 'vtt' }], live_chat: [{ ext: 'json' }] },
  automatic_captions: { 'ko-orig': [{ ext: 'vtt' }], ko: [{ ext: 'vtt' }], en: [{ ext: 'vtt' }], ja: [{ ext: 'vtt' }] },
  ...over,
});

async function youtubeTests() {
  section('16. YouTube 자막 → 타임스탬프 Markdown (가상 영상)');
  eq(pickTrack(ytInfo(), ['ko', 'en']), { lang: 'ko', kind: 'manual', translated: false }, '수동 자막 우선 (요청 언어 순)');
  eq(pickTrack(ytInfo({ subtitles: { en: [{ ext: 'vtt' }] } }), ['ko', 'en']), { lang: 'en', kind: 'manual', translated: false }, '수동 자막이 있으면 다른 요청 언어라도 자동 자막보다 우선');
  eq(pickTrack(ytInfo({ subtitles: { 'ko-KR': [{ ext: 'vtt' }] } }), ['ko']), { lang: 'ko-KR', kind: 'manual', translated: false }, '지역 코드가 붙은 수동 자막(ko-KR)');
  eq(pickTrack(ytInfo({ subtitles: {} }), ['ko']), { lang: 'ko-orig', kind: 'auto', translated: false }, '수동 자막 없음 → 원어 자동 자막(-orig)');
  eq(pickTrack(ytInfo({ subtitles: {}, language: 'en', automatic_captions: { 'en-orig': [{}], ko: [{}] } }), ['ko']), { lang: 'ko', kind: 'auto', translated: true }, '원어가 다르면 자동 번역 자막으로 표시');
  eq(pickTrack(ytInfo({ subtitles: { live_chat: [{}] }, automatic_captions: {} }), ['ko', 'en']), undefined, '자막 없음(라이브 채팅만) → 없음');
  eq(pickTrack(ytInfo({ subtitles: { ko: [] }, automatic_captions: {} }), ['ko']), undefined, '목록만 있고 파일 없는 자막은 제외');

  const manual = dedupeCues(parseVtt(MANUAL_VTT));
  eq(manual.map((s) => s.text), ['안녕하세요 & 반갑습니다', '오늘은 가상 강의입니다', '두 번째 문단입니다', '한 시간 뒤 문장'], 'VTT: 머리말·NOTE·번호 제외, 태그·엔티티 정리');
  eq(groupSegments(manual), ['[00:01] 안녕하세요 & 반갑습니다 오늘은 가상 강의입니다', '[00:35] 두 번째 문단입니다', '[1:02:03] 한 시간 뒤 문장'], '30초 단위 문단 + 타임스탬프 (1시간 이상은 h:mm:ss)');
  const auto = dedupeCues(parseVtt(AUTO_VTT.replace(/\n/g, '\r\n')));
  eq(auto.map((s) => [formatTime(s.start), s.text]), [['00:00', '첫 문장'], ['00:02', '둘째 문장'], ['00:04', '셋째 문장']], '자동 자막: 굴러가는 중복 줄·전환 큐·글자별 시간 태그 제거 (CRLF도 처리)');

  // 실제 반복 발화 보존 vs 표시용 중복 제거
  const vtt = (...cues: [string, string, string][]) => 'WEBVTT\n\n' + cues.map(([a, b, t]) => `${a} --> ${b}\n${t}`).join('\n\n') + '\n';
  const segs = (text: string) => dedupeCues(parseVtt(text)).map((s) => [s.start, s.text]);
  eq(segs(vtt(['00:00:00.800', '00:00:04.100', '你好，这里有人吗？'], ['00:00:04.100', '00:00:07.000', '你好，这里有人吗？'], ['00:00:07.000', '00:00:09.000', '没有，请坐。'], ['00:00:09.000', '00:00:11.000', '没有，请坐。'])),
    [[0.8, '你好，这里有人吗？'], [4.1, '你好，这里有人吗？'], [7, '没有，请坐。'], [9, '没有，请坐。']], '수동 자막: 바로 이어진 같은 문장 반복(따라 말하기)도 시점과 함께 보존');
  eq(segs(vtt(['00:00:01.000', '00:00:02.000', '다시'], ['00:00:05.000', '00:00:06.000', '다시'])), [[1, '다시'], [5, '다시']], '간격을 두고 다시 말한 문장 보존');
  eq(segs(vtt(['00:00:01.000', '00:00:04.000', '겹친 줄'], ['00:00:02.000', '00:00:05.000', '겹친 줄\n새 줄'])), [[1, '겹친 줄'], [2, '새 줄']], '시간이 겹치는 큐의 같은 줄은 표시용 중복으로 제거');
  eq(segs(vtt(['00:00:01.000', '00:00:04.000', '겹친 줄'], ['00:00:02.000', '00:00:05.000', '겹친 줄'])), [[1, '겹친 줄']], '시간이 겹치는 같은 내용 큐는 하나만');
  eq(
    segs(vtt(['00:00:00.000', '00:00:02.000', '좋아요'], ['00:00:02.000', '00:00:02.010', '좋아요'], ['00:00:02.010', '00:00:04.000', '좋아요\n좋아요'], ['00:00:04.000', '00:00:04.010', '좋아요'], ['00:00:04.010', '00:00:06.000', '좋아요\n끝'])),
    [[0, '좋아요'], [2.01, '좋아요'], [4.01, '끝']],
    '자동 자막: 굴러가는 앞 줄·전환 큐는 지우고, 새 줄로 다시 말한 같은 말은 보존',
  );
  eq(segs(vtt(['00:00:00.000', '00:00:02.000', 'A\nB'], ['00:00:02.000', '00:00:04.000', 'B\nC'], ['00:00:04.000', '00:00:06.000', 'C\nD'])), [[0, 'A'], [0, 'B'], [2, 'C'], [4, 'D']], '자동 자막 두 줄 굴림: 앞 큐 마지막 줄만 겹침으로 처리');
  eq(groupSegments(dedupeCues(parseVtt(vtt(['00:00:00.800', '00:00:04.100', '你好'], ['00:00:04.100', '00:00:07.000', '你好'])))), ['[00:00] 你好 你好'], '반복 발화는 문단 본문에도 두 번');

  const note = buildTranscriptNote(ytInfo(), { lang: 'ko', kind: 'manual', translated: false }, groupSegments(manual), new Date('2026-11-15T03:00:00Z'));
  eq(note.fileName, `가상 강의_ 생성형 AI [${VID}].md`, '파일명: 제목(금지 문자 치환) + [영상 ID]');
  for (const k of ['source_type: YouTube', `url: https://www.youtube.com/watch?v=${VID}`, `youtube_id: ${VID}`, 'ref_type: video', 'author: "가상 채널"', 'published: 2024-03-15', 'accessed: 2026-11-15', 'transcript_kind: manual', 'transcript_lang: ko', 'transcript_source: yt-dlp'])
    ok(note.text.includes(`\n${k}\n`), `노트 frontmatter: ${k}`);
  ok(note.text.includes('## 자막\n\n[00:01] 안녕하세요') && note.text.includes('- 자막: 수동 자막 · ko · yt-dlp로 2026-11-15 추출'), '본문: 자막 종류·언어·추출일 + 타임스탬프 자막');
  const autoNote = buildTranscriptNote(ytInfo({ channel: undefined, uploader: '업로더', upload_date: undefined }), { lang: 'ko', kind: 'auto', translated: true }, ['[00:00] 가'], new Date('2026-11-15T03:00:00Z'));
  ok(autoNote.text.includes('transcript_kind: auto') && autoNote.text.includes('transcript_translated: true') && autoNote.text.includes('author: "업로더"') && !autoNote.text.includes('published:'), '자동·번역 자막 표시, 채널 없으면 업로더, 날짜 없으면 생략');
  let err: unknown;
  try { buildTranscriptNote(ytInfo(), { lang: 'ko', kind: 'manual', translated: false }, [], new Date()); } catch (e) { err = e; }
  eq(err instanceof TranscriptError && err.code, 'empty', '자막 글자가 없으면 오류(empty)');
  eq(
    ['ERROR: [youtube] x: Private video. Sign in if you have access', 'ERROR: [youtube] x: Sign in to confirm you’re not a bot', 'ERROR: Unable to download webpage: HTTP Error 429: Too Many Requests', 'ERROR: Unsupported URL: https://example.com', 'ERROR: [youtube] x: Video unavailable', 'ERROR: something odd'].map((s) => ytdlpError(s).code),
    ['unavailable', 'blocked', 'rate-limited', 'bad-url', 'unavailable', 'failed'],
    'yt-dlp 오류 → 볼 수 없음·로그인 차단·요청 한도·URL 오류·그 밖의 오류 구분',
  );
  ok(/--cookies-from-browser/.test(ytdlpError('Sign in to confirm').message), '로그인 차단 안내에 쿠키 옵션 포함');

  // 기존 Markdown 가져오기와 호환
  const [imp] = await materialsOf(note.fileName, note.text);
  const p = imp.partial;
  eq([p.title, p.sourceType, p.youtubeId, p.url, p.bib?.type, p.bib?.year, p.bib?.authors, p.bib?.container, p.bib?.accessed], ['가상 강의: 생성형 AI', 'YouTube', VID, `https://www.youtube.com/watch?v=${VID}`, 'video', '2024', ['가상 채널'], 'YouTube', '2026-11-15'], '생성 노트를 Markdown 가져오기 → YouTube 자료·영상 서지');
  ok((p.content ?? '').includes('[00:35] 두 번째 문단입니다'), '가져온 자료 본문(content)에 타임스탬프 자막');

  section('16-1. YouTube 자막 보완 — youtube_id 1:1 매칭 · 빈 필드만');
  const tn = readTranscriptNote(note.text)!;
  eq([tn.youtubeId, tn.kind, tn.lang, tn.year, tn.url, tn.content === p.content], [VID, 'manual', 'ko', '2024', `https://www.youtube.com/watch?v=${VID}`, true], '자막 노트 읽기 (본문은 가져오기와 동일)');
  eq(readTranscriptNote('---\ntitle: x\nyoutube_id: AbCdEfGhIj1\n---\n본문만'), undefined, "'## 자막' 구간 없는 노트는 대상 아님");
  eq(readTranscriptNote('---\ntitle: x\nyoutube_id: bad\n---\n## 자막\n\n[00:00] 가'), undefined, '영상 ID 형식이 틀리면 대상 아님');
  const other = (id: string) => buildTranscriptNote(ytInfo({ id }), { lang: 'ko', kind: 'auto', translated: false }, ['[00:00] 가상'], new Date('2026-11-15T03:00:00Z')).text;
  const yt = (over: Partial<Material>) => mat(undefined, { sourceType: 'YouTube', researchMemo: '연구 메모', myView: '내 관점', researchLink: '연결', analysis: { summary: 'S', topic: '', keywords: [], relevance: 4, rationale: '', connection: '', insights: ['i'], citationCandidate: '' }, ...over });
  const mEmpty = yt({ id: 'y1', title: '빈 영상 자료', youtubeId: VID });
  const mHasBody = yt({ id: 'y2', title: '본문 있는 자료', youtubeId: 'Zz1234567_-', content: '직접 쓴 정리', url: 'https://youtu.be/Zz1234567_-', bib: { author: '', year: '2023', publisher: '', type: 'video' } });
  const mDupA = yt({ id: 'y3', title: '중복 A', youtubeId: 'Dup0000000A' });
  const mDupB = yt({ id: 'y4', title: '중복 B', youtubeId: 'Dup0000000A' });
  const mFull = yt({ id: 'y5', title: '모두 채운 자료', youtubeId: 'Full000000A', content: '[00:00] 가상', url: 'https://www.youtube.com/watch?v=Full000000A', bib: { author: '', year: '2024', publisher: '' } });
  const files = [
    { name: 'a.md', text: note.text },
    { name: 'b.md', text: other('Zz1234567_-') },
    { name: 'c.md', text: other('Dup0000000A') },
    { name: 'd.md', text: other('NoMatch0001') },
    { name: 'e1.md', text: other('Twice00000A') },
    { name: 'e2.md', text: other('Twice00000A') },
    { name: 'f.md', text: other('Full000000A') },
    { name: 'g.md', text: '---\ntitle: 일반 노트\n---\n본문' },
  ];
  const plan = planTranscriptEnrich([mEmpty, mHasBody, mDupA, mDupB, mFull], files, readTranscriptNote);
  eq(plan.rows.map((r) => [r.file.name, r.material.id, r.changes.map((c) => c.field)]), [['a.md', 'y1', ['content', 'url', 'year']]], '빈 자료만 보완 대상: 본문·URL·연도 모두 후보');
  eq(plan.skipped.map((s) => [s.name, s.reason]), [['b.md', 'nothing'], ['c.md', 'dup-material'], ['d.md', 'unmatched'], ['e1.md', 'dup-note'], ['e2.md', 'dup-note'], ['f.md', 'nothing'], ['g.md', 'not-transcript']], '본문·연도 있는 자료·중복 자료·미매칭·중복 노트·일반 노트는 제외 (사유별)');
  const rowB = planTranscriptEnrich([mHasBody], [{ name: 'b.md', text: other('Zz1234567_-').replace('published: 2024-03-15', 'published: 2023-01-01') }], readTranscriptNote);
  eq([rowB.rows.length, rowB.skipped[0]?.reason], [0, 'nothing'], '기존 본문·URL·연도가 있으면 바꾸지 않음');
  const r0 = plan.rows[0];
  eq(r0.kept, [], '빈 자료는 유지 표시 없음');
  const kept = planTranscriptEnrich([yt({ id: 'y6', youtubeId: VID, content: '직접 쓴 정리' })], [{ name: 'a.md', text: note.text }], readTranscriptNote).rows[0];
  eq([kept.changes.map((c) => c.field), kept.kept.map((c) => c.field)], [['url', 'year'], ['content']], '본문이 있으면 본문은 유지, 빈 URL·연도만');
  const patch = transcriptPatch(mEmpty, r0.changes);
  const after = { ...mEmpty, ...patch };
  eq(Object.keys(patch).sort(), ['bib', 'content', 'url'], 'patch는 content·url·bib(연도)만');
  eq([after.researchMemo, after.myView, after.researchLink, after.analysis?.summary, after.title, after.youtubeId], ['연구 메모', '내 관점', '연결', 'S', '빈 영상 자료', VID], '메모·내 관점·연결·AI 분석·제목·영상 ID 보존');
  eq(transcriptPatch({ ...mEmpty, content: '그사이 작성' }, r0.changes).content, undefined, '반영 직전에 채워진 본문은 덮어쓰지 않음');
  eq(transcriptPatch(mEmpty, r0.changes.filter((c) => c.field === 'year')), { bib: { author: '', year: '2024', publisher: '' } }, '승인한 필드만 반영');
  eq(planTranscriptEnrich([after], [{ name: 'a.md', text: note.text }], readTranscriptNote).skipped.map((s) => s.reason), ['nothing'], '보완 후 다시 실행해도 변경 없음');
  eq(summarizeTranscript(plan.rows, new Set(['y1']), { y1: new Set<YtField>(['content', 'year']) }), { count: 1, byField: { content: 1, url: 0, year: 1 } }, '저장 전 요약: 건수·필드별 변경 수');
  eq(summarizeTranscript(plan.rows, new Set(), {}).count, 0, '선택 없으면 0건');
}

/* ───────── 17. PDF 원문 기반 분석 · 비용 최적화 (가상 논문) ───────── */

const FT_PAGES = [
  '가상 논문 제목\n목차\nⅠ. 서론 ........ 1\nⅡ. 이론적 배경 ........ 3\n국문초록\n본 연구는 생성형 AI 모션그래픽으로 한중 문화 정보를 시각화하는 콘텐츠를 개발하였다.',
  'Ⅰ. 서론\n1. 연구 배경\n중국 드라마 장면에는 호칭과 예절 같은 문화 정보가 많다. 학습자는 이를 텍스트만으로 이해하기 어렵다.\n이 문장은 제목처럼 짧지만 끝난다.',
  'Ⅱ. 이론적 배경\n이중부호화 이론에 따르면 언어 정보와 시각 정보를 함께 제시할 때 이해가 높아진다.\n' + '가상 본문 문장입니다. '.repeat(600),
  'Ⅴ. 결론\n모션그래픽은 문화 정보의 맥락을 전달하는 데 효과적이었다. 후속 연구에서는 학습 효과를 검증해야 한다.\n참고문헌\n홍길동(2020). 가상 문헌. 가상학회지, 1(1), 1-10.',
];

async function fulltextTests() {
  section('17. PDF 원문 분할 · 근거 선택 · 인용 확인 (가상 논문)');
  const doc = buildFullText('ftm1', 'paper.pdf', FT_PAGES, 4, new Date('2026-11-20T00:00:00Z'));
  const titles = doc.sections.map((s) => s.title.replace(/ \(\d+\/\d+\)$/, ''));
  ok(!titles.some((t) => /\.{4}/.test(t)), '목차 줄(…… 쪽 번호)은 장 제목으로 보지 않음');
  eq([...new Set(titles)], ['앞부분', '국문초록', 'Ⅰ. 서론 · 1. 연구 배경', 'Ⅱ. 이론적 배경', 'Ⅴ. 결론', '참고문헌'], '장·절 제목 인식 (장 바로 뒤 절 제목은 이어 붙임)');
  eq(doc.sections.map((s) => s.kind).filter((k, i, a) => a.indexOf(k) === i), ['front', 'abstract', 'intro', 'body', 'conclusion', 'references'], '절 종류 분류');
  ok(!titles.includes('이 문장은 제목처럼 짧지만 끝난다.'), '문장으로 끝나는 짧은 줄은 제목이 아님');
  const theory = doc.sections.filter((s) => s.title.startsWith('Ⅱ. 이론적 배경'));
  ok(theory.length >= 2 && theory.every((s) => s.text.length <= 6000) && /\(1\/\d\)$/.test(theory[0].title), '긴 절은 6,000자 이하 조각으로 나누고 (1/n) 표시');
  eq([doc.sections.find((s) => s.kind === 'conclusion')?.pageFrom, doc.sections.find((s) => s.kind === 'intro')?.pageFrom], [4, 2], '절마다 쪽 번호 기록');
  eq(doc.hash, docHash(doc.sections), '원문 해시 = 절 텍스트 해시');
  ok(buildFullText('ftm1', 'paper.pdf', [...FT_PAGES.slice(0, 3), FT_PAGES[3] + ' 추가'], 4).hash !== doc.hash, '원문이 바뀌면 해시도 바뀜 (캐시 무효화)');
  eq(validDoc(JSON.parse(JSON.stringify(doc)), 'ftm1')?.hash, doc.hash, '저장한 원문 문서 검증 통과');
  eq([validDoc({ ...doc, materialId: 'other' }, 'ftm1'), validDoc({ ...doc, sections: doc.sections.slice(1) }, 'ftm1')], [undefined, undefined], '다른 자료의 문서·손상된 문서는 거부');
  eq([estimateTokens('가나다라'), estimateTokens('abcdefg'), estimateTokens('')], [4, 2, 0], '토큰 추정 (한글 1자=1, 그 밖 3.5자=1)');

  const terms = queryTerms('모션그래픽 문화 정보', ['이중부호화', '중국 드라마']);
  const sel = selectSections(doc.sections, terms, 3000);
  ok(sel.chars <= 3000, '선택 조각은 예산(글자 수)을 넘지 않음');
  ok(!sel.sections.some((s) => s.kind === 'references'), '참고문헌은 분석 대상에서 제외');
  ok(sel.sections.some((s) => s.kind === 'abstract') && sel.sections.some((s) => s.kind === 'conclusion'), '초록·결론을 우선 포함');
  eq(sel.sections.map((s) => doc.sections.indexOf(s)), [...sel.sections.map((s) => doc.sections.indexOf(s))].sort((a, b) => a - b), '보내는 조각은 문서 순서');
  ok(/원문 [\d,]+자 중 [\d,]+자/.test(sel.scope) && /p\.4/.test(sel.scope), '분석 범위 설명에 분량·장·쪽 표시');
  ok(sectionsBlock(sel.sections).includes('<원문 절="Ⅴ. 결론" 쪽="4">'), '원문 블록에 장·절과 쪽 표시');

  const ev = verifyEvidence([
    { section: 'Ⅴ. 결론', quote: '모션그래픽은  문화 정보의 맥락을\n전달하는 데 효과적이었다', point: '효과' },
    { section: 'Ⅱ', quote: '원문에 없는 그럴듯한 문장을 지어냈다', point: '' },
    { section: 'x', quote: '짧다', point: '' },
  ], doc.sections);
  eq(ev.map((e) => [e.verified, e.pages ?? null]), [[true, '4'], [false, null], [false, null]], '인용 확인: 띄어쓰기·줄바꿈 차이는 허용, 지어낸 인용·너무 짧은 인용은 미확인');

  section('17-1. 모델·단가·한도 · 비용 추정');
  eq(normCost({ model: 'gpt-x', maxCostUsd: -1, prices: { 'claude-opus-5-5': { input: 'a', output: 30 } } }).model, 'claude-haiku-5-5', '알 수 없는 모델 → 기본 저비용 모델');
  eq([normCost({ model: 'claude-opus-5-5', maxCostUsd: 1 }).model, normCost({ model: 'claude-opus-5-5', maxCostUsd: 1 }).writingModel, normCost({ model: 'claude-opus-5-5', maxCostUsd: 1 }).maxCostUsd, normCost({ writingModel: 'claude-haiku-5-5' }).writingModel, normCost({ writingModel: 'x' }).writingModel], ['claude-opus-5-5', 'claude-sonnet-5-5', 1, 'claude-haiku-5-5', 'claude-sonnet-5-5'], '기능별 모델: 기존 저장값(분석 모델·한도) 유지, 집필 모델은 없으면 Sonnet 기본');
  eq(normCost({ prices: { 'claude-opus-5-5': { input: 'a', output: 30 } } }).prices['claude-opus-5-5'], { input: 4, output: 30 }, '단가: 잘못된 값만 기본값, 바꾼 값은 유지');
  eq(normCost({ maxCostUsd: -1, maxInputTokens: 10 }).maxCostUsd, 0.3, '한도 범위 밖이면 기본값');
  eq(+costUsd('claude-haiku-5-5', 10_000, 2_000).toFixed(6), 0.002, 'Haiku 5.5: 입력 0.10 · 출력 0.50 $/백만');
  eq(+costUsd('claude-haiku-5-5', 200_000, 2_000).toFixed(6), 0.105, 'Haiku 5.5: 입력 10만 토큰 초과 시 상위 단가');
  eq(+costUsd('claude-opus-5-5', 10_000, 2_000).toFixed(6), 0.08, 'Opus 5.5: 입력 4 · 출력 20 $/백만');
  const est = estimate('claude-opus-5-5', [{ label: 'a', inputTokens: 70_000, maxOutputTokens: 8000 }], normCost({ maxInputTokens: 60_000, maxCostUsd: 0.3 }));
  eq([est.calls, est.overTokens, est.overCost, +est.maxUsd.toFixed(3)], [1, true, true, 0.44], '예상 비용·호출 수·한도 초과 판정');
  eq(+usageCost('claude-sonnet-5-5', { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 10_000 }).toFixed(6), 0.009, '실제 사용량 비용 (캐시 읽기 0.1배)');

  section('17-2. 논문별 분석 요청 · 캐시 · 근거 기록');
  const proj = { id: 'p1', name: 'P', topic: 'AI 모션그래픽', keywords: ['모션그래픽'], overview: '', defaultView: '' } as unknown as Project;
  const brief = { topic: 'AI 모션그래픽 한중 문화 콘텐츠', keywords: ['모션그래픽', '중국 드라마'], view: '' };
  const clip = '인기 검색어 메뉴 '.repeat(2000);
  const paper = mat(undefined, { id: 'ftm1', title: '가상 논문', abstract: '가상 초록입니다.', content: clip, myView: '내 해석', fulltext: fullTextMeta(doc, false) });
  const abs = paperRequest(brief, proj, paper, 'abstract');
  ok(abs.content.includes('가상 초록입니다.') && !abs.content.includes('인기 검색어 메뉴'), '초록 기반: 초록만 보내고 상세페이지 클리핑 본문은 보내지 않음');
  ok(abs.plan.inputTokens < 3000 && abs.plan.maxOutputTokens === PAPER_MAX_TOKENS, '초록 기반 예상 입력이 작음 · 출력 상한 고정');
  const full = paperRequest(brief, proj, paper, 'fulltext', doc, 4000);
  ok(full.content.includes('<원문 절=') && !full.content.includes('홍길동(2020)') && !full.content.includes('인기 검색어 메뉴'), '원문 기반: 선택한 장·절만 보내고 참고문헌·클리핑은 제외');
  ok(JSON.stringify(full.schema).includes('"evidence"') && !JSON.stringify(abs.schema).includes('"evidence"'), '원문 기반에서만 근거 인용(evidence) 요구');
  ok(full.content.includes('연구자의 관점(직접 작성): 내 해석') && full.content.includes('연구자 기록은 연구자의 해석이므로 원문 근거로 쓰지 않는다'), '연구자 관점은 연구자 기록으로 표시해 전송');
  const k1 = paperCacheKey(paper, 'fulltext', 'claude-haiku-5-5', brief);
  ok(!!k1 && k1 !== paperCacheKey(paper, 'fulltext', 'claude-opus-5-5', brief) && k1 !== paperCacheKey(paper, 'abstract', 'claude-haiku-5-5', brief) && k1 !== paperCacheKey(paper, 'fulltext', 'claude-haiku-5-5', { ...brief, keywords: ['다른'] }), '캐시 키: 모델·근거·분석 기준이 바뀌면 달라짐');
  eq(k1, paperCacheKey(paper, 'fulltext', 'claude-haiku-5-5', { ...brief, keywords: ['중국 드라마', '모션그래픽'] }), '키워드 순서만 다르면 같은 캐시');
  eq(paperCacheKey({ ...paper, fulltext: undefined }, 'fulltext', 'claude-haiku-5-5', brief), null, '원문 없는 자료는 원문 기반 캐시 키 없음');
  const a = finishPaper({
    data: { summary: 'S', topic: 'T', keywords: ['k'], relevance: 9, rationale: 'r', connection: 'c', insights: ['i'], method: 'm', findings: 'f', limitations: 'l', usageIdea: 'u', evidence: [{ section: 'Ⅴ. 결론', quote: '후속 연구에서는 학습 효과를 검증해야 한다', point: '한계' }, { section: 'x', quote: '없는 문장을 인용했다고 주장함', point: '' }] },
    basis: 'fulltext', doc, scope: full.scope, model: 'claude-haiku-5-5', usage: { inputTokens: 5000, outputTokens: 1000 }, cacheKey: k1, now: new Date('2026-11-20T00:00:00Z'),
  });
  eq([a.relevance, a.basis, a.cacheKey === k1, a.evidence?.map((e) => e.verified), a.usage], [5, 'fulltext', true, [true, false], { inputTokens: 5000, outputTokens: 1000, costUsd: 0.001 }], '결과: 관련도 보정·근거 확인·사용량·캐시 키 기록');
  ok(cacheHit({ ...paper, analysis: a }, k1) && !cacheHit({ ...paper, analysis: a }, paperCacheKey(paper, 'fulltext', 'claude-opus-5-5', brief)), '같은 조건이면 캐시 사용, 모델이 바뀌면 재분석');
  const saved = normalizeMaterial(JSON.parse(JSON.stringify({ ...paper, analysis: a })), 'x')!;
  eq([saved.analysis?.basis, saved.analysis?.evidence?.length, saved.analysis?.usage?.costUsd, saved.fulltext?.hash, saved.myView], ['fulltext', 2, 0.001, doc.hash, '내 해석'], '저장·불러오기 후에도 근거·사용량·원문 정보·연구 기록 유지');
  ok(!JSON.stringify(saved).includes('이중부호화 이론에 따르면'), '자료 JSON에는 원문 텍스트가 들어가지 않음');
  eq(normalizeMaterial({ id: 'z', title: 'z', fulltext: { hash: '' }, analysis: { summary: 's', basis: 'pdf', usage: { inputTokens: 'x' } } }, 'z')?.analysis?.basis, undefined, '형식이 틀린 근거·원문 정보는 버림');

  section('17-3. 전체 분석·집필: 저장된 분석 재사용 · 원문 일부만 보충');
  const analyzed = { ...paper, id: 'pa', analysis: a };
  const noAnalysis = { ...paper, id: 'pb', analysis: undefined, abstract: '두 번째 초록' };
  const titleOnly = mat(undefined, { id: 'pc', title: '제목만', fulltext: undefined });
  const blockA = compactBlock(analyzed, 0);
  ok(blockA.includes('[AI 분석 · 원문 기반') && blockA.includes('원문 근거(Ⅴ. 결론, p.4)') && !blockA.includes('가상 초록입니다.') && !blockA.includes('없는 문장을 인용'), '분석이 있으면 분석 요약·확인된 근거만 (초록·미확인 인용 생략)');
  ok(blockA.includes('[연구자 기록 — AI 분석이 아닌 연구자의 해석]\n나의 관점: 내 해석'), '연구자 기록은 AI 분석과 구분해 표시');
  const req = collectionRequest(brief, proj, [analyzed, noAnalysis, titleOnly], 'fulltext', new Map([['pb', { ...doc, materialId: 'pb' }]]));
  eq([req.fromAnalysis, req.fromFulltext], [1, 1], '전체 분석: 저장된 분석 1건 재사용, 분석 없는 자료만 원문 보충');
  ok(req.content.includes('(초록·원문 없음 — 제목 수준에서만 판단 가능)') && req.content.includes('저장된 논문별 분석 1건'), '근거 범위를 명시');
  const reqAbs = collectionRequest(brief, proj, [analyzed, noAnalysis], 'abstract', new Map([['pb', doc]]));
  eq([reqAbs.fromFulltext, reqAbs.content.includes('<원문 절=')], [0, false], '초록 기반 전체 분석은 원문을 보내지 않음');
  ok(reqAbs.inputTokens < req.inputTokens, '원문 보충은 입력량을 늘리고, 예상 토큰에 반영');
  const ctx = thesisContext(proj, '가상', [], [analyzed, noAnalysis], undefined, undefined, compactBlock);
  ok(ctx.includes('[AI 분석 · 원문 기반') && ctx.includes('초록: 두 번째 초록'), '집필 맥락: 저장된 분석·초록 압축 블록 사용 (map 인자 오류 없음)');
  const w = writingEvidence(queryTerms('이론적 배경', ['이중부호화']), [analyzed], new Map([['pa', doc]]), 3000);
  ok(w.used <= 3000 && w.materials === 1 && !w.block.includes('국문초록') && (w.block.match(/<원문 절=/g) ?? []).length <= 2, '집필 근거: 예산 안에서 자료당 최대 2조각, 초록·원문 전체는 보내지 않음');

  section('17-4. 한글 추출 품질 · 인용 확인 보정 · 다시 추출');
  const it = (str: string, x: number, y: number, w: number, extra: Partial<{ hasEOL: boolean }> = {}) => ({ str, transform: [10, 0, 0, 10, x, y], width: w, ...extra });
  eq(joinItems([it('생성형', 0, 100, 30), it('AI', 34, 100, 10), it('를', 44, 100, 10), it('활용', 0, 80, 20)]).text, '생성형 AI를\n활용', '조각 사이 간격이 있으면 띄어쓰기, 붙어 있으면 그대로, 줄이 바뀌면 줄바꿈');
  const korean = ['생성형 인공지능을 활용한 모션그래픽 제작 과정에서 발생하는 시각적 오류를 분석하였다. '.repeat(8)];
  eq(assessQuality(korean, true).level, 'good', '정상 한국어 원문 → 품질 양호');
  const lost = assessQuality(['2. AI 3. AI 3.5 4 . , ' + 'AI I2V 70% 1/10 '.repeat(20)], true);
  ok(lost.level === 'low' && lost.reasons.some((r) => r.includes('한글 비율이 낮음')) && lost.reasons.some((r) => r.includes('쪽당 글자 수')), '한글이 빠진 추출(제목은 한국어) → 품질 낮음·이유 표시');
  ok(assessQuality(['��� 가나다라 '.repeat(60)], true).reasons.some((r) => r.includes('깨진 글자')), '대체 문자가 많으면 깨진 글자 경고');
  eq(assessQuality(['Motion graphics study. '.repeat(30)], false).level, 'good', '영문 논문은 한글 비율로 경고하지 않음');
  const kdoc = buildFullText('kq', 'k.pdf', ['Ⅰ. 서론\n생성형 AI는 영상 제작 공정의 효율성을\n높이며 시간과 비용을 절감한다.', 'Ⅱ. 결론\n하이브리드 방식은 작업 시간을 약 70% 단축하면서도 형태 왜곡을 1/10로 줄였다. 실무 적용성이 확인되었다.'], 2, new Date(), { expectHangul: true });
  eq([kdoc.extractorVersion, fullTextMeta(kdoc, false).extractorVersion, fullTextMeta(kdoc, false).quality?.level], [4, 4, 'low'], '추출 방식 버전·품질을 원문 정보에 기록 (짧은 원문은 품질 낮음)');
  const v = verifyEvidence([
    { section: 'Ⅰ', quote: '영상 제작 공정의 효율성을 높이며', point: '' },
    { section: 'Ⅱ', quote: '작업 시간을 약 70％ 단축하면서도', point: '' },
    { section: 'x', quote: '시간과 비용을 절감한다. Ⅱ. 결론 하이브리드', point: '' },
    { section: 'x', quote: '시간과 비용을 크게 절감한다', point: '' },
    { section: 'x', quote: '70% 단축', point: '' },
  ], kdoc.sections);
  eq(v.map((e) => e.verified), [true, true, false, false, false], '줄바꿈·전각 문자 차이는 허용, 단어를 바꾸거나 너무 짧은 인용은 미확인 (절 제목이 끼면 미확인)');
  const cross = verifyEvidence([{ section: '', quote: '시간과 비용을 절감한다.하이브리드 방식은 작업 시간을', point: '' }], kdoc.sections);
  eq([cross[0].verified, cross[0].pages], [true, '1-2'], '절 경계를 넘는 인용도 원문에 연속으로 있으면 확인, 쪽 범위 표시');
  const hy = buildFullText('hy', 'h.pdf', ['Ⅰ. 서론\nThe hybrid work-\nflow reduces distortion considerably.'], 1);
  eq(verifyEvidence([{ section: '', quote: 'hybrid workflow reduces distortion', point: '' }], hy.sections)[0].verified, true, '줄 끝 하이픈으로 나뉜 단어도 확인');
  const fa = finishPaper({ data: { summary: 's', topic: '', keywords: [], relevance: 3, rationale: '', connection: '', insights: [], method: '', findings: '', limitations: '', usageIdea: '' }, basis: 'fulltext', doc: kdoc, scope: 'x', model: 'claude-haiku-5-5', cacheKey: null, sectionIds: ['s1', 's2'] });
  eq(fa.sources, { hash: kdoc.hash, sectionIds: ['s1', 's2'] }, '분석에 보낸 원문 절을 원문 해시와 함께 기록');
  const nm = normalizeMaterial(JSON.parse(JSON.stringify({ id: 'kq', title: '가상', analysis: fa, fulltext: fullTextMeta(kdoc, false) })), 'kq')!;
  eq([nm.analysis?.sources?.sectionIds.length, nm.fulltext?.extractorVersion, nm.fulltext?.quality?.level], [2, 4, 'low'], '저장 후에도 원문 절·추출 버전·품질 유지');
  eq(normalizeMaterial({ id: 'old', title: 'x', fulltext: { hash: 'h1', fileName: 'a.pdf', pages: 1, chars: 1, sections: 1, savedAt: '2026-11-20T00:00:00Z', cloud: false } }, 'old')?.fulltext?.extractorVersion, undefined, '이전에 등록한 원문은 추출 버전 없음 → 다시 추출 권장 대상');
  const mm = verifyEvidence([
    { section: 'Ⅱ', quote: '작업 시간을 약 70% 단축하면서도 형태 왜곡을 1/10로 줄였다', point: '' },
    { section: 'Ⅱ', quote: '하이브리드 방식은 작업 시간을 약 70% 단축하면서도 형태 왜곡을 크게 줄였다', point: '' },
    { section: 'Ⅱ', quote: '연구 참여자 전원이 만족도 조사에서 높은 점수를 주었다', point: '' },
  ], kdoc.sections);
  eq(mm.map((e) => [e.verified, e.match]), [[true, 'exact'], [false, 'similar'], [false, 'none']], '일치·의미 유사(문구 일부 다름)·원문 미확인을 구분');
  eq(v.map((e) => e.match === 'exact'), v.map((e) => e.verified), '원문 확인(exact)은 정확히 일치한 경우에만');
  eq([evidenceMatch({ verified: true }), evidenceMatch({ verified: false }), evidenceMatch({ verified: false, match: 'similar' }), evidenceMatch({ verified: true, match: 'none' })], ['exact', 'none', 'similar', 'exact'], '예전 결과(verified만 있음)도 일치 수준을 판정');
  const md = evidenceMarkdown(mm);
  ok(md.includes('[원문 확인] Ⅱ. 결론 p.2: "작업 시간을') && md.includes('[의미 유사 · 문구 불일치]') && md.includes('[원문 미확인]') && md.includes('(직접 인용 아님) 연구 참여자') && !md.includes('"연구 참여자') && !md.includes('"하이브리드') && md.includes('학술 인용에 사용할 수 없습니다'), '산출물에서 확인 안 된 문장은 따옴표 인용으로 쓰지 않고 학술 인용 불가 안내');
  ok(!evidenceMarkdown(mm.slice(0, 1)).includes('학술 인용에 사용할 수 없습니다'), '모두 원문 확인이면 안내 문구 없음');
  const keep = normalizeMaterial(JSON.parse(JSON.stringify({ id: 'kq', title: '가상', analysis: { ...fa, evidence: mm } })), 'kq')!.analysis!.evidence!;
  eq(keep.map((e) => evidenceMatch(e)), ['exact', 'similar', 'none'], '저장 후에도 일치 수준 유지');
  eq(normalizeMaterial(JSON.parse(JSON.stringify({ id: 'kq', title: '가상', analysis: { ...fa, evidence: [{ section: 'x', quote: 'q', verified: false, match: 'exact' }] } })), 'kq')!.analysis!.evidence!.map((e) => evidenceMatch(e)), ['none'], '저장된 값이 match=exact라도 verified가 아니면 원문 확인으로 보지 않음');
  section('17-5. 학위논문 장·절 인식 · 균형 선택 (가상 학위논문형 문서)');
  const body = (w: string) => `${w} 관련 가상 본문 문장입니다. `.repeat(70);
  const chap: [number, string, string][] = [[6, '제1장 서론', '배경'], [10, '제2장 이론적 배경', '이론'], [30, '제3장 연구 방법', '방법'], [36, '제4장 분석 결과', '결과'], [56, '제5장 결론 및 제언', '결론']];
  const thesis: string[] = [];
  for (let p = 1; p <= 60; p++) {
    if (p <= 3) thesis.push(p === 3 ? '목 차\n제1장 서론 ········ 1\n제3장 연구 방법 ········ 40' : '가상 학위논문 표지와 감사의 글');
    else if (p <= 5) thesis.push((p === 4 ? '국문초록\n' : '') + body('초록'));
    else if (p === 58) thesis.push(`5.2. 연구의 한계\n${body('한계')}\n1. 목록 번호는 제목이 아니다\n8. 使用普通话标准语`);
    else {
      const c = [...chap].reverse().find(([from]) => p >= from)!;
      const name = p === 59 || p === 60 ? '부록 제외' : c[2];
      thesis.push(`${c[1]}\n${body(name)}`); // 장 첫 쪽은 제목, 이후 쪽은 머리글로 같은 장 제목이 반복됨
    }
  }
  const td = buildFullText('th', 'thesis.pdf', thesis, 60, new Date(), { expectHangul: true });
  const tTitles = [...new Set(td.sections.map((x) => x.title.replace(/ \(\d+\/\d+\)$/, '')))];
  eq(tTitles, ['앞부분', '국문초록', '제1장 서론', '제2장 이론적 배경', '제3장 연구 방법', '제4장 분석 결과', '제5장 결론 및 제언', '5.2. 연구의 한계'], '「제N장」 제목 인식, 쪽마다 반복되는 장 제목 머리글(하위 절 뒤 포함)은 새 절로 보지 않음, 목차 줄 제외');
  const theo = td.sections.filter((x) => x.title.startsWith('제2장'));
  ok(theo.length > 1 && theo[0].pageFrom === 10 && theo[theo.length - 1].pageTo === 29 && new Set(theo.map((x) => x.pageFrom)).size === theo.length && theo.every((x, i) => i === 0 || x.pageFrom >= theo[i - 1].pageTo), '긴 장을 나눈 조각마다 실제 쪽 범위 (모두 같은 범위가 아님)');
  eq(['제3장 연구 방법', '제4장 분석 결과', '제5장 결론 및 제언', '5.2. 연구의 한계', '국문초록'].map((t) => roleOf(td.sections.find((x) => x.title.startsWith(t))!)), ['method', 'results', 'conclusion', 'limits', 'abstract'], '절 역할 분류 (연구방법·결과·결론·한계·초록)');
  const ts = selectSections(td.sections, queryTerms('이론'), 24000);
  const roles = new Set<string>(ts.sections.map(roleOf));
  ok(ts.chars <= 24000 && ['abstract', 'method', 'results', 'conclusion', 'limits'].every((r) => roles.has(r)), '24,000자 안에서 초록·연구방법·결과·결론·한계를 모두 포함 (검색어가 이론에 몰려도)');
  ok(!ts.sections.some((x) => x.kind === 'front') && ts.sections.some((x) => x.pageFrom >= 36), '제목 없는 앞부분(표지·목차)은 넣지 않고, 뒷부분 장도 포함');
  ok(/\[연구방법\] 제3장 연구 방법(?: \(\d+\/\d+\))?\(p\.3\d/.test(ts.scope) && /\[한계\] 5\.2\. 연구의 한계\(p\.58/.test(ts.scope), '확인창 범위 설명에 실제로 보내는 조각의 역할·제목·쪽 표시');
  eq(ts.warnings, [], '장·절을 잘 인식하면 경고 없음');
  const flat = buildFullText('fl', 'flat.pdf', Array.from({ length: 30 }, (_, i) => body(`쪽${i}`)), 30);
  const fs1 = selectSections(flat.sections, ['쪽3'], 24000);
  ok(fs1.warnings.some((w) => w.includes('장·절 제목을 거의 인식하지 못했습니다')) && fs1.chars <= 24000, '장·절 인식 실패 → 경고 (검색어 기준 선택만)');
  ok(new Set(flat.sections.map((x) => x.pageFrom)).size > 1, '제목이 없어도 조각별 쪽 범위는 실제 쪽');
  const nometh = buildFullText('nm', 'n.pdf', ['Ⅰ. 서론\n' + body('a'), 'Ⅱ. 이론\n' + body('b'), 'Ⅲ. 맺음말\n' + body('c')], 3);
  ok(selectSections(nometh.sections, [], 24000).warnings.some((w) => w.includes('연구방법·핵심 분석·결과 부분을 찾지 못해') && w.includes('추측하지 않음')), '연구방법·결과 절을 못 찾으면 추측하지 않고 경고');
  ok(structureWarnings([{ id: 's1', title: '앞부분', kind: 'front', pageFrom: 1, pageTo: 50, text: 'x'.repeat(9000) }, { id: 's2', title: '앞부분 (2/2)', kind: 'front', pageFrom: 50, pageTo: 100, text: 'x'.repeat(9000) }, { id: 's3', title: '1. 서론', kind: 'intro', pageFrom: 101, pageTo: 102, text: 'y'.repeat(2000) }, { id: 's4', title: '2. 결과', kind: 'body', pageFrom: 103, pageTo: 104, text: 'y'.repeat(2000) }]).some((w) => w.includes('p.1-100') && w.includes('앞부분이 큽니다')), '제목 없는 앞부분이 크면 쪽 범위와 함께 경고');
  section('17-6. 실제 학위논문 PDF 추출 형태 (번호 뒤바뀜·「제 장N」·중국어 예문·다단계 번호)');
  const tItem = (str: string, x: number, y: number, w: number) => ({ str, transform: [10, 0, 0, 10, x, y], width: w });
  eq(joinItems([tItem('연구 배경 및 필요성', 140, 700, 90), tItem('1.1.', 100, 700, 20), tItem('본문 줄', 100, 680, 30)]).text, '1.1. 연구 배경 및 필요성\n본문 줄', '같은 줄의 조각은 x좌표 순으로 (제목 뒤에 기록된 번호를 앞으로)');
  eq(joinItems([tItem('Siemens', 100, 700, 35), tItem('was', 140, 700, 15)]).text, 'Siemens was', "앞 조각이 's'로 끝나도 간격이 있으면 띄어쓰기");
  eq(['제 장 서론1', '제 장2 AI 이미지 큐레이션 전략', '제 장 결론6', '제 장에서는 이미지 큐레이션 전략을 다루었다2 .', '제 장부터 제 장까지는2 4 AI 이미지', '제3장 연구 방법'].map(fixChapterLine), ['제1장 서론', '제2장 AI 이미지 큐레이션 전략', '제6장 결론', '제 장에서는 이미지 큐레이션 전략을 다루었다2 .', '제 장부터 제 장까지는2 4 AI 이미지', '제3장 연구 방법'], '숫자가 따로 추출된 「제 장」 제목 복원, 본문 문장은 그대로');
  const real = buildFullText('rt', 'r.pdf', [
    '목차\n제 장 서론1 ····························\n1.1. 연구 배경 및 필요성 ················· �\n제 장2 AI 이미지 큐레이션 전략 ············',
    '제 장 서론1\n' + body('배경') + '\n1.1. 연구 배경 및 필요성\n' + body('필요'),
    '1.2. 연구 목적 및 방법\n' + body('목적') + '\n1.4.1. 연결주의 학습이론\n' + body('연결'),
    '제 장2 AI 이미지 큐레이션 전략\n2.3.1. 텍스트에서의 이미지 변환\n' + body('변환') + '\n8. 使用普通话标准语\n1. 입력 소스의 비유적 의미를 시각적으로 설계\n2.1.2 에서 제시한 여섯 가지 특성과 연결된다',
    '2.2. AI 이미지 생성 도구 비교 분석\n' + body('비교'),
    '제 장 결론6\n6.1. 연구 요약\n' + body('요약') + '\n6.3. 연구의 한계점\n' + body('한계'),
    '참고문헌\n' + body('문헌'),
    '【中文摘要 】\n随着人工智能技术的快速推进，生成式AI已开始参与教育内容的生产与传播。',
  ], 8);
  const rt = real.sections.map((x) => `${x.pageFrom}|${x.kind}|${x.title.replace(/ \(\d+\/\d+\)$/, '')}`).filter((v, i, a) => a.indexOf(v) === i);
  eq(rt, ['1|front|앞부분', '2|intro|제1장 서론', '2|intro|1.1. 연구 배경 및 필요성', '3|intro|1.2. 연구 목적 및 방법', '3|intro|1.4.1. 연결주의 학습이론', '4|body|제2장 AI 이미지 큐레이션 전략 · 2.3.1. 텍스트에서의 이미지 변환', '5|body|2.2. AI 이미지 생성 도구 비교 분석', '6|conclusion|제6장 결론 · 6.1. 연구 요약', '6|conclusion|6.3. 연구의 한계점', '7|references|참고문헌', '8|abstract|【中文摘要 】'], '목차 줄(점선 뒤 깨진 글자 포함) 제외, 「제N장」·1.1.·1.4.1. 인식, 중국어 예문·목록 번호·조사로 이어지는 번호는 제목 아님, 결론 장의 절은 결론으로');
  eq(['1.2. 연구 목적 및 방법', '6.3. 연구의 한계점', '2.2. AI 이미지 생성 도구 비교 분석', '【中文摘要 】'].map((t) => roleOf(real.sections.find((x) => x.title.startsWith(t))!)), ['method', 'limits', 'results', 'abstract'], '연구 목적 및 방법→연구방법, 결론 장의 한계점→한계, 비교 분석→결과, 중문 초록→초록');
  eq(roleOf({ id: 'x', title: '5.1.1. 개별 모달리티 시스템의 한계와 통합의 필요성', kind: 'body', pageFrom: 1, pageTo: 1, text: '' }), 'other', '본문 절 제목의 "한계"는 연구의 한계로 보지 않음');
  const rs = selectSections(real.sections, [], 24000);
  ok(['method', 'results', 'conclusion', 'limits', 'abstract'].every((r) => rs.sections.some((x) => roleOf(x) === r)) && !rs.sections.some((x) => x.kind === 'front' || x.kind === 'references') && rs.warnings.length === 0, '연구방법·결과·결론·한계·초록 포함, 표지·목차·참고문헌 제외, 경고 없음');
  const cutDoc = buildFullText('cut', 'c.pdf', ['Ⅰ. 서론\n' + body('서론')], 463);
  ok(cutDoc.quality?.level === 'low' && cutDoc.quality.reasons.some((r) => r.includes('PDF 463쪽 중 앞 1쪽만 추출됨') && r.includes('결론')), '쪽 수 상한으로 뒷부분을 못 읽으면 품질 경고로 남김 (결론 누락 이유 표시)');
  section('17-7. 원문 조각 직접 선택 · 쪽 범위 · 확인창 표시와 전송 내용 일치');
  const thPaper = mat(undefined, { id: 'th', title: '가상 학위논문', abstract: '가상 초록', fulltext: fullTextMeta(td, false) });
  const autoR = paperRequest(brief, proj, thPaper, 'fulltext', td, 24000);
  eq(autoSectionIds(brief, td, 24000), autoR.selection!.sections.map((x) => x.id), '직접 선택 화면의 초기값 = 자동 선택과 같은 조각');
  eq(sectionsInPages(td.sections, 56, 58).map((id) => td.sections.find((x) => x.id === id)!.title.replace(/ \(\d+\/\d+\)$/, '')).filter((v, i, a) => a.indexOf(v) === i), ['제5장 결론 및 제언', '5.2. 연구의 한계'], '쪽 범위와 겹치는 조각 (장·절 제목과 상관없이 쪽 기준)');
  eq(sectionsInPages(td.sections, 58, 56), sectionsInPages(td.sections, 56, 58), '쪽 범위를 거꾸로 넣어도 같은 결과');
  const pick = [...sectionsInPages(td.sections, 30, 31), td.sections[0].id].reverse();
  const manR = paperRequest(brief, proj, thPaper, 'fulltext', td, 24000, pick);
  const manIds = manR.selection!.sections.map((x) => x.id);
  eq(manIds, td.sections.filter((x) => pick.includes(x.id)).map((x) => x.id), '직접 고른 조각만, 문서 순서로 (앞부분처럼 자동 선택이 빼는 조각도 직접 고르면 포함)');
  const sentBlock = sectionsBlock(manR.selection!.sections);
  ok(manR.content.includes(sentBlock) && manR.selection!.sections.every((x) => manR.scope.includes(x.title)), '확인창의 "실제로 보내는 원문"·범위 설명이 요청 본문과 일치');
  ok(!td.sections.filter((x) => !pick.includes(x.id)).some((x) => manR.content.includes(`<원문 절="${x.title}"`)), '고르지 않은 조각은 보내지 않음');
  ok(manR.scope.startsWith('직접 선택 — ') && manR.plan.inputTokens < autoR.plan.inputTokens, '직접 선택 표시, 예상 토큰은 고른 분량으로 다시 계산');
  const big = manualSelection(td.sections, td.sections.map((x) => x.id), 24000);
  ok(big.overBudget && big.warnings[0].includes('24,000자'), '한도를 넘게 고르면 잘라 보내지 않고 초과로 표시 (실행 막음)');
  eq(manualSelection(td.sections, ['없는-id'], 24000).sections, [], '모르는 조각 id는 무시');
  section('17-8. AI 분석 결과 직접 수정 · 원본 보존 · 되돌리기 · 새로고침 후 유지');
  const aiA = { summary: '조아라(2025)는 AI 미디어를 분석했다.', topic: 'AI 미디어', keywords: ['AI', '미디어'], relevance: 4, rationale: '관련 높음', connection: '접점', insights: ['통찰1'], citationCandidate: '', method: '사례 분석', findings: '결과', model: 'claude-x', analyzedAt: '2026-11-01T00:00:00.000Z', basis: 'fulltext' as const, cacheKey: 'k1', evidence: [{ section: '1장', quote: '원문', verified: true, match: 'exact' as const }], sources: { hash: 'h', sectionIds: ['s1'] }, usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.01 } };
  const e1 = setEdit(aiA, 'summary', '조아라(2026)는 AI 미디어를 분석했다. ');
  ok(e1.summary === aiA.summary && e1.edits?.summary === '조아라(2026)는 AI 미디어를 분석했다.', 'AI 원본은 그대로, 수정본은 따로 저장 (앞뒤 공백 정리)');
  ok(withEdits(e1).summary.includes('2026') && withEdits(e1).method === '사례 분석', '표시값 = 수정본 우선, 고치지 않은 항목은 원본');
  const e2 = setEdit(e1, 'keywords', ['AI', ' 큐레이션 ', '']);
  eq(withEdits(e2).keywords, ['AI', '큐레이션'], '목록 항목(키워드)은 한 줄에 하나씩, 빈 줄 제외');
  eq(editedKeys(e2), ['summary', 'keywords'], '수정된 항목 목록');
  const e3 = revertEdit(e2, 'summary');
  ok(withEdits(e3).summary === aiA.summary && editedKeys(e3).join() === 'keywords', '원본으로 되돌리기 (다른 수정본은 유지)');
  const e4 = revertEdit(e3, 'keywords');
  ok(e4.edits === undefined && e4.editedAt === undefined && JSON.stringify(e4) === JSON.stringify(aiA), '모두 되돌리면 원래 분석과 완전히 같음');
  ok(setEdit(aiA, 'summary', aiA.summary).edits === undefined, '원본과 같은 내용으로 저장하면 수정본을 만들지 않음');
  const stored = normalizeMaterial(JSON.parse(JSON.stringify({ id: 'jo', title: '조아라 논문', sourceType: 'PDF', createdAt: '2026-01-01T00:00:00.000Z', analysis: e2 })))!;
  ok(stored.analysis?.edits?.summary === e2.edits?.summary && JSON.stringify(stored.analysis?.edits?.keywords) === JSON.stringify(['AI', '큐레이션']) && !!stored.analysis?.editedAt, '저장 후 다시 읽어도(새로고침) 수정본 유지');
  ok(stored.analysis?.summary === aiA.summary && stored.analysis?.cacheKey === 'k1' && stored.analysis?.evidence?.[0].verified === true && stored.analysis?.sources?.sectionIds[0] === 's1' && stored.analysis?.usage?.costUsd === 0.01, '원본·근거·원문 출처·사용량 등 기존 분석 기록 보존');
  eq(normEdits({ summary: 'x', relevance: 5, keywords: 'not-array', bogus: 'y' }), { summary: 'x' }, '알 수 없는 키·잘못된 형식의 수정본은 버림');
  ok(normalizeMaterial({ id: 'old', title: 't', sourceType: 'PDF', createdAt: '2026-01-01T00:00:00.000Z', analysis: aiA })!.analysis?.edits === undefined, '수정본이 없는 기존 분석은 그대로 읽힘');
  const block = compactBlock({ ...stored, analysis: stored.analysis }, 0);
  ok(block.includes('2026') && !block.includes('조아라(2025)'), '전체 분석에는 수정본을 사용');
  ok(cacheHit({ ...stored }, 'k1'), '수정해도 분석 캐시 키는 그대로 (AI 재호출 불필요)');
  section('17-9. 수정본 회귀: 내보내기 · 빈 항목 수정 · 재분석 중 수정 보관');
  const jo = { ...stored, analysis: setEdit(stored.analysis!, 'method', '설문 조사') };
  const joMd = materialToMarkdown(jo);
  ok(joMd.includes('조아라(2026)') && !joMd.includes('조아라(2025)') && joMd.includes('연구 방법: 설문 조사') && joMd.includes('큐레이션'), 'MD 내보내기(Obsidian·Drive 공통)에 수정본 반영');
  ok(materialToText(jo).includes('조아라(2026)'), 'TXT 내보내기에 수정본 반영');
  ok(jo.analysis.summary === aiA.summary && jo.analysis.method === '사례 분석', '내보내기 후에도 AI 원본 보존');
  const plain = normalizeMaterial({ id: 'p', title: 't', sourceType: 'PDF', createdAt: '2026-01-01T00:00:00.000Z', analysis: aiA })!;
  const pmd = materialToMarkdown(plain);
  ok(pmd.includes(aiA.summary) && !pmd.includes('연구 방법:') && !pmd.includes('직접 수정'), '수정 없는 자료의 내보내기 결과는 이전과 같음');

  section('17-10. 자료 Markdown·TXT 내보내기: 수정 가능한 분석 항목 전부 반영');
  const allEdit = [
    ['summary', '수정 요약'], ['topic', '수정 핵심 주제'], ['rationale', '수정 관련도 근거'], ['method', '수정 연구 방법'], ['connection', '수정 접점'],
    ['insights', ['수정 통찰1', '수정 통찰2']], ['limitations', '수정 한계'], ['usageIdea', '수정 활용 제안'], ['citationCandidate', '수정 인용 후보'], ['keywords', ['수정키1', '수정키2']],
  ] as const;
  let fullA: Analysis = { ...aiA, usageIdea: '원본 활용 제안' };
  for (const [k, v] of allEdit) fullA = setEdit(fullA, k, v as string | string[]);
  const fullMat = normalizeMaterial(JSON.parse(JSON.stringify({ id: 'all', title: '전체 수정', sourceType: 'PDF', createdAt: '2026-01-01T00:00:00.000Z', analysis: fullA })))!;
  const fullMd = materialToMarkdown(fullMat);
  const fullTxt = materialToText(fullMat);
  const want = allEdit.flatMap(([, v]) => (Array.isArray(v) ? v : [v]));
  ok(want.every((t) => fullMd.includes(t)) && want.every((t) => fullTxt.includes(t)), 'Markdown·TXT에 수정한 항목 10개(핵심 주제·활용 제안·인용 후보 포함) 모두 반영');
  ok(fullMd.includes('주요 결과: 결과') && !fullMd.includes('원본 활용 제안') && !fullMd.includes(aiA.summary), '고치지 않은 항목(주요 결과)은 AI 원본, 고친 항목은 원본 대신 수정본');
  ok(fullMd.includes('연구자가 직접 수정한 항목: 요약, 핵심 주제') && fullMd.includes('(나머지는 AI 분석 원본)'), '수정한 항목 이름 표시');
  ok(fullMat.analysis!.summary === aiA.summary && fullMat.analysis!.usageIdea === '원본 활용 제안', '내보내도 AI 원본은 앱에 그대로');
  ok(!pmd.includes('세부 분석') && !materialToText(plain).includes('세부 분석'), '수정 없는 자료의 Markdown·TXT는 이전 형식 그대로');

  section('17-11. 나의 기본 관점 최소 4,000자 (경계값·공백·실행 제한·기존 데이터 보존)');
  const kChars = (n: number) => '가'.repeat(n);
  eq([checkView(kChars(3999)).ok, checkView(kChars(4000)).ok, checkView(kChars(9000)).ok], [false, true, true], '3,999자 미달 · 4,000자 충족 · 상한 없음');
  eq([checkView(kChars(3999)).missing, checkView(kChars(4000)).missing], [1, 0], '부족 글자 수 표시 (1자 / 0자)');
  eq(checkView(' '.repeat(10000) + '\n'.repeat(500)).chars, 0, '공백·줄바꿈만으로는 0자');
  ok(!checkView(kChars(2000) + ' '.repeat(3000) + kChars(1998)).ok && checkView(kChars(2000) + ' '.repeat(3000) + kChars(1998)).chars === 3999, '공백을 늘려도 연속 공백은 1자 → 3,999자로 미달');
  ok(!checkView('   ' + kChars(3999) + '   \n\n').ok, '앞뒤 공백은 세지 않음');
  ok(checkView(kChars(2000) + '\n\n\n' + kChars(1999)).ok, '문단 사이 줄바꿈은 1자로 인정 (2,000 + 1 + 1,999 = 4,000)');
  ok(checkView(undefined).chars === 0 && checkView(kChars(2000)).progress === 0.5 && checkView(kChars(8000)).progress === 1, '없는 관점 0자 · 진행률 50% · 초과해도 100%');
  ok(viewBlockReason(kChars(3999), 'AI 분석')!.includes('4,000자') && viewBlockReason(kChars(3999), 'AI 분석')!.includes('1자 부족'), '실행 차단 안내 (AI 분석)');
  ok(viewBlockReason(' '.repeat(5000), 'AI 집필')!.startsWith('AI 집필') && viewBlockReason(kChars(4000), 'AI 집필') === null, '실행 차단 (AI 집필) · 4,000자부터 허용');
  const shortView = normalizeProject({ id: 'pv', name: '관점 짧은 기존 프로젝트', topic: 't', keywords: ['k'], defaultView: '짧은 관점', createdAt: '2026-01-01T00:00:00.000Z' })!;
  ok(shortView.defaultView === '짧은 관점', '기존 프로젝트의 짧은 관점은 그대로 읽힘 (저장·열람 제한 없음)');
  ok(normalizeProject({ ...shortView, defaultView: kChars(12000) })!.defaultView.length === 12000, '긴 관점(12,000자)도 잘리지 않고 저장');
  const vb = (view: string) => ({ topic: '주제', keywords: ['k'], view });
  ok(paperCacheKey(plain, 'abstract', 'claude-haiku-5-5', vb(kChars(4000))) === paperCacheKey(plain, 'abstract', 'claude-haiku-5-5', vb(kChars(4000))), '같은 관점이면 분석 캐시 재사용 (키 동일)');
  ok(paperCacheKey(plain, 'abstract', 'claude-haiku-5-5', vb(kChars(4000))) !== paperCacheKey(plain, 'abstract', 'claude-haiku-5-5', vb(kChars(4001))), '관점이 바뀌면 다른 분석으로 구분 (자동 재분석은 하지 않음)');

  {
  section('17-12. 저장된 기본 관점 · 관점 지문 기록');
  const viewA = '가'.repeat(4100);
  const viewB = '나'.repeat(4100);
  ok(viewHash(viewA) === viewHash(`  ${viewA}  `) && viewHash(viewA) !== viewHash(viewB), '관점 지문: 앞뒤 공백 무시, 내용이 다르면 다름');
  eq([viewState(viewHash(viewA), viewA), viewState(viewHash(viewA), viewB), viewState(undefined, viewA)], ['current', 'stale', 'unknown'], '현재 관점 기준 · 이전 관점 기준 · 기록 없음(기존 결과)');
  const fpA = finishPaper({ data: { summary: 's', topic: 't', keywords: [], relevance: 4, rationale: 'r', connection: 'c', insights: [] } as never, basis: 'abstract', scope: '초록', model: 'claude-haiku-5-5', cacheKey: null, viewHash: viewHash(viewA) });
  ok(fpA.viewHash === viewHash(viewA), '논문 분석 결과에 관점 지문 기록');
  const fpBack = normalizeMaterial(JSON.parse(JSON.stringify({ id: 'vh', title: 't', sourceType: 'PDF', createdAt: '2026-01-01T00:00:00.000Z', analysis: fpA })))!;
  ok(fpBack.analysis?.viewHash === viewHash(viewA), '관점 지문은 저장·복원 후에도 유지');
  ok(normalizeMaterial({ id: 'old2', title: 't', sourceType: 'PDF', createdAt: '2026-01-01T00:00:00.000Z', analysis: aiA })!.analysis?.viewHash === undefined, '기존 분석(지문 없음)은 그대로 → 관점 기록 없음으로 구분');
  const out = normalizeAiOutput({ id: 'o1', projectId: 'p1', kind: '집필 초안', title: 'x', createdAt: '2026-01-01T00:00:00.000Z', model: 'm', content: 'c', materialIds: [], viewHash: viewHash(viewA) })!;
  ok(out.viewHash === viewHash(viewA) && normalizeAiOutput({ id: 'o2', projectId: 'p1', kind: '집필 초안', title: 'x', createdAt: '2026-01-01T00:00:00.000Z', model: 'm', content: 'c', materialIds: [] })!.viewHash === undefined, 'AI 결과물(집필·분석 기록)도 지문 저장, 기존 결과물은 기록 없음');

  section('17-13. 자료 자동 분류: 저장 구조 · 사전 분류 · 재사용 · 가짜 응답 · 잘못된 응답');
  const tp = normalizeProject({ id: 'tp', name: '분류 프로젝트', topic: 'AI 미디어 큐레이션', keywords: ['AI', '큐레이션'], overview: '개요', defaultView: viewA, triageTopics: ['  이미지  ', '오디오', '이미지', '', 3, '영상'], createdAt: '2026-01-01T00:00:00.000Z' })!;
  eq(tp.triageTopics, ['이미지', '오디오', '영상'], '분류 주제 목록 정리 (공백·중복·잘못된 값 제거)');
  ok(normalizeProject({ id: 'np', name: '기존 프로젝트', createdAt: '2026-01-01T00:00:00.000Z' })!.triageTopics === undefined, '기존 프로젝트는 분류 주제 없음 그대로');
  const longAbs = '이 연구는 AI 이미지 큐레이션을 한중 언어문화 교육에 적용한 사례를 분석한다. '.repeat(3);
  const mk = (id: string, extra: Record<string, unknown> = {}) => normalizeMaterial({ id, title: `자료 ${id}`, sourceType: 'PDF', createdAt: '2026-01-01T00:00:00.000Z', keywords: ['AI'], ...extra })!;
  const tms = [mk('t0', { abstract: longAbs }), mk('t1', { abstract: longAbs + '1' }), mk('t2'), mk('t3', { abstract: '짧음' }), mk('t4', { analysis: { ...aiA, summary: '분석 요약 '.repeat(20) } })];
  eq(tms.map((m) => triageSource(m).basis), ['abstract', 'abstract', 'title', 'title', 'analysis'], '판단 근거: 분석 > 초록 > 본문 > 제목만 (짧은 초록은 정보 부족)');
  ok(triageSource(normalizeMaterial({ ...tms[4], analysis: setEdit(tms[4].analysis!, 'summary', '수정한 요약 '.repeat(10)) })!).text.includes('수정한 요약'), '기존 분석은 연구자 수정본 기준');
  const plan1 = planTriage(tms, tp, 'claude-haiku-5-5', DEFAULT_COST);
  eq([...plan1.pre.keys()], ['t2', 't3'], '제목만·짧은 초록 자료는 AI 없이 판단 보류(정보 부족)');
  ok([...plan1.pre.values()].every((a) => a.tier === '판단 보류' && a.holdReason === '정보 부족' && a.pre), '사전 분류 = 판단 보류 · 정보 부족');
  eq(plan1.batches.flat().map((b) => b.id), ['t0', 't1', 't4'], 'AI에는 정보가 있는 자료만');
  const manual = plan1.calls.reduce((n, c) => n + costUsd('claude-haiku-5-5', c.inputTokens, c.maxOutputTokens), 0);
  ok(plan1.estimate.calls === plan1.batches.length && Math.abs(plan1.estimate.maxUsd - manual) < 1e-12 && plan1.estimate.inputTokens > estimateTokens(viewA), '비용: 묶음별 실제 프롬프트 길이 × 모델 단가 (기본 관점 포함)');
  const sonnet = planTriage(tms, tp, 'claude-sonnet-5-5', DEFAULT_COST);
  ok(sonnet.estimate.maxUsd > plan1.estimate.maxUsd * 10, '모델별 단가 반영 (Sonnet이 Haiku보다 비쌈)');
  const many = Array.from({ length: 45 }, (_, i) => mk(`m${i}`, { abstract: longAbs + i }));
  const planMany = planTriage(many, tp, 'claude-haiku-5-5', DEFAULT_COST);
  ok(planMany.batches.length === 3 && planMany.batches.every((b) => b.length <= TRIAGE_BATCH) && planMany.calls.every((c) => c.inputTokens <= TRIAGE_BATCH_INPUT_TOKENS + 2000), `묶음 크기 제한 (45건 → ${planMany.batches.map((b) => b.length).join('+')})`);

  // 가짜 AI 응답
  const calls: string[] = [];
  const fakeGen = (fn: (items: string[]) => unknown): TriageGenerate => async (o) => {
    calls.push(o.content.slice(0, 10));
    const n = (o.content.match(/<자료 id="/g) ?? []).length;
    return { data: fn(Array.from({ length: n }, (_, i) => String(i))), model: o.model };
  };
  const good = fakeGen((ids) => ({ results: ids.map((id) => ({ id, tier: id === '0' ? '핵심' : '보조', score: id === '0' ? 85 : 55, topics: ['이미지', '없는주제'], reason: '근거 문장', holdReason: '' })) }));
  const saved = new Map(tms.map((m) => [m.id, m]));
  const save = (id: string, ai: TriageAi) => saved.set(id, { ...saved.get(id)!, triage: withAiTriage(saved.get(id)!, ai) });
  plan1.pre.forEach((a, id) => save(id, a));
  const r1 = await runTriage(tp, plan1, { model: 'claude-haiku-5-5', generate: good, onBatch: (x) => x.results.forEach((a, id) => save(id, a)) });
  ok(r1.completed && calls.length === 1, '가짜 응답으로 1회 호출 · 완료');
  const t0 = saved.get('t0')!.triage!.ai!;
  ok(t0.tier === '핵심' && t0.score === 85 && t0.topics.join() === '이미지' && t0.reason === '근거 문장' && t0.viewHash === viewHash(viewA), '분류·점수·근거 저장, 목록에 없는 주제는 버림');
  // 저장·복원
  const restored = tms.map((m) => normalizeMaterial(JSON.parse(JSON.stringify(saved.get(m.id))))!);
  ok(restored.every((m) => JSON.stringify(m.triage) === JSON.stringify(saved.get(m.id)!.triage)), '분류 결과 저장·복원 후 동일');
  // 재사용
  const plan2 = planTriage(restored, tp, 'claude-haiku-5-5', DEFAULT_COST);
  ok(plan2.batches.length === 0 && plan2.reused.length === 5 && plan2.estimate.calls === 0, '같은 자료·기준·모델이면 다시 부르지 않음 (5건 재사용, 비용 0)');
  const changed = [...restored.slice(0, 4), normalizeMaterial({ ...restored[4], abstract: longAbs + '추가' })!];
  ok(planTriage([restored[0], normalizeMaterial({ ...restored[1], abstract: longAbs + '변경' })!], tp, 'claude-haiku-5-5', DEFAULT_COST).batches.flat().map((b) => b.id).join() === 't1', '내용이 바뀐 자료만 다시 판단');
  ok(changed.length === 5 && planTriage(restored, { ...tp, defaultView: viewB }, 'claude-haiku-5-5', DEFAULT_COST).reused.length === 0, '기본 관점이 바뀌면 재사용하지 않음 (실행은 연구자가 직접)');
  ok(triageViewState(restored[0], { ...tp, defaultView: viewB }) === 'stale' && triageViewState(restored[0], tp) === 'current', '이전 관점 기준 판단 표시용 상태');
  // 연구자 최종 판단 분리
  const fin = normalizeMaterial({ ...restored[0], triage: withFinalTriage(restored[0], { tier: '보조', topics: ['오디오'], selected: true, note: '직접 판단' }) })!;
  ok(fin.triage!.ai!.tier === '핵심' && fin.triage!.final!.tier === '보조' && fin.triage!.final!.selected, 'AI 최초 판단과 연구자 최종 판단을 따로 보관');
  eq(effectiveTriage(fin), { tier: '보조', topics: ['오디오'], selected: true, by: '연구자' }, '화면 값은 연구자 판단 우선');
  const finPlan = planTriage([fin], { ...tp, defaultView: viewB }, 'claude-haiku-5-5', DEFAULT_COST);
  ok(finPlan.finalized.join() === 't0' && finPlan.batches.length === 0, '연구자가 확정한 자료는 다시 판단하지 않음');
  ok(withAiTriage(fin, { ...t0, tier: '관련성 낮음' }).final!.tier === '보조', 'AI 판단을 새로 넣어도 연구자 판단은 유지');
  ok(withoutFinalTriage(fin)!.ai!.tier === '핵심' && withoutFinalTriage(fin)!.final === undefined, '연구자 판단을 지우면 AI 판단으로 돌아감');
  // 잘못된 응답
  const items = plan1.batches[0];
  ok(parseTriageBatch(null, items, tp, 'm').failed.length === 3 && parseTriageBatch({ results: 'x' }, items, tp, 'm').failed.length === 3, 'results 없음 → 모두 저장하지 않음');
  const bad = parseTriageBatch({ results: [
    { id: '0', tier: '최고', score: 90, topics: [], reason: 'r', holdReason: '' },
    { id: '1', tier: '보조', score: 'NaN', topics: [], reason: 'r', holdReason: '' },
    { id: '9', tier: '보조', score: 50, topics: [], reason: 'r', holdReason: '' },
    { id: '2', tier: '판단 보류', score: 250, topics: 'x', reason: '  근거  ', holdReason: '???' },
    { id: '2', tier: '핵심', score: 99, topics: [], reason: 'dup', holdReason: '' },
  ] }, items, tp, 'm');
  ok(bad.results.size === 1 && bad.failed.join() === 't0,t1' && bad.problems.length === 4, '잘못된 분류·점수·없는 id·중복은 버리고 다음 실행 때 다시 판단');
  const ok2 = bad.results.get('t4')!;
  ok(ok2.score === 100 && ok2.holdReason === '판단 애매' && ok2.topics.length === 0 && ok2.reason === '근거', '점수 0~100 보정, 판단 보류 이유 기본값(판단 애매), 근거 공백 정리');
  ok(parseTriageBatch({ results: [{ id: '0', tier: '판단 보류', score: 10, topics: [], reason: '초록이 너무 짧음', holdReason: '정보 부족' }] }, items, tp, 'm').results.get('t0')!.holdReason === '정보 부족', 'AI가 판단한 정보 부족과 판단 애매 구분');
  // 중단·오류·재개
  let n = 0;
  const flaky: TriageGenerate = async (o) => { n++; if (n === 2) throw new Error('네트워크 오류'); return good(o); };
  const store2 = new Map(many.map((m) => [m.id, m]));
  const r2 = await runTriage(tp, planMany, { model: 'claude-haiku-5-5', generate: flaky, onBatch: (x) => x.results.forEach((a, id) => store2.set(id, { ...store2.get(id)!, triage: withAiTriage(store2.get(id)!, a) })) });
  ok(!r2.completed && r2.doneBatches === 1 && r2.error === '네트워크 오류', '오류가 나면 그 묶음에서 멈추고 이유를 돌려줌');
  const resume = planTriage([...store2.values()], tp, 'claude-haiku-5-5', DEFAULT_COST);
  ok(resume.reused.length === planMany.batches[0].length && resume.batches.flat().length === 45 - planMany.batches[0].length, '재개: 저장된 묶음은 재사용, 남은 자료만 다시 계획');
  const ac = new AbortController();
  ac.abort();
  const r3 = await runTriage(tp, resume, { model: 'claude-haiku-5-5', generate: good, onBatch: () => undefined, signal: ac.signal });
  ok(!r3.completed && r3.doneBatches === 0 && r3.error!.includes('중단'), '중단하면 호출하지 않고 멈춤');
  const before = calls.length;
  const r4 = await runTriage({ ...tp, defaultView: '짧은 관점' }, planMany, { model: 'claude-haiku-5-5', generate: good, onBatch: () => undefined });
  ok(!r4.completed && calls.length === before && r4.error!.includes('4,000자') && planTriage(tms, { ...tp, defaultView: '' }, 'claude-haiku-5-5', DEFAULT_COST).blocked !== null, '기본 관점 4,000자 미달이면 AI 호출 없이 차단');
  ok(normalizeMaterial({ id: 'bt', title: 't', sourceType: 'PDF', createdAt: '2026-01-01T00:00:00.000Z', triage: { ai: { tier: '이상', score: 1 }, final: { tier: '핵심' } } })!.triage === undefined, '형식이 잘못된 분류 기록은 버림 (자료 자체는 유지)');
  ok(normalizeMaterial({ id: 'nt', title: 't', sourceType: 'PDF', createdAt: '2026-01-01T00:00:00.000Z' })!.triage === undefined, '기존 자료(분류 없음)는 그대로');

  section('17-14. 분류 검토 화면 계산: 현황·필터·정렬·연구자 수정·재판단 표시·단가 단위');
  const rv = [...restored, normalizeMaterial({ id: 'u0', title: '미분류 자료', sourceType: 'PDF', createdAt: '2026-01-01T00:00:00.000Z', abstract: longAbs })!];
  const sm = triageSummary(rv, tp);
  ok(sm.total === 6 && sm.classified === 5 && sm.unclassified === 1 && sm.byTier['핵심'] === 1 && sm.byTier['판단 보류'] === 2, `현황: 전체 6 · 분류 5 · 미분류 1 · 핵심 ${sm.byTier['핵심']} · 판단 보류 ${sm.byTier['판단 보류']}`);
  ok(sm.review === 3 && sm.selected === 0, '검토 필요 = 미분류 1 + 판단 보류 2, 최종 선택 0');
  eq(filterTriage(rv, tp, { tier: '전체', topic: '', sort: 'score-desc' }).map((m) => m.id), ['t0', 't1', 't4', 't2', 't3', 'u0'], '관련도 높은 순 (점수 없는 자료는 뒤)');
  eq(filterTriage(rv, tp, { tier: '판단 보류', topic: '', sort: 'score-desc' }).map((m) => m.id), ['t2', 't3'], '분류 필터');
  eq(filterTriage(rv, tp, { tier: '전체', topic: '이미지', sort: 'score-asc' }).map((m) => m.id), ['t1', 't4', 't0'], '주제 필터 + 낮은 순');
  eq(filterTriage(rv, tp, { tier: '미분류', topic: '', sort: 'title' }).map((m) => m.id), ['u0'], '미분류 필터');
  const ed = normalizeMaterial({ ...rv[1], triage: withResearcherEdit(rv[1], { tier: '핵심' }) })!;
  ok(ed.triage!.ai!.tier === '보조' && ed.triage!.final!.tier === '핵심' && ed.triage!.final!.topics.join() === '이미지' && !ed.triage!.final!.selected, '연구자 분류 수정: AI 판단 보존, 주제는 AI 값 이어받음');
  const ed2 = normalizeMaterial({ ...ed, triage: withResearcherEdit(ed, { selected: true }) })!;
  ok(ed2.triage!.final!.tier === '핵심' && ed2.triage!.final!.selected && triageSummary([ed2], tp).selected === 1, '최종 선택은 앞서 고친 분류를 유지');
  const ed3 = normalizeMaterial({ ...rv[0], triage: withResearcherEdit(rv[0], { topics: ['오디오', '영상'] }) })!;
  ok(ed3.triage!.final!.topics.join() === '오디오,영상' && ed3.triage!.ai!.topics.join() === '이미지', '연구자 주제 수정');
  ok(filterTriage([ed2, rv[2]], tp, { tier: '최종 선택', topic: '', sort: 'score-desc' }).length === 1 && !reviewNeeded(ed2, tp), '최종 선택 필터 · 연구자 확정 자료는 검토 필요에서 제외');
  ok(!needsRejudge(rv[0], tp) && needsRejudge(rv[0], { ...tp, triageTopics: ['이미지', '평가'] }) && needsRejudge(rv[0], { ...tp, defaultView: viewB }), '다시 판단 필요: 주제 목록·관점이 바뀌면 표시 (자동 재판단 없음)');
  ok(needsRejudge(normalizeMaterial({ ...rv[0], abstract: longAbs + '수정' })!, tp), '자료 내용이 바뀌어도 다시 판단 필요');
  ok(perCallOverLimit(planMany, 60_000) === false && perCallOverLimit({ calls: [{ label: 'x', inputTokens: 70_000, maxOutputTokens: 1 }] }, 60_000), '입력 한도는 호출 1번 기준 (전체 합계로 경고하지 않음)');
  ok(Math.abs(costUsd('claude-haiku-5-5', 100_000, 0) - DEFAULT_COST.prices['claude-haiku-5-5'].input / 10) < 1e-12 && planMany.calls.every((c) => c.inputTokens < (DEFAULT_COST.prices['claude-haiku-5-5'].tierAbove ?? Infinity)) && Math.abs(costUsd('claude-sonnet-5-5', 0, 1_000_000) - DEFAULT_COST.prices['claude-sonnet-5-5'].output) < 1e-12, '단가 단위 = 100만 토큰당 USD (입력·출력 각각), 분류 호출은 Haiku 고가 구간(호출당 10만 토큰 초과) 아래');
  ok(estimateTokens('가나다') === 3 && estimateTokens('abcdefg') === 2, '토큰 어림: 한글 1자≈1토큰, 그 외 3.5자≈1토큰');

  section('17-15. 라이브러리 분류 필터 · 최종 선택 → 전체 분석 대상 · 프로젝트 분리');
  ok(matchTriage(ed2, tp, '핵심') && !matchTriage(ed2, tp, '보조') && matchTriage(rv[1], tp, '보조'), '분류 필터는 연구자 판단 우선 (AI 보조 → 연구자 핵심)');
  ok(matchTriage(ed3, tp, '전체', '오디오') && !matchTriage(ed3, tp, '전체', '이미지'), '주제 필터도 연구자 판단 우선');
  ok(matchTriage(rv[5], undefined, '미분류') && !matchTriage(rv[0], undefined, '미분류') && matchTriage(ed2, undefined, '최종 선택'), '미분류 · 최종 선택 필터 (프로젝트 없는 폴더에서도)');
  ok(!matchTriage(rv[0], undefined, '재판단 필요') && matchTriage(rv[0], { ...tp, defaultView: viewB }, '재판단 필요') && !matchTriage(rv[0], tp, '재판단 필요'), '재판단 필요 필터 (자료의 프로젝트 기준)');
  const lib = rv.filter((m) => [m.title, ...m.keywords].join(' ').includes('자료') && m.sourceType === 'PDF' && matchTriage(m, tp, '판단 보류'));
  eq(lib.map((m) => m.id), ['t2', 't3'], '기존 검색·유형 필터와 함께 적용');
  ok(finalOnStaleView(ed2, { ...tp, defaultView: viewB }) && !finalOnStaleView(ed2, tp) && !finalOnStaleView(rv[1], { ...tp, defaultView: viewB }), '이전 관점 기준 확정 경고 (연구자 판단이 있을 때만)');
  ok(effectiveTriage(ed2)!.tier === '핵심' && ed2.triage!.final!.selected, '경고가 떠도 연구자 판단은 그대로');
  const other = normalizeMaterial({ ...ed2, id: 'other', projectId: 'P2' })!;
  const mine = [normalizeMaterial({ ...ed2, projectId: 'P1' })!, normalizeMaterial({ ...rv[0], projectId: 'P1' })!];
  eq(finalSelectedIds(mine), [ed2.id], '최종 선택 자료만 전체 분석 대상 후보');
  eq(finalSelectedIds([...mine, other].filter((m) => m.projectId === 'P1')), [ed2.id], '다른 프로젝트의 최종 선택은 섞이지 않음 (현재 프로젝트 자료만 전달)');
  ok(planTriage(mine, tp, 'claude-haiku-5-5', DEFAULT_COST).finalized.join() === ed2.id, '최종 선택 자료는 분류 재실행에서도 제외 (자동 변경 없음)');

  section('17-16. 프로젝트별 분석 대상 저장·복원');
  const pk = (id: string, created = '2026-11-01T00:00:00.000Z', extra: Record<string, unknown> = {}) => normalizeMaterial({ id, title: id, sourceType: 'PDF', createdAt: created, ...extra })!;
  const pms = [pk('a'), pk('b'), pk('c')];
  const pNone = normalizeProject({ id: 'pp', name: 'pp', createdAt: '2026-01-01T00:00:00.000Z' })!;
  ok(pNone.analysisPicks === undefined && [...restorePicks(pNone, pms).picked].join() === 'a,b,c' && !restorePicks(pNone, pms).configured, '정한 적 없음(undefined) → 전체 선택으로 시작');
  const saveAt = new Date('2026-11-10T00:00:00.000Z');
  const pSaved = normalizeProject(JSON.parse(JSON.stringify({ ...pNone, ...picksPatch(new Set(['c', 'a']), pms, saveAt) })))!;
  eq(pSaved.analysisPicks, ['a', 'c'], '선택 저장: 자료 순서대로, 새로고침(저장·복원) 후 유지');
  eq([...restorePicks(pSaved, pms).picked], ['a', 'c'], '프로젝트로 돌아오면 저장된 선택 복원');
  const pEmpty = normalizeProject(JSON.parse(JSON.stringify({ ...pNone, ...picksPatch(new Set(), pms, saveAt) })))!;
  ok(Array.isArray(pEmpty.analysisPicks) && pEmpty.analysisPicks.length === 0 && restorePicks(pEmpty, pms).picked.size === 0 && restorePicks(pEmpty, pms).configured, '모두 해제([])는 빈 선택으로 복원 (전체로 되돌리지 않음)');
  eq([...restorePicks(pSaved, [pms[0], pms[1]]).picked], ['a'], '삭제된 자료 id는 복원에서 제외');
  const later = [...pms, pk('d', '2026-11-12T00:00:00.000Z'), pk('e', '2026-11-05T00:00:00.000Z')];
  ok([...restorePicks(pSaved, later).picked].join() === 'a,c', '새 자료는 저장된 선택에 자동 포함하지 않음');
  eq(addedSincePicks(pSaved, later).map((m) => m.id), ['d'], '선택을 정한 뒤 추가된 자료만 안내 (이전 자료 b·e는 연구자가 뺀 것)');
  ok(addedSincePicks(pNone, later).length === 0, '선택을 정한 적이 없으면 안내 없음 (전체 선택)');
  const p2 = normalizeProject({ id: 'p2x', name: 'p2', createdAt: '2026-01-01T00:00:00.000Z', analysisPicks: ['x'] })!;
  ok([...restorePicks(p2, pms).picked].length === 0 && [...restorePicks(pSaved, pms).picked].join() === 'a,c', '프로젝트마다 따로 저장 (다른 프로젝트 선택이 섞이지 않음)');
  ok(normalizeProject({ id: 'bad', name: 'b', createdAt: '2026-01-01T00:00:00.000Z', analysisPicks: 'a,b' })!.analysisPicks === undefined, '잘못된 형식은 무시 (정하지 않음으로)');

  section('17-17. PDF 원문 출처 기록 · 사전 분류 · 중복 방지');
  const src = normPdfSource({ status: 'saved', provider: 'openalex', doi: 'https://doi.org/10.1234/ABC.5', pdfUrl: 'https://repo.example.org/a.pdf', landingUrl: 'https://journal.example.org/a', license: 'cc-by', oaStatus: 'gold', sha256: 'A'.repeat(64), bytes: 123456, driveFileId: '1AbC_def-GHIjklmnop', checkedAt: '2026-11-20T00:00:00Z', savedAt: '2026-11-20T00:01:00Z' })!;
  ok(src.doi === '10.1234/abc.5' && src.sha256 === 'a'.repeat(64) && src.provider === 'openalex' && src.bytes === 123456, '출처·상태·DOI·해시·크기 기록 (DOI 소문자·주소 제거)');
  const back = normalizeMaterial(JSON.parse(JSON.stringify(pk('s', undefined, { pdfSource: src }))))!;
  eq(back.pdfSource, src, 'PDF 출처 저장·복원 후 동일');
  const junk = normPdfSource({ status: 'saved', checkedAt: '2026-11-20T00:00:00Z', pdfUrl: 'javascript:alert(1)', landingUrl: 'file:///etc/passwd', sha256: 'xyz', driveFileId: '../x', bytes: -5, provider: 'evil' })!;
  ok(!junk.pdfUrl && !junk.landingUrl && !junk.sha256 && !junk.driveFileId && junk.bytes === undefined && !junk.provider, '위험하거나 잘못된 주소·해시·Drive ID·출처는 버림');
  ok(normPdfSource({ status: 'done', checkedAt: 'x' }) === undefined && pk('n').pdfSource === undefined, '상태·시각이 잘못된 기록은 없음 처리, 기존 자료는 그대로');
  const ftMeta = { hash: 'h', fileName: 'f.pdf', pages: 10, chars: 1000, sections: 3, savedAt: '2026-11-01T00:00:00.000Z', cloud: true };
  const pdfMs = [
    pk('has-ft', undefined, { bib: { type: 'journal', author: '', year: '', publisher: '', doi: '10.1000/AAA' }, fulltext: ftMeta }),
    pk('dup-of-ft', undefined, { bib: { type: 'journal', author: '', year: '', publisher: '', doi: 'https://doi.org/10.1000/aaa' } }),
    pk('done', undefined, { bib: { type: 'journal', author: '', year: '', publisher: '', doi: '10.1000/bbb' }, pdfSource: { ...src, doi: '10.1000/bbb' } }),
    pk('nodoi'),
    pk('urldoi', undefined, { url: 'https://doi.org/10.5555/xyz' }),
    pk('notfound', undefined, { bib: { type: 'journal', author: '', year: '', publisher: '', doi: '10.1000/ccc' }, pdfSource: { status: 'not_found', checkedAt: '2026-11-20T00:00:00Z' } }),
    pk('err', undefined, { bib: { type: 'journal', author: '', year: '', publisher: '', doi: '10.1000/ddd' }, pdfSource: { status: 'error', checkedAt: '2026-11-20T00:00:00Z' } }),
    pk('dup2', undefined, { bib: { type: 'journal', author: '', year: '', publisher: '', doi: '10.1000/DDD' } }),
    pk('found', undefined, { bib: { type: 'journal', author: '', year: '', publisher: '', doi: '10.1000/eee' }, pdfSource: { status: 'found', checkedAt: '2026-11-20T00:00:00Z' } }),
  ];
  const pp = planPdfFetch(pdfMs);
  eq(pp.hasFulltext, ['has-ft'], '이미 원문이 있는 자료는 건너뜀 (덮어쓰지 않음)');
  eq(pp.done, ['done'], '원문 저장을 마친 자료는 건너뜀');
  eq(pp.noDoi, ['nodoi'], 'DOI 없는 자료는 직접 등록 대상으로 분류');
  eq(pp.checked, ['notfound'], '공개 원문 없음 등 확인을 마친 자료는 다시 묻지 않음');
  eq(pp.duplicate, [{ id: 'dup-of-ft', of: 'has-ft' }, { id: 'dup2', of: 'err' }], '같은 DOI는 한 번만 (원문 보유 자료·먼저 처리할 자료 기준)');
  eq(pp.todo, [{ id: 'urldoi', doi: '10.5555/xyz' }, { id: 'err', doi: '10.1000/ddd' }, { id: 'found', doi: '10.1000/eee' }], '처리 대상: doi.org 주소의 DOI 포함, 오류·저장 전 자료는 이어서');
  eq(planPdfFetch(pdfMs, { retryChecked: true }).todo.map((t) => t.id), ['urldoi', 'notfound', 'err', 'found'], '연구자가 고르면 확인을 마친 자료도 다시 확인');
  ok(materialDoi(pk('bad', undefined, { bib: { type: 'journal', author: '', year: '', publisher: '', doi: 'not-a-doi' } })) === '', '형식이 아닌 DOI는 없는 것으로');
  const upd = normalizeMaterial({ ...pdfMs[6], pdfSource: withPdfSource(pdfMs[6], { status: 'restricted', message: '로그인 필요' }, new Date('2026-11-21T00:00:00Z')) })!;
  ok(upd.pdfSource!.status === 'restricted' && upd.pdfSource!.checkedAt === '2026-11-21T00:00:00.000Z' && upd.fulltext === undefined && upd.analysis === undefined, '상태 갱신은 pdfSource만 바꿈 (원문·분석 결과 보존)');
  const withAll = normalizeMaterial({ ...pdfMs[0], analysis: aiA, pdfSource: withPdfSource(pdfMs[0], { status: 'saved' }) })!;
  ok(withAll.fulltext?.hash === 'h' && withAll.analysis?.summary === aiA.summary, '기존 원문·분석 결과와 함께 저장·복원');

  {
  section('17-18. 공개 원문 PDF: 서버 응답 읽기 · 원문 일치 검증 · 같은 DOI 처리 (가짜 응답)');
  const metaHeader = (o: object) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))));
  const pdfResp = (meta: object) => new Response(new Blob(['%PDF-1.7 fake']), { status: 200, headers: { 'Content-Type': 'application/pdf', 'X-OA-Meta': metaHeader(meta) } });
  let sentBody = '';
  const oar1 = await requestOaPdf('10.1234/abc', { token: 't', fetch: (async (_u: string, o: RequestInit) => { sentBody = String(o.body); return pdfResp({ provider: 'openalex', doi: '10.1234/abc', title: '가상 논문', pdfUrl: 'https://repo.example.org/a.pdf', license: 'cc-by' }); }) as unknown as typeof fetch });
  ok(oar1.kind === 'pdf' && oar1.meta.title === '가상 논문' && oar1.meta.license === 'cc-by' && JSON.parse(sentBody).doi === '10.1234/abc' && Object.keys(JSON.parse(sentBody)).join() === 'doi', 'PDF 응답·메타(한글 포함) 읽기, 서버에는 DOI만 보냄');
  const oar2 = await requestOaPdf('10.1234/abc', { token: 't', fetch: (async () => Response.json({ provider: 'openalex', status: 'restricted', message: '접근 제한', landingUrl: 'https://journal.example.org/a' })) as unknown as typeof fetch });
  ok(oar2.kind === 'result' && oar2.status === 'restricted' && oar2.meta.landingUrl === 'https://journal.example.org/a', '접근 제한 결과와 소개 페이지');
  const oar3 = await requestOaPdf('10.1234/abc', { token: 't', fetch: (async () => new Response(JSON.stringify({ error: '요청이 너무 많습니다.' }), { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '30' } })) as unknown as typeof fetch });
  ok(oar3.kind === 'result' && oar3.status === 'error' && oar3.retryAfter === 30, '요청 제한(429)은 오류 + 다시 시도 시각');
  const oar4 = await requestOaPdf('10.1234/abc', { token: 't', fetch: (async () => { throw new Error('net'); }) as unknown as typeof fetch });
  ok(oar4.kind === 'result' && oar4.status === 'error', '연결 실패는 오류');

  const om = (id: string, title: string, doi = '10.1234/abc', extra: Record<string, unknown> = {}) => normalizeMaterial({ id, title, sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', bib: { type: 'journal', author: '', year: '', publisher: '', doi }, ...extra })!;
  const paper = om('p1', 'AI 미디어 큐레이션을 활용한 한중 언어문화 교육 연구');
  const page1 = (extra = '') => `한국외국어교육학회 2026\n${extra}\nAI 미디어 큐레이션을 활용한 한중 언어문화 교육 연구\n홍길동`;
  eq(verifyPdfIdentity(paper, '10.1234/abc', [page1('DOI: https://doi.org/10.1234/ABC.')]).match, 'doi', 'PDF의 DOI가 같으면 일치');
  const wrong = verifyPdfIdentity(paper, '10.1234/abc', [page1('DOI: 10.9999/other')]);
  ok(wrong.match === 'mismatch' && wrong.coverage === 1 && /다릅니다/.test(wrong.reason), '명백한 DOI 불일치는 제목이 같아도 불일치 (자동 등록 안 함)');
  eq(verifyPdfIdentity(paper, '10.1234/abc', [page1()]).match, 'title', 'DOI가 없으면 제목으로 확인 (일치)');
  eq(verifyPdfIdentity(paper, '10.1234/abc', ['AI 미디어 큐레이션 교육 연구 동향과 과제']).match, 'review', '제목이 일부만 맞으면 확인 필요');
  eq(verifyPdfIdentity(paper, '10.1234/abc', ['완전히 다른 화학 공정 논문의 첫 쪽입니다']).match, 'mismatch', '제목이 맞지 않으면 불일치');
  eq(verifyPdfIdentity(paper, '10.1234/abc', [page1(), '본문 2쪽', '참고문헌 Kim (2020) 10.5555/ref.1 ; Lee 10.6666/ref.2']).match, 'title', '3쪽 참고문헌의 다른 DOI(표시 없음)는 이 논문의 DOI로 보지 않음');
  eq(pdfDois(['doi.org/10.1234/ABC.', 'x DOI：10.1234/abc;']), ['10.1234/abc'], 'PDF DOI 정리 (대소문자·끝 문장부호·doi.org 주소)');

  // 묶음 확인: 같은 DOI는 한 번만 받고 모든 관련 자료에 기록
  const ms2 = [paper, om('p1-copy', '같은 논문 사본'), om('p2', 'Restricted Paper Title Example', '10.2222/rrr'), om('p3', 'No OA Paper Title Example', '10.3333/nnn'), om('p4', '다른 논문이 온 경우의 제목 예시', '10.4444/www'), om('p5', '읽을 수 없는 PDF 자료 제목', '10.5555/bad')];
  const plan2 = planPdfFetch(ms2);
  eq(plan2.duplicate, [{ id: 'p1-copy', of: 'p1' }], '같은 DOI 사본은 묶음');
  const asked: string[] = [];
  const fakeReq = async (doi: string): Promise<OaResponse> => {
    asked.push(doi);
    if (doi === '10.2222/rrr') return { kind: 'result', status: 'restricted', message: '접근 제한', meta: { doi, landingUrl: 'https://pub.example.org/rrr' } };
    if (doi === '10.3333/nnn') return { kind: 'result', status: 'not_found', message: '공개 원문 없음', meta: { doi } };
    return { kind: 'pdf', blob: new Blob([`%PDF-${doi}`]), meta: { provider: 'openalex', doi, pdfUrl: `https://repo.example.org/${doi}.pdf`, license: 'cc-by', oaStatus: 'green' } };
  };
  const pagesOf = async (b: Blob) => {
    const t = await b.text();
    if (t.includes('10.5555/bad')) throw new Error('encrypted');
    if (t.includes('10.4444/www')) return ['DOI: 10.4444/zzz 엉뚱한 논문'];
    return [page1('DOI: 10.1234/abc')];
  };
  const seenResults: string[] = [];
  const res2 = await checkOaPdfs(ms2, plan2, { request: fakeReq, readPages: pagesOf, sha256: async () => 'b'.repeat(64), now: () => new Date('2026-11-25T00:00:00Z'), onResult: (id) => seenResults.push(id) });
  eq(asked, ['10.1234/abc', '10.2222/rrr', '10.3333/nnn', '10.4444/www', '10.5555/bad'], '같은 DOI는 한 번만 요청');
  eq([...res2.sources.keys()].sort(), ['p1', 'p1-copy', 'p2', 'p3', 'p4', 'p5'], '관련 자료 모두 상태 기록 (사본 포함, 누락 없음)');
  ok(seenResults.length === 6, '자료별 결과를 바로 알림 (호출 측 저장용)');
  const s = (id: string) => res2.sources.get(id)!;
  ok(s('p1').status === 'found' && s('p1').match === 'doi' && s('p1').sha256 === 'b'.repeat(64) && s('p1').license === 'cc-by' && res2.pdfs.has('p1'), '일치: 찾음(저장 전) + 해시·라이선스, PDF 전달');
  ok(s('p1-copy').status === 'found' && /같은 DOI 자료와 함께/.test(s('p1-copy').message!) && res2.pdfs.has('p1-copy'), '사본도 같은 결과 기록');
  ok(s('p2').status === 'restricted' && s('p2').landingUrl === 'https://pub.example.org/rrr' && s('p3').status === 'not_found', '접근 제한 · 공개 원문 없음 구분');
  ok(s('p4').status === 'mismatch' && s('p4').match === 'mismatch' && !res2.pdfs.has('p4'), 'DOI가 다른 PDF는 불일치 (전달하지 않음)');
  ok(s('p5').status === 'error' && /읽지 못/.test(s('p5').message!), '읽을 수 없는 PDF는 오류');
  eq(manualLinks(ms2[2], s('p2')), ['https://pub.example.org/rrr', 'https://doi.org/10.2222/rrr'], '수동 등록 링크: 소개 페이지 → DOI 주소');
  const back2 = normalizeMaterial(JSON.parse(JSON.stringify({ ...ms2[0], pdfSource: s('p1') })))!;
  ok(back2.pdfSource!.match === 'doi' && back2.pdfSource!.status === 'found', '확인 결과 저장·복원 (일치 방식 포함)');
  ok(planPdfFetch([{ ...ms2[2], pdfSource: s('p2') }, { ...ms2[3], pdfSource: s('p3') }, { ...ms2[5], pdfSource: s('p5') }]).todo.map((t) => t.id).join() === 'p5', '다시 실행하면 오류 자료만 재시도 (접근 제한·공개 원문 없음은 확인 완료)');
  const ac2 = new AbortController();
  ac2.abort();
  const stopped = await checkOaPdfs(ms2, plan2, { request: fakeReq, readPages: pagesOf, sha256: async () => '', signal: ac2.signal });
  ok(stopped.stopped && stopped.sources.size === 0, '중단하면 요청하지 않음');
  }
  {
  section('17-19. PDF 원문 확보: 등록 · Drive · 부분 실패 복구 · 중복 방지 · 중단·재개 (가짜 응답)');
  const B = (doi: string) => ({ type: 'journal' as const, author: '', year: '', publisher: '', doi });
  const mk = (id: string, title: string, extra: Record<string, unknown> = {}) => normalizeMaterial({ id, title, sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', projectId: 'PA', ...extra })!;
  const ft = { hash: 'old', fileName: 'mine.pdf', pages: 3, chars: 900, sections: 2, savedAt: '2026-10-01T00:00:00.000Z', cloud: true };
  let store = new Map<string, Material>();
  const reset = (ms: Material[]) => (store = new Map(ms.map((m) => [m.id, m])));
  const base = [
    mk('A', 'Open Paper Alpha', { bib: B('10.1000/alpha') }),
    mk('A2', 'Open Paper Alpha copy', { bib: B('10.1000/alpha') }),
    mk('R', 'Restricted Paper', { bib: B('10.1000/restricted') }),
    mk('N', 'No DOI Paper'),
    mk('M', 'Manual Fulltext Paper', { bib: B('10.1000/manual'), fulltext: ft }),
    mk('E', 'Extract Fails Paper', { bib: B('10.1000/extract') }),
    mk('F', 'Drive Fails Paper', { bib: B('10.1000/drivefail') }),
  ];
  reset(base);
  const asked: string[] = [];
  let extractFail = new Set(['E']);
  let driveFailOnce = new Set(['F']);
  const local = new Map<string, Blob>();
  const driveFiles: { id: string; parent: string; mid: string; sha: string; name: string }[] = [];
  let folderCalls = 0;
  const upload = driveUploader({
    folder: async () => { folderCalls++; return 'folder-PA'; },
    find: async (parent, mid, sha) => driveFiles.find((f) => f.parent === parent && (f.mid === mid || (!!sha && f.sha === sha)))?.id ?? null,
    create: async (name, _pdf, parent, props) => {
      if (driveFailOnce.has(props.aiwikiMaterialId)) { driveFailOnce.delete(props.aiwikiMaterialId); throw new Error('Drive 403'); }
      const f = { id: `drive-file-0000${driveFiles.length + 1}`, parent, mid: props.aiwikiMaterialId, sha: props.aiwikiSha256, name };
      driveFiles.push(f);
      return f;
    },
    name: (m) => `${m.title} [${m.id}].pdf`,
  });
  const deps = (o: { drive?: boolean; signal?: AbortSignal; blocked?: () => boolean } = {}): AcquireDeps => ({
    get: (id) => store.get(id),
    update: (id, patch) => store.set(id, normalizeMaterial(JSON.parse(JSON.stringify({ ...store.get(id)!, ...patch })))!),
    check: (p) =>
      checkOaPdfs([...store.values()], p, {
        request: async (doi) => {
          asked.push(doi);
          if (doi === '10.1000/restricted') return { kind: 'result', status: 'restricted', message: '접근 제한', meta: { doi, landingUrl: 'https://pub.example.org/r' } };
          return { kind: 'pdf', blob: new Blob([`%PDF-1.4 ${doi}`]), meta: { provider: 'openalex', doi, pdfUrl: `https://repo.example.org/${doi}.pdf`, license: 'cc-by', oaStatus: 'gold' } };
        },
        readPages: async (b) => [`DOI: ${(await b.text()).split(' ')[1]}`],
        sha256: async (b) => [...(await b.text()).split(' ')[1]].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').padEnd(64, '0').slice(0, 64),
        signal: o.signal,
      }),
    extract: async (m) => {
      if (extractFail.has(m.id)) throw new Error('PDF 손상');
      return { hash: `h-${m.id}`, fileName: `${m.id}.pdf`, pages: 9, chars: 5000, sections: 4, savedAt: '2026-11-25T00:00:00.000Z', cloud: true };
    },
    saveLocal: async (id, pdf) => { local.set(id, pdf); },
    loadLocal: async (id) => local.get(id),
    drive: o.drive === false ? undefined : upload,
    signal: o.signal,
    blocked: o.blocked,
  });
  const p1 = planAcquire([...store.values()], { driveOn: true });
  eq([p1.todo.map((t) => t.id), p1.duplicate, p1.noDoi, p1.hasFulltext], [['A', 'R', 'E', 'F'], [{ id: 'A2', of: 'A' }], ['N'], ['M']], '실행 계획: 같은 DOI 묶음, DOI 없음, 기존 원문 보유 제외');
  const run1 = await runAcquire(p1, deps());
  const S = (id: string) => store.get(id)!;
  ok(run1.completed && asked.filter((d) => d === '10.1000/alpha').length === 1, '같은 DOI는 한 번만 요청');
  ok(S('A').fulltext?.hash === 'h-A' && S('A').pdfSource!.status === 'saved' && S('A').pdfSource!.extractOk && S('A').pdfSource!.driveOk && !!S('A').pdfSource!.driveFileId, '검증된 PDF → 원문 등록 + Drive 업로드 (단계별 성공 기록)');
  ok(S('A').fulltext?.origin === 'oa' && !S('A').fulltext?.drive, '공개 원문으로 등록한 원문은 출처 oa (Drive 기록은 확보 기록 pdfSource에만)');
  ok(S('A2').fulltext?.hash === 'h-A2' && S('A2').pdfSource!.driveFileId === S('A').pdfSource!.driveFileId && driveFiles.length === 1 + 0 + (driveFiles.some((f) => f.mid === 'E') ? 1 : 0), '같은 DOI 사본: 자료별 원문 등록, Drive는 같은 해시 파일 재사용 (중복 업로드 없음)');
  ok(S('R').pdfSource!.status === 'restricted' && !S('R').fulltext, '접근 제한은 등록하지 않음');
  ok(S('M').fulltext?.hash === 'old' && !S('M').pdfSource, '기존 원문 보존 (손대지 않음)');
  ok(S('E').pdfSource!.status === 'found' && S('E').pdfSource!.extractOk === false && /PDF 손상/.test(S('E').pdfSource!.extractMessage!) && !S('E').fulltext, '본문 추출 실패는 따로 기록');
  ok(S('E').pdfSource!.driveOk === true, '추출이 실패해도 Drive 업로드는 따로 진행');
  ok(S('F').fulltext?.hash === 'h-F' && S('F').pdfSource!.extractOk && S('F').pdfSource!.driveOk === false && /Drive 403/.test(S('F').pdfSource!.driveMessage!), 'Drive 실패는 원문 등록 성공과 따로 기록');
  ok(folderCalls === 1, 'Drive 폴더는 한 번만 준비');
  ok(new Set(driveFiles.map((f) => f.id)).size === driveFiles.length && driveFiles.every((f) => /^[0-9a-f]{64}$/.test(f.sha)), 'Drive 파일마다 고유 ID·해시');
  {
    const files: { id: string; mid: string; sha: string }[] = [];
    const up = driveUploader({ folder: async () => 'fd', find: async (_p, mid, sha) => files.find((f) => f.mid === mid || (!!sha && f.sha === sha))?.id ?? null, create: async (_n, _b, _p, pr) => { const f = { id: `drive-file-empty-${files.length}`, mid: pr.aiwikiMaterialId, sha: pr.aiwikiSha256 }; files.push(f); return f; }, name: (m) => m.id });
    const a1 = await up(mk('Z1', 'z1'), new Blob(['%PDF-a']), '');
    const a2 = await up(mk('Z2', 'z2'), new Blob(['%PDF-b']), 'not-a-hash');
    ok(a1 !== a2 && files.length === 2 && files.every((f) => f.sha === ''), '해시가 없거나 잘못되면 해시로 찾지 않음 (다른 자료 파일을 잘못 재사용하지 않음)');
  }
  // 실패한 단계만 다시
  extractFail = new Set();
  const filesBefore = driveFiles.length;
  asked.length = 0;
  const p2 = planAcquire([...store.values()], { driveOn: true });
  eq([p2.todo.map((t) => t.id), p2.driveRetry], [['E'], ['M', 'F']], '재시도 계획: 추출 실패 자료만 다시 받고, Drive 실패는 업로드만 (직접 등록 원문 M도 업로드 대상)');
  const run2 = await runAcquire(p2, deps());
  ok(run2.completed && asked.join() === '10.1000/extract', '성공한 자료는 다시 요청하지 않음');
  ok(S('E').fulltext?.hash === 'h-E' && S('E').pdfSource!.status === 'saved' && S('E').pdfSource!.extractOk, '추출 재시도 성공');
  ok(S('E').pdfSource!.driveFileId === driveFiles.find((f) => f.mid === 'E')!.id, 'Drive에 이미 올린 파일은 다시 올리지 않음');
  ok(S('F').pdfSource!.driveOk && S('F').fulltext?.hash === 'h-F' && driveFiles.length === filesBefore + 1, 'Drive 업로드만 재시도 (이 기기의 PDF 사용, 원문 다시 받지 않음)');
  ok(planAcquire([...store.values()], { driveOn: true }).todo.length === 0 && planAcquire([...store.values()], { driveOn: true }).driveRetry.join() === 'M' && S('M').fulltext?.hash === 'old' && !S('M').pdfSource, '모두 끝나면 다시 할 일 없음 (이 기기에 원본이 없는 직접 등록 M만 대기 · 원문 그대로)');
  // 저장·복원
  const back = [...store.values()].map((m) => normalizeMaterial(JSON.parse(JSON.stringify(m)))!);
  ok(back.every((m) => JSON.stringify(m.pdfSource) === JSON.stringify(store.get(m.id)!.pdfSource)), '확보 기록 저장·복원 (단계별 결과 포함)');
  const sm = acquireSummary(back);
  ok(sm.total === 7 && sm.secured === 5 && sm.manual === 1 && sm.auto === 1 && sm.errors === 0 && Math.abs(sm.rate - 5 / 7) < 1e-9, `현황: 전체 7 · 확보 5 · 직접 등록 1 (접근 제한) · 자동 탐색 1 (DOI 없음 → 제목 검색) · 확보율 ${Math.round(sm.rate * 100)}%`);
  eq([filterAcquire(back, '직접 등록 필요').map((m) => m.id), filterAcquire(back, '자동 탐색 가능').map((m) => m.id)], [['R'], ['N']], '상태 필터 (DOI 없는 자료는 제목 검색 전까지 자동 탐색 가능)');

  // Drive 미연결 → 원문만, 연결 후 업로드만
  reset([mk('X', 'Offline Paper', { bib: B('10.1000/offline') })]);
  await runAcquire(planAcquire([...store.values()], { driveOn: false }), deps({ drive: false }));
  ok(S('X').fulltext && S('X').pdfSource!.status === 'saved' && S('X').pdfSource!.driveOk === undefined && /미연결/.test(S('X').pdfSource!.driveMessage!), 'Drive 미연결: 원문만 등록하고 안내');
  ok(filterAcquire([...store.values()], 'Drive 미업로드').length === 1 && planAcquire([...store.values()], { driveOn: false }).driveRetry.length === 0, '미연결 중에는 업로드 재시도 대상 아님');
  const asked0 = asked.length;
  await runAcquire(planAcquire([...store.values()], { driveOn: true }), deps());
  ok(!!S('X').pdfSource!.driveFileId && asked.length === asked0, '연결 후 Drive 업로드만 (다시 받지 않음)');

  // 중단·재개, 저장 실패
  reset([mk('S1', 'Stop One', { bib: B('10.1000/s1') }), mk('S2', 'Stop Two', { bib: B('10.1000/s2') }), mk('S3', 'Stop Three', { bib: B('10.1000/s3') })]);
  const ac = new AbortController();
  const d1 = deps();
  const r3 = await runAcquire(planAcquire([...store.values()], { driveOn: true }), { ...d1, update: (id, patch) => { d1.update(id, patch); if (patch.fulltext) ac.abort(); }, signal: ac.signal });
  ok(!r3.completed && r3.reason === 'stopped' && !!S('S1').fulltext && !S('S2').fulltext, '중단: 처리 중인 한 건까지만 하고 멈춤');
  eq(planAcquire([...store.values()], { driveOn: true }).todo.map((t) => t.id), ['S2', 'S3'], '재개: 남은 자료만');
  let blocked = false;
  const d2 = deps({ blocked: () => blocked });
  const r4 = await runAcquire(planAcquire([...store.values()], { driveOn: true }), { ...d2, update: (id, patch) => { d2.update(id, patch); blocked = true; } });
  ok(!r4.completed && r4.reason === 'save_failed' && !!S('S2').fulltext && !S('S3').fulltext, '서버 저장 실패: 다음 자료로 넘어가지 않음');
  // 실행 중 연구자가 직접 원문을 등록한 경우
  reset([mk('U', 'User Registered Meanwhile', { bib: B('10.1000/user') })]);
  const d3 = deps();
  await runAcquire(planAcquire([...store.values()], { driveOn: false }), { ...d3, drive: undefined, check: async (p) => { const r = await d3.check(p); store.set('U', { ...store.get('U')!, fulltext: ft }); return r; } });
  ok(S('U').fulltext?.hash === 'old' && /이미 등록된 원문/.test(S('U').pdfSource!.extractMessage!), '실행 중 직접 등록한 원문은 덮어쓰지 않음');
  // 프로젝트 분리
  const other = mk('O', 'Other Project Paper', { bib: B('10.1000/alpha'), projectId: 'PB' });
  ok(!planAcquire(base.filter((m) => m.projectId === 'PA'), { driveOn: true }).todo.some((t) => t.id === 'O') && planAcquire([other], { driveOn: true }).todo[0].id === 'O', '프로젝트별 대상 (다른 프로젝트 자료는 섞이지 않음)');
  // 저자·연도 확인 (DOI 없는 PDF)
  const ay = mk('AY', 'Author Year Check Paper Title', { bib: { type: 'journal', author: 'Kim, Minji', authors: ['Kim, Minji'], year: '2024', publisher: '', doi: '10.1000/ay' } });
  eq(verifyPdfIdentity(ay, '10.1000/ay', ['Author Year Check Paper Title\nMinji Kim\nJournal 2024']).match, 'title', 'DOI 없는 PDF: 제목·저자·연도 모두 맞으면 일치');
  const noAuthor = verifyPdfIdentity(ay, '10.1000/ay', ['Author Year Check Paper Title\nJ. Park\nJournal 2019']);
  ok(noAuthor.match === 'review' && /저자·발행연도/.test(noAuthor.reason), '제목만 맞고 저자·연도가 다르면 확인 필요');
  const givenOnly = verifyPdfIdentity(ay, '10.1000/ay', ['Author Year Check Paper Title\nMinji Lee\nJournal 2024']);
  ok(givenOnly.match === 'review' && /저자/.test(givenOnly.reason), 'PDF 1~2쪽에 이름(given name)만 같은 다른 저자 → 확인 필요 (성으로 확인)');
  eq(PDF_STATUS_LABEL.not_found, 'OpenAlex에서 원문 미확인', 'OpenAlex 404·미확인 표시');
  }
  {
  section('17-20. DOI 없는 자료: 제목·저자·연도 검색 · 동명 논문 · 복수 후보 · 검색 실패 · 무료 한도 · 다른 기기 Drive 복구');
  const mk = (id: string, title: string, bib: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
    normalizeMaterial({ id, title, sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', projectId: 'PA', ...(Object.keys(bib).length ? { bib: { type: 'journal', author: '', year: '', publisher: '', ...bib } } : {}), ...extra })!;
  const cand = (id: string, title: string, year?: number, authors: string[] = [], doi?: string, pdf = true) => ({ openalexId: id, title, ...(year ? { year } : {}), authors, ...(doi ? { doi } : {}), isOa: pdf, hasPdf: pdf });
  const T = 'AI Media Curation for Korean Chinese Culture Education';
  const withMeta = mk('t1', T, { year: '2024', author: 'Kim, Minji', authors: ['Kim, Minji'] });
  eq(matchCandidates(withMeta, [cand('W1', T, 2024, ['Minji Kim'])]).result, 'clear', '제목·연도·저자 일치 1건 → 명확');
  eq(matchCandidates(withMeta, [cand('W1', T.toLowerCase() + '.', 2024)]).result, 'clear', '대소문자·문장부호 차이는 같은 제목 (연도로 확인)');
  const homonym = matchCandidates(withMeta, [cand('W1', T, 2019, ['Lee Park']), cand('W2', T, 2024, ['Minji Kim'])]);
  ok(homonym.result === 'clear' && homonym.pick!.openalexId === 'W2', '동명 논문: 연도·저자로 하나를 가려냄');
  const multi = matchCandidates(withMeta, [cand('W1', T, 2024, ['Minji Kim']), cand('W2', T, 2024, ['Kim Minji', 'Other'])]);
  ok(multi.result === 'multiple' && multi.shown.length === 2 && !multi.pick, '같은 제목·연도·저자가 여러 건 → 연구자 확인 (자동 처리 안 함)');
  eq(matchCandidates(mk('t2', T), [cand('W1', T, 2024)]).result, 'insufficient', '자료에 저자·연도가 없으면 정보 부족 → 연구자 확인');
  {
    // 같은 제목·연도 후보의 저자별 재검증 (이름 일부·짧은 성이 다른 사람과 맞아 잘못 자동 확보되지 않게)
    const smith = mk('t3', T, { year: '2024', author: 'Smith, John', authors: ['Smith, John'] });
    eq(matchCandidates(smith, [cand('W1', T, 2024, ['John Lee'])]).result, 'mismatch', '같은 제목·연도라도 이름(given name)만 같은 다른 저자는 불일치');
    const two = matchCandidates(smith, [cand('W1', T, 2024, ['John Lee']), cand('W2', T, 2024, ['J. Smith'])]);
    ok(two.result === 'clear' && two.pick!.openalexId === 'W2', '같은 제목·연도 후보 둘 중 저자(성+이름 머리글자)가 맞는 하나만');
    eq(matchCandidates(mk('t4', T, { year: '2024', author: 'Li, Wei', authors: ['Li, Wei'] }), [cand('W1', T, 2024, ['William Brown'])]).result, 'mismatch', '짧은 성(Li)이 다른 이름(William) 속 글자와 맞지 않음');
    eq(matchCandidates(withMeta, [cand('W1', T, 2024, ['Kim Soyeon'])]).result, 'mismatch', '성은 같고 이름이 다르면 불일치');
    eq(matchCandidates(withMeta, [cand('W1', T, 2024, ['Min-ji Kim'])]).result, 'clear', '이름 표기(하이픈)가 달라도 같은 사람');
    const ko = mk('t5', T, { year: '2024', author: '홍길동', authors: ['홍길동'] });
    ok(matchCandidates(ko, [cand('W1', T, 2024, ['홍길동'])]).result === 'clear' && matchCandidates(ko, [cand('W1', T, 2024, ['홍길순'])]).result === 'mismatch', '한글 이름은 전체 이름으로 비교');
  }
  eq(matchCandidates(withMeta, [cand('W1', T, 2020, ['Somebody Else'])]).result, 'mismatch', '제목만 같고 연도·저자가 다르면 불일치');
  eq(matchCandidates(withMeta, [cand('W1', 'AI Media Curation for Japanese Language Education', 2024, ['Minji Kim'])]).result, 'mismatch', '비슷하지만 다른 제목은 불일치');
  eq(matchCandidates(withMeta, [cand('W1', 'Completely Unrelated Chemistry Study', 2024)]).result, 'none', '후보 없음');
  ok(titleSimilarity(T, T) === 1 && titleSimilarity(T, 'xyz') < 0.2, '제목 유사도');
  const sr = await requestOaSearch({ title: T, year: 2024 }, { token: 't', fetch: (async (_u: string, o: RequestInit) => { ok(Object.keys(JSON.parse(String(o.body))).join() === 'title,year', '검색 요청은 제목·연도만'); return Response.json({ status: 'ok', candidates: [cand('W1', T, 2024)], remaining: 0.05 }); }) as unknown as typeof fetch });
  ok(sr.kind === 'ok' && sr.candidates.length === 1 && sr.remaining === 0.05, '검색 응답 읽기');
  const sb = await requestOaSearch({ title: T }, { token: 't', fetch: (async () => Response.json({ status: 'budget', message: '무료 한도' })) as unknown as typeof fetch });
  ok(sb.kind === 'budget', '무료 한도 응답');

  // 엔진: 제목 검색 단계
  const ft = { hash: 'mine', fileName: 'mine.pdf', pages: 3, chars: 900, sections: 2, savedAt: '2026-10-01T00:00:00.000Z', cloud: true };
  let store = new Map<string, Material>();
  const reset = (ms: Material[]) => (store = new Map(ms.map((m) => [m.id, m])));
  const searches: string[] = [];
  let results: Record<string, SearchResponse> = {};
  const hex = (s: string) => [...s].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').padEnd(64, '0').slice(0, 64);
  const local = new Map<string, Blob>();
  const uploaded: string[] = [];
  const deps = (o: { signal?: AbortSignal; refetchBody?: string | null } = {}): AcquireDeps => ({
    get: (id) => store.get(id),
    update: (id, patch) => store.set(id, normalizeMaterial(JSON.parse(JSON.stringify({ ...store.get(id)!, ...patch })))!),
    check: async () => ({ sources: new Map(), pdfs: new Map(), stopped: false }),
    search: async (q) => { searches.push(`${q.title}|${q.year ?? ''}`); return results[q.title] ?? { kind: 'ok', candidates: [] }; },
    checkTarget: (m, target) =>
      checkOaPdfs([m], { todo: [{ id: m.id, doi: target.doi ?? '' }], duplicate: [] }, {
        request: async () => ({ kind: 'pdf', blob: new Blob([`%PDF-1.4 ${target.openalexId}`]), meta: { provider: 'openalex', doi: target.doi ?? '', pdfUrl: `https://repo.example.org/${target.openalexId}.pdf`, license: 'cc-by' } }),
        readPages: async () => [target.doi ? `DOI: ${target.doi}` : `${m.title} Minji Kim 2024`],
        sha256: async (b) => hex(await b.text()),
        signal: o.signal,
      }),
    extract: async (m) => ({ hash: `h-${m.id}`, fileName: `${m.id}.pdf`, pages: 9, chars: 5000, sections: 4, savedAt: '2026-11-25T00:00:00.000Z', cloud: true }),
    saveLocal: async (id, pdf) => { local.set(id, pdf); },
    loadLocal: async (id) => local.get(id),
    drive: async (m) => { uploaded.push(m.id); return `drive-file-for-${m.id}-000`; },
    refetch: o.refetchBody === undefined ? undefined : async () => (o.refetchBody == null ? undefined : new Blob([o.refetchBody])),
    sha256: async (b) => hex(await b.text()),
    signal: o.signal,
  });
  const titleOnly = mk('A', T, { year: '2024', author: 'Kim, Minji', authors: ['Kim, Minji'] });
  const sameTitle = mk('A2', T, { year: '2024', author: 'Kim, Minji', authors: ['Kim, Minji'] });
  const multiM = mk('B', 'Two Candidates Paper Title Here', { year: '2023' });
  const infoPoor = mk('C', 'Information Poor Paper Title');
  const failing = mk('D', 'Search Failure Paper Title', { year: '2022' });
  const owned = mk('E', 'Already Owned Paper Title', { year: '2021' }, { fulltext: ft });
  reset([titleOnly, sameTitle, multiM, infoPoor, failing, owned]);
  results = {
    [T]: { kind: 'ok', candidates: [cand('W100', T, 2024, ['Minji Kim'], '10.5555/found')] },
    'Two Candidates Paper Title Here': { kind: 'ok', candidates: [cand('W201', 'Two Candidates Paper Title Here', 2023), cand('W202', 'Two Candidates Paper Title Here', 2023)] },
    'Information Poor Paper Title': { kind: 'ok', candidates: [cand('W301', 'Information Poor Paper Title', 2020)] },
    'Search Failure Paper Title': { kind: 'error', message: 'OpenAlex 검색 오류 (500)' },
  };
  const plan1 = planAcquire([...store.values()], { driveOn: true });
  eq(plan1.titleTodo.map((t) => t.id), ['A', 'A2', 'B', 'C', 'D'], '제목 검색 대상: DOI 없는 자료 (기존 원문 보유 자료 제외)');
  ok(acquireState(titleOnly) === '자동 탐색 가능', 'DOI 없는 자료도 자동 탐색 가능으로 표시');
  const r1 = await runAcquire(plan1, deps());
  const S = (id: string) => store.get(id)!;
  ok(r1.completed && searches.filter((s) => s.startsWith(T)).length === 1 && r1.searched === 4, '같은 제목·연도는 한 번만 검색 (5건 중 4번)');
  ok(S('A').fulltext?.hash === 'h-A' && S('A').pdfSource!.status === 'saved' && S('A').pdfSource!.lookup === 'title' && S('A').pdfSource!.doi === '10.5555/found' && S('A').pdfSource!.openalexId === 'W100' && S('A').pdfSource!.match === 'doi', '명확한 1건: 받아서 검증·등록, 찾은 DOI·ID 별도 기록');
  ok(S('A').bib?.doi === undefined && S('A').bib?.year === '2024', '서지정보는 바꾸지 않음 (DOI 덮어쓰기 없음)');
  ok(S('A2').fulltext?.hash === 'h-A2' && S('A2').pdfSource!.searchResult === 'clear', '같은 제목 자료도 검색 결과 재사용으로 등록');
  ok(S('B').pdfSource!.status === 'mismatch' && S('B').pdfSource!.match === 'review' && S('B').pdfSource!.searchResult === 'multiple' && S('B').pdfSource!.candidates!.length === 2 && !S('B').fulltext, '복수 후보 → 연구자 확인 (후보 보관)');
  ok(S('C').pdfSource!.searchResult === 'insufficient' && /연구자 확인/.test(S('C').pdfSource!.message!), '정보 부족 → 연구자 확인');
  ok(S('D').pdfSource!.status === 'error' && /검색 실패/.test(S('D').pdfSource!.message!), '검색 실패는 오류 (다시 시도 가능)');
  ok(S('E').fulltext?.hash === 'mine' && !S('E').pdfSource, '기존 원문 보유 자료는 검색·변경 안 함');
  const n0 = searches.length;
  const plan2 = planAcquire([...store.values()], { driveOn: true });
  eq(plan2.titleTodo.map((t) => t.id), ['D'], '다시 실행: 검색 실패만 다시 (확인 대상·완료는 제외)');
  results['Search Failure Paper Title'] = { kind: 'ok', candidates: [] };
  await runAcquire(plan2, deps());
  ok(searches.length === n0 + 1 && S('D').pdfSource!.status === 'not_found' && S('D').pdfSource!.searchResult === 'none', '후보 없음 → OpenAlex에서 원문 미확인');
  ok(planAcquire([...store.values()], { driveOn: true, retryChecked: true }).titleTodo.some((t) => t.id === 'B'), '연구자가 고르면 확인 대상도 다시 검색');
  // 이전 검색 결과 재사용 (명확히 찾았지만 받기 전 중단 등)
  const reuseM = mk('R', 'Reuse Search Paper Title', { year: '2024' }, { pdfSource: { status: 'error', lookup: 'title', searchResult: 'clear', openalexId: 'W900', checkedAt: '2026-11-20T00:00:00Z' } });
  reset([reuseM]);
  const n1 = searches.length;
  const pr = planAcquire([reuseM], { driveOn: true });
  ok(pr.titleTodo[0].reuse?.openalexId === 'W900', '명확히 찾은 결과가 있으면 다시 검색하지 않음');
  await runAcquire(pr, deps());
  ok(searches.length === n1 && S('R').fulltext?.hash === 'h-R' && S('R').pdfSource!.openalexId === 'W900', '저장된 검색 결과로 받기 (검색 호출 없음)');
  // 무료 한도 초과
  reset([mk('Q1', 'Budget One Paper Title', { year: '2024' }), mk('Q2', 'Budget Two Paper Title', { year: '2024' })]);
  results = { 'Budget One Paper Title': { kind: 'budget', message: 'OpenAlex 오늘 무료 검색 한도를 넘었습니다.' } };
  const rb = await runAcquire(planAcquire([...store.values()], { driveOn: true }), deps());
  ok(!rb.completed && rb.reason === 'budget' && /무료/.test(rb.message!) && !S('Q1').pdfSource && !S('Q2').pdfSource && !searches.includes('Budget Two Paper Title|2024'), '무료 한도 초과 → 바로 멈춤, 기록 없이 다음 실행 때 재개');
  // 다른 기기에서 Drive 업로드 재개
  const pdfBody = '%PDF-1.4 W100';
  const savedElsewhere = (id: string) => mk(id, `Saved Elsewhere ${id}`, { year: '2024' }, { fulltext: ft, pdfSource: { status: 'saved', lookup: 'title', openalexId: 'W100', sha256: hex(pdfBody), checkedAt: '2026-11-20T00:00:00Z' } });
  reset([savedElsewhere('X1')]);
  await runAcquire(planAcquire([...store.values()], { driveOn: true }), deps({ refetchBody: pdfBody }));
  ok(S('X1').pdfSource!.driveFileId === 'drive-file-for-X1-000' && uploaded.includes('X1') && S('X1').fulltext?.hash === 'mine', '다른 기기: 같은 원문을 다시 받아 해시가 같으면 업로드 (원문은 그대로)');
  reset([savedElsewhere('X2')]);
  await runAcquire(planAcquire([...store.values()], { driveOn: true }), deps({ refetchBody: '%PDF-1.4 changed' }));
  ok(!S('X2').pdfSource!.driveFileId && !uploaded.includes('X2') && /달라 올리지 않았습니다/.test(S('X2').pdfSource!.driveMessage!), '다시 받은 파일 해시가 다르면 올리지 않고 안내');
  reset([savedElsewhere('X3')]);
  await runAcquire(planAcquire([...store.values()], { driveOn: true }), deps({ refetchBody: null }));
  ok(!S('X3').pdfSource!.driveFileId && /직접 올려/.test(S('X3').pdfSource!.driveMessage!), '다시 받지 못하면 수동 업로드 안내');
  }
  {
  const assertRejects = async (p: Promise<unknown>, E: new (...a: never[]) => Error, label: string) => { let thrown: unknown; try { await p; } catch (e) { thrown = e; } ok(thrown instanceof E, label); };
  section('17-21. 종합 분석 저장 구조: 정리 함수 · 기준 지문 · 수정본 · 저장소(가짜) · 휴지통 · 백업');
  const P = normalizeProject({ id: 'PS', name: '종합 프로젝트', topic: 't', keywords: ['k'], defaultView: '가'.repeat(4100), triageTopics: ['이미지', '영상'], createdAt: '2026-01-01T00:00:00.000Z' })!;
  const sm = (id: string, extra: Record<string, unknown> = {}) => normalizeMaterial({ id, title: `자료 ${id}`, sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', projectId: 'PS', abstract: '초록 '.repeat(30), ...extra })!;
  const ms = [sm('m1'), sm('m2'), sm('m3')];
  // 비교 카드
  const card = normCompare({ fields: { method: { text: '설문', from: 'analysis', evidence: [{ materialId: 'm1', quote: '설문을 실시', match: 'exact', support: 'supports' }] }, bogus: { text: 'x' } }, key: 'k', viewHash: 'v', at: '2026-11-20T00:00:00Z' })!;
  ok(card.fields.method!.text === '설문' && !('bogus' in card.fields) && card.fields.method!.evidence[0].match === 'exact', '비교 카드 정리 (알 수 없는 항목 버림)');
  ok(normalizeMaterial({ ...ms[0], compare: card })!.compare?.fields.method?.from === 'analysis' && ms[0].compare === undefined, '비교 카드 저장·복원, 기존 자료는 없음 그대로');
  // 주장·근거: 문구 일치와 주장 뒷받침을 따로
  const allowed = new Set(['m1', 'm2']);
  const cl = normClaim({ id: 'c1', text: '공통적으로 설문을 썼다', kind: 'supported', evidence: [{ materialId: 'm1', quote: 'q', match: 'exact', support: 'unrelated' }, { materialId: 'fake', match: 'exact', support: 'supports' }] }, allowed)!;
  ok(cl.evidence.length === 1 && cl.evidence[0].match === 'exact' && cl.evidence[0].support === 'unrelated', '대상 밖 자료 id는 버림 · 문구 일치(exact)와 뒷받침(무관)을 따로 기록');
  const s1 = claimSupport(cl);
  ok(s1.quoteVerified === 1 && s1.supported === 0, '문구는 원문과 맞지만 주장을 뒷받침하지는 않음을 구분');
  eq(normClaim({ id: 'c2', text: 'x', kind: 'supported', evidence: [] }, allowed)!.kind, 'insufficient', '근거 없는 "근거 있음" 주장은 근거 부족으로');
  eq(normClaim({ id: 'c3', text: 'x', kind: '???', evidence: [] })!.kind, 'inference', '알 수 없는 성격은 추론');
  // 기준 지문
  const c0 = synthesisCriteria(P, ms, 'claude-sonnet-5-5');
  const meta0 = { criteriaKey: c0.key, criteriaParts: c0.parts };
  eq(synthesisState(meta0, synthesisCriteria(P, [...ms].reverse(), 'claude-sonnet-5-5')), { state: 'current', changed: [] }, '자료 순서만 바뀌면 같은 기준');
  eq(synthesisState(meta0, synthesisCriteria({ ...P, defaultView: '나'.repeat(4100) }, ms, 'claude-sonnet-5-5')).changed, ['기본 관점'], '관점 변경 감지');
  eq(synthesisState(meta0, synthesisCriteria(P, ms.slice(0, 2), 'claude-sonnet-5-5')).changed, ['대상 자료', '분류·주제', '원문·개별 분석'], '대상 자료 변경 감지');
  const fin = normalizeMaterial({ ...ms[0], triage: { final: { tier: '핵심', topics: ['영상'], selected: true, at: '2026-11-20T00:00:00Z' } } })!;
  eq(synthesisState(meta0, synthesisCriteria(P, [fin, ms[1], ms[2]], 'claude-sonnet-5-5')).changed, ['분류·주제'], '연구자 분류 변경 감지');
  const withAna = (m: Material, summary: string) => normalizeMaterial({ ...m, analysis: { ...aiA, summary } })!;
  const cA = synthesisCriteria(P, [withAna(ms[0], '원래 요약'), ms[1], ms[2]], 'claude-sonnet-5-5');
  const edited = withAna(ms[0], '원래 요약');
  const cB = synthesisCriteria(P, [normalizeMaterial({ ...edited, analysis: setEdit(edited.analysis!, 'summary', '연구자가 고친 요약') })!, ms[1], ms[2]], 'claude-sonnet-5-5');
  eq(synthesisState({ criteriaKey: cA.key, criteriaParts: cA.parts }, cB).changed, ['원문·개별 분석'], '개별 분석 수정본 변경 감지');
  const ftM = normalizeMaterial({ ...ms[1], fulltext: { hash: 'new-full', fileName: 'f.pdf', pages: 3, chars: 900, sections: 2, savedAt: '2026-11-20T00:00:00.000Z', cloud: true } })!;
  eq(synthesisState(meta0, synthesisCriteria(P, [ms[0], ftM, ms[2]], 'claude-sonnet-5-5')).changed, ['원문·개별 분석'], '원문 등록 변경 감지');
  eq(synthesisState(meta0, synthesisCriteria(P, ms, 'claude-haiku-5-5')).changed, ['모델·프롬프트'], '모델 변경 감지');
  eq(synthesisState(meta0, synthesisCriteria(P, ms, 'claude-sonnet-5-5', 2)).changed, ['모델·프롬프트'], '프롬프트 버전 변경 감지');
  // 문서 · 수정본
  const doc0 = newSynthesisDoc(P, ms, 'claude-sonnet-5-5', 'syn1', new Date('2026-11-29T00:00:00Z'));
  const docAi: SynthesisDoc = { ...doc0, status: 'done', result: { ...doc0.result, commonalities: [{ id: 'c1', text: 'AI 원문 주장', kind: 'supported', evidence: [{ materialId: 'm1', match: 'exact', support: 'supports' }] }, { id: 'c2', text: '숨길 주장', kind: 'inference', evidence: [] }] } };
  const docEd = setClaimEdit(setClaimEdit(docAi, 'c1', { text: '연구자 수정 주장', evidence: [] }), 'c2', { hidden: true });
  ok(docEd.result.commonalities[0].text === 'AI 원문 주장' && effectiveResult(docEd).commonalities[0].text === '연구자 수정 주장', 'AI 원본 보존 · 화면은 수정본');
  ok(effectiveResult(docEd).commonalities.length === 1 && effectiveResult(docEd).commonalities[0].kind === 'insufficient', '숨긴 주장 제외 · 근거를 지우면 근거 부족으로 표시');
  ok(revertClaimEdit(docEd, 'c1').edits.c1 === undefined && revertClaimEdit(docEd, 'c1').edits.c2?.hidden === true, '수정본 하나만 되돌리기');
  ok(setClaimEdit(docAi, 'c1', { evidence: [{ materialId: 'outsider', match: 'exact', support: 'supports' }] }).edits.c1.evidence!.length === 0, '연구자 수정에서도 대상 밖 자료 id는 거부');
  ok(normSynthesisDoc(JSON.parse(JSON.stringify(docEd)))!.edits.c1.text === '연구자 수정 주장' && normSynthesisDoc({ ...docEd, version: 2 }) === undefined, '본문 저장·복원 · 다른 형식 판은 거부');
  // 가짜 저장소
  const mkLocal = () => { const m = new Map<string, unknown>(); return { map: m, api: { get: async (k: string) => m.get(k), put: async (k: string, v: unknown) => { m.set(k, JSON.parse(JSON.stringify(v))); }, del: async (k: string) => { m.delete(k); } } }; };
  const mkCloud = () => {
    const files = new Map<string, string>();
    let failUpload = 0, failRemove = 0;
    return {
      files, failNextUpload: () => (failUpload = 1), failNextRemove: () => (failRemove = 1),
      api: {
        upload: async (p: string, body: string, upsert: boolean) => { if (failUpload) { failUpload = 0; return { error: 'network' }; } if (!upsert && files.has(p)) return { error: 'The resource already exists' }; files.set(p, body); return {}; },
        download: async (p: string) => files.get(p) ?? null,
        remove: async (ps: string[]) => { if (failRemove) { failRemove = 0; return { error: 'network' }; } ps.forEach((p) => files.delete(p)); return {}; },
        list: async (prefix: string) => [...files.keys()].filter((k) => k.startsWith(prefix)),
      },
    };
  };
  const L = mkLocal(), C = mkCloud();
  const store = createSynthesisStore({ local: L.api, cloud: C.api });
  const r1 = await store.save('userA', docAi, 0, { now: new Date('2026-11-29T01:00:00Z') });
  ok(r1.doc.revision === 1 && r1.meta.cloud && r1.meta.storagePath === 'userA/synthesis/PS/syn1.json' && C.files.has('userA/synthesis/PS/syn1.json'), '저장: 이 기기 + 클라우드 (사용자·프로젝트 경로)');
  ok(JSON.stringify(r1.meta).length < 1200 && !('result' in r1.meta), '프로젝트 상태에는 목록용 요약만');
  ok((await store.load('userA', r1.meta))?.result.commonalities[0].text === 'AI 원문 주장', '불러오기 (이 기기)');
  await assertRejects(store.save('userA', r1.doc, 0), SynthesisConflictError, '기대 판이 다르면 거부 (덮어쓰기 방지)');
  const r2 = await store.save('userA', setClaimEdit(r1.doc, 'c1', { text: '수정' }), 1);
  ok(r2.doc.revision === 2 && r2.meta.hash !== r1.meta.hash, '수정 저장 시 판·지문 갱신');
  ok((await store.load('userA', r1.meta)) === undefined, '옛 목록 지문으로는 새 판을 쓰지 않음 (다른 판 감지)');
  const L2 = mkLocal();
  const otherDevice = createSynthesisStore({ local: L2.api, cloud: C.api });
  ok((await otherDevice.load('userA', r2.meta))?.edits.c1.text === '수정' && L2.map.size === 1, '다른 기기: 클라우드에서 불러와 이 기기에 보관');
  await assertRejects(otherDevice.save('userA', { ...docAi, id: 'syn1' }, 0), SynthesisConflictError, '다른 기기에서 같은 id 새 결과는 클라우드 기존 파일을 덮어쓰지 않음');
  ok((await store.load('userB', r2.meta)) === undefined, '다른 사용자 키로는 이 기기 본문을 읽지 못함');
  ok((await store.load('userA', { ...r2.meta, projectId: 'OTHER' })) === undefined, '다른 프로젝트 목록으로는 읽지 않음');
  L.map.set('userA:syn1', { ...(L.map.get('userA:syn1') as object), result: emptyResult() });
  ok((await store.load('userA', r2.meta))?.edits.c1.text === '수정', '이 기기 본문이 손상되면 클라우드 본문으로 복구');
  {
    // 백업: 이 기기에 없는 본문은 클라우드에서 받아 담고, 어디에도 없으면 missing으로 알림
    const Lb = mkLocal();
    const fresh = createSynthesisStore({ local: Lb.api, cloud: C.api });
    const got = await fresh.collect('userA', [r2.meta, { ...r2.meta, id: 'ghost', storagePath: 'userA/synthesis/PS/ghost.json' }]);
    ok(got.length === 1 && got[0].edits.c1.text === '수정' && got.missing?.[0] === 'ghost', '백업 모으기: 클라우드에만 있는 본문 포함 · 없는 본문은 누락으로 보고');
  }
  // 클라우드 실패 → 재시도
  C.failNextUpload();
  const r3 = await store.save('userA', { ...docAi, id: 'syn2' }, 0);
  ok(!r3.meta.cloud && r3.cloudError === 'network' && L.map.has('userA:syn2') && !C.files.has('userA/synthesis/PS/syn2.json'), '클라우드 실패: 이 기기에는 저장, 목록에 cloud:false');
  const r3b = await store.retryCloud('userA', r3.meta);
  ok(r3b.cloud && C.files.has('userA/synthesis/PS/syn2.json'), '나중에 다시 올리기');
  ok((await store.retryCloud('userA', { ...r3.meta, cloud: false })).cloud, '이미 같은 본문이 클라우드에 있으면 올린 것으로 처리');
  // 프로젝트 삭제 → 휴지통 → 정리
  const metas = [r2.meta, r3b, { ...r2.meta, id: 'syn9', projectId: 'PX', storagePath: 'userA/synthesis/PX/syn9.json' }];
  const t = trashProjectSyntheses({ syntheses: metas, synthesisTrash: [] }, 'PS', new Date('2026-11-29T02:00:00Z'));
  ok(t.syntheses!.map((m) => m.id).join() === 'syn9' && t.synthesisTrash!.map((x) => x.id).join() === 'syn1,syn2', '프로젝트 삭제: 목록에서 빼고 파일 정리 대상으로 (다른 프로젝트 보존)');
  C.failNextRemove();
  const left = await store.purgeTrash('userA', [...t.synthesisTrash!, { id: 'z', projectId: 'P', storagePath: 'userB/synthesis/P/z.json', at: '2026-11-29T00:00:00.000Z' }]);
  ok(left.map((x) => x.id).join() === 'syn1,z' && !C.files.has('userA/synthesis/PS/syn2.json') && C.files.has('userA/synthesis/PS/syn1.json'), '정리 실패분은 남겨 재시도 · 다른 사용자 경로는 건드리지 않음');
  ok((await store.purgeTrash('userA', left.filter((x) => x.id === 'syn1'))).length === 0 && !L.map.has('userA:syn1'), '재시도로 정리 완료 (이 기기 본문도 삭제)');
  C.files.set('userA/synthesis/PS/orphan.json', '{}');
  const orph = await store.sweepOrphans('userA', [metas[2]], [], { dryRun: true });
  ok(orph.join() === 'userA/synthesis/PS/orphan.json' && C.files.has('userA/synthesis/PS/orphan.json'), '고아 파일 찾기 (먼저 목록만 — 지우지 않음)');
  await store.sweepOrphans('userA', [metas[2]], []);
  ok(!C.files.has('userA/synthesis/PS/orphan.json'), '확인 후 고아 파일 정리');
  // 백업 · 복원
  const state0 = { materials: ms, settings: normalizeSettings({}), writing: DEFAULT_WRITING, selectedId: null, projects: [P], currentProjectId: 'PS', events: [], aiOutputs: [], theses: [], syntheses: [r2.meta, metas[2]], synthesisTrash: [] } as AppState;
  const bk = buildBackup(state0, { synthesisDocs: [r2.doc] });
  ok(Array.isArray((bk as { synthesisDocs?: unknown[] }).synthesisDocs) && (bk as { synthesisDocs: unknown[] }).synthesisDocs.length === 1, '백업에 목록 + 이 기기 본문 포함');
  const back = parseFullState(JSON.parse(JSON.stringify(bk)));
  ok(back.state.syntheses?.map((m) => m.id).join() === 'syn1' && back.synthesisDocs?.[0].id === 'syn1', '복원: 프로젝트가 있는 결과만 (삭제된 프로젝트 PX 제외), 본문 함께');
  const tampered = JSON.parse(JSON.stringify(bk));
  tampered.synthesisDocs[0].result.overview = [{ id: 'evil', text: '바뀐 내용', kind: 'inference', evidence: [] }];
  ok(parseFullState(tampered).synthesisDocs === undefined, '목록 지문과 다른 본문은 복원하지 않음');
  const re = rehomeSyntheses(back.state.syntheses!, 'userC');
  ok(re[0].storagePath === 'userC/synthesis/PS/syn1.json' && !re[0].cloud, '다른 계정에 복원: 현재 사용자 경로로, 다시 올릴 대상');
  const L3 = mkLocal();
  const s3 = createSynthesisStore({ local: L3.api });
  await s3.restoreLocal('userC', back.synthesisDocs!);
  ok((await s3.load('userC', re[0]))?.edits.c1.text === '수정', '복원 본문을 이 기기에 넣고 불러오기');
  L3.map.set('userC:syn1', { ...r2.doc, revision: 5 });
  ok((await s3.restoreLocal('userC', back.synthesisDocs!)) === 0, '이 기기에 더 새로운 판이 있으면 백업으로 덮어쓰지 않음');
  const plain = parseFullState(JSON.parse(JSON.stringify({ ...state0, syntheses: undefined, synthesisTrash: undefined })));
  ok(plain.state.syntheses === undefined && plain.synthesisDocs === undefined && plain.state.aiOutputs.length === 0, '기존 데이터(종합 분석 없음)는 그대로 읽힘');
  ok(orphanPaths(['userA/synthesis/PS/a.json', 'userA/other.json'], [], []).join() === 'userA/synthesis/PS/a.json', '종합 분석 경로만 고아 판정 (원문 파일 제외)');
  ok((() => { try { synthesisPath('user/A', 'PS', 'x'); return false; } catch { return true; } })(), '경로에 쓸 수 없는 id는 거부');
  }
  {
  section('17-22. 비교 카드 엔진: 기존 분석 재사용 · 근거 검증 · 정보 부족 · 수정본 보존 · 중단·재개 · 저장 실패');
  const P = normalizeProject({ id: 'PC', name: '비교 프로젝트', topic: 'AI 미디어 큐레이션', keywords: ['AI'], defaultView: '가'.repeat(4100), createdAt: '2026-01-01T00:00:00.000Z' })!;
  const ABS = '이 연구의 목적은 AI 미디어 큐레이션의 교육 효과를 검증하는 것이다. 대학생 120명을 대상으로 실험을 실시하였다. 그 결과 학습 몰입도가 유의하게 높아졌다.';
  const cm = (id: string, extra: Record<string, unknown> = {}) => normalizeMaterial({ id, title: `비교 자료 ${id}`, sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', projectId: 'PC', ...extra })!;
  const withAnalysis = cm('ana', { abstract: ABS, analysis: { ...aiA, method: '준실험 설계', findings: '몰입도 향상', limitations: '표본이 한 대학에 한정' } });
  const fullAna = cm('full', { analysis: { ...aiA, method: 'M', findings: 'F', limitations: 'L' }, compare: { fields: {}, edits: { purpose: { text: '연구자가 쓴 목적', at: '2026-11-20T00:00:00Z' }, subjects: { text: '연구자가 쓴 대상', at: '2026-11-20T00:00:00Z' } }, key: 'old', viewHash: 'v', at: '2026-11-20T00:00:00Z' } });
  const poor = cm('poor');
  const absOnly = cm('abs', { abstract: ABS });
  const docText = '제1장 서론\n본 연구는 중국어 학습자의 문화 이해를 높이는 데 목적이 있다.\n제3장 연구 방법\n중국어 학습자 40명을 대상으로 사전·사후 검사를 하였다.\n제5장 결론\n분석 결과 문화 이해 점수가 향상되었다. 다만 표본 수가 적다는 한계가 있다.';
  const docM = cm('doc', { fulltext: { hash: 'd1', fileName: 'd.pdf', pages: 30, chars: docText.length, sections: 3, savedAt: '2026-11-20T00:00:00.000Z', cloud: true } });
  const doc: FullTextDoc = { ...buildFullText('doc', 'd.pdf', ['제1장 서론\n본 연구는 중국어 학습자의 문화 이해를 높이는 데 목적이 있다.', '제3장 연구 방법\n중국어 학습자 40명을 대상으로 사전·사후 검사를 하였다.', '제5장 결론\n분석 결과 문화 이해 점수가 향상되었다. 다만 표본 수가 적다는 한계가 있다.'], 3, new Date('2026-11-20T00:00:00Z')) };
  const docs = new Map([['doc', doc]]);
  const ms = [withAnalysis, fullAna, poor, absOnly, docM];
  const plan = planCompare(ms, P, 'claude-haiku-5-5', DEFAULT_COST, docs);
  eq(plan.batches.flat().map((b) => [b.id, b.need, b.sourceKind]), [['ana', ['purpose', 'subjects'], 'abstract'], ['abs', ['purpose', 'method', 'subjects', 'results', 'limitations'], 'abstract'], ['doc', ['purpose', 'method', 'subjects', 'results', 'limitations'], 'fulltext']], '기존 분석 항목은 재사용, 부족한 항목만 AI로 (초록·원문)');
  ok(plan.local.get('full')!.fields.method!.basis === 'summary' && plan.local.get('full')!.edits!.purpose!.text === '연구자가 쓴 목적' && !plan.local.get('full')!.missing, '기존 분석 + 연구자 수정으로 다 채워지면 AI 호출 없음 (수정본 보존)');
  eq(plan.local.get('poor')!.missing, ['purpose', 'method', 'subjects', 'results', 'limitations'], '근거 텍스트가 없으면 AI 없이 정보 부족');
  ok(plan.estimate.calls === 1 && plan.estimate.inputTokens > 0 && plan.blocked === null, '묶음 1회 · 비용 추정');
  // 가짜 응답
  const F = (field: string, text: string, basis: string, quote = '', supports = '') => ({ field, text, basis, quote, section: '', supports });
  const byId = new Map(ms.map((m) => [m.id, m]));
  const parsed = parseCompareBatch({ results: [
    { id: '0', fields: [F('purpose', '교육 효과 검증', 'stated', '이 연구의 목적은 AI 미디어 큐레이션의 교육 효과를 검증하는 것이다.', 'supports'), F('subjects', '대학생', 'stated', '대학생 300명을 대상으로 설문하였다.', 'supports'), F('method', '덮어쓰기 시도', 'stated', ABS.slice(0, 30), 'supports')] },
    { id: '1', fields: [F('results', '몰입도 향상', 'stated', '그 결과 학습 몰입도가 유의하게 높아졌다.', ''), F('limitations', '표본이 작음', 'inferred', '', ''), F('method', '실험', 'inferred', '', ''), F('subjects', '', 'missing')] },
    { id: '2', fields: [F('purpose', '문화 이해 향상', 'stated', '본 연구는 중국어 학습자의 문화 이해를 높이는 데 목적이 있다.', 'supports'), F('limitations', '표본 수 부족', 'stated', '다만 표본 수가 적다는 한계가 있다.', 'partial'), F('results', '점수 향상', 'stated', '지어낸 결과 문장입니다 효과가 매우 컸다.', 'supports')] },
    { id: '9', fields: [] },
  ] }, plan.batches[0], byId, P, 'claude-haiku-5-5', new Date('2026-11-29T00:00:00Z'));
  const ca = parsed.cards.get('ana')!, cb = parsed.cards.get('abs')!, cd = parsed.cards.get('doc')!;
  ok(ca.fields.purpose!.basis === 'stated' && ca.fields.purpose!.evidence[0].match === 'exact' && !ca.fields.purpose!.evidence[0].pages, '명시: 인용이 초록과 일치 (초록은 쪽 번호 없음)');
  ok(ca.fields.subjects!.basis === 'inferred' && ca.fields.subjects!.evidence[0].match !== 'exact', '인용이 원문과 다르면 명시가 아니라 추론으로 낮춤');
  ok(ca.fields.method!.text === '준실험 설계' && ca.fields.method!.from === 'analysis', '기존 분석 항목은 AI 응답으로 덮어쓰지 않음');
  ok(cb.fields.results!.basis === 'stated' && cb.fields.results!.evidence[0].support === 'unchecked' && cb.fields.results!.evidence[0].match === 'exact', '문구 일치(exact)와 주장 뒷받침(미확인)을 따로 기록');
  ok(!cb.fields.limitations && cb.missing!.includes('limitations') && cb.missing!.includes('subjects'), '근거 없는 한계는 만들지 않음 (정보 부족) · missing 응답은 정보 부족');
  ok(cb.fields.method!.basis === 'inferred' && cb.fields.method!.evidence.length === 0, '방법은 추론 허용 (근거 없음으로 표시)');
  ok(cd.fields.purpose!.evidence[0].pages === '1' && cd.fields.limitations!.evidence[0].pages === '3' && cd.fields.limitations!.evidence[0].support === 'partial', '원문 인용: 실제 위치에서 쪽 번호 (AI가 준 쪽 아님)');
  ok(!cd.fields.results && cd.missing!.includes('results'), '원문에 없는 결과 인용은 버리고 정보 부족');
  ok(parsed.failed.length === 0 && parsed.problems.some((x) => /알 수 없거나/.test(x)), '없는 id는 무시');
  ok(parseCompareBatch(null, plan.batches[0], byId, P, 'm').failed.length === 3, '형식 오류 응답은 모두 다시 처리 대상');
  // 저장·재사용·변경 감지
  const store = new Map(ms.map((m) => [m.id, m]));
  const save = (cards: Map<string, CompareCard>) => cards.forEach((c, id) => store.set(id, normalizeMaterial(JSON.parse(JSON.stringify({ ...store.get(id)!, compare: c })))!));
  save(plan.local);
  save(parsed.cards);
  const saved = [...store.values()];
  ok(saved.every((m) => !!m.compare), '카드 저장·복원');
  const plan2 = planCompare(saved, P, 'claude-haiku-5-5', DEFAULT_COST, docs);
  ok(plan2.batches.length === 0 && plan2.reused.length === 5 && plan2.estimate.calls === 0, '지문이 같으면 다시 부르지 않음 (5건 재사용)');
  const changedAbs = normalizeMaterial({ ...store.get('abs')!, abstract: ABS + ' 추가 문장' })!;
  ok(planCompare([changedAbs], P, 'claude-haiku-5-5', DEFAULT_COST, docs).batches.length === 1, '초록이 바뀌면 다시 생성 대상');
  const edited = normalizeMaterial({ ...changedAbs, compare: setCompareEdit(changedAbs.compare!, 'results', '연구자가 고친 결과') })!;
  const regen = parseCompareBatch({ results: [{ id: '0', fields: [F('purpose', '새 목적', 'inferred')] }] }, planCompare([edited], P, 'claude-haiku-5-5', DEFAULT_COST, docs).batches[0], new Map([['abs', edited]]), P, 'claude-haiku-5-5');
  ok(regen.cards.get('abs')!.edits!.results!.text === '연구자가 고친 결과' && effectiveCompare(regen.cards.get('abs')).results.basis === 'researcher', '다시 만들어도 연구자 수정본 보존 · 화면은 수정본 우선');
  eq(effectiveCompare(store.get('poor')!.compare).results, { text: '', basis: 'missing' }, '정보 부족 표시');
  ok(setCompareEdit(edited.compare!, 'results', '').edits === undefined, '수정본 지우기');
  // 종합 기준: 카드 생성은 기준을 바꾸지 않고, 연구자 수정만 반영
  const before = synthesisCriteria(P, ms, 'claude-sonnet-5-5');
  ok(synthesisCriteria(P, saved, 'claude-sonnet-5-5').key === before.key, '카드 생성만으로는 종합 분석 기준이 바뀌지 않음');
  const afterEdit = synthesisCriteria(P, saved.map((m) => (m.id === 'abs' ? normalizeMaterial({ ...m, compare: setCompareEdit(m.compare!, 'purpose', '연구자 수정') })! : m)), 'claude-sonnet-5-5');
  eq(synthesisState({ criteriaKey: before.key, criteriaParts: before.parts }, afterEdit).changed, ['원문·개별 분석'], '연구자의 카드 수정은 기준 변경으로 감지');
  // 실행: 중단·재개·저장 실패·오류·관점 차단
  const many = Array.from({ length: 12 }, (_, i) => cm(`x${i}`, { abstract: ABS + i }));
  const pm = planCompare(many, P, 'claude-haiku-5-5', DEFAULT_COST, new Map());
  ok(pm.batches.length === 2 && pm.batches[0].length === 8, '묶음 8건 제한 (12건 → 8+4)');
  const okGen: TriageGenerate = async (q) => ({ data: { results: Array.from({ length: (q.content.match(/<자료 id="/g) ?? []).length }, (_, i) => ({ id: String(i), fields: [F('purpose', '목적', 'stated', '이 연구의 목적은 AI 미디어 큐레이션의 교육 효과를 검증하는 것이다.', 'supports')] })) }, model: 'claude-haiku-5-5' });
  const st = new Map(many.map((m) => [m.id, m]));
  const ac = new AbortController();
  const r1 = await runCompare(P, pm, many, { model: 'claude-haiku-5-5', generate: okGen, signal: ac.signal, onBatch: (cards) => { cards.forEach((c, id) => st.set(id, { ...st.get(id)!, compare: c })); ac.abort(); } });
  ok(!r1.completed && r1.reason === 'stopped' && r1.doneBatches === 1 && [...st.values()].filter((m) => m.compare).length === 8, '중단: 끝난 묶음(8건)은 저장, 나머지는 멈춤');
  const pr = planCompare([...st.values()], P, 'claude-haiku-5-5', DEFAULT_COST, new Map());
  ok(pr.reused.length === 8 && pr.batches.flat().length === 4, '재개: 남은 4건만');
  let blocked = false;
  const r2 = await runCompare(P, pm, many, { model: 'claude-haiku-5-5', generate: okGen, blocked: () => blocked, onBatch: () => { blocked = true; } });
  ok(!r2.completed && r2.reason === 'save_failed' && r2.doneBatches === 1, '서버 저장 실패: 다음 묶음으로 넘어가지 않음');
  const r3 = await runCompare(P, pm, many, { model: 'claude-haiku-5-5', generate: async () => { throw new Error('API 오류'); }, onBatch: () => undefined });
  ok(!r3.completed && r3.reason === 'error' && r3.message === 'API 오류', 'AI 오류는 멈추고 이유 전달');
  let called = 0;
  const r4 = await runCompare({ ...P, defaultView: '짧음' }, pm, many, { model: 'claude-haiku-5-5', generate: async (q) => { called++; return okGen(q); }, onBatch: () => undefined });
  ok(!r4.completed && r4.reason === 'blocked' && called === 0 && planCompare(many, { ...P, defaultView: '' }, 'claude-haiku-5-5', DEFAULT_COST, new Map()).blocked !== null, '저장된 기본 관점 4,000자 미달이면 호출 없이 차단');
  ok(normalizeMaterial({ ...cm('bad'), compare: { fields: { results: { text: '근거 없는 명시', from: 'ai', basis: 'stated', evidence: [] } }, key: 'k', viewHash: 'v', at: '2026-11-20T00:00:00Z' } })!.compare!.fields.results!.basis === 'inferred', '저장 데이터에서도 인용 확인 없는 "명시"는 추론으로');
  }
  {
  section('17-23. 주제별·최종 종합 엔진: 분할 · 근거 검증 · 누락·중복 방지 · 중단·재개 · 저장 실패 · 기준 변경');
  const P = normalizeProject({ id: 'PY', name: '종합 엔진', topic: 'AI 미디어 큐레이션', keywords: ['AI'], defaultView: '가'.repeat(4100), triageTopics: ['이미지', '영상'], createdAt: '2026-01-01T00:00:00.000Z' })!;
  const ABS = (i: string) => `본 연구는 이미지 큐레이션 수업 ${i}의 효과를 분석하였다. 학습자 몰입이 높아졌다.`;
  const tri = (topics: string[], fin?: string[]) => ({ ai: { tier: '핵심', score: 80, topics, reason: 'r', basis: 'abstract', key: 'k', viewHash: 'v', at: '2026-11-20T00:00:00Z' }, ...(fin ? { final: { tier: '핵심', topics: fin, selected: true, at: '2026-11-21T00:00:00Z' } } : {}) });
  const ym = (id: string, extra: Record<string, unknown> = {}) => normalizeMaterial({ id, title: `종합 자료 ${id}`, sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', projectId: 'PY', abstract: ABS(id), ...extra })!;
  const A = ym('a1', { triage: tri(['이미지', '영상']) });
  const B = ym('a2', { triage: tri(['영상'], ['이미지']), myView: '이 논문은 내 연구와 방법이 비슷하다고 생각한다.' });
  const C = ym('a3', { triage: tri(['영상']) });
  const D = ym('a4');
  const targets = [A, B, C, D];
  const groups = groupByTopic(targets);
  eq(groups.map((g) => [g.topic, g.materialIds]), [['영상', ['a3']], ['이미지', ['a1', 'a2']], ['미분류', ['a4']]], '연구자 판단 우선 첫 주제로 한 번씩만 배정 · 미분류 묶음');
  eq(coverageOf(groups, targets), { missing: [], duplicated: [] }, '누락·중복 없음');
  const big = Array.from({ length: 40 }, (_, i) => ym(`b${i}`, { triage: tri(i % 3 ? ['이미지', '영상'] : ['영상']) }));
  const bg = groupByTopic(big);
  ok(bg.every((g) => g.materialIds.length <= GROUP_MAX) && coverageOf(bg, big).missing.length === 0 && coverageOf(bg, big).duplicated.length === 0 && bg.some((g) => /\(1\/2\)/.test(g.topic)), `큰 주제는 나누되 누락·중복 없음 (40건 → ${bg.map((g) => g.materialIds.length).join('+')})`);
  const blk = materialBlock(B);
  ok(blk.indexOf('[논문 내용]') < blk.indexOf('[연구자 해석 — 논문 내용이 아님]') && blk.includes('나의 관점: 이 논문은') && blk.includes('(정보 부족)'), '자료 블록: 논문 내용과 연구자 해석 구분, 근거 성격 표시');
  // 근거 검증
  const fullDoc: FullTextDoc = buildFullText('a3', 'a3.pdf', ['제1장 서론\n영상 큐레이션은 학습 동기를 높인다고 보고되었다.', '제4장 결과\n실험 집단의 성취도가 통제 집단보다 높았다.'], 2, new Date('2026-11-20T00:00:00Z'));
  const docs = new Map([['a3', fullDoc]]);
  const msMap = new Map(targets.map((m) => [m.id, m]));
  const allowed = new Set(['a1', 'a2', 'a3']);
  const vc = verifyClaims([
    { text: '이미지 큐레이션은 몰입을 높였다', kind: 'supported', basis: 'papers', evidence: [{ materialId: 'a1', quote: '학습자 몰입이 높아졌다.', supports: 'supports' }, { materialId: 'zzz', quote: 'x', supports: 'supports' }] },
    { text: '영상 수업 성취도 향상', kind: 'supported', basis: 'papers', evidence: [{ materialId: 'a3', quote: '실험 집단의 성취도가 통제 집단보다 높았다.', supports: 'partial' }] },
    { text: '지어낸 인용', kind: 'supported', basis: 'papers', evidence: [{ materialId: 'a2', quote: '이 문장은 어디에도 없는 가짜 인용 문장입니다.', supports: 'supports' }] },
    { text: '근거 없음', kind: 'supported', basis: 'papers', evidence: [] },
    { text: '연구자 관점과 같은 방향', kind: 'inference', basis: 'researcher', evidence: [{ materialId: 'a2', quote: '', supports: '' }] },
  ], 't1-commonalities', allowed, msMap, docs);
  ok(vc[0].evidence.length === 1 && vc[0].evidence[0].match === 'exact' && vc[0].evidence[0].source === 'abstract' && !vc[0].evidence[0].pages && vc[0].kind === 'supported', '초록 인용 일치 (쪽 없음) · 대상 밖 id 제거');
  ok(vc[1].evidence[0].source === 'fulltext' && vc[1].evidence[0].pages === '2' && vc[1].evidence[0].support === 'partial', '원문 인용: 실제 쪽 번호 · 뒷받침은 따로');
  ok(vc[2].evidence[0].match === 'none' && !vc[2].evidence[0].quote && vc[2].kind === 'inference', '확인되지 않는 인용 문구는 버리고 추론으로');
  ok(vc[3].kind === 'insufficient', '근거 없는 "뒷받침" 주장은 근거 부족');
  ok(vc[4].basis === 'researcher' && vc[4].evidence[0].match === 'unchecked', '연구자 해석 주장 구분 (인용 없으면 확인 전)');
  ok(vc.map((c) => c.id).join() === 't1-commonalities-1,t1-commonalities-2,t1-commonalities-3,t1-commonalities-4,t1-commonalities-5', '주장 id 부여');
  // 실행
  let doc0 = newSynthesisDoc(P, targets, 'claude-sonnet-5-5', 'synA', new Date('2026-11-29T00:00:00Z'));
  doc0 = setClaimEdit(doc0, 'f-overview-1', { note: '미리 남긴 연구자 메모' });
  const plan = planSynthesis(P, targets, doc0, DEFAULT_COST);
  ok(plan.pendingGroups.length === 3 && plan.final && plan.estimate.calls === 4 && plan.blocked === null, '계획: 주제 3묶음 + 최종 1회 · 비용 추정');
  const calls: string[] = [];
  const gen = (o: { fail?: number; abortAfter?: number; ac?: AbortController } = {}): TriageGenerate => async (q) => {
    calls.push(q.content.includes('주제별 분석 결과') ? 'final' : (q.content.match(/주제 묶음 '([^']+)'/) ?? [])[1]);
    if (o.fail && calls.length === o.fail) throw new Error('API 오류');
    if (o.ac && o.abortAfter && calls.length === o.abortAfter) o.ac.abort();
    if (q.content.includes('주제별 분석 결과')) {
      const ids = [...q.content.matchAll(/\[(t\d+-[a-z]+-\d+)\]/g)].map((m) => m[1]);
      return { data: { overview: [{ text: '종합 개요', kind: 'supported', basis: 'papers', evidence: [], from: ids.slice(0, 2) }], commonalities: [{ text: '공통', kind: 'inference', basis: 'papers', evidence: [{ materialId: 'a4', quote: ABS('a4'), supports: 'supports' }, { materialId: 'ghost', quote: 'x', supports: 'supports' }], from: ['t9-fake-1'] }], differences: [], trends: [], gaps: [{ text: '분석 문헌에서 장기 효과 연구 없음', kind: 'supported', basis: 'papers', evidence: [], from: [] }], differentiation: [{ text: '내 연구는 영상 큐레이션을 다룬다', kind: 'inference', basis: 'researcher', evidence: [], from: [] }], questions: [] }, model: 'claude-sonnet-5-5', usage: { inputTokens: 100, outputTokens: 50 } };
    }
    const id = (q.content.match(/<자료 id="([^"]+)">/) ?? [])[1];
    return { data: { commonalities: [{ text: `묶음 공통 ${id}`, kind: 'supported', basis: 'papers', evidence: [{ materialId: id, quote: ABS(id).split('. ')[1], supports: 'supports' }] }], differences: [], trends: [], gaps: [] }, model: 'claude-sonnet-5-5', usage: { inputTokens: 100, outputTokens: 50 } };
  };
  const saves: SynthesisDoc[] = [];
  let rev = 0;
  const save = async (d: SynthesisDoc) => { rev++; const s = { ...d, revision: rev }; saves.push(s); return s; };
  const r = await runSynthesis(P, targets, doc0, { generate: gen(), save, docs, cost: DEFAULT_COST, costOf: () => 0.01 });
  ok(r.completed && saves.length === 4 && calls.join() === '영상,이미지,미분류,final', '주제 3묶음 → 최종, 단계마다 저장');
  const fin = r.doc;
  const ov = fin.result.overview[0];
  ok(ov.from!.length === 2 && ov.evidence.length >= 1 && ov.kind === 'supported', '최종 주장이 이어받은 주제별 주장의 근거를 유지');
  ok(fin.result.commonalities[0].evidence.every((e) => e.materialId !== 'ghost') && !fin.result.commonalities[0].from, '최종에서도 대상 밖 id·없는 주제 주장 id 제거');
  ok(fin.result.gaps[0].kind === 'insufficient', '근거 없는 연구 공백은 근거 부족으로 (일반화 방지)');
  ok(fin.result.differentiation[0].basis === 'researcher', '차별성은 연구자 해석으로 구분');
  ok(fin.edits['f-overview-1']?.note === '미리 남긴 연구자 메모' && fin.status === 'done' && fin.progress.final && fin.usage!.costUsd > 0.039, '연구자 수정본 보존 · 상태·사용량 기록');
  const allIds = fin.topicResults.flatMap((t) => t.materialIds);
  ok(allIds.length === 4 && new Set(allIds).size === 4, '중간 결과에도 누락·중복 없음');
  // 중단 → 재개
  calls.length = 0; saves.length = 0; rev = 0;
  const ac = new AbortController();
  const r1 = await runSynthesis(P, targets, doc0, { generate: gen({ ac, abortAfter: 1 }), save, docs, signal: ac.signal, cost: DEFAULT_COST });
  ok(!r1.completed && r1.reason === 'stopped' && r1.doc.progress.topics.done.length === 1 && saves.length === 1, '중단: 끝난 묶음 1개만 저장하고 멈춤');
  calls.length = 0;
  const r2 = await runSynthesis(P, targets, r1.doc, { generate: gen(), save, docs, cost: DEFAULT_COST });
  ok(r2.completed && calls.join() === '이미지,미분류,final' && r2.doc.topicResults.length === 3, '재개: 남은 묶음과 최종만');
  ok(planSynthesis(P, targets, r2.doc, DEFAULT_COST).estimate.calls === 0, '완료 후 다시 할 호출 없음');
  // 저장 실패
  calls.length = 0;
  let n = 0;
  const r3 = await runSynthesis(P, targets, doc0, { generate: gen(), save: async (d) => { if (++n === 2) throw new Error('Storage 오류'); return { ...d, revision: n }; }, docs, cost: DEFAULT_COST });
  ok(!r3.completed && r3.reason === 'save_failed' && /Storage 오류/.test(r3.message!) && calls.length === 2 && r3.doc.progress.topics.done.length === 1, '저장 실패: 다음 단계로 넘어가지 않고 마지막 저장분 유지');
  // AI 오류
  calls.length = 0;
  const r4 = await runSynthesis(P, targets, doc0, { generate: gen({ fail: 2 }), save, docs, cost: DEFAULT_COST });
  ok(!r4.completed && r4.reason === 'error' && r4.doc.progress.topics.done.length === 1, 'AI 오류: 멈추고 끝난 단계 유지');
  // 기준 변경 · 관점 차단
  calls.length = 0;
  const r5 = await runSynthesis({ ...P, defaultView: '나'.repeat(4100) }, targets, r1.doc, { generate: gen(), save, docs, cost: DEFAULT_COST });
  ok(!r5.completed && r5.reason === 'stale' && /기본 관점/.test(r5.message!) && calls.length === 0 && r5.doc === r1.doc, '기준이 바뀌면 이어서 실행하지 않음 (기존 결과 그대로)');
  const r6 = await runSynthesis({ ...P, defaultView: '짧음' }, targets, doc0, { generate: gen(), save, docs, cost: DEFAULT_COST });
  ok(!r6.completed && r6.reason === 'blocked' && calls.length === 0, '기본 관점 4,000자 미달이면 호출 없이 차단');
  {
    // 최종 종합 400(스키마가 너무 복잡함) 회귀: 최종 스키마는 주제별 스키마보다 단순해야 하고 선택 항목·union이 없어야 함
    const objects = (x: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] => {
      if (x && typeof x === 'object') {
        const o = x as Record<string, unknown>;
        if (o.type === 'object') out.push(o);
        Object.values(o).forEach((v) => objects(v, out));
      }
      return out;
    };
    const finalObjs = objects(FINAL_SCHEMA);
    const topicObjs = objects(TOPIC_SCHEMA);
    ok(finalObjs.length < topicObjs.length && JSON.stringify(FINAL_SCHEMA).length < JSON.stringify(TOPIC_SCHEMA).length, `최종 스키마가 이미 성공한 주제별 스키마보다 작음 (객체 ${finalObjs.length} < ${topicObjs.length})`);
    ok(finalObjs.every((o) => o.additionalProperties === false && JSON.stringify([...(o.required as string[])].sort()) === JSON.stringify(Object.keys(o.properties as object).sort())) && !/"anyOf"|"oneOf"|"type":\[/.test(JSON.stringify(FINAL_SCHEMA)), '최종 스키마: 모든 객체 additionalProperties:false · 선택 항목 0 · union 0');
    ok(Object.keys((FINAL_SCHEMA as { properties: object }).properties).join() === 'claims', '최종 스키마는 주장 배열 하나 (영역은 section 값)');
    const fs1 = finalSections({ claims: [{ section: 'gaps', text: 'a' }, { section: 'nope', text: 'b' }, { section: 'overview', text: 'c' }, null] });
    ok(fs1.gaps?.length === 1 && fs1.overview?.length === 1 && Object.keys(fs1).length === 2 && finalSections({ overview: [{ text: 'x' }] }).overview?.length === 1, '최종 응답: 새 형식(section) · 알 수 없는 영역 무시 · 이전 형식(영역별 키)도 읽음');

    // 최종 단계에서 실패(HTTP 400 가정) → 주제별 결과는 저장된 채로 남음
    calls.length = 0;
    const saved: SynthesisDoc[] = [];
    let rv = 0;
    const keep = async (d: SynthesisDoc) => { rv++; const x = { ...d, revision: rv }; saved.push(x); return x; };
    const topicCount = groupByTopic(targets).length;
    const failAtFinal = await runSynthesis(P, targets, doc0, { generate: gen({ fail: topicCount + 1 }), save: keep, docs, cost: DEFAULT_COST, costOf: () => 0.001 });
    const partial = failAtFinal.doc;
    ok(!failAtFinal.completed && failAtFinal.reason === 'error' && partial.progress.topics.done.length === topicCount && !partial.progress.final && partial.status !== 'done' && calls.filter((c) => c === 'final').length === 1, '최종 단계 오류: 주제별 결과·진행 상태 보존, 최종 미완료');
    // 이어서 실행 확인: 남은 호출은 최종 1회, 실제 최종 입력으로 계산
    const rp = planSynthesis(P, targets, partial, DEFAULT_COST);
    const fitted = fitFinalContent(P, partial, Math.min(FINAL_INPUT_TOKENS, DEFAULT_COST.maxInputTokens))!;
    ok(rp.calls.length === 1 && rp.calls[0].label === '최종 종합' && rp.calls[0].inputTokens === fitted.tokens && rp.pendingGroups.length === 0 && rp.estimate.calls === 1, '이어서 실행 비용 확인: 남은 최종 1회 · 실제 최종 입력 토큰으로 예상');
    // 새 형식 응답으로 최종만 재개
    calls.length = 0;
    const seenSchemas: unknown[] = [];
    const genNew: TriageGenerate = async (q) => {
      calls.push(q.content.includes('주제별 분석 결과') ? 'final' : 'topic');
      seenSchemas.push(q.schema);
      const ids = [...q.content.matchAll(/\[(t\d+-[a-z]+-\d+)\]/g)].map((m) => m[1]);
      return { data: { claims: [
        { section: 'overview', text: '재개 개요', kind: 'supported', basis: 'papers', evidence: [], from: ids.slice(0, 1) },
        { section: 'gaps', text: '근거 없는 공백', kind: 'supported', basis: 'papers', evidence: [], from: [] },
        { section: 'differentiation', text: '연구자 해석', kind: 'inference', basis: 'researcher', evidence: [], from: [] },
      ] }, model: 'claude-haiku-5-5', usage: { inputTokens: 100, outputTokens: 50 } };
    };
    const before = JSON.stringify(partial.topicResults);
    const usageBefore = partial.usage?.costUsd ?? 0;
    const resumed = await runSynthesis(P, targets, partial, { generate: genNew, save: keep, docs, cost: DEFAULT_COST, costOf: () => 0.001 });
    const d = resumed.doc;
    ok(resumed.completed && calls.join() === 'final' && JSON.stringify(seenSchemas[0]) === JSON.stringify(FINAL_SCHEMA), '이어서 실행: 최종만 1회 호출 (주제별 재호출 없음) · 새 최종 스키마로 요청');
    ok(JSON.stringify(d.topicResults) === before && d.revision === partial.revision + 1 && d.status === 'done' && d.progress.final && Math.abs((d.usage?.costUsd ?? 0) - usageBefore - 0.001) < 1e-9, '끝난 단계·중간 결과 그대로 · 판 1 증가 · 비용 누적');
    ok(d.result.overview[0].text === '재개 개요' && (d.result.overview[0].from?.length ?? 0) === 1 && d.result.gaps[0].kind === 'insufficient' && d.result.differentiation[0].basis === 'researcher' && d.result.commonalities.length === 0, '새 형식 최종 결과: 영역별 배치 · 근거 없는 공백은 근거 부족 · 연구자 해석 유지');
  }
  // 저장소와 함께
  const mem = new Map<string, unknown>();
  const sstore = createSynthesisStore({ local: { get: async (k) => mem.get(k), put: async (k, v) => { mem.set(k, JSON.parse(JSON.stringify(v))); }, del: async (k) => { mem.delete(k); } } });
  let expected = 0;
  const metasSeen: Awaited<ReturnType<typeof sstore.save>>["meta"][] = [];
  const viaStore = await runSynthesis(P, targets, doc0, { generate: gen(), save: async (d) => { const s = await sstore.save('userY', d, expected); expected = s.doc.revision; metasSeen.push(s.meta); return s.doc; }, docs, cost: DEFAULT_COST });
  ok(viaStore.completed && viaStore.doc.revision === 4 && normSynthesisDoc(mem.get('userY:synA'))!.result.overview.length === 1, '기존 저장소로 단계마다 판 번호를 올려 저장');
  ok(metasSeen.length === 4 &&(await Promise.all(metasSeen.slice(-1).concat(metasSeen.slice(0, 1)).map((m) => sstore.load('userY', m)))).map((d) => d?.revision).join() === '4,', '엔진이 저장한 본문(중간·최종)을 목록 지문으로 다시 불러옴 · 옛 판 지문은 거부');
  {
    const fitted = fitFinalContent(P, viaStore.doc);
    ok(fitted && fitted.perSection === Infinity && fitted.tokens <= FINAL_INPUT_TOKENS, '최종 종합 입력: 한도 안이면 그대로');
    const many = { ...viaStore.doc, topicResults: viaStore.doc.topicResults.map((t) => ({ ...t, result: { ...t.result, commonalities: Array.from({ length: 30 }, (_, i) => ({ id: `${t.topic}-x${i}`, text: '가'.repeat(300), kind: 'inference' as const, evidence: [] })) } })) };
    const fullTokens = fitFinalContent(P, many, 1e9)!.tokens;
    const tight = fitFinalContent(P, many, fullTokens - 1);
    ok(tight !== null && tight.perSection < Infinity && tight.tokens < fullTokens && finalContent(P, many).length > tight.content.length, `한도를 넘으면 주제별 주장 수를 줄여 맞춤 (영역당 ${tight?.perSection}개)`);
    ok(fitFinalContent(P, many, 10) === null, '1개씩으로도 넘으면 보내지 않음 (null)');
    ok(/분류: 핵심 · 주제: 이미지, 영상/.test(materialBlock(A)) && /분류: 핵심 · 주제: 이미지 \(연구자 판단\)/.test(materialBlock(B)) && /분류: 미분류/.test(materialBlock(D)), '자료 블록: 대표 주제 외 분류 주제도 맥락에 포함 (묶음은 첫 주제만)');
  }
  }
  }
  const noLim = { ...aiA, limitations: undefined, citationCandidate: '' };
  ok(isEmptyValue(originalOf(noLim, 'limitations')) && isEmptyValue(originalOf(noLim, 'citationCandidate')), 'AI 결과가 빈 항목 감지');
  const filled = setEdit(setEdit(noLim, 'limitations', '표본이 작다'), 'citationCandidate', '조아라(2026)');
  ok(withEdits(filled).limitations === '표본이 작다' && filled.limitations === undefined && withEdits(filled).citationCandidate === '조아라(2026)', '빈 항목에 직접 입력 (원본은 빈 채로 보존)');
  const filledBack = normalizeMaterial(JSON.parse(JSON.stringify({ id: 'f', title: 't', sourceType: 'PDF', createdAt: '2026-01-01T00:00:00.000Z', analysis: filled })))!;
  ok(withEdits(filledBack.analysis)!.limitations === '표본이 작다' && revertEdit(revertEdit(filledBack.analysis!, 'limitations'), 'citationCandidate').edits === undefined, '빈 항목 입력도 새로고침 후 유지, 되돌리면 빈 원본으로');
  const atStart = [{ ...stored, analysis: aiA }];
  const duringRun = [{ ...stored, analysis: setEdit(aiA, 'summary', '분석 중에 고친 요약') }];
  ok(latestEdited(atStart, 'jo') === undefined && withEdits(latestEdited(duringRun, 'jo')!).summary === '분석 중에 고친 요약', '재분석 시작 후 저장한 수정본도 보관 대상 (분석이 끝난 시점 기준)');
  ok(latestEdited(duringRun, '다른-id') === undefined, '다른 논문의 수정본은 보관 대상 아님');

}

/* ───────── 17-24. 종합 분석 비교표·그림 (분석 당시 기준) ───────── */
function synthVizTests() {
  section('17-24. 비교표·벤다이어그램·UpSet·분포: 당시 기준 · 배타 집계 · 정보 부족 · 연구자 수정본 · 내보내기');
  const P = normalizeProject({ id: 'PV', name: '시각화', topic: 'AI 큐레이션', keywords: ['AI'], defaultView: '가'.repeat(4100), triageTopics: ['이미지', '영상', '음악', '텍스트'], createdAt: '2026-01-01T00:00:00.000Z' })!;
  const tri = (topics: string[], fin?: string[]) => ({ ai: { tier: '핵심', score: 80, topics, reason: 'r', basis: 'abstract', key: 'k', viewHash: 'v', at: '2026-11-20T00:00:00Z' }, ...(fin ? { final: { tier: '보조', topics: fin, selected: true, at: '2026-11-21T00:00:00Z' } } : {}) });
  const field = (text: string, basis = 'stated') => ({ text, from: 'ai', basis, evidence: [{ materialId: 'x', quote: text.slice(0, 10), match: 'exact', support: 'supports', source: 'abstract' }] });
  const card = (f: Record<string, unknown>, edits?: Record<string, unknown>) => ({ fields: f, key: 'k', viewHash: 'v', at: '2026-11-22T00:00:00Z', ...(edits ? { edits } : {}) });
  const vm = (id: string, year: string | null, extra: Record<string, unknown>) =>
    normalizeMaterial({ id, title: `시각화 자료 ${id}`, sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', projectId: 'PV', abstract: `본 연구는 ${id}의 효과를 분석하였다. 학습자 몰입이 높아졌다는 결과를 보고하였다.`, ...(year ? { bib: { author: '홍길동', year, publisher: '학회' } } : {}), ...extra })!;
  const ms = [
    vm('v1', '2021', { triage: tri(['이미지', '영상']), compare: card({ method: { ...field('설문 조사와 회귀 분석'), evidence: [{ materialId: 'v1', quote: '설문 조사', match: 'exact', support: 'supports', source: 'abstract' }] }, subjects: field('중학생 120명') }) }),
    vm('v2', '2023', { triage: tri(['영상'], ['이미지', '영상', '음악']), compare: card({ method: field('면담과 설문을 함께 사용') }, { method: { text: '연구자 수정: 사례 연구', at: '2026-11-23T00:00:00Z' } }) }),
    vm('v3', '2023a', { triage: tri(['이미지']), compare: card({ method: field('체계적 문헌고찰'), subjects: field('국내 학술지 논문 40편') }) }),
    vm('v4', null, { triage: tri(['텍스트']), compare: card({ method: field('알 수 없는 절차') }) }),
    vm('v5', '2020', { triage: tri([]) }),
    vm('v6', '2021', {}),
  ];
  const doc = newSynthesisDoc(P, ms, 'claude-haiku-5-5', 'vizA', new Date('2026-11-29T00:00:00Z'));
  const snap = doc.snapshot!;
  const it = (id: string) => snap.items.find((x) => x.id === id)!;
  ok(snap.items.length === 6 && it('v2').fields.method?.text === '연구자 수정: 사례 연구' && it('v2').fields.method?.basis === 'researcher', '당시 기준: 연구자 수정본 우선 (AI 원본 대신)');
  ok(it('v2').topics.join() === '이미지,영상,음악' && it('v2').by === '연구자' && it('v2').tier === '보조', '당시 분류: 연구자 판단 우선 · 여러 주제 유지');
  ok(it('v3').year === '2023' && it('v4').year === undefined && !it('v4').fields.subjects && !it('v5').fields.method, '연도는 확인된 4자리만 · 빈 칸은 정보 부족(값을 만들지 않음)');
  const round = normSynthesisDoc(JSON.parse(JSON.stringify({ ...doc, snapshot: { ...snap, items: [...snap.items, snap.items[0], { ...snap.items[0], id: 'outsider' }] } })))!;
  ok(round.snapshot!.items.length === 6 && !round.snapshot!.items.some((x) => x.id === 'outsider'), '저장·복원: 중복·대상 밖 자료 제거');
  const legacy = normSynthesisDoc(JSON.parse(JSON.stringify({ ...doc, snapshot: undefined })))!;
  ok(legacy.snapshot === undefined && synthesisMarkdown({ title: '옛 결과', doc: legacy }).includes('분석 당시 자료 기준이 없어'), '08-C 이전 결과: 현재 자료로 대신 그리지 않음');

  // 교집합 (배타 영역)
  const all = snap.items.map((x) => x.id);
  const v2 = venn(snap, ['이미지', '영상']);
  const reg = (v: { regions: { topics: string[]; ids: string[] }[] }, ts: string) => v.regions.find((r) => r.topics.join() === ts)!.ids.join();
  ok(reg(v2, '이미지') === 'v3' && reg(v2, '영상') === '' && reg(v2, '이미지,영상') === 'v1,v2' && v2.outside.join() === 'v4' && v2.unclassified.join() === 'v5,v6', '벤다이어그램 2개: 배타 영역 · 선택 주제 밖 · 미분류(주제 없음·분류 없음)');
  const p2 = checkPartition([...v2.regions.map((r) => r.ids), v2.outside, v2.unclassified], all);
  ok(p2.missing.length === 0 && p2.duplicated.length === 0, '벤다이어그램: 누락·중복 없음 (합계 = 대상 수)');
  const v3 = venn(snap, ['이미지', '영상', '음악']);
  ok(reg(v3, '이미지,영상,음악') === 'v2' && reg(v3, '이미지,영상') === 'v1' && v3.regions.length === 7, '벤다이어그램 3개: 세 주제 교집합 분리');
  const u = upset(snap);
  ok(u.topics.map((t) => `${t.topic}${t.count}`).join() === '이미지3,영상2,음악1,텍스트1' && u.combos.reduce((a, c) => a + c.ids.length, 0) + u.unclassified.length === 6, 'UpSet: 주제별 크기 · 조합 막대 합 + 미분류 = 대상 수');
  ok(checkPartition([...u.combos.map((c) => c.ids), u.unclassified], all).duplicated.length === 0 && u.combos.every((c) => c.ids.length >= 1), 'UpSet: 한 자료는 한 조합에만');
  ok(topicList({ ...snap, topics: [] }).length === 4, '목록에 없는 주제(연구자 판단)도 포함');

  // 분포
  const yd = yearDistribution(snap);
  ok(yd.buckets.map((b) => `${b.label}:${b.ids.length}`).join() === '2020:1,2021:2,2022:0,2023:2,연도 정보 없음:1', '연도별: 빈 해는 0 · 연도 없음 따로');
  const md = methodDistribution(snap);
  const mb = (l: string) => md.buckets.find((b) => b.label === l)!.ids.join();
  ok(mb('양적 연구') === 'v1' && mb('질적 연구') === 'v2' && mb('문헌·메타분석') === 'v3' && mb('기타 (규칙 밖)') === 'v4' && mb('정보 부족') === 'v5,v6', '연구 방법: 연구자 수정본 기준 낱말 규칙 · 규칙 밖·정보 부족 따로');
  ok(methodDistribution({ ...snap, items: [{ ...it('v1'), fields: { method: { text: '설문과 심층 면담', basis: 'stated', evidence: [] } } }] }).buckets.find((b) => b.label === '혼합 연구')!.ids.length === 1, '양적·질적 낱말이 함께 있으면 혼합 (한 범주에만)');
  const sd = subjectDistribution(snap);
  ok(sd.buckets.find((b) => b.label === '중등')!.ids.join() === 'v1' && sd.buckets.find((b) => b.label === '문헌·콘텐츠')!.ids.join() === 'v3' && sd.buckets.find((b) => b.label === '정보 부족')!.ids.length === 4, '연구 대상: 낱말 규칙 · 정보 부족 따로');
  ok([yd, md, sd, tierDistribution(snap)].every((d) => { const c = checkPartition(d.buckets.map((b) => b.ids), all); return !c.missing.length && !c.duplicated.length; }), '모든 분포: 누락·중복 없음');

  // 이전 기준: 지금 자료가 바뀌어도 그 결과의 그림은 당시 값
  const changed = ms.map((m) => (m.id === 'v3' ? { ...m, triage: { ...m.triage!, final: { tier: '핵심' as const, topics: ['텍스트'], selected: true, at: '2026-11-30T00:00:00Z' } } } : m));
  ok(synthesisState(doc, synthesisCriteria(P, changed, doc.model)).state === 'stale' && reg(venn(doc.snapshot!, ['이미지', '영상']), '이미지') === 'v3', '이전 기준 결과는 당시 분류로 그림 (현재 데이터와 섞지 않음)');

  // 필터·검색
  ok(filterItems(snap, { q: '사례' }).map((x) => x.id).join() === 'v2' && filterItems(snap, { topic: UNCLASSIFIED }).map((x) => x.id).join() === 'v5,v6' && filterItems(snap, { only: 'researcher' }).length === 1 && filterItems(snap, { only: 'missing' }).length === 6 && filterItems(snap, { tier: '보조' }).length === 1, '비교표 검색·주제·분류·정보 부족·연구자 수정 필터');

  // 내보내기
  const info = { title: '종합 분석 (6편)', doc, staleParts: ['분류·주제'] };
  const weird = { ...it('v1'), title: '=HYPERLINK("x"),쉼표', fields: { ...it('v1').fields, results: { text: '줄1\n줄2 "인용"', basis: 'stated' as const, evidence: [] } } };
  const csv = tableCsv(info, [weird, it('v5')], '검색 “x”');
  ok(csv.startsWith('﻿# 출처: AI-WIKI 종합 분석') && csv.includes('분석 대상: 6편') && csv.includes('주의: 현재 자료와 기준이 다름 (분류·주제 변경)') && csv.includes('표시 자료: 2편 (검색 “x”)'), 'CSV: BOM(엑셀 한글) · 출처·대상·기준·필터');
  ok(csv.includes(`"'=HYPERLINK(""x""),쉼표"`) && csv.includes('"줄1\n줄2 ""인용"""') && csv.includes('(정보 부족)') && csv.includes('방법:명시'), 'CSV: 수식 실행 방지 · 따옴표·쉼표·줄바꿈 처리 · 정보 부족 표시');
  const mdt = tableMarkdown(info, [{ ...it('v2'), title: 'a|b' }]);
  ok(mdt.includes('a\\|b') && mdt.includes('연구자 수정: 사례 연구 *(연구자 수정)*') && mdt.includes('> 분석 대상: 6편'), 'Markdown 표: 구분자 이스케이프 · 근거 성격 · 출처');
  const svgText = (x: string) => [...x.matchAll(/>([^<]*)<\/text>/g)].map((m) => m[1]).join(' '); // 줄바꿈된 캡션을 이어 읽기
  const svg = vennSvg(venn({ ...snap, items: snap.items.map((x) => (x.id === 'v1' ? { ...x, topics: ['<이미지>', '영상'] } : x)) }, ['<이미지>', '영상']), info);
  ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"') && svg.includes('&lt;이미지&gt;') && !svg.includes('<이미지>') && svg.includes('Noto Sans KR') && svgText(svg).includes('분석 대상: 6편') && svgText(svg).includes('원 크기는 자료 수에 비례하지 않음'), 'SVG: 한글 글꼴 · 특수문자 이스케이프 · 출처·대상·집계 기준 포함');
  ok(upsetSvg(u, info).includes('= 6편') && barSvg(yd, info).includes('연도 정보 없음') && barSvg(md, info).includes('AI 판단 아님'), 'UpSet·막대 그림: 합계 검산과 기준 문구');

  // 종합 결과 Markdown (연구자 수정 반영 · 숨김 제외)
  const withResult = { ...doc, result: { ...doc.result, commonalities: [{ id: 'k1', text: 'AI 원문', kind: 'supported' as const, basis: 'papers' as const, evidence: [{ materialId: 'v1', quote: '설문 조사', match: 'exact' as const, support: 'supports' as const, source: 'abstract' as const }] }, { id: 'k2', text: '숨길 것', kind: 'inference' as const, evidence: [] }] } };
  const edited = setClaimEdit(setClaimEdit(withResult, 'k1', { text: '연구자 수정 주장' }), 'k2', { hidden: true });
  const smd = synthesisMarkdown({ title: '종합', doc: edited });
  ok(smd.includes('연구자 수정 주장') && !smd.includes('AI 원문') && !smd.includes('숨길 것') && smd.includes('근거: 시각화 자료 v1 [초록] — 문구 일치 · 주장 뒷받침: “설문 조사”') && smd.includes('## 선행연구 비교표') && smd.includes('## 내 연구의 차별성'), '종합 Markdown: 수정본 반영 · 숨김 제외 · 근거·출처 · 비교표 포함');
  const dupDoc = { ...doc, result: { ...doc.result, overview: [{ id: 'o1', text: '개요', kind: 'supported' as const, evidence: [{ materialId: 'v1', quote: '설문 조사', section: '초록', match: 'exact' as const, support: 'supports' as const, source: 'abstract' as const }, { materialId: 'v1', match: 'unchecked' as const, support: 'supports' as const }] }] } };
  const dmd = synthesisMarkdown({ title: '중복', doc: dupDoc });
  ok(dmd.includes('시각화 자료 v1 [초록] — 문구 일치') && !dmd.includes('초록 · 초록') && (dmd.match(/근거: 시각화 자료 v1/g) ?? []).length === 1, '근거 표시: 출처와 같은 절 이름 생략 · 같은 자료의 인용 없는 근거 중복 제거');
}

/* ───────── 17-25. 집필 연계 · 그림·표 관리 ───────── */
function writingLinkTests() {
  section('17-25. 집필 연계: 장별 추천 · 종합 분석 근거 · 이전 기준 · 그림·표 번호·목차·참조 점검 · 저장 복원');
  // 그림·표 번호 (기존 집필 지침: 학위논문 '표 Ⅱ-1', 학술지 '표 1')
  const at = '2026-11-29T00:00:00.000Z';
  const src = { synthesisId: 'synW', synthesisTitle: '종합', view: 'table', snapshotAt: at };
  const fig = (id: string, kind: '표' | '그림', chapterId?: string, caption = `${id} 캡션`): ThesisFigure => ({ id, kind, caption, ...(chapterId ? { chapterId } : {}), format: kind === '표' ? 'markdown' : 'svg', content: kind === '표' ? '| a |\n|---|' : '<svg xmlns="http://www.w3.org/2000/svg"></svg>', source: src, createdAt: at, updatedAt: at });
  const chs: ThesisChapter[] = [
    { id: 'c1', title: 'Ⅰ. 서론', sections: [], text: '서론에서 [[표:t3]]를 본다.' },
    { id: 'c2', title: 'Ⅱ. 이론적 배경', sections: [], text: '먼저 [[표:t2]]와 [[그림:g1]]을 보고, 다음 [[표:t1]]. 없는 항목 [[표:gone]]. 배치 전 [[그림:u1]]. AI 자리 [표 Ⅱ-9] 제목' },
    { id: 'c3', title: '맺는 장', sections: [], text: '' },
  ];
  const figs = [fig('t1', '표', 'c2'), fig('t2', '표', 'c2'), fig('g1', '그림', 'c2'), fig('t3', '표', 'c1'), fig('u1', '그림'), fig('t4', '표', 'c3', ''), { ...fig('s1', '그림', 'c3'), source: { ...src, stale: ['분류·주제'] } }];
  const nums = figureNumbers(chs, figs);
  ok(nums.get('t2')!.label === '표 Ⅱ-1' && nums.get('t1')!.label === '표 Ⅱ-2' && nums.get('g1')!.label === '그림 Ⅱ-1' && nums.get('t3')!.label === '표 Ⅰ-1', '학위논문: 장 번호-장 안 순번 · 본문에 처음 참조된 순서');
  ok(nums.get('t4')!.label === '표 Ⅲ-1' && !nums.has('u1'), '장 번호가 없는 장은 순서로 · 배치 전 항목은 번호 없음');
  const jn = figureNumbers(chs, figs, '학술지논문');
  ok(jn.get('t3')!.label === '표 1' && jn.get('t2')!.label === '표 2' && jn.get('t1')!.label === '표 3' && jn.get('g1')!.label === '그림 1', '학술지: 전체 순번');
  const resolved = resolveRefs(chs[1].text, nums, figs);
  ok(resolved.includes('먼저 [표 Ⅱ-1]와 [그림 Ⅱ-1]') && resolved.includes('다음 [표 Ⅱ-2]') && resolved.includes('[확인 필요: 등록되지 않은 표]') && resolved.includes('[확인 필요: 그림 배치 전]') && !resolved.includes('[['), '출력: 참조 → 번호 · 없는/배치 전 항목은 확인 표시');
  const lists = figureLists(chs, figs);
  ok(lists.표.map((x) => x.label).join() === '표 Ⅰ-1,표 Ⅱ-1,표 Ⅱ-2,표 Ⅲ-1' && lists.그림.map((x) => x.label).join() === '그림 Ⅱ-1,그림 Ⅲ-1' && lists.unplaced.map((f) => f.id).join() === 'u1', '그림·표 목차: 장·번호 순 · 배치 전 제외');
  const lmd = figureListsMarkdown(chs, figs);
  ok(lmd.includes('## 표 목차') && lmd.includes('- [표 Ⅱ-2] t1 캡션') && lmd.includes('- [표 Ⅲ-1] (캡션 없음)') && lmd.includes('학교 서식을 확인해 정합니다'), '목차 Markdown: 학교 서식은 확정하지 않음을 표시');
  const iss = checkFigures(chs, figs);
  const has = (k: string, id?: string) => iss.some((x) => x.kind === k && (!id || x.id === id));
  ok(has('등록되지 않은 항목 참조', 'gone') && has('배치 전 항목 참조', 'u1') && has('번호 자리 표시만 있음') && has('본문 참조 없음', 't4') && has('장 배치 전', 'u1') && has('캡션 없음', 't4') && has('이전 기준 자료', 's1'), '참조 점검: 없는 항목·배치 전·자리 표시·미사용·캡션 없음·이전 기준');
  ok(!has('본문 참조 없음', 't1') && !has('본문 참조 없음', 't3'), '본문에서 참조한 항목은 미사용 아님');

  // 저장·복원 (기존 원고 보존)
  const raw = { projectId: 'PW', titleKo: '원고', chapters: chs, materialIds: ['a'], figures: [...figs, figs[0], { ...fig('bad', '그림'), content: '<script>x</script>' }, { ...fig('k', '표'), kind: '도표' }], synthesisLink: { id: 'synW', ackKey: 'KEY' } };
  const th = normalizeThesis(JSON.parse(JSON.stringify(raw)))!;
  ok(th.figures!.length === figs.length && th.figures!.every((f) => f.id !== 'bad' && f.id !== 'k') && th.synthesisLink?.ackKey === 'KEY' && th.chapters[1].text === chs[1].text, '원고 저장 형식: 표·그림·연계 보존 · 중복·잘못된 항목 제거 · 본문 그대로');
  const old = normalizeThesis({ projectId: 'PW', titleKo: '옛 원고', chapters: [{ id: 'a', title: 'Ⅰ', text: 'x' }] })!;
  ok(!('figures' in old) && !('synthesisLink' in old) && old.chapters[0].text === 'x', '이전 원고는 새 항목 없이 그대로');
  const PW = normalizeProject({ id: 'PW', name: '집필', topic: '이미지 큐레이션', keywords: ['큐레이션'], defaultView: '가'.repeat(4100), triageTopics: ['이미지', '영상'], createdAt: '2026-01-01T00:00:00.000Z' })!;
  const stW = { materials: [], settings: normalizeSettings({}), writing: DEFAULT_WRITING, selectedId: null, projects: [PW], currentProjectId: 'PW', events: [], aiOutputs: [], theses: [th] } as AppState;
  const backW = parseFullState(JSON.parse(JSON.stringify(buildBackup(stW))));
  ok(JSON.stringify(backW.state.theses[0].figures) === JSON.stringify(th.figures) && backW.state.theses[0].chapters[1].text === chs[1].text, '백업 → 복원: 원고·표·그림 그대로');

  // 연계 상태 (이전 기준은 자동 사용 금지)
  const tri = (topics: string[], tier = '핵심') => ({ ai: { tier, score: 80, topics, reason: 'r', basis: 'abstract', key: 'k', viewHash: 'v', at: '2026-11-20T00:00:00Z' } });
  const wm = (id: string, title: string, extra: Record<string, unknown>) => normalizeMaterial({ id, title, sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', projectId: 'PW', abstract: `${title}에 관한 연구이다. 학습자 몰입이 높아졌다는 결과를 보고하였다.`, ...extra })!;
  const M = [
    wm('w1', '이미지 큐레이션 수업 연구', { triage: tri(['이미지']), bib: { author: '홍길동; 김철수', year: '2021', publisher: '학회' } }),
    wm('w2', '영상 활용 사례', { triage: tri(['영상']), keywords: ['큐레이션'], bib: { author: 'Smith, John', year: '2020', publisher: 'J' } }),
    wm('w3', '무관한 자료', { triage: tri(['기타'], '관련성 낮음') }),
    wm('w4', '이미지 생성 AI', { origin: 'AI 생성 자료' }),
    wm('w5', '음악 교육', {}),
  ];
  const base = newSynthesisDoc(PW, M.slice(0, 3), 'claude-haiku-5-5', 'synW', new Date(at));
  const ev = (id: string, match: 'exact' | 'unchecked', quote?: string) => ({ materialId: id, ...(quote ? { quote } : {}), match, support: 'supports' as const, source: 'abstract' as const });
  const doc = setClaimEdit(setClaimEdit({
    ...base,
    status: 'done' as const,
    result: {
      ...base.result,
      commonalities: [
        { id: 'a1', text: '큐레이션 수업은 몰입을 높였다', kind: 'supported' as const, basis: 'papers' as const, evidence: [ev('w1', 'exact', '학습자 몰입이 높아졌다'), ev('w3', 'unchecked')] },
        { id: 'a2', text: '숨길 주장', kind: 'inference' as const, evidence: [] },
      ],
      trends: [{ id: 'a3', text: '영상 활용이 늘었다', kind: 'supported' as const, basis: 'papers' as const, evidence: [ev('w2', 'unchecked', '지어낸 문장')] }],
      gaps: [{ id: 'a4', text: '장기 효과 연구가 없다', kind: 'insufficient' as const, evidence: [] }],
      differentiation: [{ id: 'a5', text: '본 연구는 대학원 수업을 본다', kind: 'inference' as const, basis: 'researcher' as const, evidence: [] }],
    },
  }, 'a2', { hidden: true }), 'a3', { text: '영상 활용 연구가 늘어난 것으로 보인다' });
  const cur = linkInfo(doc, '종합 (3편)', PW, M, undefined);
  ok(cur.usable && cur.state === 'current', '현재 기준 완료 결과: 사용');
  const M2 = M.map((m) => (m.id === 'w2' ? { ...m, triage: { ...m.triage, final: { tier: '보조' as const, topics: ['이미지'], selected: true, at } } } : m));
  const stale = linkInfo(doc, '종합', PW, M2, undefined);
  ok(!stale.usable && stale.state === 'stale' && /자동으로 쓰지 않습니다/.test(stale.reason!) && synthesisWritingBlock(stale, chs[1], M).block === '', '이전 기준: 자동 사용 안 함 (집필 입력 없음)');
  const acked = linkInfo(doc, '종합', PW, M2, stale.currentKey);
  ok(acked.usable && /연구자가 확인하고 사용/.test(acked.reason!), '연구자가 그 기준으로 확인하면 사용');
  const M3 = M2.map((m) => (m.id === 'w1' ? { ...m, triage: { ...m.triage, final: { tier: '보조' as const, topics: ['영상'], selected: true, at } } } : m));
  ok(!linkInfo(doc, '종합', PW, M3, stale.currentKey).usable, '확인한 뒤 자료가 또 바뀌면 다시 확인 필요');
  ok(!linkInfo({ ...doc, status: 'partial' }, '종합', PW, M, undefined).usable, '미완료 결과는 사용 안 함');

  // 장별 추천
  const ch: ThesisChapter = { id: 'cx', title: 'Ⅱ. 이미지 큐레이션의 이론적 배경', sections: ['1. 큐레이션 개념', '2. 선행연구 검토'], text: '' };
  ok(chapterRole(ch) === 'theory' && chapterTerms(ch).includes('이미지') && chapterTerms(ch).includes('큐레이션') && !chapterTerms(ch).includes('선행연구') && !chapterTerms(ch).some((w) => w.includes(' ')) && new Set(chapterTerms(ch)).size === chapterTerms(ch).length, '장 성격·검색어 (흔한 낱말 제외 · 절 제목도 낱말 단위)');
  ok((synthesisWritingBlock(cur, ch, M.slice(0, 2)).block.match(/근거: \(홍길동 외, 2021\)/g) ?? []).length === 1, '집필 입력: 같은 자료의 인용 없는 근거는 한 번만');
  const recs = recommendForChapter(ch, M, new Set(['w2']), cur);
  const r1 = recs.find((r) => r.material.id === 'w1')!;
  ok(recs[0].material.id === 'w1' && r1.reasons.some((x) => x.includes('‘이미지’') && x.startsWith('자료 제목에')) && r1.reasons.some((x) => x.includes('분류 주제: ‘이미지’')) && !r1.reasons.some((x) => /’[가이]/.test(x)) && r1.reasons.some((x) => x.includes('종합 분석 ‘공통점’') && x.includes('원문·초록 확인')), '추천 이유: 장 제목·분류 주제·종합 분석 근거(확인 여부)');
  ok(recs.find((r) => r.material.id === 'w2')!.inBasis && !recs.some((r) => r.material.id === 'w4') && !recs.some((r) => r.material.id === 'w5') && !recs.some((r) => r.material.id === 'w3'), '이미 근거 자료 표시 · AI 생성 자료 제외 · 근거 없는 자료·관련성 낮음 제외');
  ok(!recommendForChapter(ch, M, new Set(), stale).some((r) => r.reasons.some((x) => x.includes('종합 분석'))), '쓸 수 없는 결과(이전 기준)는 추천 근거에서 제외');

  // 집필 입력 블록
  const blk = synthesisWritingBlock(cur, ch, M.slice(0, 2));
  ok(blk.block.includes('- [논문 근거] 큐레이션 수업은 몰입을 높였다') && blk.block.includes('(홍길동 외, 2021) 초록 확인 인용 “학습자 몰입이 높아졌다”'), '논문 근거: 확인된 인용만 (저자, 연도)와 함께');
  ok(blk.block.includes('[추론] 영상 활용 연구가 늘어난 것으로 보인다 (연구자 수정)') && blk.block.includes('(Smith, 2020) — 인용 문구 미확인 (직접 인용하지 마라)') && !blk.block.includes('지어낸 문장'), '연구자 수정본 사용 · 확인 안 된 문구는 넘기지 않음');
  ok(blk.block.includes('[근거 부족] 장기 효과') && blk.block.includes('[연구자 해석] 본 연구는') && !blk.block.includes('숨길 주장') && blk.block.includes('근거 자료 목록 밖, 인용 금지') && blk.outside === 1, '근거 부족·연구자 해석 구분 · 숨김 제외 · 근거 자료 밖은 인용 금지');
  ok(blk.block.indexOf('## 공통점') < blk.block.indexOf('## 연구 공백'), '장 성격(이론)에 맞는 영역 먼저');
  const full = synthesisWritingBlock(cur, ch, M);
  const tiny = synthesisWritingBlock(cur, ch, M, full.block.length - 60);
  ok(tiny.omitted > 0 && tiny.claims > 0 && tiny.claims < full.claims && tiny.block.length < full.block.length && tiny.block.includes('생략') && tiny.block.includes('## 공통점'), `입력 한도: 덜 관련된 주장부터 생략 (${full.claims}→${tiny.claims}건)`);
  const sblk = synthesisWritingBlock(acked, ch, M);
  ok(sblk.block.includes('※ 이전 기준 결과') && sblk.block.includes('연구자가 확인하고 사용'), '확인한 이전 기준 결과는 집필 입력에 명시');
  ok(citeKey(M[0]) === '홍길동 외, 2021' && citeKey(M[1]) === 'Smith, 2020' && citeKey(M[4]) === null, '인용 키: 서지 없으면 만들지 않음');
  const frb = figureRefsBlock(chs[1], figs);
  ok(frb.includes('[[표:t1]] t1 캡션') && frb.includes('[[그림:g1]]') && !frb.includes('[[표:t3]]') && frb.includes('새 표·그림 번호나 표 내용·수치를 만들지 마라'), '이 장의 표·그림 참조만 넘기고 새 번호·수치 생성 금지');

  // 인용 점검 확장: 캡션 속 인용
  const capCh = captionChapters([{ ...fig('cap', '표', 'c1'), caption: '비교 (홍길동, 2021)' }]);
  const rep = checkCitations([...chs, ...capCh], M, new Set(['w1']), new Set(['w1']));
  ok(rep.citations.some((c) => c.chapterId === 'figure:cap' && c.status === 'matched') && rep.refsNotCited.length === 0, '인용 점검: 표·그림 캡션 속 인용도 포함');
}

/* ───────── 17-26. HWPX 표·그림 삽입 ───────── */
async function hwpxFigureTests() {
  section('17-26. HWPX 표·그림: 실제 표 · PNG 그림 · 배치·번호·캡션·출처 · 목차(쪽 번호 없음) · 기존 원고 호환');
  // 등록한 비교표 Markdown → 칸
  const md = '## 선행연구 비교표\n\n> 출처: x\n\n| # | 제목 | 주제 |\n|---|---|---|\n| 1 | a\\|b <&> | 이미지<br>영상 *(명시)* |\n';
  eq(tableRowsOf(md), [['#', '제목', '주제'], ['1', 'a|b <&>', '이미지\n영상 (명시)']], '비교표 Markdown → 표 칸 (구분자·줄바꿈·근거 성격 표시)');
  // 가짜 PNG (머리만 — 크기 읽기용)
  const png = new Uint8Array(40);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(png.buffer).setUint32(16, 1600);
  new DataView(png.buffer).setUint32(20, 1200);
  eq(pngSize(png), { width: 1600, height: 1200 }, 'PNG 머리에서 크기 읽기');
  ok(pngSize(new Uint8Array(30)) === null, 'PNG가 아니면 크기 없음');

  const base = sampleThesis as unknown as ThesisDoc;
  const ch = [
    { title: 'Ⅰ. 서론', text: '## 1. 배경\n서론 문단.[^1]\n[^1]: 각주 내용.' },
    { title: 'Ⅱ. 이론적 배경', text: '## 1. 선행연구\n첫 문단은 [표 Ⅱ-1]과 [그림 Ⅱ-1]을 참고한다.\n둘째 문단.\n## 2. 정리\n마지막 문단.' },
  ];
  const figs: HwpxFigure[] = [
    { kind: '표', label: '표 Ⅱ-1', caption: '선행연구 비교 (홍길동, 2021)', chapter: 1, source: '출처: AI-WIKI 종합 분석 「종합」 (분석 당시 2026-11-29 기준)', rows: tableRowsOf(md) },
    { kind: '그림', label: '그림 Ⅱ-1', caption: '주제 교집합', chapter: 1, source: '출처: 연구자 정리', png: { data: png, width: 1600, height: 1200 } },
    { kind: '그림', label: '그림 Ⅱ-2', caption: '변환 실패 그림', chapter: 1, source: '' },
    { kind: '표', label: '표 Ⅰ-1', caption: '참조 없는 표', chapter: 0, source: '', rows: [['a', 'b'], ['1', '2']] },
  ];
  const d: ThesisDoc = { ...base, docType: '학위논문', chapters: ch, figures: figs };
  const when = new Date('2026-01-15T12:00:00Z');
  const { header, section: sec, ps } = thesisXml(d);
  const texts = ps.map((p) => p.text);
  const iRef = texts.findIndex((t) => t.startsWith('첫 문단은'));
  const iCapT = texts.lastIndexOf('[표 Ⅱ-1] 선행연구 비교 (홍길동, 2021)'); // 앞쪽의 표 목차 항목이 아니라 본문 캡션
  const iCapG = texts.lastIndexOf('[그림 Ⅱ-1] 주제 교집합');
  ok(iRef > 0 && iCapT === iRef + 1 && ps[iCapT + 1].obj?.kind === 'table' && texts[iCapT + 2].startsWith('출처: AI-WIKI') && iCapG === iCapT + 3 && ps[iCapG + 1].obj?.kind === 'pic' && texts[iCapG + 3] === '둘째 문단.', '처음 참조한 문단 바로 뒤에 캡션(위)·개체·출처(아래) 순서로 번호 순 배치');
  const iEnd = texts.lastIndexOf('[표 Ⅰ-1] 참조 없는 표');
  ok(iEnd > texts.indexOf('서론 문단.') && iEnd < texts.indexOf('Ⅱ. 이론적 배경', texts.indexOf('목    차') + 5), '참조가 없으면 배치한 장의 끝');
  ok(texts.some((t) => t.includes('그림 PNG를 따로 내려받아 넣으세요')) && texts.indexOf('[그림 Ⅱ-2] 변환 실패 그림') > 0, 'PNG가 없는 그림은 캡션과 안내만 (깨진 개체를 만들지 않음)');
  // 표 구조
  const tbl = sec.match(/<hp:tbl [^>]*rowCnt="2" colCnt="3"[^>]*>[\s\S]*?<\/hp:tbl>/)?.[0] ?? '';
  const cellW = [...tbl.matchAll(/<hp:cellSz width="(\d+)"/g)].map((m) => Number(m[1]));
  const tblW = Number(/<hp:sz width="(\d+)"/.exec(tbl)?.[1]);
  ok(!!tbl && (tbl.match(/<hp:tc /g) ?? []).length === 6 && (tbl.match(/<hp:cellAddr /g) ?? []).length === 6 && cellW.slice(0, 3).reduce((a, b) => a + b, 0) === tblW && tblW === Math.round((140 * 7200) / 25.4), '표: 행·열 수 · 칸 주소 · 칸 너비 합 = 본문 폭(140mm)');
  ok(/header="1"[^>]*borderFillIDRef="3"/.test(tbl) && tbl.includes('repeatHeader="1"') && tbl.includes('<hp:t>a|b &lt;&amp;&gt;</hp:t>') && tbl.includes('<hp:t>이미지</hp:t>') && tbl.includes('<hp:t>영상 (명시)</hp:t>'), '표: 머리 행 반복 · 특수문자 이스케이프 · 칸 안 줄바꿈은 문단');
  ok(tbl.includes('pageBreak="CELL"') && !tbl.includes('pageBreak="TABLE"') && /<hp:tbl [\s\S]*?<hp:pos treatAsChar="0"[^>]*flowWithText="1"/.test(tbl), '표: 한글 \'나눔\'(CELL = 셀 안 글자도 쪽 경계에서 나눔) · 글자처럼 취급 안 함 (TABLE은 행을 통째로 넘겨 긴 행이 잘림)');
  {
    // 쪽보다 긴 행은 미리 여러 행으로 (한글의 셀 안 나눔이 동작하지 않아도 잘리지 않게)
    const W = Math.round((140 * 7200) / 25.4);
    const longText = Array.from({ length: 120 }, (_, i) => `문장${i}은 선행연구의 결과를 설명한다.`).join(' ');
    const rows = [['#', '연구 (제목 · 연도 · 주제)', '연구 목적', '주요 결과'], ['1', '긴 논문 제목\n2021 · 이미지', '목적 '.repeat(5).trim(), longText], ['2', '짧은 자료', '목적', '결과']];
    const ws = colWidths(rows, W);
    const maxH = Math.round(Math.round((195 * 7200) / 25.4) * 0.6);
    const split = splitTallRows(rows, ws, maxH);
    const parts = split.filter((r) => r[0].startsWith('1'));
    const joined = parts.map((r) => r[3]).join('');
    ok(parts.length > 1 && parts.slice(1).every((r) => r[0] === '1 (계속)') && split[0] === rows[0] && split[split.length - 1] === rows[2], `긴 행을 ${parts.length}행으로 나눔 · 이어지는 행은 '(계속)' · 머리 행·짧은 행은 그대로`);
    ok(joined.replace(/\s+/g, '') === longText.replace(/\s+/g, '') && parts[0][1] === rows[1][1] && parts.slice(1).every((r) => r[1] === '' && r[2] === ''), '나눈 칸을 이으면 원래 글과 같음 (누락 없음) · 다른 칸은 첫 행에만');
    const lineH = Math.round(1000 * 1.8);
    const perLine = Math.floor((ws[3] - 1020) / 1000);
    ok(parts.every((r) => Math.ceil([...r[3]].reduce((a, ch) => a + (/[가-힣]/.test(ch) ? 1 : 0.55), 0) / perLine) * lineH <= maxH), '나눈 행마다 본문 높이의 60% 안 (어림)');
    eq(splitTallRows(rows.slice(0, 1).concat([rows[2]]), ws, maxH), [rows[0], rows[2]], '짧은 표는 그대로');
  }
  {
    const wide = [['#', '연구 (제목 · 연도 · 주제)', '연구 목적', '연구 방법', '연구 대상', '주요 결과', '한계'], ['1', '아주 긴 논문 제목이 들어가는 칸입니다 두 줄 세 줄로 이어질 수 있습니다\n2021 · 이미지', '가'.repeat(200), '설문', '중학생 120명', '나'.repeat(300), '표본이 작다']];
    const W = Math.round((140 * 7200) / 25.4);
    const ws = colWidths(wide, W);
    ok(ws.reduce((a, b) => a + b, 0) === W && ws[0] < 4000 && ws[3] < ws[2] && ws[5] > ws[2] && ws.every((w) => w >= 2600), `비교표 칸 너비: 합 = 본문 폭 · 번호·짧은 열 좁게 · 긴 글 열 넓게 (${ws.map((w) => Math.round((w * 25.4) / 7200)).join('/')}mm)`);
    const compact = compactCompareRows([['#', '제목', '연도', '주제', '연구 목적'], ['1', '제목 A', '2021', '이미지, 영상', '목적 A'], ['2', '제목 B', '-', '미분류', '목적 B']]);
    eq(compact, [['#', '연구 (제목 · 연도 · 주제)', '연구 목적'], ['1', '제목 A\n2021 · 이미지, 영상', '목적 A'], ['2', '제목 B\n연도 없음 · 미분류', '목적 B']], 'HWPX 비교표: 제목·연도·주제를 한 열로 (글자 누락 없음, 9열 → 7열)');
    eq(compactCompareRows([['a', 'b'], ['1', '2']]), [['a', 'b'], ['1', '2']], '비교표가 아니면 그대로');
  }
  ok(/<hh:borderFills itemCnt="3">/.test(header) && /<hh:borderFill id="3"[^>]*>[\s\S]*?<hh:leftBorder type="SOLID"/.test(header), '표 테두리 모양을 header에 추가 (표가 있을 때만)');
  // 그림 구조
  const pic = sec.match(/<hp:pic [\s\S]*?<\/hp:pic>/)?.[0] ?? '';
  const pw = Number(/<hp:sz width="(\d+)"/.exec(pic)?.[1]);
  const ph = Number(/<hp:sz width="\d+" widthRelTo="ABSOLUTE" height="(\d+)"/.exec(pic)?.[1]);
  ok(pic.includes('binaryItemIDRef="image1"') && pw <= Math.round((140 * 7200) / 25.4) && Math.abs(pw / ph - 1600 / 1200) < 0.01 && pic.includes('treatAsChar="1"'), '그림: BinData 참조 · 본문 폭 안 · 가로세로 비율 유지 · 글자처럼 취급');
  ok((sec.match(/<hp:pic /g) ?? []).length === 1, 'PNG가 있는 그림만 그림 개체로');
  {
    // 그림 캡션·그림·출처를 한 쪽에: 캡션·그림 문단은 '다음 문단과 함께' (표·그림이 있을 때만 문단 모양 추가)
    const paraIds = [...header.matchAll(/<hh:paraPr id="(\d+)"[\s\S]*?<\/hh:paraPr>/g)];
    const last = paraIds[paraIds.length - 1];
    const keepId = last && /keepWithNext="1"/.test(last[0]) ? last[1] : undefined; // 맨 끝에 덧붙인 '다음 문단과 함께' 모양
    // 같은 글이 표·그림 목차에도 있으므로 마지막(본문 캡션)을 본다
    const pIdOf = (needle: string) => [...sec.matchAll(new RegExp(`<hp:p id="\\d+" paraPrIDRef="(\\d+)"[^>]*><hp:run[^>]*>${needle}`, 'g'))].pop()?.[1];
    ok(!!keepId && pIdOf('<hp:t>\\[그림 Ⅱ-1\\] 주제 교집합</hp:t>') === keepId && pIdOf('<hp:pic ') === keepId && pIdOf('<hp:t>\\[표 Ⅱ-1\\]') === keepId, '캡션·그림 문단은 다음 문단과 함께 → 캡션·그림·출처가 함께 다음 쪽으로');
    ok(pIdOf('<hp:t>출처: 연구자 정리</hp:t>') !== keepId && pIdOf('<hp:tbl ') !== keepId, '출처 문단·표 문단에는 적용하지 않음 (긴 표가 통째로 밀리지 않게)');
    const plainHeader = thesisXml({ ...base, docType: '학위논문' }).header;
    ok(!/keepWithNext="1"/.test(plainHeader.split('<hh:paraProperties')[1].split('</hh:paraProperties>')[0].replace(/<hh:paraPr id="(\d+)"[\s\S]*?<\/hh:paraPr>/g, (m, id) => (Number(id) > 20 ? m : ''))) || plainHeader === thesisXml({ ...base, docType: '학위논문', figures: [] }).header, '표·그림이 없으면 header 그대로');
    // 세로로 긴 그림은 캡션·출처와 함께 한 쪽에 들어가게 줄임
    const tall = thesisXml({ ...d, figures: [{ ...figs[1], png: { data: png, width: 400, height: 2400 } }] });
    const tpic = tall.section.match(/<hp:pic [\s\S]*?<\/hp:pic>/)![0];
    const th = Number(/<hp:sz width="\d+" widthRelTo="ABSOLUTE" height="(\d+)"/.exec(tpic)![1]);
    const tw = Number(/<hp:sz width="(\d+)"/.exec(tpic)![1]);
    ok(th <= Math.round((195 * 7200) / 25.4) - Math.round((30 * 7200) / 25.4) && Math.abs(tw / th - 400 / 2400) < 0.01, `세로로 긴 그림: 높이 ${Math.round((th * 25.4) / 7200)}mm ≤ 본문 195mm − 캡션·출처 30mm · 비율 유지`);
  }
  // 목차 (쪽 번호 없음)
  const iT = texts.indexOf('표 목 차');
  const iG = texts.indexOf('그 림 목 차');
  ok(iT > texts.indexOf('목    차') && iG > iT && texts.slice(iT + 1, iG).join('|') === '[표 Ⅰ-1] 참조 없는 표|[표 Ⅱ-1] 선행연구 비교 (홍길동, 2021)' && texts[iG + 1] === '[그림 Ⅱ-1] 주제 교집합' && !texts.slice(iT, iG + 3).some((t) => /\d+\s*$|·{3,}|\.{3,}/.test(t.replace(/Ⅱ-\d|Ⅰ-\d/g, ''))), '표 목차·그림 목차: 번호순(Ⅰ장 → Ⅱ장) · 번호·캡션만 (쪽 번호·점선 없음)');
  // 각주와 함께
  ok(sec.includes('<hp:footNote number="1"') && sec.includes('각주 내용.'), '표·그림이 있어도 각주 유지');
  // XML 짝 맞춤
  const balanced = (xml: string) => {
    const st: string[] = [];
    for (const m of xml.replace(/<\?[^>]*\?>/g, '').matchAll(/<(\/?)([A-Za-z][\w:.-]*)[^>]*?(\/?)>/g)) {
      if (m[3]) continue;
      if (m[1]) { if (st.pop() !== m[2]) return false; } else st.push(m[2]);
    }
    return st.length === 0;
  };
  ok(balanced(sec) && balanced(header), 'section·header XML 태그 짝 맞음');
  // ZIP: BinData·content.hpf
  const bytes = buildThesisHwpx(d, when);
  const entries = listZip(bytes);
  const names = entries.map((e) => e.name);
  const read = async (n: string) => new TextDecoder().decode(await readZipEntry(bytes, entries.find((e) => e.name === n)!, 5_000_000));
  const hpf = await read('Contents/content.hpf');
  const img = await readZipEntry(bytes, entries.find((e) => e.name === 'BinData/image1.png')!, 5_000_000);
  ok(names[0] === 'mimetype' && names.includes('BinData/image1.png') && names.filter((n) => n.startsWith('BinData/')).length === 1 && img.length === png.length && img.every((v, i) => v === png[i]), 'ZIP: mimetype 첫 항목 · 그림 PNG 1개 그대로');
  ok(hpf.includes('<opf:item id="image1" href="BinData/image1.png" media-type="image/png" isEmbeded="1"/>') && balanced(hpf), 'content.hpf에 그림 파일 등록');
  const a = await analyzeTemplate('표그림.hwpx', bytes);
  ok(a.styles.every((s) => s.refsOk) && a.page?.widthMm === 190, '만든 HWPX를 다시 읽어도 스타일 참조·쪽 설정 정상');
  // 학술지: 목차 없음, 본문 폭 150mm
  const j = thesisXml({ ...d, docType: '학술지논문' });
  ok(!j.ps.some((p) => p.text === '표 목 차' || p.text === '그 림 목 차') && /<hp:tbl [^>]*colCnt="3"[\s\S]*?<hp:sz width="(\d+)"/.exec(j.section)?.[1] === String(Math.round((150 * 7200) / 25.4)), '학술지: 그림·표 목차 없음 (투고 형식 유지) · 표 폭 150mm');
  // 기존 원고 호환: 표·그림이 없으면 바이트까지 같음
  const plain = { ...base, docType: '학위논문' as const };
  const same = (x: Uint8Array, y: Uint8Array) => x.length === y.length && x.every((v, i) => v === y[i]);
  ok(same(buildThesisHwpx(plain, when), buildThesisHwpx({ ...plain, figures: [] }, when)) && thesisXml(plain).header === thesisXml({ ...plain, figures: [] }).header, '표·그림이 없으면 기존 출력과 바이트까지 같음');
  {
    const picOnly = thesisXml({ ...d, figures: [figs[1]] }).header;
    const plainH = thesisXml(plain).header;
    const bf = (h: string) => h.match(/<hh:borderFills[\s\S]*?<\/hh:borderFills>/)![0];
    const cnt = (h: string) => Number(/<hh:paraProperties itemCnt="(\d+)"/.exec(h)![1]);
    ok(bf(picOnly) === bf(plainH) && cnt(picOnly) === cnt(plainH) + 1, '그림만 있으면 표 테두리는 추가 안 함 (다음 문단과 함께 문단 모양 1개만 추가)');
  }
}

/* ───────── 17-27. 직접 등록 PDF의 Drive 업로드 ───────── */
async function manualPdfDriveTests() {
  section('17-27. 직접 등록 PDF → Drive: 기존 원문 일괄 업로드 · 출처 구분 · 해시 중복 방지 · 원본 교체·없음 · 미연결·실패 재시도');
  const ftOf = (extra: Record<string, unknown> = {}) => ({ hash: 'txt', fileName: 'paper.pdf', pages: 5, chars: 4000, sections: 3, savedAt: '2026-11-20T00:00:00.000Z', cloud: true, ...extra });
  const mk = (id: string, extra: Record<string, unknown> = {}) => normalizeMaterial({ id, title: `직접 등록 ${id}`, sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', projectId: 'PM', ...extra })!;
  const hex = async (b: Blob) => [...(await b.text())].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').padEnd(64, '0').slice(0, 64);
  const file = (body: string, name: string) => new File([body], name, { type: 'application/pdf' });
  const shaOf = (body: string) => [...body].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').padEnd(64, '0').slice(0, 64);

  // 저장 형식: 새 항목 보존 · 잘못된 값 제거 · 이전 기록은 그대로
  const norm = normalizeMaterial(JSON.parse(JSON.stringify(mk('X', { fulltext: ftOf({ origin: 'manual', pdfSha256: shaOf('%PDF a'), drive: { fileId: 'drive-file-xyz-123', at: '2026-11-30T00:00:00.000Z', message: '' } }) }))))!;
  ok(norm.fulltext!.origin === 'manual' && norm.fulltext!.pdfSha256 === shaOf('%PDF a') && norm.fulltext!.drive?.fileId === 'drive-file-xyz-123', '원문 기록: 출처·PDF 해시·Drive 기록 저장·복원');
  const bad = normalizeMaterial({ ...mk('Y'), fulltext: ftOf({ origin: 'web', pdfSha256: 'zz', drive: { fileId: '../x' } }) })!;
  const legacy = normalizeMaterial({ ...mk('Z'), fulltext: ftOf() })!;
  ok(!bad.fulltext!.origin && !bad.fulltext!.pdfSha256 && !bad.fulltext!.drive && JSON.stringify(Object.keys(legacy.fulltext!)) === JSON.stringify(['hash', 'fileName', 'pages', 'chars', 'sections', 'savedAt', 'cloud']), '잘못된 값 제거 · 이전 원문 기록은 새 항목 없이 그대로');

  // 출처 구분
  const oaSaved = { status: 'saved', provider: 'openalex', doi: '10.1000/oa', driveFileId: 'oa-drive-file-01', driveOk: true, checkedAt: '2026-11-20T00:00:00.000Z' };
  const L1 = mk('L1', { fulltext: ftOf({ fileName: 'l1.pdf' }) }); // 이전 직접 등록 (출처 표시 없음, 확보 기록 없음)
  const OA = mk('OA', { fulltext: ftOf({ origin: 'oa' }), pdfSource: oaSaved });
  const OAold = mk('OAold', { fulltext: ftOf(), pdfSource: oaSaved }); // 이전 공개 원문 확보 (출처 표시 없음)
  const OAx = mk('OAx', { fulltext: ftOf({ origin: 'manual', fileName: 'mine.pdf', pdfSha256: shaOf('%PDF mine') }), pdfSource: oaSaved }); // 공개 원문 자료에 연구자가 다른 PDF를 직접 등록
  ok(isManualFulltext(L1) && !isManualFulltext(OA) && !isManualFulltext(OAold) && isManualFulltext(OAx), '출처 구분: 이전 직접 등록·새 직접 등록은 직접, 공개 원문 확보는 공개 원문');
  ok(pdfDriveState(OAx)!.manual && !pdfDriveState(OAx)!.fileId && pdfDriveState(OA)!.fileId === 'oa-drive-file-01', '공개 원문 자료를 직접 등록 PDF로 바꾸면 옛 공개 원문 Drive 파일을 가리키지 않음');

  // 가짜 Drive: 공개 원문(자료 ID 또는 해시) · 직접 등록(자료 ID '그리고' 해시)
  const files: { id: string; mid: string; sha: string; name: string }[] = [{ id: 'drive-old-version', mid: 'R1', sha: shaOf('%PDF old'), name: 'old' }];
  let failNext = false;
  const manual = driveUploader({
    folder: async () => 'folder-PM',
    find: async (_p, mid, sha) => files.find((f) => f.mid === mid && f.sha === sha)?.id ?? null,
    create: async (name, _b, _p, props) => {
      if (failNext) { failNext = false; throw new Error('Drive 500'); }
      const f = { id: `drive-manual-${files.length}`, mid: props.aiwikiMaterialId, sha: props.aiwikiSha256, name };
      files.push(f);
      return f;
    },
    name: (m, sha) => `${m.title} [${m.id}] ${sha.slice(0, 8)}.pdf`,
  });

  const local = new Map<string, Blob>([
    ['L1', file('%PDF l1', 'l1.pdf')],
    ['L3', file('%PDF l3', 'renamed.pdf')],
    ['N1', file('%PDF n1', 'n1.pdf')],
    ['N3', file('%PDF other', 'n3.pdf')],
    ['R1', file('%PDF new', 'r1.pdf')],
    ['OAx', file('%PDF mine', 'mine.pdf')],
    ['F1', file('%PDF f1', 'f1.pdf')],
  ]);
  const store = new Map<string, Material>([
    ['L1', L1],
    ['L2', mk('L2', { fulltext: ftOf({ fileName: 'l2.pdf' }) })], // 이 기기에 원본 없음
    ['L3', mk('L3', { fulltext: ftOf({ fileName: 'l3.pdf' }) })], // 이 기기 PDF 이름이 다름 (다른 파일일 수 있음)
    ['N1', mk('N1', { fulltext: ftOf({ origin: 'manual', fileName: 'n1.pdf', pdfSha256: shaOf('%PDF n1') }) })],
    ['N3', mk('N3', { fulltext: ftOf({ origin: 'manual', fileName: 'n3.pdf', pdfSha256: shaOf('%PDF n3') }) })], // 기록과 다른 PDF가 이 기기에
    ['R1', mk('R1', { fulltext: ftOf({ origin: 'manual', fileName: 'r1.pdf', pdfSha256: shaOf('%PDF new') }) })], // 원본 교체 (옛 파일 drive-old-version은 Drive에 남아 있음)
    ['OA', OA],
    ['OAx', OAx],
    ['F1', mk('F1', { fulltext: ftOf({ origin: 'manual', fileName: 'f1.pdf', pdfSha256: shaOf('%PDF f1') }) })],
  ]);
  const before = JSON.stringify([...store.values()].map((m) => [m.id, m.fulltext!.hash, m.fulltext!.pages, m.pdfSource ?? null]));
  const deps = (o: { drive?: boolean } = {}): AcquireDeps => ({
    get: (id) => store.get(id),
    update: (id, patch) => store.set(id, normalizeMaterial(JSON.parse(JSON.stringify({ ...store.get(id)!, ...patch })))!),
    check: async () => { throw new Error('공개 원문 탐색은 부르지 않아야 함'); },
    extract: async () => { throw new Error('다시 추출하지 않아야 함'); },
    saveLocal: async () => undefined,
    loadLocal: async (id) => local.get(id),
    sha256: hex,
    ...(o.drive === false ? {} : { manualDrive: manual }),
    now: () => new Date('2026-11-30T09:00:00.000Z'),
  });
  const S = (id: string) => store.get(id)!;

  // Drive 미연결: 원문 그대로, 안내만 (재시도 대상 아님)
  const off = planAcquire([...store.values()], { driveOn: false });
  ok(off.driveRetry.length === 0 && filterAcquire([...store.values()], 'Drive 미업로드').map((m) => m.id).join() === 'L1,L2,L3,N1,N3,R1,OAx,F1' && acquireSummary([...store.values()]).driveMissing === 8, 'Drive 미업로드 목록에 직접 등록 원문 포함 (공개 원문 OA는 이미 저장됨)');
  const plan = planAcquire([...store.values()], { driveOn: true });
  ok(plan.driveRetry.join() === 'L1,L2,L3,N1,N3,R1,OAx,F1' && plan.todo.length === 0, '일괄 업로드 대상: 원문은 있고 Drive 기록이 없는 직접 등록 자료 (다시 등록·추출하지 않음)');
  failNext = false;
  // F1은 업로드 실패 → 다음에 재시도
  const failing = new Set(['F1']);
  const r1 = await runAcquire(plan, { ...deps(), manualDrive: async (m, pdf, sha) => { if (failing.has(m.id)) { failing.delete(m.id); throw new Error('Drive 500'); } return manual(m, pdf, sha); } });
  ok(r1.completed && r1.uploaded === 4 && r1.saved === 0, `업로드 ${r1.uploaded}건 (L1·N1·R1·OAx) · 원문 다시 등록 0건`);
  ok(S('L1').fulltext!.origin === 'manual' && S('L1').fulltext!.pdfSha256 === shaOf('%PDF l1') && !!S('L1').fulltext!.drive?.fileId && !S('L1').pdfSource, '이전 직접 등록: 이 기기 원본으로 업로드 · 기록은 원문 정보에 (공개 원문 기록 없음 그대로)');
  ok(!S('L2').fulltext!.drive?.fileId && S('L2').fulltext!.drive?.message === MANUAL_NO_LOCAL, '이 기기에 원본 없음 → 안내 후 건너뜀');
  ok(!S('L3').fulltext!.drive?.fileId && /파일 이름이 등록된 원문과 달라/.test(S('L3').fulltext!.drive!.message!), '이전 기록: 이 기기 PDF 이름이 다르면 다른 파일일 수 있어 올리지 않음');
  ok(!S('N3').fulltext!.drive?.fileId && /다른 파일/.test(S('N3').fulltext!.drive!.message!), '기록된 해시와 다른 PDF는 올리지 않음 (원본 불일치 방지)');
  ok(S('R1').fulltext!.drive!.fileId !== 'drive-old-version' && files.some((f) => f.id === 'drive-old-version') && files.find((f) => f.id === S('R1').fulltext!.drive!.fileId)!.sha === shaOf('%PDF new'), '원본을 바꾼 자료: 옛 Drive 파일을 재사용·덮어쓰지 않고 새 파일로');
  ok(S('OAx').pdfSource!.driveFileId === 'oa-drive-file-01' && !!S('OAx').fulltext!.drive?.fileId && S('OAx').fulltext!.drive!.fileId !== 'oa-drive-file-01', '공개 원문 기록(pdfSource)은 그대로, 직접 등록 PDF는 따로 기록');
  ok(!S('F1').fulltext!.drive?.fileId && /Drive 업로드 실패/.test(S('F1').fulltext!.drive!.message!) && S('F1').fulltext!.hash === 'txt', '업로드 실패: 원문은 그대로, 실패 안내 (나중에 재시도)');
  ok(files.filter((f) => f.mid !== 'R1' || f.id !== 'drive-old-version').every((f) => /\[[A-Za-z0-9]+\] [0-9a-f]{8}\.pdf$/.test(f.name) || f.id === 'drive-old-version'), 'Drive 파일 이름에 자료 ID·해시 앞 8자');
  ok(JSON.stringify([...store.values()].map((m) => [m.id, m.fulltext!.hash, m.fulltext!.pages, m.id === 'OAx' || m.id === 'OA' ? m.pdfSource ?? null : m.pdfSource ?? null])) === before, '원문 내용·공개 원문 기록은 바뀌지 않음 (Drive 기록만 추가)');

  // 다시 실행: 올린 자료는 다시 올리지 않고, 실패·미보유만
  const filesBefore = files.length;
  const plan2 = planAcquire([...store.values()], { driveOn: true });
  ok(plan2.driveRetry.join() === 'L2,L3,N3,F1', '재실행 대상: 아직 못 올린 자료만');
  const r2 = await runAcquire(plan2, deps());
  ok(r2.uploaded === 1 && !!S('F1').fulltext!.drive?.fileId && files.length === filesBefore + 1, '실패했던 업로드만 재시도 성공');
  // 같은 자료·같은 파일이 Drive에 이미 있으면 그 파일 재사용 (예: 다른 기기에서 먼저 올렸지만 기록 저장 전)
  store.set('F1', normalizeMaterial({ ...S('F1'), fulltext: { ...S('F1').fulltext!, drive: undefined } })!);
  const again = await runAcquire(planAcquire([S('F1')], { driveOn: true }), deps());
  ok(again.uploaded === 1 && files.length === filesBefore + 1 && S('F1').fulltext!.drive!.fileId === files[files.length - 1].id, '같은 자료 ID·같은 해시 파일은 다시 올리지 않고 재사용');

  // 미연결 상태로 직접 등록: 원문 등록은 완료, 안내만 (연결 후 재시도 대상)
  const n = mk('NEW', { fulltext: ftOf({ origin: 'manual', fileName: 'new.pdf', pdfSha256: shaOf('%PDF new2') }) });
  const offRes = await manualDriveUpload(n, file('%PDF new2', 'new.pdf'), { sha256: hex });
  ok(!offRes.uploaded && /미연결/.test(offRes.fulltext.drive!.message!) && offRes.fulltext.hash === 'txt' && needsDrive({ ...n, fulltext: offRes.fulltext }), '등록 시 Drive 미연결: 원문 등록 유지 · 연결 후 업로드 대상');
  const onRes = await manualDriveUpload(n, file('%PDF new2', 'new.pdf'), { sha256: hex, drive: manual });
  ok(onRes.uploaded && !!onRes.fulltext.drive?.fileId && !onRes.fulltext.drive?.message && !needsDrive({ ...n, fulltext: onRes.fulltext }), '등록 시 Drive 연결: 바로 업로드');
  ok(!isManualFulltext({ ...OA }) && planAcquire([OA], { driveOn: true }).driveRetry.length === 0, '공개 원문으로 저장·업로드된 자료는 대상 아님');
}

/* ───────── 17-28. 원본 PDF 다시 연결 ───────── */
async function reattachPdfTests() {
  section('17-28. 원본 PDF 다시 연결: 파일명·쪽수·해시 비교 · 연구자 확인 · 불일치·모호 자동 연결 금지 · 기존 기록 보존 · 저장·조회 오류 구분');
  const shaOf = (body: string) => [...body].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').padEnd(64, '0').slice(0, 64);
  const hex = async (b: Blob) => shaOf(await b.text());
  const ftOf = (extra: Record<string, unknown> = {}) => ({ hash: 'txt', fileName: 'paper.pdf', pages: 10, chars: 5000, sections: 4, savedAt: '2026-11-20T00:00:00.000Z', cloud: true, ...extra });
  const mk = (id: string, extra: Record<string, unknown> = {}) =>
    normalizeMaterial({ id, title: `원문 ${id}`, sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', projectId: 'PR', bib: { author: '홍길동', year: '2021', publisher: '학회' }, keywords: ['AI'], triage: { final: { tier: '핵심', topics: ['이미지'], selected: true, at: '2026-11-21T00:00:00Z' } }, ...extra })!;
  const P = (index: number, name: string, pages: number | null, body: string): PickedPdf => ({ index, name, size: body.length, pages, sha256: shaOf(body) });

  const A = mk('A', { fulltext: ftOf({ fileName: 'a.pdf', pages: 10 }) }); // 이름+쪽수 일치
  const B = mk('B', { fulltext: ftOf({ fileName: 'b.pdf', pages: 12 }) }); // 같은 이름이지만 쪽수 다름 → 불일치
  const C = mk('C', { fulltext: ftOf({ origin: 'manual', fileName: 'c-old-name.pdf', pages: 8, pdfSha256: shaOf('%PDF c') }) }); // 해시 기록 → 이름 달라도 해시로 확정
  const D = mk('D', { fulltext: ftOf({ fileName: 'same.pdf', pages: 9 }) }); // 같은 파일 이름 원문이 둘 → 모호
  const E = mk('E', { fulltext: ftOf({ fileName: 'same.pdf', pages: 9 }) });
  const F = mk('F', { fulltext: ftOf({ fileName: 'renamed-on-disk.pdf', pages: 7 }) }); // 이름 다른 파일만 있음 → 직접 선택
  const G = mk('G', { fulltext: ftOf({ fileName: 'g.pdf', pages: 30 }) }); // 맞는 파일 없음
  const H = mk('H', { fulltext: ftOf({ origin: 'manual', fileName: 'h.pdf', pages: 5, pdfSha256: shaOf('%PDF h-orig') }) }); // 해시가 다른 같은 이름 파일 → 불일치
  const UP = mk('UP', { fulltext: ftOf({ origin: 'manual', fileName: 'up.pdf', drive: { fileId: 'drive-file-uploaded-1', at: '2026-11-30T00:00:00.000Z' } }) }); // 이미 업로드(21건 중 하나)
  const OA = mk('OA', { fulltext: ftOf({ origin: 'oa' }), pdfSource: { status: 'saved', provider: 'openalex', doi: '10.1000/oa', checkedAt: '2026-11-20T00:00:00.000Z' } });
  const all = [A, B, C, D, E, F, G, H, UP, OA];
  const missing = new Set(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'UP', 'OA']);
  const targets = reattachTargets(all, missing);
  ok(targets.map((m) => m.id).join() === 'A,B,C,D,E,F,G,H', '다시 연결 대상: 직접 등록 · Drive 미업로드 · 이 기기 원본 없음 (업로드 완료·공개 원문 제외)');
  ok(reattachTargets(all, new Set(['A'])).map((m) => m.id).join() === 'A', '이 기기에 원본이 있는 자료는 대상 아님 (Drive 업로드만 다시로)');

  const files = [
    P(0, 'a.pdf', 10, '%PDF a'),
    P(1, 'b.pdf', 11, '%PDF b'),
    P(2, 'c-new-name.pdf', 8, '%PDF c'),
    P(3, 'same.pdf', 9, '%PDF same1'),
    P(4, 'Same.PDF', 9, '%PDF same2'),
    P(5, 'disk-name.pdf', 7, '%PDF f'),
    P(6, 'h.pdf', 5, '%PDF h-other'),
    P(7, 'broken.pdf', null, '%PDF broken'),
    P(8, 'extra.pdf', 99, '%PDF extra'),
  ];
  const { rows, unused } = matchPdfFiles(targets, files);
  const R = (id: string) => rows.find((r) => r.materialId === id)!;
  ok(R('A').status === 'match' && R('A').fileIndex === 0, '파일 이름·쪽수 일치 → 연결 제안');
  ok(R('B').status === 'mismatch' && R('B').fileIndex === undefined && R('B').candidates.length === 0 && /쪽수 다름/.test(R('B').reasons.join()), '같은 이름이지만 쪽수 다름 → 불일치 (연결 불가)');
  ok(R('C').status === 'match' && R('C').fileIndex === 2 && R('C').reasons.includes('원본 해시 일치'), '기록된 해시와 같은 파일 → 이름이 달라도 같은 원본으로 확정');
  ok(R('D').status === 'ambiguous' && R('E').status === 'ambiguous' && R('D').fileIndex === undefined && R('D').candidates.join() === '3,4', '같은 이름 원문·파일이 여럿 → 모호 (자동 연결 안 함, 쪽수 맞는 파일만 후보)');
  ok(R('F').status === 'choose' && R('F').fileIndex === undefined && R('F').candidates.join() === '5', '이름이 다른 파일만 있음 → 쪽수가 맞는 파일을 연구자가 직접 선택');
  ok(R('G').status === 'none' && R('G').candidates.length === 0, '맞는 파일 없음');
  ok(R('H').status === 'mismatch' && /해시/.test(R('H').reasons.join()), '같은 이름이지만 기록된 해시와 다름 → 불일치');
  ok(unused.join() === '1,6,7,8' && !canLink(A.fulltext!, files[7]).ok, '어느 원문에도 맞지 않는 파일 (쪽수 읽기 실패 포함)은 따로 표시');

  // 연결 실행: 연구자가 확인한 짝만
  const blobs = ['%PDF a', '%PDF b', '%PDF c', '%PDF same1', '%PDF same2', '%PDF f', '%PDF h-other', '%PDF broken', '%PDF extra'].map((b, i) => new File([b], files[i].name, { type: 'application/pdf' }));
  const store = new Map<string, Material>(all.map((m) => [m.id, m]));
  const before = JSON.stringify(all.map((m) => [m.id, m.title, m.bib, m.triage, m.keywords, m.fulltext!.hash, m.fulltext!.pages, m.fulltext!.chars, m.fulltext!.sections]));
  const driveFiles: { id: string; mid: string; sha: string }[] = [];
  const drive = driveUploader({
    folder: async () => 'folder-PR',
    find: async (_p, mid, sha) => driveFiles.find((f) => f.mid === mid && f.sha === sha)?.id ?? null,
    create: async (_n, _b, _p, props) => { const f = { id: `drive-re-${driveFiles.length}`, mid: props.aiwikiMaterialId, sha: props.aiwikiSha256 }; driveFiles.push(f); return f; },
    name: (m, sha) => `${m.id} ${sha.slice(0, 8)}.pdf`,
  });
  const saved = new Map<string, Blob>();
  const savePdfFake = async (id: string, pdf: Blob) => (id === 'F' ? { ok: false as const, reason: '브라우저 저장 공간이 부족합니다.' } : (saved.set(id, pdf), { ok: true as const }));
  const update = (id: string, patch: { fulltext: FullTextInfo }) => store.set(id, normalizeMaterial(JSON.parse(JSON.stringify({ ...store.get(id)!, ...patch })))!);
  const res = await reattachAndUpload(
    [
      { material: A, file: blobs[0], picked: files[0] },
      { material: C, file: blobs[2], picked: files[2] },
      { material: D, file: blobs[3], picked: files[3] }, // 연구자가 모호한 행에서 직접 고름
      { material: F, file: blobs[5], picked: files[5] }, // 이름 다른 파일을 직접 고름 (보관 실패 가정)
      { material: B, file: blobs[1], picked: files[1] }, // 불일치 — 화면에서 막히지만 엔진에서도 다시 확인
      { material: UP, file: blobs[0], picked: files[0] }, // 이미 업로드 — 재처리 안 함
    ],
    { savePdf: savePdfFake, sha256: hex, drive, update, now: () => new Date('2026-11-30T10:00:00.000Z') },
  );
  ok(res.linked.join() === 'A,C,D,F' && res.uploaded.join() === 'A,C,D,F', '확인한 짝만 연결·Drive 업로드 (모호·이름 다른 파일도 연구자가 고른 것만)');
  ok(res.skipped.map((s) => s.id).join() === 'B,UP' && /쪽수 다름/.test(res.skipped[0].reason), '불일치·이미 업로드된 자료는 엔진에서도 다시 막음 (업로드 완료 21건 재처리 없음)');
  ok(res.saveFailed.length === 1 && res.saveFailed[0].id === 'F' && /저장 공간/.test(res.saveFailed[0].reason) && !!store.get('F')!.fulltext!.drive?.fileId, '이 기기 보관 실패는 따로 알리고, Drive 업로드는 고른 파일로 진행');
  ok(store.get('A')!.fulltext!.origin === 'manual' && store.get('A')!.fulltext!.pdfSha256 === shaOf('%PDF a') && saved.has('A') && store.get('D')!.fulltext!.pdfSha256 === shaOf('%PDF same1'), '연결 기록: 출처·원본 해시·Drive 파일 · 이 기기에 원본 보관');
  ok(JSON.stringify(all.map((m) => { const x = store.get(m.id)!; return [x.id, x.title, x.bib, x.triage, x.keywords, x.fulltext!.hash, x.fulltext!.pages, x.fulltext!.chars, x.fulltext!.sections]; })) === before && store.get('UP')!.fulltext!.drive?.fileId === 'drive-file-uploaded-1', '원문 텍스트·서지·분류·선택·키워드 그대로 · 업로드 완료 자료 기록 그대로');
  ok(planAcquire([...store.values()], { driveOn: true }).driveRetry.join() === 'B,E,G,H,OA', '연결한 자료는 업로드 대상에서 빠지고 남은 것만 (Drive 기록 없는 공개 원문 OA는 기존대로 대상)');
  // 다시 연결해도 같은 파일이면 Drive에 새로 만들지 않음 (같은 자료 ID·해시 재사용)
  const n0 = driveFiles.length;
  const again = await reattachAndUpload([{ material: { ...A, fulltext: { ...A.fulltext! } }, file: blobs[0], picked: files[0] }], { savePdf: savePdfFake, sha256: hex, drive, update });
  ok(again.uploaded.length === 1 && driveFiles.length === n0, '같은 자료·같은 파일은 Drive에 다시 만들지 않음 (기존 중복 방지 유지)');
  // Drive 미연결: 이 기기에만 연결, 업로드는 나중에
  const offline = await reattachAndUpload([{ material: G, file: new File(['%PDF g'], 'g.pdf'), picked: P(0, 'g.pdf', 30, '%PDF g') }], { savePdf: savePdfFake, sha256: hex, update });
  ok(offline.linked.join() === 'G' && offline.uploaded.length === 0 && /미연결/.test(store.get('G')!.fulltext!.drive!.message!) && saved.has('G'), 'Drive 미연결: 원본은 이 기기에 연결, 연결 후 Drive 업로드만 다시');

  // 원본 없음 · 읽기 오류 구분
  const lk = mk('LK', { fulltext: ftOf({ fileName: 'lk.pdf' }) });
  const lkStore = new Map<string, Material>([['LK', lk], ['NO', mk('NO', { fulltext: ftOf({ fileName: 'no.pdf' }) })]]);
  const lkDeps: AcquireDeps = {
    get: (id) => lkStore.get(id),
    update: (id, patch) => lkStore.set(id, normalizeMaterial(JSON.parse(JSON.stringify({ ...lkStore.get(id)!, ...patch })))!),
    check: async () => { throw new Error('호출 안 함'); },
    extract: async () => { throw new Error('호출 안 함'); },
    saveLocal: async () => undefined,
    loadLocal: async (id) => { if (id === 'LK') throw new Error('저장소를 열 수 없음'); return undefined; },
    sha256: hex,
    manualDrive: drive,
  };
  await runAcquire(planAcquire([...lkStore.values()], { driveOn: true }), lkDeps);
  ok(lkStore.get('LK')!.fulltext!.drive!.message!.startsWith(MANUAL_LOOKUP_ERROR) && lkStore.get('NO')!.fulltext!.drive!.message === MANUAL_NO_LOCAL && /원본 PDF 다시 연결/.test(MANUAL_NO_LOCAL), '원본 읽기 오류와 원본 없음을 구분해 안내 (없음은 다시 연결로)');
  ok((await ensurePersistentStorage()) === 'unsupported' && /영구 저장/.test(PERSIST_DENIED), '영구 저장 요청 (지원하지 않는 환경은 unsupported로 안전하게)');
}

(async () => {
  await storageTests();
  await backupTests();
  await planTests();
  await markdownTests();
  citationTests();
  recoveryAckTests();
  citeCheckTests();
  await footnoteTests();
  saveHistoryTests();
  await saveLoopTests();
  await templateTests();
  await templateOutputTests();
  await coverFitTests();
  await clipTests();
  bibSearchTests();
  await youtubeTests();
  await fulltextTests();
  synthVizTests();
  writingLinkTests();
  await hwpxFigureTests();
  await manualPdfDriveTests();
  await reattachPdfTests();
  await outputLimitTests();
  researchStepTests();
  referenceOrderTests();
  privacyTests();
  pdfViewerTests();
  driveMatchTests();
  ocrTests();
  integrationTests();
  formatAndPagesTests();
  await finalCheckTests();
  releasePrepTests();
  privacyFinalTests();
  uiComponentTests();
  sidebarHeaderTests();
  chapterWorkspaceTests();
  screensRefineTests();
  responsiveA11yTests();
  console.log(`\n${failed ? '실패' : '모두 통과'}: ${passed}건 통과, ${failed}건 실패`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

/** 17-29. 출력 상한 초과: 실패한 비교 카드 묶음만 분할 재시도 · 주제별·최종은 상한 상향 · 체크포인트 보존 · 이어서 실행 · 비용 안내 (모의 응답, AI 호출 없음) */
async function outputLimitTests() {
  section('17-29. 출력 상한 초과 대응: 분할 재시도 · 상한 상향 · 체크포인트 · 이어서 실행 · 추가 비용');
  const overflow = (outputTokens: number) => Object.assign(new Error('응답이 길어 중간에 끊겼습니다. 범위를 줄여 다시 시도해 주세요.'), { code: 'max_tokens', usage: { inputTokens: 1000, outputTokens } });
  ok(isOutputLimit(overflow(1)) && isOutputLimit(new Error('응답이 길어 중간에 끊겼습니다. 범위를 줄여 다시 시도해 주세요.')) && !isOutputLimit(new Error('API 오류')), '출력 초과 인식 (code · 이전 서버 문구) · 다른 오류와 구분');
  eq(limitUsage(overflow(500)), { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 }, '끊긴 요청 사용량 읽기');
  ok(raisedLimit(8000) === 16000 && raisedLimit(20000) === MAX_OUTPUT_TOKENS && raisedLimit(MAX_OUTPUT_TOKENS) === null, '상한은 두 배씩, 서버 상한(32,000)까지');

  // 비교 카드: 실제 상황과 같은 29건 → 8+8+8+5 (4회)
  const P = normalizeProject({ id: 'PO', name: '출력 초과', topic: 'AI 미디어 큐레이션', keywords: ['AI'], defaultView: '가'.repeat(4100), createdAt: '2026-01-01T00:00:00.000Z' })!;
  const ABS = '이 연구의 목적은 AI 미디어 큐레이션의 교육 효과를 검증하는 것이다. 대학생 120명을 대상으로 실험을 실시하였다.';
  const ms = Array.from({ length: 29 }, (_, i) => normalizeMaterial({ id: `o${i}`, title: `출력 자료 o${i}`, sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', projectId: 'PO', abstract: `${ABS} ${i}` })!);
  const plan = planCompare(ms, P, 'claude-sonnet-5-5', DEFAULT_COST, new Map());
  ok(plan.batches.map((b) => b.length).join('+') === '8+8+8+5' && plan.calls.every((c, i) => c.maxOutputTokens === compareMaxTokens(plan.batches[i].length)), '29건 → 4회, 계획의 출력 상한 = 실행 상한');
  ok(compareMaxTokens(8) >= 8 * 1400 && compareMaxTokens(8) <= MAX_OUTPUT_TOKENS, `8건 묶음 출력 상한 ${compareMaxTokens(8)} (이전 5,900) — 생각 토큰 포함 여유`);
  const titles = (q: { content: string }) => [...q.content.matchAll(/제목: 출력 자료 (o\d+)/g)].map((m) => m[1]);
  const reply = (q: { content: string }) => ({ data: { results: titles(q).map((_, i) => ({ id: String(i), fields: [{ field: 'purpose', text: '목적', basis: 'stated', quote: '이 연구의 목적은 AI 미디어 큐레이션의 교육 효과를 검증하는 것이다.', section: '초록', supports: 'supports' }] })) }, model: 'claude-sonnet-5-5' });
  // (1) 5건 이상 묶음은 끊김 → 그 묶음만 반으로 나눠 다시 (끝난 묶음은 다시 부르지 않음)
  const sent: { ids: string[]; max: number }[] = [];
  const store = new Map(ms.map((m) => [m.id, m]));
  const r1 = await runCompare(P, plan, ms, {
    model: 'claude-sonnet-5-5',
    generate: async (q) => { const ids = titles(q); sent.push({ ids, max: q.maxTokens }); if (ids.length > 4) throw overflow(q.maxTokens); return reply(q); },
    onBatch: (cards) => cards.forEach((c, id) => store.set(id, { ...store.get(id)!, compare: c })),
  });
  ok(r1.completed && [...store.values()].every((m) => m.compare?.fields.purpose?.basis === 'stated'), '끊긴 묶음은 나눠 다시 요청해 29건 모두 카드 완성 (대상 30편 범위 유지)');
  ok(sent.filter((s) => s.ids.length > 4).length === 4 && r1.retries === 8 && sent.length === 12, `끊긴 묶음 4개만 반으로 나눔 (추가 호출 ${r1.retries}회, 총 ${sent.length}회)`);
  ok(sent.every((s) => s.max === compareMaxTokens(s.ids.length)), '나눈 조각은 그 크기에 맞는 상한으로 요청');
  const flat = sent.filter((s) => s.ids.length <= 4).flatMap((s) => s.ids);
  ok(flat.length === 29 && new Set(flat).size === 29, '성공한 요청에 각 자료가 정확히 한 번 (누락·중복 없음)');
  ok(r1.wasted.length === 4 && r1.wasted.every((u) => u.inputTokens === 1000), '끊긴 요청 사용량 기록 (비용 안내용)');
  // (2) 1건까지 나눠도 끊기면 상한을 늘려 다시, 서버 상한에서도 끊기면 멈춤 — 끝난 카드는 보존, 다음 실행은 남은 자료만
  const st2 = new Map(ms.map((m) => [m.id, m]));
  const maxes: number[] = [];
  const r2 = await runCompare(P, plan, ms, {
    model: 'claude-sonnet-5-5',
    generate: async (q) => { const ids = titles(q); if (ids.includes('o5')) { if (ids.length === 1) maxes.push(q.maxTokens); throw overflow(q.maxTokens); } return reply(q); },
    onBatch: (cards) => cards.forEach((c, id) => st2.set(id, { ...st2.get(id)!, compare: c })),
  });
  ok(!r2.completed && r2.reason === 'error' && /출력 상한/.test(r2.message!) && /남은 자료만/.test(r2.message!), '1건도 상한에서 끊기면 잘라 쓰지 않고 멈춤 · 이어서 실행 안내');
  eq(maxes, [compareMaxTokens(1), compareMaxTokens(1) * 2, compareMaxTokens(1) * 4, compareMaxTokens(1) * 8, MAX_OUTPUT_TOKENS], '1건 상한: 두 배씩 서버 상한까지');
  const done2 = [...st2.values()].filter((m) => m.compare).map((m) => m.id);
  eq(done2, ['o0', 'o1', 'o2', 'o3', 'o4'], '멈추기 전 끝난 카드(체크포인트)는 저장됨');
  const re = planCompare([...st2.values()], P, 'claude-sonnet-5-5', DEFAULT_COST, new Map());
  ok(re.reused.length === 5 && re.batches.flat().length === 24 && !re.batches.flat().some((b) => done2.includes(b.id)), '이어서 실행: 완료 카드 5건 재사용, 남은 24건만 계획');
  const r3 = await runCompare(P, re, [...st2.values()], { model: 'claude-sonnet-5-5', generate: async (q) => reply(q), onBatch: (cards) => cards.forEach((c, id) => st2.set(id, { ...st2.get(id)!, compare: c })) });
  ok(r3.completed && r3.retries === 0 && [...st2.values()].every((m) => m.compare), '이어서 실행으로 나머지 완료');
  // (3) 다른 오류는 나누지 않고 그대로 멈춤 (추가 비용 없음)
  let n4 = 0;
  const r4 = await runCompare(P, plan, ms, { model: 'claude-sonnet-5-5', generate: async () => { n4++; throw new Error('API 오류'); }, onBatch: () => undefined });
  ok(!r4.completed && r4.message === 'API 오류' && n4 === 1 && r4.retries === 0, '출력 초과가 아닌 오류는 다시 요청하지 않음');
  // (4) 중단 신호가 오면 나눈 조각을 더 보내지 않음
  const ac = new AbortController();
  let n5 = 0;
  const r5 = await runCompare(P, plan, ms, { model: 'claude-sonnet-5-5', signal: ac.signal, generate: async (q) => { n5++; ac.abort(); throw overflow(q.maxTokens); }, onBatch: () => undefined });
  ok(!r5.completed && r5.reason === 'stopped' && n5 === 1, '중단하면 분할 재시도도 하지 않음');

  // 주제별·최종: 묶음을 나누지 않고 같은 입력으로 상한만 늘려 다시
  const PS = normalizeProject({ id: 'PS2', name: '종합 초과', topic: 'AI 미디어 큐레이션', keywords: ['AI'], defaultView: '가'.repeat(4100), triageTopics: ['이미지', '영상'], createdAt: '2026-01-01T00:00:00.000Z' })!;
  const tri = (topics: string[]) => ({ ai: { tier: '핵심', score: 80, topics, reason: 'r', basis: 'abstract', key: 'k', viewHash: 'v', at: '2026-11-20T00:00:00Z' } });
  const SABS = (i: string) => `본 연구는 이미지 큐레이션 수업 ${i}의 효과를 분석하였다. 학습자 몰입이 높아졌다.`;
  const targets = ['s1', 's2', 's3'].map((id, i) => normalizeMaterial({ id, title: `종합 자료 ${id}`, sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', projectId: 'PS2', abstract: SABS(id), triage: tri([i ? '영상' : '이미지']) })!);
  const doc0 = newSynthesisDoc(PS, targets, 'claude-sonnet-5-5', 'synO', new Date('2026-11-30T00:00:00Z'));
  const log: { step: string; max: number; content: string }[] = [];
  const gen = (rule: (step: string, max: number) => boolean): TriageGenerate => async (q) => {
    const step = q.content.includes('주제별 분석 결과') ? 'final' : (q.content.match(/주제 묶음 '([^']+)'/) ?? [])[1];
    log.push({ step, max: q.maxTokens, content: q.content });
    if (rule(step, q.maxTokens)) throw overflow(q.maxTokens);
    if (step === 'final') return { data: { claims: [{ section: 'overview', text: '종합 개요', kind: 'inference', basis: 'papers', evidence: [], from: [] }] }, model: 'claude-sonnet-5-5', usage: { inputTokens: 100, outputTokens: 50 } };
    const id = (q.content.match(/<자료 id="([^"]+)">/) ?? [])[1];
    return { data: { commonalities: [{ text: `공통 ${id}`, kind: 'supported', basis: 'papers', evidence: [{ materialId: id, quote: '학습자 몰입이 높아졌다.', supports: 'supports' }] }], differences: [], trends: [], gaps: [] }, model: 'claude-sonnet-5-5', usage: { inputTokens: 100, outputTokens: 50 } };
  };
  let rev = 0;
  const saved: SynthesisDoc[] = [];
  const save = async (d: SynthesisDoc) => { rev++; const s = { ...d, revision: rev }; saved.push(s); return s; };
  const costOf = (u: { inputTokens: number; outputTokens: number }) => (u.inputTokens + u.outputTokens) / 1_000_000;
  const s1 = await runSynthesis(PS, targets, doc0, { generate: gen((step, max) => step === '영상' && max < TOPIC_OUT_TOKENS * 2), save, cost: DEFAULT_COST, costOf });
  const video = log.filter((l) => l.step === '영상');
  ok(s1.completed && s1.retries === 1 && video.map((l) => l.max).join() === `${TOPIC_OUT_TOKENS},${TOPIC_OUT_TOKENS * 2}`, '주제별: 끊기면 상한을 두 배로 늘려 다시 (1회 추가)');
  ok(video[0].content === video[1].content && (video[0].content.match(/<자료 id=/g) ?? []).length === 2, '주제 묶음은 나누지 않고 같은 입력 그대로 (묶음 안 비교 범위·품질 유지)');
  ok(s1.doc.topicResults.find((t) => t.topic === '영상')!.materialIds.length === 2 && s1.doc.status === 'done', '주제 결과는 묶음 전체 기준으로 저장');
  ok(Math.abs(s1.doc.usage!.inputTokens - (1000 + 3 * 100)) < 1e-9 && s1.doc.usage!.outputTokens === TOPIC_OUT_TOKENS + 3 * 50, '끊긴 요청 사용량도 사용 비용에 합산');
  // 최종: 서버 상한에서도 끊기면 멈추고 주제별 체크포인트 보존 → 이어서 실행은 최종만
  log.length = 0; saved.length = 0; rev = 0;
  const s2 = await runSynthesis(PS, targets, doc0, { generate: gen((step) => step === 'final'), save, cost: DEFAULT_COST, costOf });
  const finals = log.filter((l) => l.step === 'final').map((l) => l.max);
  eq(finals, [FINAL_OUT_TOKENS, FINAL_OUT_TOKENS * 2], `최종: ${FINAL_OUT_TOKENS} → ${MAX_OUTPUT_TOKENS}까지 늘려 다시`);
  ok(!s2.completed && s2.reason === 'error' && /이어서 실행/.test(s2.message!) && s2.retries === 1, '최종이 상한에서도 끊기면 잘라 쓰지 않고 멈춤 · 이어서 실행 안내');
  const last = saved[saved.length - 1];
  ok(last.progress.topics.done.length === 2 && !last.progress.final && last.status === 'partial' && last.usage!.inputTokens >= 2000, '주제별 결과·끊긴 요청 사용량은 저장되고 최종 전 상태로 남음');
  const rp = planSynthesis(PS, targets, s2.doc, DEFAULT_COST);
  ok(rp.pendingGroups.length === 0 && rp.calls.length === 1 && rp.calls[0].label === '최종 종합', '이어서 실행 계획: 최종 1회만 (주제별 다시 부르지 않음)');
  log.length = 0;
  const s3 = await runSynthesis(PS, targets, s2.doc, { generate: gen(() => false), save, cost: DEFAULT_COST, costOf });
  ok(s3.completed && log.map((l) => l.step).join() === 'final' && s3.doc.status === 'done', '이어서 실행으로 최종만 완료');
  // 비용 안내: 최악의 경우 추가 비용 어림
  const calls = [...plan.calls, ...planSynthesis(PS, targets, doc0, DEFAULT_COST).calls];
  const base = estimate('claude-sonnet-5-5', calls, DEFAULT_COST).maxUsd;
  ok(overflowReserveUsd('claude-sonnet-5-5', calls, DEFAULT_COST) > base, '출력 초과 시 추가 비용(최대) 어림은 계획 비용보다 큼 (끊긴 요청 + 다시 요청)');
}

/** 17-30. 연구 절차 5단계 메뉴: 순서 · 예전 주소 호환 · 메뉴 표시 · 설계 필드 보존 */
function researchStepTests() {
  section('17-30. 연구 절차 5단계: 설계 → 수집·조사 → 분석 → 챕터 집필 → 통합 집필 · 예전 주소 호환');
  eq(NAV.filter((n) => n.step).map((n) => `${n.step}:${n.key}`), ['1:design', '2:collect', '3:analysis', '4:writing', '5:compose'], '메뉴 5단계 순서');
  eq(NAV.filter((n) => n.step).map((n) => n.label), ['설계', '자료 수집 · 조사', '자료 분석', '챕터 집필', '통합 집필'], '메뉴 이름');
  for (const h of ['collect', 'library', 'analysis', 'writing', 'references', 'settings', 'dashboard', 'design', 'compose', 'home'])
    ok(pageOfHash(`#${h}`) === h, `예전·새 주소 #${h} 그대로 열림`);
  ok(pageOfHash('') === 'home' && pageOfHash('#없는화면') === 'home', '빈 주소·모르는 주소 → 시작하기');
  eq(LEGACY_PAGES.map((p) => navKeyOf(p)), ['collect', 'settings', 'collect'], '예전 주소의 메뉴 표시: 라이브러리·서지정보 → 자료 수집·조사, 대시보드 → 연구 설정');
  ok(navKeyOf('writing') === 'writing' && navKeyOf('compose') === 'compose' && navKeyOf('design') === 'design', '새 단계는 자기 메뉴에 표시');
  const base = { id: 'pq', name: '연구', topic: 't', keywords: ['k'], overview: '목적', defaultView: '관점', createdAt: '2026-01-01T00:00:00.000Z' };
  ok(normalizeProject({ ...base, questions: '연구 문제 1\n연구 문제 2' })!.questions === '연구 문제 1\n연구 문제 2', '설계: 연구 문제 저장·복원');
  const old = normalizeProject(base)!;
  ok(!('questions' in old) && old.overview === '목적' && old.defaultView === '관점', '연구 문제가 없던 기존 프로젝트는 그대로 (빈 필드 추가 없음)');
}


/** 17-31. 참고문헌 유형별 정렬 · 미리보기=HWPX 기준 통일 · 표·그림 목차 번호순 */
function referenceOrderTests() {
  section('17-31. 참고문헌 유형별 묶음(학위→학술지→단행본→웹) · 출력 기준 통일 · 표·그림 목차 번호순');
  const mk = (id: string, type: string | undefined, author: string, year: string, extra: Record<string, unknown> = {}, bib: Record<string, unknown> = {}) =>
    normalizeMaterial({ id, title: `제목 ${id}`, sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', projectId: 'PR',
      bib: { ...(type ? { type } : {}), author, authors: [author], year, publisher: '출판사', container: '학술지', volume: '1', pages: '1-10', degree: '석사', url: 'https://example.org/x', ...bib }, ...extra })!;
  const ms = [
    mk('w1', 'web', '하웹', '2023'),
    mk('j2', 'journal', '나학술', '2022'),
    mk('b1', 'book', '가단행', '2020'),
    mk('t1', 'thesis', '다학위', '2021'),
    mk('j1', 'journal', '가학술', '2019'),
    mk('j3', 'journal', 'Kim, Minji', '2018'),
    mk('r1', 'report', '라보고', '2017'),
    mk('v1', 'video', '마영상', '2024'),
    mk('c1', 'chapter', '바편저', '2016', {}, { editors: ['편집자'] }),
  ];
  ok(ms.every((m) => checkBib(m).complete), '시험 자료 서지 완성');
  const g = groupReferences(ms, 'APA 7');
  eq(g.map((x) => x.label), ['학위논문', '학술지논문', '단행본', '웹자료', '편저 수록 장', '보고서·기관 자료', '영상 자료'], '유형 순서: 학위논문 → 학술지논문 → 단행본 → 웹자료, 그 밖의 유형은 자기 소제목으로 뒤에');
  eq(g.find((x) => x.label === '학술지논문')!.items.map((m) => m.id), sortForStyle(ms.filter((m) => m.bib?.type === 'journal'), 'APA 7').map((m) => m.id), '유형 안은 기존 인용 양식의 저자명·연도순');
  eq(g.reduce((n, x) => n + x.items.length, 0), ms.length, '어떤 유형도 빠지지 않음 (강제 변환 없음)');
  eq(groupReferences([ms[0], ms[1]], 'APA 7').map((x) => x.label), ['학술지논문', '웹자료'], '빈 유형 소제목 생략');
  ok(REF_GROUP_ORDER.length === 7, '기존 서지 유형 7종 모두 소제목이 있음');
  // 출력 기준: 본문 인용 ∪ 포함 표시, 서지 완성만 · 설정은 바꾸지 않음
  const cited = mk('cA', 'journal', '홍길동', '2020');
  const marked = mk('mB', 'book', '이몽룡', '2019', { citationIncluded: true });
  const markedBad = mk('mC', 'journal', '성춘향', '2018', { citationIncluded: true }, { volume: '' });
  const citedBad = mk('cD', 'journal', '변학도', '2017', {}, { pages: '' });
  const basisOnly = mk('bE', 'journal', '방자', '2016');
  const pool = [cited, marked, markedBad, citedBad, basisOnly];
  const chapters = [{ id: 'c1', title: 'Ⅰ. 서론', sections: [], text: '선행연구(홍길동, 2020)와 변학도(2017)를 검토한다.' }];
  const before = JSON.stringify(pool);
  const plan = planReferences({ materials: pool, chapters, basisIds: new Set(['bE', 'cA']), grouped: true });
  eq(plan.included.map((m) => m.id).sort(), ['cA', 'mB'], '목록 = 본문 인용(서지 완성) + 포함 표시(서지 완성)');
  eq(plan.pending.map((p) => `${p.material.id}:${p.issue}`).sort(), ['cD:본문 인용 · 서지 미완성', 'mC:포함 설정 · 서지 미완성'], '불완전 서지는 목록에서 빼고 경고 (본문 인용·포함 설정 구분)');
  eq(plan.citedNotMarked.map((m) => m.id), ['cA'], '본문 인용됐지만 포함 표시 없는 자료 안내');
  eq(plan.basisOnly.map((m) => m.id), ['bE'], '근거 자료지만 인용·표시 모두 없는 자료는 빼고 안내');
  ok(JSON.stringify(pool) === before && !cited.citationIncluded, '참고문헌 포함 표시·서지정보는 자동으로 바꾸지 않음');
  eq(plan.groups.map((x) => x.label), ['학술지논문', '단행본'], '학위논문 출력: 유형별 소제목');
  const jplan = planReferences({ materials: pool, chapters, basisIds: new Set(), grouped: false });
  ok(jplan.groups.length === 1 && jplan.groups[0].label === '' && jplan.included.map((m) => m.id).join() === sortForStyle([cited, marked], 'APA 7').map((m) => m.id).join(), '학술지 원고: 소제목 없이 기존처럼 저자명·연도순 (APA 7 유지)');
  const rep = checkCitations(chapters, pool, new Set(plan.included.map((m) => m.id)), new Set(pool.map((m) => m.id)));
  ok(rep.citedNotInRefs.length === 1 && rep.citedNotInRefs[0].material.id === 'cD' && rep.citedNotInRefs[0].reason === '서지 미완성', '인용 점검도 같은 목록 기준 (인용됐는데 빠진 자료 = 서지 미완성)');
  // HWPX: 학위논문은 유형별 소제목 + 항목, 학술지는 이전과 같은 평면 목록
  const docBase = { degree: '석사', titleKo: '제목', subtitle: '', titleEn: '', department: '학과', departmentEn: '', student: '홍길동', studentEn: '', advisor: '지도', year: '2026', month: '12', chapters: [{ title: 'Ⅰ. 서론', text: '본문' }] } as unknown as ThesisDoc;
  const texts = (xml: string) => [...xml.matchAll(/<hp:t>([^<]*)<\/hp:t>/g)].map((m) => m[1]);
  const th = texts(thesisXml({ ...docBase, docType: '학위논문', references: ['가 2019', '나 2020'], referenceGroups: [{ heading: '학술지논문', items: ['가 2019'] }, { heading: '단행본', items: ['나 2020'] }] }).section);
  const at = th.lastIndexOf('참 고 문 헌');
  eq(th.slice(at + 1, at + 5), ['학술지논문', '가 2019', '단행본', '나 2020'], 'HWPX 학위논문: 유형별 소제목 → 항목');
  const flat = texts(thesisXml({ ...docBase, docType: '학위논문', references: ['가 2019', '나 2020'] }).section);
  eq(flat.slice(flat.lastIndexOf('참 고 문 헌') + 1, flat.lastIndexOf('참 고 문 헌') + 3), ['가 2019', '나 2020'], '소제목 정보가 없으면 이전과 같은 출력 (기존 원고 호환)');
  const jx = texts(thesisXml({ ...docBase, docType: '학술지논문', references: ['가 2019', '나 2020'] }).section);
  eq(jx.slice(jx.lastIndexOf('참고문헌') + 1, jx.lastIndexOf('참고문헌') + 3), ['가 2019', '나 2020'], 'HWPX 학술지: 기존 평면 목록 유지');
  // 표·그림 목차 순서
  const f = (label: string, chapter: number) => ({ kind: '표' as const, label, caption: label, chapter, source: '' });
  eq(figureListOrder([f('표 Ⅲ-1', 2), f('표 Ⅱ-2', 1), f('표 Ⅰ-1', 0), f('표 Ⅱ-1', 1), f('표 Ⅱ-10', 1)]).map((x) => x.label), ['표 Ⅰ-1', '표 Ⅱ-1', '표 Ⅱ-2', '표 Ⅱ-10', '표 Ⅲ-1'], '표 목차: 장 순서 → 번호순 (10은 2 뒤)');
  eq(figureListOrder([f('표 3', 2), f('표 1', 0), f('표 2', 1)]).map((x) => x.label), ['표 1', '표 2', '표 3'], '장 번호 없는 번호도 번호순');
}


/** 17-32. 개인정보처리방침: 로그인 전후 같은 주소 · 푸터 링크 · 실제 코드와 문서 일치 (원문 대조, 화면 실행 없음) */
function privacyTests() {
  section('17-32. 개인정보처리방침: #privacy · 푸터 링크 · 실제 처리 방식과 문서 일치');
  // cjs 번들로 실행되므로 저장소 루트(npm run 위치) 기준으로 읽는다
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
  ok(pageOfHash('#privacy') === 'privacy' && EXTRA_PAGES.includes('privacy') && !NAV.some((n) => n.key === 'privacy'), '#privacy 주소로 열림 (메뉴 밖 화면)');
  ok(navKeyOf('privacy') === 'privacy', '방침 화면에서는 단계 메뉴가 켜지지 않음');
  const footer = read('src/components/Footer.tsx');
  ok(footer.includes('href="#privacy"') && footer.includes('>개인정보처리방침</a>') && footer.includes('© 2026 이수연') && footer.includes('한국외국어대학교 일반대학원 한중문화학과'), '푸터: 개인정보처리방침 링크 추가 · 기존 제작자 정보 유지');
  const app = read('src/App.tsx');
  const guest = read('src/components/GuestApp.tsx');
  ok(/page === 'privacy' && <Privacy \/>/.test(app) && /page === 'privacy' \? <Privacy \/>/.test(guest) && /<Footer \/>/.test(app) && /<Footer \/>/.test(guest), '로그인 전(소개 화면)·로그인 후 모두 방침 화면과 푸터 링크');
  const doc = read('src/pages/Privacy.tsx');
  for (const s of ['Google', 'Supabase', 'Google Drive', 'Anthropic', 'KCI', 'OpenAlex', 'Vercel', 'IndexedDB', 'localStorage', 'sessionStorage']) ok(doc.includes(s), `방침에 ${s} 반영`);
  // 문서의 설명이 실제 코드와 같은지
  const drive = read('src/lib/drive.ts');
  ok(drive.includes('auth/drive.file') && drive.includes('auth/drive.readonly') && doc.includes('drive.file') && doc.includes('drive.readonly'), 'Drive 권한 범위: 코드(drive.file·drive.readonly) = 문서');
  ok(drive.includes('sessionStorage.setItem(TOKEN_KEY') && !/localStorage\.setItem\(TOKEN_KEY/.test(drive), 'Drive 토큰: sessionStorage에만 저장 (문서와 같음)');
  ok(!/method:\s*'DELETE'/.test(drive) && doc.includes('앱에서 지우지 않습니다'), 'Drive 파일: 앱이 삭제 요청을 보내지 않음 (문서와 같음)');
  const sk = read('src/lib/session-key.ts');
  ok(!/localStorage|sessionStorage|indexedDB|supabase/.test(sk.replace(/\/\*\*[\s\S]*?\*\//g, '')) && doc.includes('메모리에만'), 'Claude·KCI 키: 탭 메모리에만 (브라우저·계정 저장소에 쓰지 않음)');
  const mig = read('supabase/migrations/202611080001_split_materials.sql');
  ok(/deleted_at marks deletions instead of removing rows/.test(mig) && doc.includes('행 자체를 지우지 않음'), '자료 삭제: 삭제 표시 방식 (문서에 그대로 밝힘)');
  ok(/remove\(\[cloudPath/.test(read('src/lib/fulltext-store.ts')) && doc.includes('원문 파일을 함께 지웁니다'), '원문 삭제: 기기·계정 저장소 원문 함께 삭제 (문서와 같음)');
  const pkg = read('package.json') + read('index.html');
  ok(!/analytics|gtag|sentry|posthog|hotjar/i.test(pkg) && doc.includes('방문 분석 도구는 쓰지 않습니다'), '광고·방문 분석 도구 없음 (문서와 같음)');
  ok(/확정 전 항목/.test(doc) && !/\d+\s*(일|개월|년)\s*(동안|간)\s*보관/.test(doc) && (doc.match(/[a-z0-9._-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ?? []).every((e) => ['limsu02@hufs.ac.kr', 'privacy@supabase.com', 'privacy@vercel.com', 'privacy@anthropic.com', 'anthropic_privacy@kimchang.com', 'privacy@openalex.org'].includes(e)), '임의 보유 기간 없음 · 연락처는 확정된 운영자 이메일만 · 미확인 지역은 확정 전 항목');
}


/** 17-33. 앱 내부 PDF 뷰어: 원본 위치(기기→Drive) · 권한 만료·미확보 안내 · 쪽 이동·확대 · 지연 렌더링·메모리 · 검색 · 열람 전용 */
function pdfViewerTests() {
  section('17-33. PDF 뷰어: 기기·Drive 원본 · 권한 만료·미확보 · 쪽 이동·확대 · 지연 렌더링 · 검색 · 열람만');
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
  const ft = { hash: 'h', fileName: 'a.pdf', pages: 10, chars: 1000, sections: 3, savedAt: '2026-11-01T00:00:00.000Z', cloud: true, origin: 'manual' as const };
  const mk = (extra: Record<string, unknown>) => normalizeMaterial({ id: 'pv', title: 'PDF 자료', sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', ...extra })!;
  const local = mk({ fulltext: ft });
  const onDrive = mk({ fulltext: { ...ft, drive: { fileId: 'DriveFile_0001', at: '2026-11-02T00:00:00.000Z' } } });
  const oaDrive = mk({ pdfSource: { status: 'saved', provider: 'openalex', driveFileId: 'DriveFile_0002', checkedAt: '2026-11-02T00:00:00.000Z' } });
  eq(pdfViewPlan(local, 'connected'), { tryLocal: true }, '원문 등록 자료: 이 기기 원본부터');
  eq(pdfViewPlan(onDrive, 'connected'), { tryLocal: true, driveFileId: 'DriveFile_0001' }, 'Drive에 올린 원본: 기기 → Drive 순서');
  const oaPlan = pdfViewPlan(oaDrive, 'connected');
  ok(oaPlan.driveFileId === 'DriveFile_0002' && !oaPlan.tryLocal, '공개 원문 확보로 Drive에 저장한 원본도 열기 대상 (원문 텍스트 없이도)');
  eq(pdfViewPlan(onDrive, 'expired').driveBlocked, 'expired', 'Drive 권한 만료 구분');
  eq(pdfViewPlan(onDrive, 'disconnected').driveBlocked, 'disconnected', 'Drive 미연결 구분');
  eq(pdfViewPlan(local, 'expired').driveBlocked, undefined, 'Drive 원본이 없으면 Drive 상태 안내 없음');
  eq(pdfViewPlan(mk({}), 'connected'), { tryLocal: false, empty: NO_PDF }, '원문 미확보: 열기 대신 안내');
  ok(/다시 연결/.test(DRIVE_BLOCKED_TEXT.expired) && /연결/.test(DRIVE_BLOCKED_TEXT.disconnected), '권한 만료·미연결 안내 문구');
  ok(driveViewUrl('F 1/x') === 'https://drive.google.com/file/d/F%201%2Fx/view' && !driveViewUrl('F1').includes('sharing'), 'Drive 새 탭 주소: 본인 계정 보기 주소 (공유 설정 변경 없음)');
  // 쪽 이동 · 확대
  ok(clampPage(0, 10) === 1 && clampPage(99, 10) === 10 && clampPage(Number.NaN, 10) === 1 && clampPage(3.6, 10) === 4 && clampPage(5, 0) === 1, '쪽 번호는 1~전체 쪽으로 맞춤');
  ok(nextZoom(1, 1) === 1.1 && nextZoom(1, -1) === 0.8 && nextZoom(3, 1) === 3 && nextZoom(0.5, -1) === 0.5 && nextZoom(1.3, 1) === 1.5, '확대·축소 단계 (50%~300%)');
  ok(ZOOM_STEPS[0] === 0.5 && Math.abs(fitWidthScale(632, 600) - 1) < 1e-9 && fitWidthScale(100, 600) === 0.5 && fitWidthScale(5000, 600) === 3, '폭 맞춤 배율 (50%~300% 안)');
  // 지연 렌더링 · 메모리
  eq([...renderWindow([5], 400, 2)].sort((a, b) => a - b), [3, 4, 5, 6, 7], '대용량 PDF: 보이는 쪽 앞뒤 2쪽만 그림');
  eq([...renderWindow([1, 2], 3, 2)].sort((a, b) => a - b), [1, 2, 3], '처음·끝 쪽 범위 안으로');
  ok(canvasRatio(3, 800, 1100) === 2 && canvasRatio(1, 800, 1100) === 1, '캔버스 해상도: 화면 배율 최대 2');
  const big = canvasRatio(2, 3000, 4200);
  ok(3000 * 4200 * big * big <= 8_000_001 && big >= 0.5, '크게 확대해도 한 쪽 캔버스 픽셀 상한(약 800만) 안');
  // 검색
  const pages = ['서론 모션그래픽 연구', '본론\n모션 그래픽과 문화교육', '', undefined, 'Motion Graphics and MOTION graphics'];
  eq(findInPages(pages, '모션그래픽'), [{ page: 1, count: 1 }, { page: 2, count: 1 }], '쪽별 검색: 공백·줄바꿈으로 끊긴 낱말도');
  eq(findInPages(pages, 'motion graphics'), [{ page: 5, count: 2 }], '대소문자 무시 · 쪽당 횟수');
  eq(findInPages(pages, '  '), [], '빈 검색어는 결과 없음');
  ok(spanHits('Motion Graphics', 'graphics') && !spanHits('본론', '서론'), '글자 레이어 강조 판단');
  // 열람 전용 · 구조
  const viewer = read('src/components/PdfViewer.tsx');
  ok(!/saveFullText|savePdf|buildFullText|readPdf|dispatch\(|generate\(|upload/i.test(viewer), '뷰어는 저장·추출·분석·업로드를 부르지 않음 (열람만)');
  ok(/destroy\(\)/.test(viewer) && /c\.width = 0/.test(viewer) && /TextLayer/.test(viewer) && /pageExtra/.test(viewer), '닫으면 문서 정리 · 벗어난 쪽 캔버스 비움 · 글자 레이어 · 쪽별 확장 자리(OCR 쪽 선택용)');
  const panel = read('src/components/FullTextPanel.tsx');
  const viewPart = panel.slice(panel.indexOf('const loadForView'), panel.indexOf('async function remove'));
  ok(/loadPdfChecked/.test(viewPart) && /downloadBlob/.test(viewPart) && !/saveFullText|savePdfChecked|extract\(|dispatch\(|manualDriveUpload/.test(viewPart), '원문 PDF 보기: 기기·Drive에서 읽기만 (재등록·재추출·Drive 업로드 없음)');
  ok(read('src/lib/drive.ts').includes("const SCOPE = 'openid email profile https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.readonly';"), 'Drive 권한 범위 그대로');
  ok(read('src/pages/Library.tsx').includes('원문 열기 ↗'), '기존 원문 새 탭 열기 유지');
}


/** 17-34. Drive PDF 자동 매칭: 제목 정규화 · 정확/유사/중복/미매칭 · 기존 연결 제외 · 승인 전 변경 없음 · 승인 시 열람 정보만 */
function driveMatchTests() {
  section('17-34. Drive PDF 자동 매칭: 정규화 · 정확·유사·중복·미매칭 · 중복·잘못된 연결 방지 · 승인 시 열람 정보만');
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
  ok(normTitle(' AI 모션그래픽:  문화교육 연구.PDF') === 'ai모션그래픽문화교육연구' && normTitle('「中国电视剧」 연구 (2024)') === '中国电视剧연구2024', '제목 정규화: 공백·문장부호·괄호·확장자 무시, 한글·한자·영문·숫자 유지');
  ok(driveTitleSimilarity('AI 모션그래픽을 활용한 문화교육 콘텐츠: 중국 드라마 사례', '김민지_AI 모션그래픽을 활용한 문화교육 콘텐츠_2024.pdf') >= 0.82, '유사: 파일 이름이 제목 일부를 담음 (저자_제목_연도)');
  ok(driveTitleSimilarity('한중 가족극의 기호학적 분석', '드라마 수용자 댓글 연구') < 0.5, '다른 제목은 낮은 유사도');
  const ft = { hash: 'h', fileName: 'scan_0001.pdf', pages: 10, chars: 100, sections: 1, savedAt: '2026-11-01T00:00:00.000Z', cloud: true, origin: 'manual' as const };
  const mk = (id: string, title: string, extra: Record<string, unknown> = {}) => normalizeMaterial({ id, title, sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', projectId: 'PD', abstract: '초록', analysis: { summary: '요약' }, ...extra })!;
  const A = mk('A', 'AI 모션그래픽 문화교육 연구');
  const B = mk('B', '중국 드라마 수용자 반응: 유튜브 댓글 분석');
  const C = mk('C', '한중 가족극의 기호학');
  const D = mk('D', '같은 제목 논문');
  const E = mk('E', '전혀 다른 주제 연구');
  const F = mk('F', '원문 파일 이름으로 찾는 자료', { fulltext: ft });
  const G = mk('G', '이미 연결된 자료', { drivePdf: { fileId: 'DriveFile_LINKED', name: 'x.pdf', match: 'exact', linkedAt: '2026-11-01T00:00:00.000Z' } });
  const H = mk('H', '앱이 올린 원본 자료', { fulltext: { ...ft, drive: { fileId: 'DriveFile_UPLOAD' } } });
  const all = [A, B, C, D, E, F, G, H];
  eq(driveMatchTargets(all).map((m) => m.id), ['A', 'B', 'C', 'D', 'E', 'F'], '기존 연결 자료 제외 (매칭 연결·앱 업로드 원본)');
  ok(linkedDriveFileIds(all).has('DriveFile_LINKED') && linkedDriveFileIds(all).has('DriveFile_UPLOAD'), '이미 쓰인 Drive 파일 목록');
  const file = (id: string, name: string) => ({ id: `DriveFile_${id}`, name });
  const files = [
    file('a', 'AI_모션그래픽 문화교육 연구.pdf'),
    file('b', '홍길동_중국 드라마 수용자 반응_2023.pdf'),
    file('d1', '같은 제목 논문.pdf'), file('d2', '같은 제목 논문 .PDF'),
    file('f', 'scan_0001.pdf'),
    file('x', '관계없는 파일.pdf'),
    file('LINKED', 'AI 모션그래픽 문화교육 연구.pdf'),
  ];
  const before = JSON.stringify(all);
  const r = matchDrivePdfs(driveMatchTargets(all), files, linkedDriveFileIds(all));
  const row = (id: string) => r.rows.find((x) => x.materialId === id)!;
  ok(row('A').status === 'exact' && row('A').proposed === 'DriveFile_a', '정확: 정규화한 이름 일치 → 제안 (다른 자료에 연결된 같은 이름 파일은 제외)');
  ok(row('B').status === 'similar' && row('B').proposed === 'DriveFile_b', '유사: 제목을 담은 파일 이름 → 제안 (승인 전 확인)');
  ok(row('D').status === 'duplicate' && !row('D').proposed && row('D').candidates.length === 2, '중복: 같은 이름 파일 2개 → 제안 없이 연구자가 고름');
  ok(row('C').status === 'none' && row('E').status === 'none' && !row('C').proposed, '미매칭: 닮은 파일 없음');
  ok(row('F').status === 'exact' && row('F').proposed === 'DriveFile_f', '원문 파일 이름 일치도 정확 (다시 연결과 같은 기준)');
  ok(r.alreadyLinked.includes('DriveFile_LINKED') && r.unusedFiles.includes('DriveFile_x'), '이미 연결된 파일·매칭 안 된 파일 따로 표시');
  // 한 파일이 두 자료와 같은 이름이면 둘 다 중복
  const twin = matchDrivePdfs([mk('T1', '공통 제목'), mk('T2', '공통 제목')], [file('t', '공통 제목.pdf')]);
  ok(twin.rows.every((x) => x.status === 'duplicate' && !x.proposed), '한 파일이 여러 자료와 일치 → 모두 중복 (자동 제안 없음)');
  ok(JSON.stringify(all) === before, '매칭 계산만으로는 자료가 바뀌지 않음 (승인 전 변경 없음)');
  // 승인 직전 다시 확인
  const now = new Date('2026-12-18T00:00:00.000Z');
  const plan = planDriveLinks([
    { materialId: 'A', fileId: 'DriveFile_a', match: 'exact' },
    { materialId: 'B', fileId: 'DriveFile_b', match: 'similar' },
    { materialId: 'C', fileId: 'DriveFile_d1', match: 'manual' },
    { materialId: 'D', fileId: 'DriveFile_d1', match: 'manual' },
    { materialId: 'E', fileId: 'DriveFile_LINKED', match: 'manual' },
    { materialId: 'G', fileId: 'DriveFile_x', match: 'manual' },
    { materialId: 'F', fileId: 'DriveFile_nope', match: 'manual' },
  ], all, files, now);
  eq(plan.patches.map((p) => p.id), ['A', 'B'], '승인: 확인된 짝만 연결');
  eq(plan.rejected.map((x) => `${x.materialId}:${x.reason}`), ['C:같은 파일을 여러 자료에 고름', 'D:같은 파일을 여러 자료에 고름', 'E:다른 자료에 이미 연결된 파일', 'G:이미 Drive 원본이 연결된 자료', 'F:고른 폴더 목록에 없는 파일'], '중복 연결·이미 연결된 파일·자료·목록 밖 파일은 막음');
  eq(plan.patches[0], { id: 'A', drivePdf: { fileId: 'DriveFile_a', name: 'AI_모션그래픽 문화교육 연구.pdf', match: 'exact', linkedAt: '2026-12-18T00:00:00.000Z' } }, '승인 시 저장: 열람용 Drive 연결 정보만 (원문·분석 필드 없음)');
  // 저장·복원과 기존 상태 보존
  const linkedA = normalizeMaterial({ ...A, drivePdf: plan.patches[0].drivePdf })!;
  ok(linkedA.drivePdf?.fileId === 'DriveFile_a' && linkedA.analysis?.summary === A.analysis?.summary && linkedA.abstract === A.abstract && !linkedA.fulltext && linkedA.bibStatus === A.bibStatus, '연결 저장·복원: 원문 추출·분석·서지 상태는 그대로');
  ok(!normalizeMaterial({ ...A, drivePdf: { fileId: 'bad id!', name: 'x' } })!.drivePdf && normalizeMaterial({ ...F, drivePdf: { fileId: 'DriveFile_f', name: 'scan_0001.pdf', match: 'exact', linkedAt: '' } })!.fulltext?.hash === 'h', '잘못된 연결 기록은 버리고, 원문 기록은 그대로');
  eq(pdfViewPlan(linkedA, 'connected'), { tryLocal: false, driveFileId: 'DriveFile_a' }, '연결 후 STEP 06 뷰어로 Drive 원본 열람');
  // 권한·다운로드
  const panel = read('src/components/DriveMatchPanel.tsx');
  ok(!/uploadBinary|uploadNewPdf|saveFullText|savePdf|buildFullText|readPdf|generate\(|ensureProjectFolders|permissions/.test(panel), '매칭 화면: 업로드·원문 저장·추출·분석·폴더 생성·공유 설정 없음');
  ok((panel.match(/downloadBlob\(/g) ?? []).length === 1 && /loadPreview/.test(panel), '파일 내용은 ‘원문 보기’를 누를 때만 받음 (확인용, 저장 안 함)');
  ok(read('src/lib/drive.ts').includes("const SCOPE = 'openid email profile https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.readonly';"), 'Drive 권한 범위 그대로');
}


/** 17-35. OCR: 언어·쪽 선택 · 캐시 재사용 · 결과 정리 · 승인 시 원문 구성·출처 · 기존 원문·분석 보존 · 유료 AI 없음 */
function ocrTests() {
  section('17-35. OCR: 언어·쪽 선택 · 캐시 재사용 · 승인 시 원문·출처 · 승인 전 덮어쓰기 없음 · 개인정보처리방침');
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
  eq(langKey(['eng', 'chi_tra', 'kor', 'eng']), 'kor+chi_tra+eng', '복수 언어: 정해진 순서·중복 제거 (같은 조합은 같은 캐시 키)');
  eq(defaultLangs({ title: '中国电视剧 연구', abstract: '' }), ['kor', 'chi_sim', 'eng'], '처음 언어: 한글·한자·영어');
  eq(defaultLangs({ title: 'Media study' }), ['eng'], '영문 제목은 영어만');
  eq(parsePages('1-3, 5,9-', 10).pages, [1, 2, 3, 5, 9, 10], '쪽 지정: 범위·낱쪽·끝까지');
  ok(!!parsePages('0-2', 10).error && !!parsePages('3-12', 10).error && !!parsePages('a', 10).error && !!parsePages('', 10).error, '잘못된 쪽 지정은 오류');
  eq(formatRanges([5, 1, 2, 3, 9]), '1-3, 5, 9', '쪽 목록 → 범위 표기');
  eq(planOcrRun([1, 2, 3, 4], new Set([2, 3])), { run: [1, 4], reuse: [2, 3] }, '완료 쪽 캐시 재사용');
  eq(planOcrRun([2, 3], new Set([2, 3]), new Set([3])), { run: [3], reuse: [2] }, '고른 쪽만 다시 실행');
  eq(cleanOcrText('中 国 电 视 剧  \n\n\n\n제1장 서론 \n'), '中国电视剧\n\n제1장 서론', '결과 정리: 한자 사이 공백·빈 줄만 정리');
  ok(ocrScale(595, 842) === 3 && ocrScale(5000, 5000) < 1.0001 && ocrScale(5000, 5000) >= 1, 'OCR 렌더 배율: 약 300dpi, 큰 쪽은 픽셀 상한');
  const c = composeOcrPages(5, new Map([[1, '가나다'], [3, '라마바'], [4, '  ']]), ['p1', 'p2', '', '', 'p5']);
  eq({ ocr: c.ocrPages, pdf: c.pdfTextPages, empty: c.emptyPages, pages: c.pages }, { ocr: [1, 3], pdf: [2, 5], empty: [4], pages: ['가나다', 'p2', '라마바', '', 'p5'] }, '승인 시 쪽 구성: OCR 쪽 · PDF 글자 쪽 · 빈 쪽');
  const c2 = composeOcrPages(3, new Map([[2, 'x']]));
  ok(c2.emptyPages.length === 2 && c2.pdfTextPages.length === 0, 'PDF 글자를 쓰지 않으면 나머지는 빈 쪽 (부분 원문)');
  const info = ocrInfo(['eng', 'kor'], c, 1, new Date('2026-12-18T00:00:00.000Z'));
  eq(info, { engine: 'tesseract.js', langs: ['kor', 'eng'], pages: '1, 3', pageCount: 2, pdfTextPages: 2, emptyPages: 1, partial: true, edited: 1, at: '2026-12-18T00:00:00.000Z' }, 'OCR 출처: 엔진·언어·처리 쪽·부분 원문·수정 쪽');
  const notice = ocrNotice(info, 5);
  ok(notice.includes('5쪽 중 2쪽 OCR (1, 3)') && notice.includes('부분 원문') && notice.includes('한국어·영어') && notice.includes('연구자 수정'), '출처 안내 문구');
  // 원문 정보: 같은 원본이면 출처·Drive 기록 유지, Drive 매칭 PDF면 그 파일을 원본 기록으로
  const sha = 'a'.repeat(64);
  const meta = { hash: 'new', fileName: 'x.pdf', pages: 5, chars: 10, sections: 1, savedAt: '2026-12-18T00:00:00.000Z', cloud: true };
  const prev = { ...meta, hash: 'old', origin: 'oa' as const, pdfSha256: sha, drive: { fileId: 'DriveFile_0001' } };
  eq(ocrFullTextInfo(meta, prev, sha, info), { ...meta, origin: 'oa', drive: { fileId: 'DriveFile_0001' }, pdfSha256: sha, ocr: info }, '같은 원본 PDF: 출처·Drive 기록 유지 + OCR 출처');
  eq(ocrFullTextInfo(meta, undefined, sha, info, 'DriveFile_LINK1'), { ...meta, origin: 'manual', drive: { fileId: 'DriveFile_LINK1' }, pdfSha256: sha, ocr: info }, 'Drive 매칭 PDF로 처음 만든 원문: 그 Drive 파일을 원본 기록으로 (다시 올리지 않음)');
  // 저장·복원
  const M = normalizeMaterial({ id: 'O1', title: '스캔 논문', sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', analysis: { summary: '기존 요약' }, fulltext: ocrFullTextInfo(meta, prev, sha, info) })!;
  ok(M.fulltext?.ocr?.pageCount === 2 && M.fulltext.ocr.partial && M.fulltext.drive?.fileId === 'DriveFile_0001' && M.analysis?.summary === '기존 요약', 'OCR 출처 저장·복원, 분석은 그대로');
  ok(!normalizeMaterial({ id: 'O2', title: 't', sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', fulltext: { ...meta, ocr: { engine: 'x', langs: ['kor'] } } })!.fulltext?.ocr && normalizeMaterial({ id: 'O3', title: 't', sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', fulltext: meta })!.fulltext?.hash === 'new', '잘못된 OCR 기록은 버리고 원문 기록은 유지 · 기존 원문(OCR 없음)은 그대로');
  // 구현 제약: 유료 AI 없음 · 승인 전 원문 저장 없음 · 자동 재분석 없음 · 순차 처리·메모리 정리
  const panel = read('src/components/OcrPanel.tsx');
  const engine = read('src/lib/ocr-engine.ts');
  ok(!/from '\.\.\/lib\/ai'|callClaude|generate\(|anthropic/i.test(panel + engine), 'OCR: 유료 AI API 호출 없음 (Tesseract.js만)');
  ok((panel.match(/saveFullText\(/g) ?? []).length === 1 && panel.indexOf('saveFullText(') > panel.indexOf('async function approve') && panel.indexOf('window.confirm(msg)') < panel.indexOf('saveFullText('), '원문 저장은 승인(확인 창) 뒤 한 곳에서만');
  ok(!/analysis|compare:|runAnalysis|analyze/.test(panel.replace(/기존 분석[^'`]*/g, '')), '승인해도 분석 필드를 바꾸거나 다시 분석하지 않음');
  ok(/for \(const n of plan\.run\)/.test(panel) && /freeCanvas\(canvas\)/.test(panel) && /opened\?\.destroy\(\)/.test(panel) && /terminate\(\)/.test(panel) && /page\.cleanup\(\)/.test(engine), '쪽마다 순서대로 처리 · 캔버스 비우기 · 문서·워커 정리');
  ok(/saveOcrPage\(/.test(panel) && /loadOcrPages\(/.test(panel), '완료 쪽 캐시 저장·불러오기');
  ok(/pageAside=/.test(panel) && /<PdfViewer/.test(panel) && read('src/components/PdfViewer.tsx').includes('pageAside?: (page: number) => ReactNode;'), '기존 PDF 뷰어 재사용 · 원본 쪽 옆 OCR 결과 비교');
  ok(/ft\.ocr && !window\.confirm/.test(read('src/components/FullTextPanel.tsx')), 'OCR 원문을 PDF 글자 추출로 바꿀 때 확인');
  const pv = read('src/pages/Privacy.tsx');
  ok(pv.includes('jsDelivr') && pv.includes('쪽 이미지·OCR 결과·계정 정보는 보내지 않음') && pv.includes('IndexedDB (OCR)'), '개인정보처리방침: OCR 엔진·언어 데이터 다운로드, 브라우저 캐시 반영');
  ok(/"tesseract\.js": "7\.0\.0"/.test(read('package.json')), 'Tesseract.js 고정 버전 의존성');
}


/** 17-36. 통합 집필: 덮어쓰기 방지(수정안 승인·취소·버전 복원) · 조각별 검토·재사용·비용 · 제안 승인 반영 · 미작성·미수행 결과 생성 금지 */
function integrationTests() {
  section('17-36. 통합 집필: 수정안 승인·취소·버전 복원 · 조각별 검토·재사용 · 제안 반영 안전장치');
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
  const now = new Date('2026-12-18T00:00:00.000Z');
  const ch = (id: string, title: string, text: string) => ({ id, title, sections: [], text });
  const base = normalizeThesis({ projectId: 'P1', chapters: [ch('c1', 'Ⅰ. 서론', '## 1. 목적\n본 연구는 한중 드라마 수용을 분석한다. 홍길동(2021)에 따르면 수용자 반응은 다양하다. 이 장은 연구의 배경과 필요성, 연구 문제와 방법을 차례로 서술한다.'), ch('c2', 'Ⅱ. 이론', ''), ch('c3', 'Ⅲ. 결론', '## 1. 요약\n분석 결과 댓글의 정서는 긍정이 많았다. 본 연구는 한중 드라마 수용을 분석한다. 마지막으로 연구의 한계와 후속 연구 방향을 정리한다.')] })!;
  // 작성 현황
  const st = chapterStatus(base.chapters);
  eq(st.map((r) => r.state), ['작성 중', '미작성', '작성 중'], '장별 작성 현황 (미작성 구분)');
  ok(st[0].citations === 1 && st[0].sections === 1 && st[0].charsNoSpace > 0, '글자 수·절·인용 표기 수');
  // 수정안: 승인 전 본문 그대로
  const d = { id: 'd1', kind: 'chapter' as const, chapterId: 'c1', text: '## 1. 목적\n새 서론.', baseHash: chHash(base.chapters[0].text), model: 'm', at: now.toISOString() };
  const withDraft = { ...base, drafts: putDraft(base.drafts, d) };
  ok(withDraft.chapters[0].text === base.chapters[0].text && withDraft.drafts!.length === 1, '수정안 보관만으로는 본문 변경 없음');
  eq(putDraft(withDraft.drafts, { ...d, id: 'd2' }).map((x) => x.id), ['d2'], '같은 장의 이전 수정안은 대체');
  const ap = approveChapterDraft(withDraft, d, now)!;
  ok(ap.chapters[0].text === '## 1. 목적\n새 서론.' && ap.history![0].text === base.chapters[0].text && ap.history![0].reason.includes('승인') && ap.drafts!.length === 0, '승인: 반영 + 이전 원고 버전 보관 + 수정안 제거');
  ok(approveChapterDraft({ ...withDraft, chapters: withDraft.chapters.filter((c) => c.id !== 'c1') }, d) === null, '장이 지워졌으면 반영하지 않음');
  // 버전 복원
  const t2 = { ...withDraft, ...ap };
  const back = restoreVersion(t2, versionsOf(t2.history, 'c1')[0], now)!;
  ok(back.chapters[0].text === base.chapters[0].text && back.history![0].text === '## 1. 목적\n새 서론.', '복원: 이전 버전으로 되돌리고 지금 원고도 보관');
  let h = undefined as ReturnType<typeof pushHistory> | undefined;
  for (let i = 0; i < 8; i++) h = pushHistory(h, ch('c1', 'Ⅰ', `v${i}`), 'x', now, `id${i}`);
  ok(versionsOf(h, 'c1').length === HISTORY_PER_CHAPTER && versionsOf(h, 'c1')[0].text === 'v7', '장마다 최근 5개 보관');
  ok(pushHistory(h, ch('c1', 'Ⅰ', 'v7'), 'x', now, 'dup') === h && pushHistory([], ch('c9', 'x', '  '), 'x') .length === 0, '같은 내용·빈 본문은 다시 보관하지 않음');
  // 조각 나누기·검토 키
  const long = Array.from({ length: 6 }, (_, i) => `## ${i + 1}. 절\n${'가'.repeat(7000)}`).join('\n');
  const parts = splitChapter(long, 18000);
  ok(parts.length === 3 && parts.every((p) => p.text.length <= 18000) && parts.map((p) => p.text).join('\n') === long, '긴 장은 절 단위로 18,000자 이하 조각 (내용 손실 없음)');
  ok(splitChapter('가'.repeat(40000), 18000).every((p) => p.text.length <= 18000), '절 없는 긴 글도 상한 이하로');
  const frame = '논문 제목: T';
  const r1 = reviewChunks(base.chapters, frame, 'm', ['홍길동 (2021)']);
  ok(r1.chunks.length === 2 && r1.skipped[0] === 'Ⅱ. 이론', '미작성 장은 검토 제외');
  ok(r1.chunks[0].prompt.includes('지어내지 말라') && r1.chunks[0].prompt.includes('[다음 장 첫부분]') && !r1.chunks[0].prompt.includes('Ⅱ. 이론\n'), '조각 프롬프트: 앞뒤 장 경계·생성 금지 지시 (미작성 장 내용 없음)');
  const r2 = reviewChunks(base.chapters.map((c) => (c.id === 'c3' ? { ...c, text: c.text + ' 추가.' } : c)), frame, 'm', ['홍길동 (2021)']);
  ok(r2.chunks[1].key !== r1.chunks[1].key && r2.chunks[0].key !== r1.chunks[0].key, '바뀐 장(과 그 경계를 보는 앞 장)만 다시 검토');
  const r3 = reviewChunks(base.chapters, frame, 'm', ['홍길동 (2021)']);
  ok(r3.chunks.every((c, i) => c.key === r1.chunks[i].key) && summaryKey('m', r3.chunks, r3.skipped, frame) === summaryKey('m', r1.chunks, r1.skipped, frame), '변경 없으면 같은 키 → 이전 결과 재사용');
  ok(reviewChunks(base.chapters, frame, 'other', []).chunks[0].key !== r1.chunks[0].key, '모델이 바뀌면 다시 검토');
  const est = estimateReview(r1.chunks.map((c) => c.prompt), '', 'claude-sonnet-5-5', { 'claude-sonnet-5-5': { input: 2, output: 10 } });
  ok(est.calls === 3 && est.max > est.expected && est.expected > 0, '예상 비용: 조각 + 전체 요약, 최대 비용');
  // 제안 → 반영
  const review = { chunks: { [r1.chunks[0].key]: { summary: 's', terms: [], claims: [], chapterId: 'c1', label: '전체', at: '', model: 'm', issues: [
    { type: '용어' as const, quote: '한중 드라마 수용을 분석한다', problem: 'p', suggestion: 's', replacement: '한중 드라마의 수용 양상을 분석한다', basis: 'b' },
    { type: '인용' as const, quote: '수용자 반응은 다양하다', problem: 'p', suggestion: 's', replacement: '수용자 반응은 72%가 긍정이다', basis: 'b' },
    { type: '논리' as const, quote: '없는 구절', problem: 'p', suggestion: 's', replacement: 'x', basis: 'b' },
    { type: '연결성' as const, quote: '본 연구는', problem: 'p', suggestion: '연구자가 보완', basis: 'b' },
  ] } }, decisions: {} };
  const rows = issueRows(r1.chunks, review, base.chapters);
  eq(rows.map((r) => r.applicable), [true, false, false, false], '반영 가능: 구절이 한 번 있고 사실을 더하지 않는 제안만');
  ok(rows[1].why!.includes('수치') && rows[2].why!.includes('찾지 못함') && rows[3].why!.includes('제안만'), '반영 불가 이유 표시 (새 수치·위치 없음·내용 보완)');
  ok(addsFacts('A는 B다', 'A는 B다 (김철수, 2020)') !== null && addsFacts('2020년 조사', '2020년의 조사') === null, '새 인용·수치 추가 감지');
  const before = JSON.stringify(base.chapters);
  const res = applyIssues(base, rows.filter((r) => r.id === rows[0].id || r.id === rows[1].id), now);
  ok(JSON.stringify(base.chapters) === before, '반영 계산은 원래 원고를 바꾸지 않음 (승인 시 저장)');
  ok(res.applied.length === 1 && res.skipped.length === 1 && res.patch.chapters[0].text.includes('수용 양상을 분석한다') && res.patch.chapters[2].text.includes('본 연구는 한중 드라마 수용을 분석한다'), '고른 제안만 해당 장에 반영 (다른 장 그대로)');
  ok(res.patch.history![0].chapterId === 'c1' && res.patch.history![0].text === base.chapters[0].text, '반영 전 원고 버전 보관');
  // 저장·복원
  const saved = normalizeThesis({ ...base, ...res.patch, drafts: [d], review: { ...review, decisions: { [rows[0].id]: 'applied', bad: 'x' } } })!;
  ok(saved.history!.length === 1 && saved.drafts![0].text === d.text && saved.review!.decisions[rows[0].id] === 'applied' && !('bad' in saved.review!.decisions) && saved.review!.chunks[r1.chunks[0].key].issues.length === 4, '버전·수정안·검토 결과 저장·복원 (잘못된 값만 버림)');
  ok(normalizeThesis({ projectId: 'P', chapters: [ch('a', 'Ⅰ', 'x')] })!.history === undefined, '기존 원고(새 항목 없음)는 그대로 읽힘');
  // 화면 코드: 기존 장은 수정안으로, 초록도 수정안으로, 실패 시 본문 그대로
  const w = read('src/pages/Writing.tsx');
  const wc = w.slice(w.indexOf('async function writeChapter'), w.indexOf('async function writeAll'));
  ok(/if \(c\.text\.trim\(\)\) \{\s*set\(\{ drafts: putDraft/.test(wc) && /\} else setChapter\(c\.id/.test(wc), '기존 장 재작성: 바로 덮어쓰지 않고 수정안 (빈 장만 바로 채움)');
  ok(wc.indexOf('catch (e)') > wc.indexOf('putDraft') && !/catch \(e\) \{[^}]*setChapter/.test(wc), '생성 실패 시 원고 그대로');
  const ab = w.slice(w.indexOf('async function makeAbstract'), w.indexOf('const plan = refPlan!'));
  ok(/if \(hasAbstract\) \{[\s\S]*putDraft/.test(ab) && ab.includes('미작성') && ab.includes('본문에 없는 결과는 만들지 말라') && ab.includes('synthesisWritingBlock'), '초록: 기존 초록은 수정안으로 · 실제 원고·분석 연계 · 없는 결과 생성 금지');
  const card = read('src/components/IntegrationReviewCard.tsx');
  ok(/for \(const c of todo\)/.test(card) && /save\(r\)/.test(card) && card.includes('이어서 검토') && card.includes('abort()') && card.includes('maxCostUsd'), '검토: 남은 조각만 · 조각마다 저장(실패 후 이어서) · 중단 · 비용 한도 확인');
  ok(!/set\(\{ chapters/.test(card) && /applyIssues\(t, sel\)/.test(card) && card.includes('window.confirm(`고른 제안'), '검토 카드는 승인한 제안만 원고에 반영');
}


/** 17-37. 외대 서식 대조 반영(서식 7 초록) · 분량 추정 · 연구자 직접 완료 표시 */
function formatAndPagesTests() {
  section('17-37. 학위논문 서식(서식 5·7) · 예상 쪽수 · 기준·목표 · 연구자 완료 표시');
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
  const doc: ThesisDoc = { degree: '석사', titleKo: '논문 제목', titleEn: 'English Title', department: '미디어학과', departmentEn: 'Media', student: '홍길동', studentEn: 'Gil-Dong Hong', advisor: '김교수', year: '2026', month: '12', abstractKo: '국문 초록 본문.', keywordsKo: ['드라마'], abstractEn: 'Abstract body.', keywordsEn: 'drama', chapters: [{ title: 'Ⅰ. 서론', text: '## 1. 목적\n본문.' }], references: ['홍길동. (2021). 논문. 학술지, 1(1), 1-2.'] };
  const { header: hdr, section: sec } = thesisXml(doc);
  ok(sec.includes('>초       록<') && !sec.includes('국 문 초 록'), '서식 7: 국문 초록 제목 \u2018초 록\u2019');
  ok(sec.includes('>ABSTRACT<') && sec.includes('Hankuk University of Foreign Studies') && sec.includes('Department of Media'), '서식 7: ABSTRACT 성명·소속 유지');
  // 초록 제목 위 2 cm(장 제목 아래 1600 포함) · 아래 1.5 cm · 소속 아래 1 cm
  const mmU = (v: number) => Math.round((v * 7200) / 25.4);
  ok(hdr.includes(`<hc:prev value="${mmU(20) - 1600}"`) && hdr.includes(`<hc:next value="${mmU(15)}"`) && hdr.includes(`<hc:next value="${mmU(10)}"`), '서식 7 간격: 2 cm · 1.5 cm · 1 cm 문단 간격');
  ok(sec.includes('pos="BOTTOM_CENTER"') && sec.includes(`left="${mmU(30)}" right="${mmU(20)}"`) && sec.includes(`width="${mmU(190)}" height="${mmU(260)}"`), '서식 5: 19×26 cm · 좌 3 · 우 2 cm · 쪽 번호 아래 가운데 (그대로)');
  ok(sec.includes('이 논문을 석사학위청구논문으로 제출합니다.') && sec.includes('이 논문을 홍길동의 석사학위 논문으로 인정함.') && (sec.match(/심사위원/g) ?? []).length === 3, '서식 3·4: 심사청구서·인정서 문구 · 석사 심사위원 3인 (그대로)');
  ok(buildThesisHwpx(doc).length > 1000 && buildThesisHwpx({ ...doc, docType: '학술지논문' }).length > 1000, 'HWPX 출력 정상 (학위·학술지)');
  ok(!thesisXml({ ...doc, docType: '학술지논문' }).section.includes('>초       록<'), '학술지 원고는 그대로 (국문초록)');
  // 분량 추정
  const g = bodyGrid();
  ok(g.charsPerLine === 36 && g.linesPerPage === 27, '지면 격자: 본문 폭 14 cm · 11pt → 한 줄 36자, 높이 19.5 cm · 180% → 27줄');
  ok(chapterLines('## 1. 절\n' + '가'.repeat(70)) === 3 + 2.5 + 2 && chapterLines('본문[^1]\n[^1]: 각주 정의') === 4, '줄 수: 장 제목·절 제목·문단 줄 나눔 · 각주 정의 제외');
  const big = { chapters: [{ id: 'a', title: 'Ⅰ', sections: [], text: Array.from({ length: 60 }, () => '가'.repeat(300)).join('\n') }, { id: 'b', title: 'Ⅱ', sections: [], text: '' }], abstractKo: 'x', abstractEn: 'y' };
  const e = estimatePages(big, { references: 30, figures: [{ kind: '표', chapterId: 'a', rows: 10 }] });
  ok(e.chapters[0].pages === Math.ceil((3 + 60 * 9 + 13) / 27) && e.chapters[1].pages === 0, '장별 예상 쪽 (표 행 포함, 빈 장 0쪽)');
  ok(e.front === 4 + 1 + 1 + 1 && e.back === Math.ceil((3 + 75) / 27) + 1 && e.total === e.front + e.body + e.back, '전체 = 앞부분(표지·초록·목차·표 목차) + 본문 + 참고문헌·ABSTRACT');
  eq(DEGREE_MIN, { 석사: 60, 박사: 120 }, '기준 쪽수: 석사 60 · 박사 120');
  const ps = pageStatus(55, '석사', { min: 70, max: 80 });
  ok(!ps.meetsMin && ps.short === 5 && ps.goal?.inRange === false && pageStatus(75, '석사', { min: 70, max: 80 }).goal?.inRange === true && pageStatus(130, '박사').meetsMin, '기준 충족·부족 쪽수·목표 범위');
  // 완료는 연구자 표시만
  const long = { id: 'x', title: 'Ⅰ', sections: [], text: '가'.repeat(20000) };
  eq(chapterStatus([long]).map((r) => r.state), ['작성 중'], '글자 수가 많아도 자동으로 완료 판정하지 않음');
  eq(chapterStatus([{ ...long, done: true }]).map((r) => r.state), ['완료'], '연구자가 완료로 표시한 장만 완료');
  ok(reviewChunks([{ id: 'e', title: 'Ⅱ', sections: [], text: '', done: true }], 'f', 'm', []).chunks.length === 0, '빈 장은 완료 표시가 있어도 검토하지 않음');
  const th = normalizeThesis({ projectId: 'P', chapters: [{ id: 'a', title: 'Ⅰ', text: 'x', done: true }, { id: 'b', title: 'Ⅱ', text: 'y', done: 'yes' }], pageGoal: { min: 70, max: 80.5 } })!;
  ok(th.chapters[0].done === true && th.chapters[1].done === undefined && th.pageGoal?.min === 70 && th.pageGoal.max === undefined, '완료 표시·목표 저장·복원 (잘못된 값은 버림)');
  ok(normalizeThesis({ projectId: 'P', chapters: [] })!.pageGoal === undefined, '기존 원고는 목표 없음 그대로');
  const card = read('src/components/PageEstimateCard.tsx');
  ok(card.includes('예상') && card.includes('실제 쪽수는 HWPX를 한글에서 열어 확인') && card.includes('연구자가 직접 표시'), '화면: 예상 쪽수 명시 · 한글 확인 안내 · 직접 완료 표시');
}


/** 17-38. 최종 통합 점검 보완: Drive 매칭·업로드 중복 방지 · 오래된 수정안 승인 차단 · 버전 용량 상한 · 개인정보처리방침 */
async function finalCheckTests() {
  section('17-38. 최종 점검: 매칭 파일 중복 업로드 방지 · 오래된 수정안 · 버전 용량 · 방침 반영');
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
  const ft = { hash: 'h', fileName: 'a.pdf', pages: 3, chars: 10, sections: 1, savedAt: '2026-11-01T00:00:00.000Z', cloud: true, origin: 'manual' as const };
  const mk = (extra: Record<string, unknown>) => normalizeMaterial({ id: 'M', title: 't', sourceType: 'PDF', createdAt: '2026-11-01T00:00:00.000Z', fulltext: ft, ...extra })!;
  const linked = mk({ drivePdf: { fileId: 'DriveFile_LINK1', name: 'a.pdf', match: 'exact', linkedAt: '2026-11-01T00:00:00.000Z' } });
  let calls = 0;
  const drive = async () => { calls++; return 'DriveFile_NEW01'; };
  const r = await manualDriveUpload(linked, new Blob(['x']), { sha256: async () => 'a'.repeat(64), drive });
  ok(!r.uploaded && calls === 0 && !r.fulltext.drive?.fileId && r.skipped === DRIVE_LINKED_SKIP, '매칭 연결 파일이 있으면 업로드하지 않고 완료 처리도 하지 않음');
  const r2 = await manualDriveUpload(linked, new Blob(['x']), { sha256: async () => 'a'.repeat(64), drive, confirmed: true });
  ok(!r2.uploaded && calls === 0, '직접 확인한 다시 연결에서도 매칭 파일과 중복 업로드하지 않음');
  const plain = await manualDriveUpload(mk({}), new Blob(['x']), { sha256: async () => 'a'.repeat(64), drive });
  ok(plain.uploaded && calls === 1 && plain.fulltext.drive?.fileId === 'DriveFile_NEW01', '매칭 연결이 없으면 기존처럼 업로드');
  ok(planAcquire([linked, mk({ id: 'N' })], { driveOn: true }).driveRetry.every((id) => id !== 'M'), 'Drive 업로드 재시도 목록에서 매칭 연결 자료 제외');
  ok(read('src/components/OcrPanel.tsx').includes('fromDrive.current ? driveLinkId : undefined'), 'OCR: Drive 매칭 파일로 만든 원문만 그 파일을 원본 기록으로');
  // 오래된 수정안
  const th = normalizeThesis({ projectId: 'P', chapters: [{ id: 'c', title: 'Ⅰ', text: '원래 본문' }], abstractKo: '초록' })!;
  const d = { id: 'd', kind: 'chapter' as const, chapterId: 'c', text: '수정안', baseHash: chHash('원래 본문'), model: 'm', at: '' };
  ok(!draftIsStale(th, d) && approveChapterDraft(th, d) !== null, '원고가 그대로면 승인 가능');
  const edited = { ...th, chapters: [{ ...th.chapters[0], text: '원래 본문 + 연구자가 고친 문장' }] };
  ok(draftIsStale(edited, d) && approveChapterDraft(edited, d) === null, '수정안 뒤 원고가 바뀌면 승인 불가 (최신 원고 덮어쓰기 방지)');
  ok(draftIsStale({ ...th, abstractKo: '바뀐 초록' }, { ...d, kind: 'abstract', baseHash: 'old' }), '초록 수정안도 같은 기준');
  ok(/disabled=\{missing \|\| stale\}/.test(read('src/components/DraftCompare.tsx')) && read('src/pages/Writing.tsx').includes('if (draftIsStale(t, compareDraft)) return'), '비교 창 승인 버튼 비활성 · 승인 직전 다시 확인');
  // 버전 용량
  let h = undefined as ReturnType<typeof pushHistory> | undefined;
  for (let i = 0; i < 12; i++) h = pushHistory(h, { id: `c${i}`, title: 'x', sections: [], text: `${i}`.padEnd(30_000, '가') }, 'r', new Date(), `v${i}`);
  ok(h!.reduce((a, v) => a + v.text.length, 0) <= HISTORY_CHARS && h![0].id === 'v11', `보관 버전 합계 ${HISTORY_CHARS.toLocaleString()}자 이하 (오래된 것부터 덜어 냄)`);
  const one = pushHistory([], { id: 'big', title: 'x', sections: [], text: '가'.repeat(HISTORY_CHARS + 10) }, 'r');
  ok(one.length === 1, '가장 최근 버전 하나는 크기와 관계없이 보관');
  const pv = read('src/pages/Privacy.tsx');
  ok(pv.includes('고른 폴더의 PDF 목록(이름·크기·수정일)') && pv.includes('ID·이름만 자료 정보에 저장'), '개인정보처리방침: Drive PDF 매칭 반영');
}


/** 17-39. 배포 전 준비: 기본 관점 입력은 설계에서만 */
function releasePrepTests() {
  section('17-39. 배포 준비: 기본 관점 입력 위치 정리 · 롤백 문서');
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
  const an = read('src/pages/Analysis.tsx'), pd = read('src/components/ProjectDialog.tsx'), de = read('src/pages/Design.tsx');
  ok(de.includes('<BaseViewField'), '설계 화면에서 기본 관점 작성·수정');
  ok(!an.includes('<BaseViewField') && an.includes('<BaseViewSummary value={project.defaultView}') && !/defaultView: brief\.view/.test(an), '자료 분석: 저장된 관점 읽기 전용 · 저장 버튼이 관점을 바꾸지 않음');
  ok(pd.includes('edit ? (') && pd.includes('<BaseViewSummary') && pd.includes('const { defaultView: _view, ...patch } = data;'), '프로젝트 정보 수정 창: 읽기 전용 · 저장 시 관점 제외 (새 프로젝트 만들 때만 입력)');
  const doc = read('docs/deploy-checklist.md');
  ok(doc.includes('Promote to Production') && doc.includes('6fe42e7') && doc.includes('저장하기 전에'), '배포·롤백 절차 문서');
}


/** 17-40. 개인정보처리방침 확정 정책 반영 · 수동 삭제 운영 문서 */
function privacyFinalTests() {
  section('17-40. 개인정보처리방침 확정 정책 · 삭제 운영 문서');
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
  const pv = read('src/pages/Privacy.tsx');
  ok(pv.includes("PRIVACY_CONTACT = { name: '이수연', email: 'limsu02@hufs.ac.kr' }") && pv.includes('공식 운영하는 서비스가 아닙니다'), '책임자·문의 · 개인 연구·교육 목적 명시');
  ok(pv.includes('서비스를 이용하는 동안 보관') && pv.includes('논리적 삭제') && pv.includes('앱에는 탈퇴·완전 삭제 기능이 없습니다') && pv.includes('운영자가 따로 지울 수 없습니다'), '보관 기간 · 논리적 삭제 · 이메일 요청 후 수동 완전 삭제 (구현과 다른 보장 없음)');
  ok(pv.includes('Supabase (아일랜드, eu-west-1)') && pv.includes('Vercel (미국, 워싱턴 D.C. iad1)') && pv.includes('Hobby 요금제 기준 1시간') && pv.includes('inference_geo'), '처리 지역: Supabase·Vercel 대시보드 확인값 · Vercel 런타임 로그 1시간 · Anthropic 문서 근거');
  const transfer = pv.slice(pv.indexOf('5. 처리 지역과 국외 이전'), pv.indexOf('6. 책임자와 문의'));
  ok(['이전받는 자', '이전 항목', '목적', '보유 기간', '거부 방법', 'HTTPS'].every((k) => transfer.includes(k)) && ['Supabase', 'Vercel', 'Anthropic', 'Google', 'OpenAlex', 'jsDelivr', 'KCI'].every((k) => transfer.includes(k)), '국외 이전 고지: 이전받는 자·국가·항목·시기·방법·목적·보유 기간·거부 방법');
  ok(pv.includes('privacy@supabase.com') && pv.includes('privacy@vercel.com') && pv.includes('privacy@anthropic.com') && pv.includes('privacy@openalex.org') && pv.includes('jsDelivr: 공식 개인정보 문의처 확인 전') && pv.includes('3개월 뒤 삭제'), '이전받는 자별 공식 문의처 · 미확인 문의처는 확인 전');
  ok(/확정 전 항목[\s\S]*제28조의8[\s\S]*OpenAlex·jsDelivr/.test(pv) && (transfer.match(/확인 전/g) ?? []).length >= 5, '공식 근거 없는 보유 기간·국가는 확인 전으로 표시');
  ok(pv.includes("PRIVACY_EFFECTIVE_DATE = '2026-12-19'") && pv.includes('이 페이지를 고치고'), '시행일 2026-12-19 · 변경 고지');
  ok(!read('server/claude.mjs').includes('inference_geo'), '앱이 Anthropic 처리 지역을 지정하지 않음 (방침 문구와 일치)');
  const doc = read('docs/data-deletion.md');
  ok(doc.includes('auth.users') && doc.includes('ai-wiki-fulltext') && doc.includes('ai_wiki_backup') && doc.includes('Drive') && doc.includes('IndexedDB'), '운영 문서: DB·Storage·백업·로컬·Drive 구분');
  ok(read('docs/deploy-checklist.md').includes('PRIVACY_EFFECTIVE_DATE'), '배포 절차에 시행일 기입 단계');
}


/** 17-41. 공통 UI: 탭 접근성(역할·선택 상태·키보드) · 토큰 기반 컴포넌트 스타일 */
function uiComponentTests() {
  section('17-41. 공통 UI 컴포넌트 · 탭 키보드 조작');
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
  const ui = read('src/components/ui.tsx');
  ok(ui.includes('export function tabListKeys') && ["'ArrowRight'", "'ArrowLeft'", "'Home'", "'End'"].every((k) => ui.includes(k)) && ui.includes('if (activate) tabs[n].click()'), '탭 키보드 조작: 화살표·Home·End, 선택 방식 지정');
  const groups: [string, string][] = [['src/pages/Analysis.tsx', '분석 방식'], ['src/pages/Collect.tsx', '자료 수집 방법'], ['src/pages/Writing.tsx', '장 선택'], ['src/pages/Writing.tsx', '논문 유형']];
  ok(groups.every(([f, label]) => read(f).includes(`role="tablist" aria-label="${label}"`)), '탭 묶음마다 tablist 역할과 이름');
  ok(read('src/pages/Writing.tsx').includes('aria-label="논문 유형" onKeyDown={tabListKeys(false)}'), '논문 유형 탭은 화살표로 바로 바꾸지 않음 (Enter·Space로 선택)');
  ok(read('src/pages/Collect.tsx').includes('aria-selected={tab === t.key} tabIndex={tab === t.key ? 0 : -1}') && (read('src/pages/Analysis.tsx').match(/tabIndex=\{tab === '/g) ?? []).length === 5, '선택된 탭만 Tab 키 순서에 (roving tabindex)');
  const css = read('src/styles.css');
  const layer = css.slice(css.indexOf('DESIGN 02'));
  ok(layer.includes(':focus-visible') && layer.includes('prefers-reduced-motion') && layer.includes('.chapter-tabs button') && !/#[0-9a-fA-F]{3,8}\b/.test(layer), '컴포넌트 층: 포커스 표시 · 움직임 줄이기 · 장 선택 버튼 스타일 · 색은 토큰만');
}


/** 17-42. 사이드바·헤더: 메뉴 순서 · aria-current · 실제 데이터 진행 표시 · 저장 상태 연동 */
function sidebarHeaderTests() {
  section('17-42. 사이드바 · 헤더');
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
  const nav = read('src/lib/nav.ts');
  ok(/key: 'home'[\s\S]*key: 'design'[\s\S]*key: 'collect'[\s\S]*key: 'analysis'[\s\S]*key: 'writing'[\s\S]*key: 'compose'[\s\S]*key: 'settings'/.test(nav), '메뉴 순서 유지: 시작하기 → 5단계 → 연구 설정');
  const side = read('src/components/Sidebar.tsx');
  ok(side.includes("aria-current={active ? 'page' : undefined}") && side.includes('<ol className="nav-steps"'), '현재 메뉴 aria-current, 5단계는 순서 목록');
  ok(side.includes('stepProgress({ project, materials, outputs, thesis })') && read('src/pages/Home.tsx').includes('stepProgress({ project, materials, outputs, thesis })'), '진행 표시는 시작하기 체크리스트와 같은 실제 데이터 기준');
  const prog = read('src/lib/progress.ts');
  ok(['overview.trim()', 'materials.length > 0', "'종합 분석'", 'ch.text.trim()', 'abstractKo.trim()'].every((k) => prog.includes(k)), '진행 판정 기준 (개요·관점 / 자료 / 분석 결과 / 장 본문 / 국문초록)');
  const store = read('src/store.tsx');
  ok(store.includes('{storageError && <div className="cloud-save-banner cloud-save-error" role="alert">') && store.includes('저장 다시 시도') && store.includes('현재 내용 백업') && !store.includes('cloud-save-done'), '저장 알림: 실패할 때만 배너(백업·다시 시도 유지), 저장 중·완료는 헤더');
  const top = read('src/components/TopBar.tsx');
  ok(top.includes('pendingSave') && top.includes('storageError') && top.includes('resumeSave') && top.includes('aria-label="현재 위치"'), '헤더: 실제 저장 상태 · 다시 시도 · 현재 위치');
  ok(top.includes('onClick={signOut}') && top.includes('nav.openSettings'), '헤더: 연결 설정 · 로그아웃 유지');
}


/** 17-43. 챕터 집필 화면: 목차 · 도구 막대 · 문서형 편집기 · 접이식 패널 · 집중 모드 (기존 기능 유지) */
function chapterWorkspaceTests() {
  section('17-43. 챕터 집필 화면 구성');
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
  const w = read('src/pages/Writing.tsx');
  const ch = w.slice(w.indexOf('chapter-workspace'), w.indexOf('function SidePanel'));
  ok(['writeChapter(chapter)', 'writeAll', 'ctrl.current?.abort()', 'setVersionsFor(chapter.id)', 'setChapter(chapter.id, { done:', 'setLength(Number', "pendingList('chapter')", 'setCompareId(d.id)', 'todo[chapter.id]'].every((k) => ch.includes(k)), '도구 막대·안내: AI 집필·빈 장·취소·이전 버전·작성 완료·분량·수정안 승인·확인 사항 유지');
  ok(ch.includes('ref={editor.ref} onSelect={editor.remember}') && ch.includes('onChange={(e) => setChapter(chapter.id, { text: e.target.value })}') && (ch.match(/<textarea/g) ?? []).length === 1, '편집기는 하나, 기존 입력·커서 기억·자동 저장 경로 그대로');
  ok(['<ChapterRecsCard', '<SynthesisLinkCard', '<FiguresCard', 'editor.insert(token', '<OutputList', "t.materialIds.includes(m.id)", 'insightId'].every((k) => ch.includes(k)), '보조 패널: 근거 자료·분석 연계·추천·표/그림(커서 위치 삽입)·집필 기록 유지');
  ok(w.includes('<details className="side-panel"') && w.includes('닫아도 안의 내용은 그대로'), '접이식 패널은 details — 닫아도 내용(입력) 유지');
  ok(w.includes("document.body.classList.toggle('writing-focus', focus)") && w.includes("!document.querySelector('.modal-back')") && w.includes('el.setSelectionRange(sel.start, sel.end') && w.includes("document.body.classList.remove('writing-focus')"), '집중 모드: 클래스만 바꿔 편집기 유지, 선택 영역 복원, Esc(창이 없을 때)·화면 이탈 시 해제');
  const css = read('src/styles.css');
  const layer = css.slice(css.indexOf('DESIGN 04'));
  ok(/\.doc-editor \{[^}]*font-size: 16px; line-height: 1\.8/.test(layer) && layer.includes('760px') && layer.includes('@container main') && !/#[0-9a-fA-F]{3,8}\b/.test(layer), '문서형 편집기 16px·행간 1.8·읽기 폭 760px, 본문 폭 기준 다단 전환, 색은 토큰만');
}


/** 17-44. 주요 화면 정돈: 시작하기 현황·다음 작업 · 설계/설정 그룹 · 기존 기능 유지 */
function screensRefineTests() {
  section('17-44. 주요 화면 정돈');
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
  const home = read('src/pages/Home.tsx');
  ok(!home.includes('className="hero"') && home.includes('className="next-task"') && home.includes('checks.find((x) => !x.done)') && home.includes('stepProgress('), '시작하기: 큰 배너 대신 머리말 · 다음 작업(체크리스트의 첫 미완료) · 실제 데이터 현황');
  ok(home.includes('<FlowDiagram go={nav.go} />') && home.includes('시작 체크리스트') && home.includes("nav.go('dashboard')") && home.includes('AI 분석과 AI 집필은 어떻게 다른가요?'), '시작하기: 흐름도·체크리스트·프로젝트 관리·안내 내용 유지 (접기)');
  const design = read('src/pages/Design.tsx');
  ok(design.includes('className="design-layout"') && design.includes('<Writing mode="outline" />') && design.includes('BaseViewField') && design.includes('onClick={save}'), '설계: 연구 정보·기본 관점·목차 배치, 저장 그대로');
  const set = read('src/pages/Settings.tsx');
  ok(set.includes('데이터 관리') && set.includes('className="danger-zone"') && set.includes('전체 백업 받기') && set.includes('ImportFlow') && set.includes('초기화 확인'), '연구 설정: 그룹 제목 · 백업/복원 · 위험 영역 구분, 기능 유지');
  const css = read('src/styles.css');
  const layer = css.slice(css.indexOf('DESIGN 05'));
  ok(!/#[0-9a-fA-F]{3,8}\b/.test(layer) && layer.includes('.compose-layout') && layer.includes('.login-card') && layer.includes('.pdf-toolbar') && layer.includes('.privacy'), '화면 정돈 층: 통합 집필·로그인·PDF 뷰어·개인정보처리방침 포함, 색은 토큰만');
}


/** 17-45. 반응형·접근성 마무리: 대비 · 시작 표시 · 저장 상태 · 헤더 높이 · 서랍 포커스 · 대체 배치 */
function responsiveA11yTests() {
  section('17-45. 반응형 · 접근성 마무리');
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
  const css = read('src/styles.css');
  const hex = (name: string) => (css.match(new RegExp(`--${name}: (#[0-9a-f]{6})`)) ?? [])[1] ?? '';
  const lum = (h: string) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  ok(['gray-0', 'gray-25', 'gray-50', 'gray-100', 'blue-50'].every((bg) => ratio(hex('gray-500'), hex(bg)) >= 4.5), '보조 글자(gray-500)가 흰색·회색·연파랑 바탕에서 WCAG AA 4.5:1 이상');
  ok(ratio(hex('blue-600'), hex('gray-0')) >= 4.5 && ratio(hex('gray-0'), hex('blue-800')) >= 4.5 && ratio(hex('red-700'), hex('red-50')) >= 4.5, '링크·주요 버튼·오류 알림 대비 4.5:1 이상');
  const side = read('src/components/Sidebar.tsx');
  ok(side.includes('시작함') && !side.includes("'✓'") && read('src/pages/Home.tsx').includes('단계를 마쳤다는 판정은 아닙니다'), '진행 표시는 ‘시작함’(완료로 보이지 않게 체크 대신 테두리), 뜻을 안내');
  ok(read('src/components/TopBar.tsx').includes('className="save-text"') && css.includes('.save-status:not(.save-error) .save-text { position: absolute;'), '좁은 화면 저장 상태: 글자는 화면 읽기에 남김');
  ok(read('src/components/TopBar.tsx').includes("setProperty('--topbar-h'") && css.includes('.doc-toolbar { top: var(--topbar-h, 59px); }') && !/--topbar-h: \d/.test(css), '집필 도구 막대는 실제 헤더 높이 아래 (고정값 덮어쓰기 없음)');
  ok(side.includes('export function useDrawerFocus') && side.includes("e.key !== 'Tab'") && side.includes('opener.focus()') && read('src/App.tsx').includes('useDrawerFocus(') && read('src/components/GuestApp.tsx').includes('useDrawerFocus('), '서랍: 열면 안으로 포커스, Tab 순환, 닫으면 메뉴 버튼으로 복귀');
  ok(css.includes('@supports not (container-type: inline-size)') && css.includes('prefers-reduced-motion') && !/\.hero[ .{-]/.test(css), '컨테이너 쿼리 미지원 대체 배치 · 움직임 줄이기 · 쓰지 않는 배너 스타일 정리');
  ok(!read('src/components/GuestApp.tsx').includes('className="hero"') && read('src/components/GuestApp.tsx').includes('guest-head'), '로그인 전 소개 화면도 같은 머리말 구성');
}
