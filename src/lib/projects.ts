/**
 * v3 데이터: 연구 프로젝트 · 프로젝트 이력 · AI 산출물 · 학위논문 집필 상태의 생성·정규화.
 * 저장 데이터·백업 파일에서 읽은 값을 검증해 쓰며, 알 수 없는 값은 버리고 기본값을 사용한다.
 */
import { normTopics } from './triage';
import { withEdits } from './analysis-edits';
import {
  AI_OUTPUT_KINDS,
  PROJECT_STATUSES,
  type AiOutput,
  type Material,
  type Project,
  type ProjectEvent,
  type ThesisChapter,
  type ThesisDraft,
  type ChapterVersion,
  type IntegrationReview,
  type PendingDraft,
  type ReviewIssue,
  type ReviewIssueType,
} from '../types';
import { uid } from './utils';
import { normFigures } from './figures';

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const str = (x: unknown): string | undefined => (typeof x === 'string' ? x : undefined);
const nonEmpty = (x: unknown): string | undefined => (typeof x === 'string' && x.trim() ? x : undefined);
const strArr = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v) => v != null && v !== '').map((v) => String(v).trim()).filter(Boolean) : []);
const isoDate = (x: unknown): string | undefined => {
  if (typeof x !== 'string' || !x.trim()) return undefined;
  const t = Date.parse(x);
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
};
const compact = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

export const listOf = <T>(x: unknown, fn: (v: unknown) => T | null): T[] => (Array.isArray(x) ? (x.map(fn).filter(Boolean) as T[]) : []);

export function newProject(p: Partial<Project> & Pick<Project, 'name'>): Project {
  const t = new Date().toISOString();
  return {
    id: uid(),
    topic: p.name,
    keywords: [],
    overview: '',
    defaultView: '',
    status: '진행 중',
    createdAt: t,
    updatedAt: t,
    degree: '석사',
    department: '',
    advisor: '',
    student: '',
    studentEn: '',
    departmentEn: '',
    ...p,
  };
}

export function normalizeProject(x: unknown): Project | null {
  if (!isObj(x)) return null;
  const name = nonEmpty(x.name)?.trim();
  if (!name) return null;
  const createdAt = isoDate(x.createdAt) ?? new Date().toISOString();
  return compact<Project>({
    id: nonEmpty(x.id)?.trim() ?? uid(),
    name,
    topic: str(x.topic) ?? name,
    keywords: strArr(x.keywords),
    overview: str(x.overview) ?? '',
    questions: nonEmpty(x.questions),
    defaultView: str(x.defaultView) ?? '',
    status: PROJECT_STATUSES.includes(x.status as Project['status']) ? (x.status as Project['status']) : '진행 중',
    createdAt,
    updatedAt: isoDate(x.updatedAt) ?? createdAt,
    degree: x.degree === '박사' ? '박사' : '석사',
    department: str(x.department) ?? '',
    advisor: str(x.advisor) ?? '',
    student: str(x.student) ?? '',
    studentEn: str(x.studentEn) ?? '',
    departmentEn: str(x.departmentEn) ?? '',
    driveFolderId: nonEmpty(x.driveFolderId),
    driveCreatedAt: isoDate(x.driveCreatedAt),
    obsidianPath: nonEmpty(x.obsidianPath),
    obsidianCreatedAt: isoDate(x.obsidianCreatedAt),
    triageTopics: normTopics(x.triageTopics),
    // undefined(정하지 않음)와 [](모두 해제)를 구분해 보존
    analysisPicks: Array.isArray(x.analysisPicks) ? Array.from(new Set(strArr(x.analysisPicks))) : undefined,
    analysisPicksAt: isoDate(x.analysisPicksAt),
  });
}

const EVENT_KINDS: ProjectEvent['kind'][] = ['생성', '수정', '자료', '분석', '집필', '내보내기', '연동', '저장'];

export function normalizeEvent(x: unknown): ProjectEvent | null {
  if (!isObj(x) || !nonEmpty(x.projectId) || !nonEmpty(x.text)) return null;
  return {
    id: nonEmpty(x.id) ?? uid(),
    projectId: x.projectId as string,
    at: isoDate(x.at) ?? new Date().toISOString(),
    kind: EVENT_KINDS.includes(x.kind as ProjectEvent['kind']) ? (x.kind as ProjectEvent['kind']) : '수정',
    text: x.text as string,
  };
}

export function normalizeAiOutput(x: unknown): AiOutput | null {
  if (!isObj(x) || typeof x.content !== 'string' || !nonEmpty(x.projectId)) return null;
  return compact<AiOutput>({
    id: nonEmpty(x.id) ?? uid(),
    projectId: x.projectId as string,
    kind: AI_OUTPUT_KINDS.includes(x.kind as AiOutput['kind']) ? (x.kind as AiOutput['kind']) : '전체 분석',
    title: nonEmpty(x.title) ?? 'AI 결과물',
    createdAt: isoDate(x.createdAt) ?? new Date().toISOString(),
    model: str(x.model) ?? '',
    content: x.content,
    materialIds: strArr(x.materialIds),
    viewHash: nonEmpty(x.viewHash),
    driveFileId: nonEmpty(x.driveFileId),
    driveSyncedAt: isoDate(x.driveSyncedAt),
    obsidianPath: nonEmpty(x.obsidianPath),
  });
}

function normalizeChapter(x: unknown): ThesisChapter | null {
  if (!isObj(x) || !nonEmpty(x.title)) return null;
  return { id: nonEmpty(x.id) ?? uid(), title: x.title as string, sections: strArr(x.sections), text: str(x.text) ?? '', ...(Array.isArray(x.citedIds) ? { citedIds: strArr(x.citedIds) } : {}), ...(x.done === true ? { done: true } : {}) };
}

export function emptyThesis(p: Project): ThesisDraft {
  return {
    projectId: p.id,
    titleKo: p.topic,
    subtitle: '',
    titleEn: '',
    submitYear: String(new Date().getFullYear()),
    submitMonth: '12',
    chapters: [],
    abstractKo: '',
    abstractEn: '',
    keywordsEn: '',
    materialIds: [],
    updatedAt: new Date().toISOString(),
  };
}

export function normalizeThesis(x: unknown): ThesisDraft | null {
  if (!isObj(x) || !nonEmpty(x.projectId)) return null;
  return {
    projectId: x.projectId as string,
    titleKo: str(x.titleKo) ?? '',
    subtitle: str(x.subtitle) ?? '',
    titleEn: str(x.titleEn) ?? '',
    submitYear: str(x.submitYear) ?? String(new Date().getFullYear()),
    submitMonth: str(x.submitMonth) ?? '12',
    chapters: listOf(x.chapters, normalizeChapter),
    abstractKo: str(x.abstractKo) ?? '',
    abstractEn: str(x.abstractEn) ?? '',
    keywordsEn: str(x.keywordsEn) ?? '',
    materialIds: strArr(x.materialIds),
    updatedAt: isoDate(x.updatedAt) ?? new Date().toISOString(),
    docType: x.docType === '학술지논문' ? '학술지논문' : '학위논문',
    journalName: str(x.journalName) ?? '',
    affiliation: str(x.affiliation) ?? '',
    stash: isObj(x.stash)
      ? { chapters: listOf(x.stash.chapters, normalizeChapter), abstractKo: str(x.stash.abstractKo) ?? '', abstractEn: str(x.stash.abstractEn) ?? '', keywordsEn: str(x.stash.keywordsEn) ?? '' }
      : undefined,
    ...(Array.isArray(x.figures) && normFigures(x.figures).length ? { figures: normFigures(x.figures) } : {}),
    ...(isObj(x.synthesisLink) && typeof x.synthesisLink.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(x.synthesisLink.id)
      ? { synthesisLink: { id: x.synthesisLink.id, ...(typeof x.synthesisLink.ackKey === 'string' ? { ackKey: x.synthesisLink.ackKey.slice(0, 80) } : {}) } }
      : {}),
    ...normWritingSafety(x),
    ...normPageGoal(x.pageGoal),
  };
}

/* ───────── 버전·수정안·통합 검토 (형식이 틀린 항목만 버리고 원고는 그대로) ───────── */
const ISSUE_TYPES: ReviewIssueType[] = ['연결성', '논리', '중복', '용어', '인용', '일관성'];
const issueType = (x: unknown): ReviewIssueType => (ISSUE_TYPES.includes(x as ReviewIssueType) ? (x as ReviewIssueType) : '논리');
function normIssue(x: unknown): ReviewIssue | null {
  if (!isObj(x) || typeof x.problem !== 'string') return null;
  return { type: issueType(x.type), quote: str(x.quote) ?? '', problem: x.problem, suggestion: str(x.suggestion) ?? '', ...(nonEmpty(x.replacement) ? { replacement: x.replacement as string } : {}), basis: str(x.basis) ?? '' };
}
function normWritingSafety(x: Record<string, unknown>): Pick<ThesisDraft, 'history' | 'drafts' | 'review'> {
  const out: Pick<ThesisDraft, 'history' | 'drafts' | 'review'> = {};
  const history = Array.isArray(x.history)
    ? x.history.filter(isObj).filter((v) => nonEmpty(v.id) && nonEmpty(v.chapterId) && typeof v.text === 'string').slice(0, 60)
        .map((v): ChapterVersion => ({ id: v.id as string, chapterId: v.chapterId as string, title: str(v.title) ?? '', text: v.text as string, ...(Array.isArray(v.citedIds) ? { citedIds: strArr(v.citedIds) } : {}), at: isoDate(v.at) ?? '', reason: str(v.reason) ?? '' }))
    : [];
  if (history.length) out.history = history;
  const drafts = Array.isArray(x.drafts)
    ? x.drafts.filter(isObj).filter((d) => nonEmpty(d.id) && (d.kind === 'chapter' ? nonEmpty(d.chapterId) && typeof d.text === 'string' : d.kind === 'abstract')).slice(0, 30)
        .map((d): PendingDraft => ({
          id: d.id as string, kind: d.kind as PendingDraft['kind'], baseHash: str(d.baseHash) ?? '', model: str(d.model) ?? '', at: isoDate(d.at) ?? '',
          ...(nonEmpty(d.chapterId) ? { chapterId: d.chapterId as string } : {}), ...(typeof d.text === 'string' ? { text: d.text } : {}),
          ...(Array.isArray(d.citedIds) ? { citedIds: strArr(d.citedIds) } : {}), ...(Array.isArray(d.todo) ? { todo: strArr(d.todo) } : {}),
          ...(typeof d.abstractKo === 'string' ? { abstractKo: d.abstractKo } : {}), ...(typeof d.abstractEn === 'string' ? { abstractEn: d.abstractEn } : {}),
          ...(typeof d.keywordsEn === 'string' ? { keywordsEn: d.keywordsEn } : {}), ...(typeof d.titleEn === 'string' ? { titleEn: d.titleEn } : {}),
        }))
    : [];
  if (drafts.length) out.drafts = drafts;
  if (isObj(x.review)) {
    const r = x.review;
    const chunks: IntegrationReview['chunks'] = {};
    if (isObj(r.chunks))
      for (const [k, v] of Object.entries(r.chunks).slice(0, 400))
        if (isObj(v) && typeof v.summary === 'string')
          chunks[k] = { summary: v.summary, terms: strArr(v.terms), claims: strArr(v.claims), issues: listOf(v.issues, normIssue), chapterId: str(v.chapterId) ?? '', label: str(v.label) ?? '', at: isoDate(v.at) ?? '', model: str(v.model) ?? '' };
    const s = isObj(r.summary) && typeof r.summary.overall === 'string' && typeof r.summary.key === 'string' ? r.summary : undefined;
    const cons = s && isObj(s.consistency) ? s.consistency : {};
    const decisions: IntegrationReview['decisions'] = {};
    if (isObj(r.decisions)) for (const [k, v] of Object.entries(r.decisions)) if (v === 'applied' || v === 'dismissed') decisions[k] = v;
    out.review = {
      chunks,
      decisions,
      ...(s ? { summary: {
        key: s.key as string, at: isoDate(s.at) ?? '', model: str(s.model) ?? '', overall: s.overall as string,
        crossIssues: Array.isArray(s.crossIssues) ? s.crossIssues.filter(isObj).filter((c) => typeof c.problem === 'string').map((c) => ({ type: issueType(c.type), chapters: strArr(c.chapters), problem: c.problem as string, suggestion: str(c.suggestion) ?? '', basis: str(c.basis) ?? '' })) : [],
        consistency: { purpose: str(cons.purpose) ?? '', questions: str(cons.questions) ?? '', method: str(cons.method) ?? '', results: str(cons.results) ?? '' },
      } } : {}),
    };
  }
  return out;
}

/** AI가 만든 자료(origin 'AI 생성 자료')를 AI 산출물로 옮긴다 — 원본 자료 라이브러리와 섞이지 않도록 */
export function aiMaterialToOutput(m: Material, projectId: string): AiOutput {
  return {
    id: m.id,
    projectId,
    kind: '전체 분석',
    title: m.title,
    createdAt: m.createdAt,
    model: '',
    content: m.content ?? withEdits(m.analysis)?.summary ?? '',
    materialIds: [],
  };
}

/** 폴더 이름으로 쓸 수 있게 정리 (Obsidian·Drive 공통) */
export const folderName = (p: Pick<Project, 'name'>) =>
  p.name.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || '연구 프로젝트';

/** 프로젝트 하위 폴더 구성 — Obsidian과 Google Drive에 같은 이름으로 만든다 */
export const PROJECT_SUBFOLDERS = { materials: '자료', ai: 'AI 생성' } as const;

/** 분량 목표 (1~2000쪽 정수만) */
function normPageGoal(x: unknown): Pick<ThesisDraft, 'pageGoal'> {
  if (!isObj(x)) return {};
  const n = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 2000 ? v : undefined);
  const min = n(x.min);
  const max = n(x.max);
  return min || max ? { pageGoal: { ...(min ? { min } : {}), ...(max ? { max } : {}) } } : {};
}
