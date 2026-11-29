/**
 * 종합 분석 → AI 집필 연계 (STEP 08-D-1)
 * - 장별 참고자료 추천: 장 제목·절, 분류(연구자 판단 우선), 종합 분석 주장의 근거로 점수를 매기고 '왜'를 그대로 보여 준다 (AI 호출 없음).
 * - 집필 입력: 종합 분석의 연구자 수정본(숨긴 주장 제외)과 원문·초록에서 확인된 인용만 넘기고,
 *   논문 사실 · 추론 · 근거 부족 · 연구자 해석을 구분해 표시한다. 인용은 근거 자료 목록 안의 자료만.
 * - 이전 기준 결과는 자동으로 쓰지 않는다 (연구자가 그 기준으로 확인했을 때만).
 */
import { SYNTH_SECTIONS, type Claim, type Material, type Project, type SynthesisDoc, type SynthSection, type ThesisChapter, type ThesisFigure } from '../types';
import { queryTerms } from './fulltext';
import { effectiveTriage } from './triage';
import { effectiveCompare } from './compare';
import { effectiveResult, synthesisCriteria, synthesisState } from './synthesis';
import { SECTION_LABEL } from './synthesize';
import { refToken } from './figures';
import { dedupeEvidence } from './synth-viz';

/* ───────── 연계할 결과의 상태 ───────── */

export interface LinkInfo {
  doc: SynthesisDoc;
  title: string;
  state: 'current' | 'stale';
  changed: string[];
  /** 지금 기준 지문 — 연구자 확인(ackKey)과 비교 */
  currentKey: string;
  /** 집필·추천에 써도 되는지 */
  usable: boolean;
  reason?: string;
}
export function linkInfo(doc: SynthesisDoc, title: string, p: Project, materials: Material[], ackKey?: string): LinkInfo {
  const cur = synthesisCriteria(p, materials.filter((m) => doc.materialIds.includes(m.id)), doc.model, doc.promptVersion);
  const st = synthesisState(doc, cur);
  const base = { doc, title, state: st.state, changed: st.changed, currentKey: cur.key };
  if (doc.status !== 'done') return { ...base, usable: false, reason: '완료되지 않은 결과입니다. 종합 분석을 끝까지 실행한 뒤 연계하세요.' };
  if (st.state === 'current') return { ...base, usable: true };
  if (ackKey && ackKey === cur.key) return { ...base, usable: true, reason: `이전 기준 결과 (${st.changed.join(', ')} 변경) — 연구자가 확인하고 사용` };
  return { ...base, usable: false, reason: `이전 기준 결과입니다 (${st.changed.join(', ')} 변경). 자동으로 쓰지 않습니다 — 확인 후 사용하거나 종합 분석을 다시 실행하세요.` };
}

/* ───────── 장의 성격 ───────── */

export type ChapterRole = 'intro' | 'theory' | 'method' | 'results' | 'conclusion' | 'other';
export const ROLE_LABEL: Record<ChapterRole, string> = { intro: '서론', theory: '이론·선행연구', method: '연구 방법', results: '결과·논의', conclusion: '결론', other: '기타' };
export function chapterRole(ch: Pick<ThesisChapter, 'title' | 'sections'>): ChapterRole {
  const t = ch.title;
  if (/서론|들어가며|introduction/i.test(t)) return 'intro';
  if (/이론|선행\s*연구|배경|문헌|literature|theor/i.test(t)) return 'theory';
  if (/방법|설계|절차|대상|method|design/i.test(t)) return 'method';
  if (/결론|제언|맺음|의의|conclusion/i.test(t)) return 'conclusion';
  if (/결과|논의|분석|result|discussion/i.test(t)) return 'results';
  return 'other';
}
/** 장 성격별로 먼저 볼 종합 분석 영역 */
export const ROLE_SECTIONS: Record<ChapterRole, SynthSection[]> = {
  intro: ['overview', 'gaps', 'differentiation', 'questions'],
  theory: ['commonalities', 'differences', 'trends', 'overview'],
  method: ['differences', 'trends', 'gaps'],
  results: ['differences', 'commonalities', 'gaps'],
  conclusion: ['gaps', 'differentiation', 'questions', 'overview'],
  other: [...SYNTH_SECTIONS],
};

/** 장 제목에서 흔한 낱말은 추천 근거로 쓰지 않는다 */
const STOP = new Set(['연구', '연구의', '및', '서론', '결론', '이론적', '배경', '관련', '주요', '대한', '통한', '위한', '방법', '결과', '논의', '분석', '검토', '선행연구', '필요성', '목적', '범위', '문제', '요약', '의의', '한계', '후속', '제언', '절차', '설계', '대상', '자료', '개념', '이론', '그리고', 'the', 'and', 'of']);
export const chapterTerms = (ch: Pick<ThesisChapter, 'title' | 'sections'>) => [
  ...new Set(
    queryTerms(ch.title.replace(/^\s*([ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩⅪⅫ]+|[IVX]+|\d+)\s*[.．]/, ''), ch.sections.map((s) => s.replace(/^\s*\d+[.)]\s*/, '')).join(' '))
      .map((w) => w.replace(/(의|과|와|을|를|에|에서|으로|로)$/, ''))
      .filter((w) => w.length >= 2 && !STOP.has(w) && !/^[\d.]+$/.test(w)),
  ),
];

/* ───────── 장별 참고자료 추천 ───────── */

export interface Recommendation {
  material: Material;
  score: number;
  reasons: string[];
  inBasis: boolean;
}
const effClaims = (doc: SynthesisDoc, secs: SynthSection[]) => {
  const eff = effectiveResult(doc);
  return secs.flatMap((s) => eff[s].map((c) => ({ s, c })));
};
const short = (s: string, n = 40) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export function recommendForChapter(ch: ThesisChapter, materials: Material[], basisIds: Set<string>, link?: LinkInfo, limit = 10): Recommendation[] {
  const terms = chapterTerms(ch);
  const role = chapterRole(ch);
  const claims = link?.usable ? effClaims(link.doc, ROLE_SECTIONS[role]) : [];
  const snap = link?.usable ? link.doc.snapshot : undefined;
  const out: Recommendation[] = [];
  for (const m of materials) {
    if (m.origin === 'AI 생성 자료') continue;
    let score = 0;
    const reasons: string[] = [];
    const lower = (s: string) => s.toLowerCase();
    const titleHit = terms.filter((t) => lower(`${m.title} ${m.bib?.title ?? ''}`).includes(t));
    if (titleHit.length) {
      score += 3 * titleHit.length;
      reasons.push(`자료 제목에 장 제목·절 낱말: ‘${titleHit.slice(0, 3).join('’, ‘')}’`);
    }
    const kwHit = terms.filter((t) => m.keywords.some((k) => lower(k).includes(t)) && !titleHit.includes(t));
    if (kwHit.length) {
      score += 2 * kwHit.length;
      reasons.push(`자료 키워드와 겹침: ‘${kwHit.slice(0, 3).join('’, ‘')}’`);
    }
    const tri = effectiveTriage(m);
    if (tri) {
      const topicHit = tri.topics.filter((tp) => terms.some((t) => lower(tp).includes(t) || t.includes(lower(tp))));
      if (topicHit.length) {
        score += 3;
        reasons.push(`장 제목과 겹치는 분류 주제: ‘${topicHit.join('’, ‘')}’ (${tri.by} 판단)`);
      }
      if (tri.tier === '핵심') score += 2;
      if (tri.tier === '보조') score += 1;
      if (tri.tier === '관련성 낮음') score -= 3;
      if (score > 0 || tri.selected) reasons.push(`분류: ${tri.tier}${tri.selected ? ' · 최종 선택' : ''} (${tri.by} 판단)`);
      if (tri.selected) score += 1;
    }
    const mine = claims.filter(({ c }) => c.evidence.some((e) => e.materialId === m.id));
    if (mine.length) {
      score += 3 * Math.min(mine.length, 3);
      const exact = mine.some(({ c }) => c.evidence.some((e) => e.materialId === m.id && e.match === 'exact'));
      reasons.push(`종합 분석 ‘${SECTION_LABEL[mine[0].s]}’ 주장의 근거${mine.length > 1 ? ` 외 ${mine.length - 1}건` : ''}: “${short(mine[0].c.text)}”${exact ? ' (인용 문구 원문·초록 확인)' : ' (인용 문구 미확인)'}`);
    }
    if (role === 'method' && snap) {
      const it = snap.items.find((x) => x.id === m.id);
      if (it?.fields.method || it?.fields.subjects) {
        score += 1;
        reasons.push('종합 분석 비교표에 연구 방법·대상이 정리됨');
      }
    } else if (role === 'method') {
      const c = effectiveCompare(m.compare);
      if (c.method.text || c.subjects.text) {
        score += 1;
        reasons.push('비교 카드에 연구 방법·대상이 있음');
      }
    }
    if (score > 0 && reasons.length) out.push({ material: m, score, reasons, inBasis: basisIds.has(m.id) });
  }
  return out.sort((a, b) => b.score - a.score || a.material.title.localeCompare(b.material.title)).slice(0, limit);
}

/* ───────── 집필 입력 블록 ───────── */

/** (저자, 연도) — 서지가 없으면 null (인용하게 하지 않음) */
export function citeKey(m: Material): string | null {
  const a = (m.bib?.authors?.[0] ?? m.bib?.author.split(';')[0] ?? '').trim();
  const y = /^\d{4}[a-z]?/.exec(m.bib?.year ?? '')?.[0];
  if (!a || !y) return null;
  const name = /^[가-힣㐀-鿿\s]+$/.test(a) ? a.replace(/\s+/g, '') : a.includes(',') ? a.split(',')[0].trim() : a.split(/\s+/).pop()!;
  const more = (m.bib?.authors?.length ?? m.bib?.author.split(';').filter((x) => x.trim()).length ?? 1) > 1;
  return `${name}${more ? (/^[가-힣]/.test(name) ? ' 외' : ' et al.') : ''}, ${y}`;
}

function tagOf(c: Claim): string {
  if (c.basis === 'researcher') return '[연구자 해석]';
  if (c.kind === 'insufficient') return '[근거 부족]';
  if (c.kind === 'supported' && c.evidence.some((e) => e.match === 'exact' && (e.support === 'supports' || e.support === 'partial'))) return '[논문 근거]';
  return '[추론]';
}

export interface WritingBlock {
  block: string;
  claims: number;
  /** 근거가 근거 자료 목록 밖이라 인용 금지로 표시한 자료 수 */
  outside: number;
  omitted: number;
}
export function synthesisWritingBlock(link: LinkInfo, ch: ThesisChapter, basis: Material[], maxChars = 6000): WritingBlock {
  if (!link.usable) return { block: '', claims: 0, outside: 0, omitted: 0 };
  const byId = new Map(basis.map((m) => [m.id, m]));
  const titleOf = (id: string) => link.doc.snapshot?.items.find((x) => x.id === id)?.title ?? id;
  const role = chapterRole(ch);
  const order = [...ROLE_SECTIONS[role], ...SYNTH_SECTIONS.filter((s) => !ROLE_SECTIONS[role].includes(s))];
  const eff = effectiveResult(link.doc);
  const head = [
    `[종합 분석 결과 연계 — 「${link.title}」 · 연구자 검토본 (연구자 수정 반영, 숨긴 주장 제외)]`,
    ...(link.state === 'stale' ? [`※ 이전 기준 결과 (${link.changed.join(', ')} 변경) — 연구자가 확인하고 사용. 현재 자료와 다를 수 있으니 단정하지 마라.`] : []),
    '표시 규칙: [논문 근거]는 아래 인용 문구가 원문·초록에서 확인된 주장이다. [추론]은 여러 자료에서 이끈 해석이므로 해석임을 밝혀 써라. [근거 부족]은 사실로 쓰지 말고 필요하면 [확인 필요: 이유]로 남겨라. [연구자 해석]은 연구자의 관점이며 논문의 사실처럼 쓰지 마라.',
    '인용은 [자료 목록]의 자료만 (저자, 연도)로 한다. ‘인용 금지’ 표시 자료는 인용하지 마라. 아래에 없는 연구 결과·수치·인용문을 만들지 마라.',
  ];
  const lines: string[] = [];
  let used = head.join('\n').length;
  let claims = 0;
  let omitted = 0;
  const outside = new Set<string>();
  for (const s of order) {
    const list = eff[s];
    if (!list.length) continue;
    const sec = [`## ${SECTION_LABEL[s]}${ROLE_SECTIONS[role].includes(s) ? ` (이 장: ${ROLE_LABEL[role]}과 관련)` : ''}`];
    const body: string[] = [];
    for (const c of list) {
      const ev = dedupeEvidence(c.evidence).map((e) => {
        const m = byId.get(e.materialId);
        if (!m) {
          outside.add(e.materialId);
          return `  · 근거: ${titleOf(e.materialId)} — 근거 자료 목록 밖, 인용 금지`;
        }
        const k = citeKey(m);
        const who = k ? `(${k})` : `${m.title} — 서지 미완성, 인용 표기 전 확인 필요`;
        if (e.quote && e.match === 'exact') return `  · 근거: ${who} ${e.source === 'fulltext' ? '원문' : e.source === 'abstract' ? '초록' : '자료'}${e.pages ? ` p.${e.pages}` : ''} 확인 인용 “${e.quote}”`;
        return `  · 근거: ${who} — 인용 문구 미확인 (직접 인용하지 마라)`;
      });
      const item = [`- ${tagOf(c)} ${c.text}${link.doc.edits[c.id] ? ' (연구자 수정)' : ''}`, ...ev].join('\n');
      if (used + item.length + 1 > maxChars) {
        omitted++;
        continue;
      }
      used += item.length + 1;
      body.push(item);
      claims++;
    }
    if (body.length) {
      lines.push(...sec, ...body);
      used += sec[0].length + 1;
    }
  }
  if (!claims) return { block: '', claims: 0, outside: outside.size, omitted };
  return { block: [...head, ...lines, ...(omitted ? [`(입력 한도로 ${omitted}건 생략 — 이 장과 덜 관련된 영역부터)`] : [])].join('\n'), claims, outside: outside.size, omitted };
}

/** 이 장에 배치된 표·그림: 본문에서 언급할 때 그대로 쓸 참조 표시 */
export function figureRefsBlock(ch: ThesisChapter, figures: ThesisFigure[]): string {
  const here = figures.filter((f) => f.chapterId === ch.id);
  if (!here.length) return '';
  return [
    '[이 장에 배치된 표·그림 — 연구자가 등록한 항목]',
    '본문에서 언급할 때 아래 참조 표시를 그대로 써라 (번호는 출력할 때 자동으로 매겨진다). 새 표·그림 번호나 표 내용·수치를 만들지 마라.',
    ...here.map((f) => `- ${refToken(f)} ${f.caption || '(캡션 없음)'}${f.note ? ` — ${f.note}` : ''}`),
  ].join('\n');
}
