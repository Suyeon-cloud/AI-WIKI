/**
 * 학위논문 분량 추정 (순수 함수). HWPX 출력과 같은 지면·글자 모양으로 어림한 **예상 쪽수**이며,
 * 실제 쪽수는 한글에서 열어 확인해야 한다 (글꼴·줄 나눔·표·그림 배치에 따라 달라짐).
 * 지면: 19×26 cm, 좌 3·우 2 cm, 위 3.5·아래 3 cm (서식 5) · 본문 11pt, 줄 간격 180%
 */
import { BODY_METRICS, BUILTIN_LAYOUT } from './hwpx';
import type { ThesisChapter, ThesisDraft } from '../types';

const PT_MM = 25.4 / 72;
/** 한 쪽에 들어가는 본문 줄 수와 한 줄 글자 수 (한글 기준) */
export function bodyGrid(layout = BUILTIN_LAYOUT, m = BODY_METRICS) {
  const charMm = m.sizePt * PT_MM;
  return { linesPerPage: Math.floor(layout.bodyMm / (charMm * (m.linePct / 100))), charsPerLine: Math.floor(layout.textMm / charMm) };
}
/** 글자 폭 단위 (한글·한자·전각 1, 영문·숫자·공백 0.55) */
const units = (s: string) => [...s].reduce((a, ch) => a + (/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(ch) ? 1 : 0.55), 0);

/** 장 본문의 예상 줄 수: 문단마다 줄 나눔(첫 줄 2자 들여쓰기), 절·항 제목은 위아래 여백 포함 2.5줄·1.5줄 */
export function chapterLines(text: string, g = bodyGrid()): number {
  let lines = 3; // 장 제목 (위아래 여백 포함)
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || /^\[\^[^\]]+\]:/.test(l)) continue; // 각주 정의는 쪽 아래 각주로 (본문 줄에서 제외)
    if (/^##\s/.test(l) && !/^###/.test(l)) { lines += 2.5; continue; }
    if (/^###\s/.test(l)) { lines += 1.5; continue; }
    const t = l.replace(/\[\^[^\]]+\]/g, '').replace(/\[\[(표|그림):[^\]]+\]\]/g, '');
    lines += Math.max(1, Math.ceil((units(t) + 2) / g.charsPerLine));
  }
  return lines;
}

export interface FigureLike { kind: '표' | '그림'; chapterId?: string; rows?: number }
/** 표: (행 수 + 캡션·출처 3줄), 그림: 약 14줄 (본문 폭 그림 기준 어림) */
export const figureLines = (f: FigureLike) => (f.kind === '표' ? (f.rows ?? 6) + 3 : 14);

export interface ChapterEstimate { id: string; title: string; chars: number; charsNoSpace: number; pages: number; done: boolean }
export interface PageEstimate {
  chapters: ChapterEstimate[];
  body: number;
  front: number;
  back: number;
  total: number;
  charsNoSpace: number;
}

/**
 * 예상 쪽수. 장마다 새 쪽에서 시작하므로 장 단위로 올림.
 * front: 겉표지·속표지·심사청구서·인정서(4) + 초록(있으면 1) + 목차(장·절 수로 어림) + 표·그림 목차
 * back: 참고문헌(항목당 약 2.5줄) + ABSTRACT(있으면 1)
 */
export function estimatePages(t: Pick<ThesisDraft, 'chapters' | 'abstractKo' | 'abstractEn'>, o: { references?: number; figures?: FigureLike[] } = {}): PageEstimate {
  const g = bodyGrid();
  const figs = o.figures ?? [];
  const chapters = t.chapters.map((c: ThesisChapter): ChapterEstimate => {
    const extra = figs.filter((f) => f.chapterId === c.id).reduce((a, f) => a + figureLines(f), 0);
    const lines = c.text.trim() ? chapterLines(c.text, g) + extra : 0;
    return { id: c.id, title: c.title, chars: c.text.length, charsNoSpace: c.text.replace(/\s/g, '').length, pages: lines ? Math.ceil(lines / g.linesPerPage) : 0, done: !!c.done };
  });
  const body = chapters.reduce((a, c) => a + c.pages, 0);
  const tocLines = t.chapters.reduce((a, c) => a + 1 + (c.text.match(/^##\s/gm) ?? []).length, 3);
  const placed = figs.filter((f) => f.chapterId);
  const figList = (['표', '그림'] as const).reduce((a, k) => a + (placed.some((f) => f.kind === k) ? Math.ceil((placed.filter((f) => f.kind === k).length + 3) / g.linesPerPage) : 0), 0);
  const front = 4 + (t.abstractKo?.trim() ? 1 : 0) + Math.max(1, Math.ceil(tocLines / g.linesPerPage)) + figList;
  const back = (o.references ? Math.ceil((3 + o.references * 2.5) / g.linesPerPage) : 0) + (t.abstractEn?.trim() ? 1 : 0);
  return { chapters, body, front, back, total: front + body + back, charsNoSpace: chapters.reduce((a, c) => a + c.charsNoSpace, 0) };
}

/** 기준 쪽수: 석사 60 · 박사 120 (연구자가 정한 과제 제출 기준). 목표는 연구자가 정한다 */
export const DEGREE_MIN: Record<'석사' | '박사', number> = { 석사: 60, 박사: 120 };
export function pageStatus(total: number, degree: '석사' | '박사', goal?: { min?: number; max?: number }) {
  const min = DEGREE_MIN[degree];
  return {
    min,
    meetsMin: total >= min,
    short: Math.max(0, min - total),
    goal: goal?.min || goal?.max ? { min: goal.min, max: goal.max, inRange: (!goal.min || total >= goal.min) && (!goal.max || total <= goal.max) } : undefined,
  };
}
