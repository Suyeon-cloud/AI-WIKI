/**
 * 논문 그림·표 관리 (STEP 08-D-1)
 * - 종합 분석 당시 비교표·그림을 등록해 캡션을 고치고, 본문에서 [[표:id]]·[[그림:id]]로 참조한다.
 * - 번호는 기존 집필 지침(스킬)의 체계를 따른다: 학위논문 '표 Ⅱ-1'(장 번호-장 안 순번), 학술지 '표 1'(전체 순번).
 *   캡션 위치·목차 서식 등 확인되지 않은 학교 서식은 정하지 않는다 (HWPX 삽입은 다음 단계).
 */
import type { PaperType, ThesisChapter, ThesisFigure } from '../types';

export const FIGURE_KINDS = ['표', '그림'] as const;
export const MAX_FIGURES = 200;
const MAX_CONTENT = { svg: 120_000, markdown: 60_000 } as const;
const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;
/** 본문 참조 표시 (출력할 때 번호로 바뀜) */
export const REF_RE = /\[\[(표|그림):([A-Za-z0-9_-]{1,80})\]\]/g;
export const refToken = (f: Pick<ThesisFigure, 'kind' | 'id'>) => `[[${f.kind}:${f.id}]]`;
/** 등록과 연결되지 않은 번호 자리 표시 (AI가 넣은 '[표 Ⅱ-1] 제목' 등) */
const PLACEHOLDER_RE = /\[(표|그림)\s*((?:[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩⅪⅫ]+|[IVX]+|\d+)(?:\s*-\s*\d+)?)\]/g;

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown, max: number) => (typeof x === 'string' ? x.slice(0, max) : '');
const iso = (x: unknown) => (typeof x === 'string' && !Number.isNaN(Date.parse(x)) ? new Date(Date.parse(x)).toISOString() : undefined);

export function normFigures(x: unknown): ThesisFigure[] {
  if (!Array.isArray(x)) return [];
  const seen = new Set<string>();
  const out: ThesisFigure[] = [];
  for (const f of x) {
    if (!isObj(f) || typeof f.id !== 'string' || !SAFE_ID.test(f.id) || seen.has(f.id)) continue;
    if (!FIGURE_KINDS.includes(f.kind as never) || (f.format !== 'svg' && f.format !== 'markdown')) continue;
    const content = str(f.content, MAX_CONTENT[f.format]);
    if (f.format === 'svg' && !content.trimStart().startsWith('<svg')) continue;
    const s = isObj(f.source) ? f.source : {};
    seen.add(f.id);
    out.push({
      id: f.id,
      kind: f.kind as ThesisFigure['kind'],
      caption: str(f.caption, 300),
      ...(typeof f.chapterId === 'string' && f.chapterId ? { chapterId: f.chapterId.slice(0, 80) } : {}),
      format: f.format,
      content,
      ...(str(f.note, 1000) ? { note: str(f.note, 1000) } : {}),
      source: {
        synthesisId: str(s.synthesisId, 80),
        synthesisTitle: str(s.synthesisTitle, 200),
        view: str(s.view, 40),
        snapshotAt: iso(s.snapshotAt) ?? '',
        ...(Array.isArray(s.stale) && s.stale.length ? { stale: s.stale.filter((v): v is string => typeof v === 'string').slice(0, 10) } : {}),
        ...(str(s.filterNote, 300) ? { filterNote: str(s.filterNote, 300) } : {}),
      },
      createdAt: iso(f.createdAt) ?? new Date(0).toISOString(),
      updatedAt: iso(f.updatedAt) ?? iso(f.createdAt) ?? new Date(0).toISOString(),
    });
    if (out.length >= MAX_FIGURES) break;
  }
  return out;
}

/* ───────── 번호 ───────── */

const ROMAN = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ', 'Ⅷ', 'Ⅸ', 'Ⅹ', 'Ⅺ', 'Ⅻ'];
/** 장 번호: 장 제목 앞의 'Ⅱ.'·'2.'를 그대로 쓰고, 없으면 장 순서로 */
export function chapterNumeral(ch: Pick<ThesisChapter, 'title'>, index: number): string {
  const m = /^\s*([ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩⅪⅫ]+|[IVX]+|\d+)\s*[.．]/.exec(ch.title);
  return m ? m[1] : ROMAN[index] ?? String(index + 1);
}

export interface FigureNumber {
  /** 예: '표 Ⅱ-1' · '그림 3' */
  label: string;
  chapterId: string;
}
/**
 * 번호 매기기: 배치한 장 안에서, 그 장 본문에 처음 참조된 순서 → 참조되지 않은 것은 등록 순서.
 * 장에 배치하지 않았거나(배치 전) 장이 지워진 항목은 번호를 주지 않는다.
 */
export function figureNumbers(chapters: ThesisChapter[], figures: ThesisFigure[], docType: PaperType = '학위논문'): Map<string, FigureNumber> {
  const out = new Map<string, FigureNumber>();
  const global = { 표: 0, 그림: 0 };
  chapters.forEach((ch, i) => {
    const here = figures.filter((f) => f.chapterId === ch.id);
    const pos = (f: ThesisFigure) => {
      const k = ch.text.indexOf(refToken(f));
      return k < 0 ? Infinity : k;
    };
    const ordered = here.map((f, j) => ({ f, j, p: pos(f) })).sort((a, b) => a.p - b.p || a.j - b.j);
    const local = { 표: 0, 그림: 0 };
    for (const { f } of ordered) {
      const n = docType === '학술지논문' ? ++global[f.kind] : ++local[f.kind];
      out.set(f.id, { label: docType === '학술지논문' ? `${f.kind} ${n}` : `${f.kind} ${chapterNumeral(ch, i)}-${n}`, chapterId: ch.id });
    }
  });
  return out;
}

/** 본문 참조를 번호로 (출력·내보내기용). 없는 항목·배치 전 항목은 확인 표시로 남긴다 */
export function resolveRefs(text: string, nums: Map<string, FigureNumber>, figures: ThesisFigure[]): string {
  return text.replace(REF_RE, (_, kind: string, id: string) => {
    const n = nums.get(id);
    if (n) return `[${n.label}]`;
    return figures.some((f) => f.id === id) ? `[확인 필요: ${kind} 배치 전]` : `[확인 필요: 등록되지 않은 ${kind}]`;
  });
}

/* ───────── 그림·표 목차 ───────── */

export interface ListEntry {
  label: string;
  caption: string;
  id: string;
}
export function figureLists(chapters: ThesisChapter[], figures: ThesisFigure[], docType: PaperType = '학위논문'): { 표: ListEntry[]; 그림: ListEntry[]; unplaced: ThesisFigure[] } {
  const nums = figureNumbers(chapters, figures, docType);
  const entries = figures.filter((f) => nums.has(f.id)).map((f) => ({ f, n: nums.get(f.id)! }));
  const chIndex = (id: string) => chapters.findIndex((c) => c.id === id);
  const seq = (label: string) => Number(/(\d+)$/.exec(label)?.[1] ?? 0);
  entries.sort((a, b) => chIndex(a.n.chapterId) - chIndex(b.n.chapterId) || seq(a.n.label) - seq(b.n.label));
  const pick = (k: '표' | '그림') => entries.filter((e) => e.f.kind === k).map((e) => ({ label: e.n.label, caption: e.f.caption || '(캡션 없음)', id: e.f.id }));
  return { 표: pick('표'), 그림: pick('그림'), unplaced: figures.filter((f) => !nums.has(f.id)) };
}
export function figureListsMarkdown(chapters: ThesisChapter[], figures: ThesisFigure[], docType: PaperType = '학위논문'): string {
  const l = figureLists(chapters, figures, docType);
  const sec = (title: string, xs: ListEntry[]) => [`## ${title}`, '', ...(xs.length ? xs.map((x) => `- [${x.label}] ${x.caption}`) : ['- (없음)']), ''];
  return [
    ...sec('표 목차', l.표),
    ...sec('그림 목차', l.그림),
    `> 번호: ${docType === '학술지논문' ? '전체 순번 (표 1, 그림 1)' : '장 번호-장 안 순번 (표 Ⅱ-1)'} — 기존 집필 지침 기준. 쪽 번호·목차 서식은 HWPX 단계에서 학교 서식을 확인해 정합니다.`,
    ...(l.unplaced.length ? [`> 장에 배치하지 않아 번호가 없는 항목 ${l.unplaced.length}건은 목차에서 뺐습니다.`] : []),
    '',
  ].join('\n');
}

/* ───────── 점검 ───────── */

export type FigureIssueKind = '본문 참조 없음' | '등록되지 않은 항목 참조' | '배치 전 항목 참조' | '장 배치 전' | '캡션 없음' | '번호 자리 표시만 있음' | '이전 기준 자료';
export interface FigureIssue {
  kind: FigureIssueKind;
  id?: string;
  chapterId?: string;
  text: string;
}
export function checkFigures(chapters: ThesisChapter[], figures: ThesisFigure[], docType: PaperType = '학위논문'): FigureIssue[] {
  const nums = figureNumbers(chapters, figures, docType);
  const byId = new Map(figures.map((f) => [f.id, f]));
  const referenced = new Set<string>();
  const issues: FigureIssue[] = [];
  for (const ch of chapters) {
    for (const m of ch.text.matchAll(REF_RE)) {
      const f = byId.get(m[2]);
      referenced.add(m[2]);
      if (!f) issues.push({ kind: '등록되지 않은 항목 참조', id: m[2], chapterId: ch.id, text: `${ch.title}: ${m[0]} — 지워졌거나 등록되지 않은 ${m[1]}` });
      else if (!nums.has(f.id)) issues.push({ kind: '배치 전 항목 참조', id: f.id, chapterId: ch.id, text: `${ch.title}: ${f.kind} ‘${f.caption || f.id}’ — 장에 배치해야 번호가 생김` });
    }
    for (const m of ch.text.matchAll(PLACEHOLDER_RE)) issues.push({ kind: '번호 자리 표시만 있음', chapterId: ch.id, text: `${ch.title}: ${m[0]} — 등록된 ${m[1]}와 연결되지 않은 번호 (등록 후 참조 표시로 바꾸세요)` });
  }
  for (const f of figures) {
    if (!referenced.has(f.id)) issues.push({ kind: '본문 참조 없음', id: f.id, text: `${f.kind} ‘${f.caption || f.id}’ — 본문에서 언급하지 않음` });
    if (!nums.has(f.id)) issues.push({ kind: '장 배치 전', id: f.id, text: `${f.kind} ‘${f.caption || f.id}’ — 장을 고르지 않아 번호·목차에서 빠짐` });
    if (!f.caption.trim()) issues.push({ kind: '캡션 없음', id: f.id, text: `${f.kind} ${nums.get(f.id)?.label ?? f.id} — 캡션을 입력하세요` });
    if (f.source.stale?.length) issues.push({ kind: '이전 기준 자료', id: f.id, text: `${f.kind} ‘${f.caption || f.id}’ — 등록 당시 이미 이전 기준 결과 (${f.source.stale.join(', ')} 변경)` });
  }
  return issues;
}

/** 캡션 속 인용도 인용 점검에 넣기 위한 가상 장 */
export const captionChapters = (figures: ThesisFigure[]): ThesisChapter[] =>
  figures.filter((f) => f.caption.trim() || f.note?.trim()).map((f) => ({ id: `figure:${f.id}`, title: `${f.kind} 캡션 ‘${f.caption.slice(0, 30)}’`, sections: [], text: [f.caption, f.note ?? ''].join('\n') }));

/* ───────── HWPX용 ───────── */

/** 등록한 비교표(Markdown)의 표 부분 → 칸 글자 (머리 행 포함). 이스케이프·줄바꿈·기울임 표시 정리 */
export function tableRowsOf(md: string): string[][] {
  const rows: string[][] = [];
  for (const line of md.split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('|') || /^\|(\s*:?-{3,}:?\s*\|)+$/.test(t)) continue;
    const cells: string[] = [];
    let cur = '';
    for (let i = 1; i < t.length; i++) {
      const c = t[i];
      if (c === '\\' && i + 1 < t.length) {
        cur += t[++i];
        continue;
      }
      if (c === '|') {
        cells.push(cur);
        cur = '';
        continue;
      }
      cur += c;
    }
    rows.push(cells.map((x) => x.trim().replace(/<br>/g, '\n').replace(/\*\(([^)]*)\)\*/g, '($1)')));
  }
  return rows;
}

/** 선행연구 비교표(9열)를 HWPX용으로: 제목·연도·주제를 '연구' 한 열로 합쳐 7열로 (글은 빠짐없이 줄바꿈으로 보존) */
export function compactCompareRows(rows: string[][]): string[][] {
  const h = rows[0] ?? [];
  if (h[0] !== '#' || h[1] !== '제목' || h[2] !== '연도' || h[3] !== '주제') return rows;
  return rows.map((r, i) => (i === 0 ? ['#', '연구 (제목 · 연도 · 주제)', ...r.slice(4)] : [r[0], [r[1], [r[2] && r[2] !== '-' ? r[2] : '연도 없음', r[3]].filter(Boolean).join(' · ')].join('\n'), ...r.slice(4)]));
}

/** PNG 머리(IHDR)의 픽셀 크기 — PNG가 아니면 null */
export function pngSize(b: Uint8Array): { width: number; height: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 24 || sig.some((v, i) => b[i] !== v)) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { width: v.getUint32(16), height: v.getUint32(20) };
}

/** 표·그림 아래 출처 한 줄: 연구자 주석이 있으면 그것을, 없으면 종합 분석 출처·당시 기준 */
export const figureSource = (f: ThesisFigure) =>
  f.note?.trim() || `출처: AI-WIKI 종합 분석 「${f.source.synthesisTitle}」 (분석 당시 ${f.source.snapshotAt.slice(0, 10)} 기준${f.source.filterNote ? ` · ${f.source.filterNote}` : ''})`;
