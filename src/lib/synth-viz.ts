/**
 * 종합 분석 결과의 비교표·그림 (STEP 08-C)
 * - 모든 집계는 분석 당시 기준(doc.snapshot)의 실제 자료 값으로만 계산한다. AI가 만든 수치는 쓰지 않는다.
 * - 한 자료는 한 집계 칸에만 들어간다 (교집합은 '정확히 그 주제 조합'으로 배타 집계 → 합계 = 대상 수).
 * - 정보 부족·미분류는 따로 센다.
 */
import { COMPARE_FIELDS, SYNTH_SECTIONS, TRIAGE_TIERS, type CompareField, type EvidenceRef, type SynthesisDoc, type SynthSnapItem, type SynthSnapshot, type TriageTier } from '../types';
import { COMPARE_LABEL } from './compare';
import { effectiveResult } from './synthesis';
import { SECTION_LABEL } from './synthesize';

export const BASIS_LABEL: Record<string, string> = { stated: '명시', summary: '분석 요약', inferred: '추론', researcher: '연구자 수정', missing: '정보 부족' };
export const SOURCE_LABEL = { fulltext: '원문', abstract: '초록', none: '원문·초록 없음' } as const;
export const UNCLASSIFIED = '미분류';
export const NO_INFO = '정보 부족';

/* ───────── 비교표 ───────── */

export interface TableFilter {
  q?: string;
  topic?: string; // '' 전체 · UNCLASSIFIED
  tier?: TriageTier | '';
  only?: '' | 'missing' | 'researcher';
}

export function filterItems(snap: SynthSnapshot, f: TableFilter): SynthSnapItem[] {
  const q = f.q?.trim().toLowerCase();
  return snap.items.filter((it) => {
    if (f.topic === UNCLASSIFIED ? it.topics.length > 0 : f.topic && !it.topics.includes(f.topic)) return false;
    if (f.tier && it.tier !== f.tier) return false;
    if (f.only === 'missing' && COMPARE_FIELDS.every((k) => it.fields[k])) return false;
    if (f.only === 'researcher' && !COMPARE_FIELDS.some((k) => it.fields[k]?.basis === 'researcher')) return false;
    if (q) {
      const hay = [it.title, it.authors ?? '', it.year ?? '', it.topics.join(' '), ...COMPARE_FIELDS.map((k) => it.fields[k]?.text ?? '')].join('\n').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/* ───────── 주제 교집합 (벤다이어그램 · UpSet) ───────── */

/** 당시 분류 주제 목록 순서를 따르고, 목록 밖 주제(연구자 판단 등)는 뒤에 붙인다 */
export function topicList(snap: SynthSnapshot): { topic: string; count: number }[] {
  const order = [...snap.topics];
  for (const it of snap.items) for (const t of it.topics) if (!order.includes(t)) order.push(t);
  return order.map((topic) => ({ topic, count: snap.items.filter((it) => it.topics.includes(topic)).length })).filter((x) => x.count > 0);
}

export interface Region {
  /** 정확히 이 주제들에 (선택 주제 중에서) 속함 */
  topics: string[];
  ids: string[];
}
export interface VennData {
  topics: string[];
  regions: Region[];
  /** 분류됐지만 선택 주제에 하나도 속하지 않음 */
  outside: string[];
  unclassified: string[];
  total: number;
}

const subsets = (ts: string[]) => {
  const out: string[][] = [];
  for (let mask = 1; mask < 1 << ts.length; mask++) out.push(ts.filter((_, i) => mask & (1 << i)));
  return out;
};

/** 2~3개 주제의 배타 영역 (각 자료는 정확히 한 영역 · 선택 주제 밖 · 미분류 중 하나) */
export function venn(snap: SynthSnapshot, topics: string[]): VennData {
  const ts = [...new Set(topics)].slice(0, 3);
  const key = (xs: string[]) => xs.join('\u0001');
  const regions = new Map(subsets(ts).map((s) => [key(s), { topics: s, ids: [] as string[] }]));
  const outside: string[] = [];
  const unclassified: string[] = [];
  for (const it of snap.items) {
    if (!it.topics.length) unclassified.push(it.id);
    else {
      const hit = ts.filter((t) => it.topics.includes(t));
      if (hit.length) regions.get(key(hit))!.ids.push(it.id);
      else outside.push(it.id);
    }
  }
  return { topics: ts, regions: [...regions.values()], outside, unclassified, total: snap.items.length };
}

export interface UpsetData {
  topics: { topic: string; count: number }[];
  /** 정확히 같은 주제 조합끼리 (많은 순) */
  combos: Region[];
  unclassified: string[];
  total: number;
}
export function upset(snap: SynthSnapshot): UpsetData {
  const tl = topicList(snap);
  const order = tl.map((x) => x.topic);
  const groups = new Map<string, Region>();
  const unclassified: string[] = [];
  for (const it of snap.items) {
    if (!it.topics.length) {
      unclassified.push(it.id);
      continue;
    }
    const ts = [...it.topics].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const k = ts.join('\u0001');
    if (!groups.has(k)) groups.set(k, { topics: ts, ids: [] });
    groups.get(k)!.ids.push(it.id);
  }
  const combos = [...groups.values()].sort((a, b) => b.ids.length - a.ids.length || a.topics.length - b.topics.length || a.topics.join().localeCompare(b.topics.join()));
  return { topics: tl, combos, unclassified, total: snap.items.length };
}

/* ───────── 분포 (연도 · 방법 · 대상) ───────── */

export interface Bucket {
  label: string;
  ids: string[];
  /** 정보 부족·미분류처럼 따로 보여 줄 칸 */
  special?: boolean;
}
export interface Distribution {
  title: string;
  basis: string;
  buckets: Bucket[];
  total: number;
}

export function yearDistribution(snap: SynthSnapshot): Distribution {
  const by = new Map<string, string[]>();
  const none: string[] = [];
  for (const it of snap.items) {
    if (!it.year) none.push(it.id);
    else by.set(it.year, [...(by.get(it.year) ?? []), it.id]);
  }
  const years = [...by.keys()].sort();
  // 첫 해~마지막 해 사이의 빈 해도 0으로 보여 준다 (동향이 끊겨 보이지 않도록)
  const all: string[] = [];
  if (years.length) for (let y = Number(years[0]); y <= Number(years[years.length - 1]); y++) all.push(String(y));
  return {
    title: '연도별 연구 동향',
    basis: '서지정보의 발행 연도(확인된 4자리 연도)만 집계. 연도가 없는 자료는 ‘연도 정보 없음’에 따로 표시',
    buckets: [...all.map((y) => ({ label: y, ids: by.get(y) ?? [] })), ...(none.length ? [{ label: '연도 정보 없음', ids: none, special: true }] : [])],
    total: snap.items.length,
  };
}

/** 낱말 규칙 (AI 판단 아님). 위에서부터 먼저 맞는 범주 하나에만 넣는다 */
export const METHOD_RULES: { label: string; re: RegExp }[] = [
  { label: '혼합 연구', re: /혼합\s*(연구|방법)|mixed[\s-]*method/i },
  { label: '문헌·메타분석', re: /메타\s*분석|체계적\s*문헌|문헌\s*(고찰|연구|분석|검토)|선행연구\s*분석|meta[\s-]*analys|systematic\s+review|literature\s+review|scoping\s+review/i },
  { label: '내용·텍스트 분석', re: /내용\s*분석|텍스트\s*마이닝|토픽\s*모델|담론\s*분석|content\s+analys|text\s+mining|topic\s+model/i },
  { label: '개발·설계 연구', re: /개발\s*연구|설계\s*기반|프로그램\s*(을\s*)?개발|모형\s*개발|design[\s-]*based|development\s+research/i },
  { label: '양적 연구', re: /설문|통계|회귀|t\s*-?\s*검정|분산\s*분석|ANOVA|구조\s*방정식|SEM\b|요인\s*분석|상관\s*분석|실험|사전\s*[-·]?\s*사후|양적|quantitative|survey|regression|experiment/i },
  { label: '질적 연구', re: /면담|인터뷰|사례\s*연구|질적|근거\s*이론|현상학|내러티브|참여\s*관찰|관찰|FGI|포커스\s*그룹|qualitative|interview|case\s+study|ethnograph/i },
];
export const SUBJECT_RULES: { label: string; re: RegExp }[] = [
  { label: '유아', re: /유아|영유아|어린이집|유치원|preschool|kindergarten/i },
  { label: '초등', re: /초등|elementary|primary\s+school/i },
  { label: '중등', re: /중학|고등학|고교|중등|청소년|middle\s+school|high\s+school|secondary|adolescen/i },
  { label: '대학·대학원', re: /대학생|대학원|대학교|university|college|undergraduate/i },
  { label: '교사·교원', re: /교사|교원|예비\s*교사|teacher/i },
  { label: '성인·일반', re: /성인|일반인|시민|이용자|사용자|소비자|직장인|노인|adult|user|consumer/i },
  { label: '문헌·콘텐츠', re: /논문|문헌|기사|콘텐츠|영상|게시물|텍스트|자료\s*\d|articles?|contents?|videos?|posts?/i },
];

/** 혼합 연구는 '양적'과 '질적' 낱말이 함께 있어도 해당 */
function methodOf(text: string): string {
  if (METHOD_RULES[0].re.test(text)) return METHOD_RULES[0].label;
  const quant = METHOD_RULES.find((r) => r.label === '양적 연구')!.re.test(text);
  const qual = METHOD_RULES.find((r) => r.label === '질적 연구')!.re.test(text);
  if (quant && qual) return '혼합 연구';
  return METHOD_RULES.find((r) => r.re.test(text))?.label ?? '';
}
/** 대상: 본문에서 가장 먼저 나오는 범주 하나 */
function subjectOf(text: string): string {
  let best = '';
  let pos = Infinity;
  for (const r of SUBJECT_RULES) {
    const m = r.re.exec(text);
    if (m && m.index < pos) {
      pos = m.index;
      best = r.label;
    }
  }
  return best;
}

function ruleDistribution(snap: SynthSnapshot, field: CompareField, rules: { label: string }[], pick: (t: string) => string, title: string, basis: string): Distribution {
  const by = new Map<string, string[]>(rules.map((r) => [r.label, []]));
  const other: string[] = [];
  const none: string[] = [];
  for (const it of snap.items) {
    const t = it.fields[field]?.text;
    if (!t) none.push(it.id);
    else {
      const c = pick(t);
      if (c) by.get(c)!.push(it.id);
      else other.push(it.id);
    }
  }
  return {
    title,
    basis,
    buckets: [...[...by.entries()].map(([label, ids]) => ({ label, ids })), { label: '기타 (규칙 밖)', ids: other, special: true }, { label: NO_INFO, ids: none, special: true }],
    total: snap.items.length,
  };
}
export const methodDistribution = (snap: SynthSnapshot) =>
  ruleDistribution(snap, 'method', [...METHOD_RULES], methodOf, '연구 방법 분포', `비교표 ‘${COMPARE_LABEL.method}’ 칸(연구자 수정본 우선)의 낱말 규칙으로 한 자료를 한 범주에만 배정 (AI 판단 아님). 양적·질적 낱말이 함께 있으면 혼합. 칸이 비면 ${NO_INFO}`);
export const subjectDistribution = (snap: SynthSnapshot) =>
  ruleDistribution(snap, 'subjects', [...SUBJECT_RULES], subjectOf, '연구 대상 분포', `비교표 ‘${COMPARE_LABEL.subjects}’ 칸(연구자 수정본 우선)에서 가장 먼저 나오는 대상 낱말로 한 범주에만 배정 (AI 판단 아님). 칸이 비면 ${NO_INFO}`);
export function tierDistribution(snap: SynthSnapshot): Distribution {
  return {
    title: '분류 등급 분포',
    basis: '분석 당시 분류 등급 (연구자 판단 우선)',
    buckets: [...TRIAGE_TIERS.map((t) => ({ label: t, ids: snap.items.filter((it) => it.tier === t).map((it) => it.id) })), { label: UNCLASSIFIED, ids: snap.items.filter((it) => !it.tier).map((it) => it.id), special: true }],
    total: snap.items.length,
  };
}

/** 검산: 모든 자료가 정확히 한 칸에 들어갔는지 */
export function checkPartition(groups: string[][], all: string[]): { missing: string[]; duplicated: string[] } {
  const seen = new Map<string, number>();
  for (const g of groups) for (const id of g) seen.set(id, (seen.get(id) ?? 0) + 1);
  return { missing: all.filter((id) => !seen.has(id)), duplicated: [...seen.entries()].filter(([, n]) => n > 1).map(([id]) => id) };
}

/* ───────── 내보내기: 출처·대상·기준 ───────── */

export interface ExportInfo {
  /** 결과 제목 */
  title: string;
  doc: SynthesisDoc;
  /** 이전 기준 결과면 바뀐 기준 */
  staleParts?: string[];
}
const day = (iso: string) => iso.slice(0, 10);
export function provenance(info: ExportInfo): string[] {
  const s = info.doc.snapshot;
  return [
    `출처: AI-WIKI 종합 분석 「${info.title}」 (결과 ${info.doc.id} · 판 ${info.doc.revision} · ${day(info.doc.createdAt)})`,
    `분석 대상: ${s?.items.length ?? info.doc.materialIds.length}편 (분석 당시 ${s ? day(s.at) : day(info.doc.createdAt)} 기준 자료·분류)`,
    ...(info.staleParts?.length ? [`주의: 현재 자료와 기준이 다름 (${info.staleParts.join(', ')} 변경) — 당시 기준 그대로 표시`] : []),
  ];
}

const CSV_RISKY = /^[=+\-@\t\r]/;
const csvCell = (v: string) => {
  const x = CSV_RISKY.test(v) ? `'${v}` : v; // 스프레드시트 수식 실행 방지
  return /[",\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x;
};
const fieldCell = (it: SynthSnapItem, f: CompareField) => it.fields[f]?.text ?? `(${NO_INFO})`;
const basisCell = (it: SynthSnapItem) => COMPARE_FIELDS.map((f) => `${COMPARE_LABEL[f]}:${BASIS_LABEL[it.fields[f]?.basis ?? 'missing']}`).join('; ');

/** 비교표 CSV (UTF-8 BOM — 엑셀 한글) · 맨 위에 출처·대상·기준 */
export function tableCsv(info: ExportInfo, items: SynthSnapItem[], filterNote = ''): string {
  const head = ['번호', '제목', '저자', '연도', '분류', '주제', ...COMPARE_FIELDS.map((f) => COMPARE_LABEL[f]), '근거 성격', '근거 자료 종류'];
  const rows = items.map((it, i) => [String(i + 1), it.title, it.authors ?? '', it.year ?? '', it.tier ?? UNCLASSIFIED, it.topics.join(', ') || UNCLASSIFIED, ...COMPARE_FIELDS.map((f) => fieldCell(it, f)), basisCell(it), SOURCE_LABEL[it.source]]);
  const meta = [...provenance(info), `표시 자료: ${items.length}편${filterNote ? ` (${filterNote})` : ''}`, '연구자 수정본 우선 · 근거 성격: 명시(원문 인용 확인)·분석 요약·추론·연구자 수정·정보 부족'];
  return '﻿' + [...meta.map((m) => csvCell(`# ${m}`)), '', head.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n') + '\r\n';
}

const mdCell = (v: string) => v.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
export function tableMarkdown(info: ExportInfo, items: SynthSnapItem[], filterNote = ''): string {
  const head = ['#', '제목', '연도', '주제', ...COMPARE_FIELDS.map((f) => COMPARE_LABEL[f])];
  const lines = [
    `| ${head.join(' | ')} |`,
    `|${head.map(() => '---').join('|')}|`,
    ...items.map((it, i) => `| ${[String(i + 1), it.title, it.year ?? '-', it.topics.join(', ') || UNCLASSIFIED, ...COMPARE_FIELDS.map((f) => (it.fields[f] ? `${it.fields[f]!.text} *(${BASIS_LABEL[it.fields[f]!.basis]})*` : `*(${NO_INFO})*`))].map(mdCell).join(' | ')} |`),
  ];
  return [`## 선행연구 비교표`, '', ...provenance(info).map((x) => `> ${x}`), `> 표시 자료: ${items.length}편${filterNote ? ` (${filterNote})` : ''} · 연구자 수정본 우선`, '', ...lines, ''].join('\n');
}

/* ───────── 그림 (SVG) ───────── */

const FONT = "'Noto Sans KR','Malgun Gothic','Apple SD Gothic Neo',sans-serif";
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const PALETTE = ['#4C78A8', '#F58518', '#54A24B', '#B279A2', '#E45756', '#72B7B2', '#9D755D'];
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** 그림 공통 틀: 제목 + 본문 + 아래 출처·대상·기준 (그림만 떼어 써도 맥락 유지) */
function frame(w: number, bodyH: number, title: string, body: string, notes: string[]): string {
  const lines = notes.flatMap((n) => wrap(n, Math.floor((w - 32) / 11.5)) /* 한글 11px 글자 폭 기준 (넘치지 않게) */);
  const h = 48 + bodyH + 16 + lines.length * 16 + 12;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${esc(FONT)}">`,
    `<rect width="${w}" height="${h}" fill="#ffffff"/>`,
    `<text x="16" y="30" font-size="17" font-weight="700" fill="#222">${esc(title)}</text>`,
    `<g transform="translate(0,48)">${body}</g>`,
    ...lines.map((l, i) => `<text x="16" y="${48 + bodyH + 24 + i * 16}" font-size="11" fill="#555">${esc(l)}</text>`),
    `</svg>`,
  ].join('\n');
}
function wrap(s: string, n: number): string[] {
  const out: string[] = [];
  let rest = s;
  while (rest.length > n) {
    const i = rest.lastIndexOf(' ', n);
    const k = i > n * 0.5 ? i : n;
    out.push(rest.slice(0, k));
    rest = rest.slice(k).trimStart();
  }
  return [...out, rest];
}

export function vennSvg(v: VennData, info: ExportInfo): string {
  const w = 640;
  const bodyH = 360;
  const n = v.topics.length;
  const r = 110;
  const centers = n === 2 ? [[240, 170], [380, 170]] : [[250, 140], [370, 140], [310, 240]];
  const circles = v.topics.map((_, i) => `<circle cx="${centers[i][0]}" cy="${centers[i][1]}" r="${r}" fill="${PALETTE[i]}" fill-opacity="0.22" stroke="${PALETTE[i]}" stroke-width="2"/>`);
  const labelPos = n === 2 ? [[150, 40], [470, 40]] : [[130, 30], [490, 30], [310, 372]];
  const labels = v.topics.map((t, i) => `<text x="${labelPos[i][0]}" y="${labelPos[i][1]}" text-anchor="middle" font-size="14" font-weight="700" fill="${PALETTE[i]}">${esc(cut(t, 16))} (${v.regions.filter((g) => g.topics.includes(t)).reduce((a, g) => a + g.ids.length, 0)})</text>`);
  // 영역 중심 (배타 영역)
  const pos = (ts: string[]): [number, number] => {
    const idx = ts.map((t) => v.topics.indexOf(t));
    if (n === 2) return idx.length === 2 ? [310, 175] : idx[0] === 0 ? [185, 175] : [435, 175];
    const k = idx.sort().join('');
    return ({ '0': [205, 110], '1': [415, 110], '2': [310, 290], '01': [310, 95], '02': [245, 215], '12': [375, 215], '012': [310, 175] } as Record<string, [number, number]>)[k];
  };
  const counts = v.regions.map((g) => {
    const [x, y] = pos(g.topics);
    return `<text x="${x}" y="${y}" text-anchor="middle" font-size="20" font-weight="700" fill="#222">${g.ids.length}</text>`;
  });
  const side = `<text x="560" y="300" text-anchor="middle" font-size="12" fill="#555">선택 주제 밖 ${v.outside.length}</text><text x="560" y="320" text-anchor="middle" font-size="12" fill="#555">${UNCLASSIFIED} ${v.unclassified.length}</text>`;
  return frame(w, bodyH, `주제 교집합 (${v.topics.join(' · ')})`, [...circles, ...labels, ...counts, side].join(''), [
    ...provenance(info),
    `집계 기준: 분석 당시 분류 주제(연구자 판단 우선). 각 자료를 정확히 한 영역에만 셈 (합계 ${v.total}편 = 영역 ${v.regions.reduce((a, g) => a + g.ids.length, 0)} + 선택 주제 밖 ${v.outside.length} + ${UNCLASSIFIED} ${v.unclassified.length}). 원 크기는 자료 수에 비례하지 않음`,
  ]);
}

export function upsetSvg(u: UpsetData, info: ExportInfo): string {
  const combos = u.combos.slice(0, 20);
  const ts = u.topics.slice(0, 12);
  const left = 170;
  const colW = 30;
  const barH = 150;
  const rowH = 22;
  const w = Math.max(480, left + combos.length * colW + 40);
  const max = Math.max(1, ...combos.map((c) => c.ids.length));
  const bars = combos.map((c, i) => {
    const h = (c.ids.length / max) * (barH - 20);
    const x = left + i * colW + 6;
    return `<rect x="${x}" y="${barH - h}" width="${colW - 12}" height="${h}" fill="#4C78A8"/><text x="${x + (colW - 12) / 2}" y="${barH - h - 4}" text-anchor="middle" font-size="11" fill="#222">${c.ids.length}</text>`;
  });
  const rows = ts.map((t, j) => {
    const y = barH + 16 + j * rowH;
    const dots = combos.map((c, i) => `<circle cx="${left + i * colW + colW / 2}" cy="${y}" r="6" fill="${c.topics.includes(t.topic) ? '#222' : '#ddd'}"/>`).join('');
    const links = combos
      .map((c, i) => {
        const js = c.topics.map((x) => ts.findIndex((q) => q.topic === x)).filter((k) => k >= 0);
        if (j !== 0 || js.length < 2) return '';
        const cx = left + i * colW + colW / 2;
        return `<line x1="${cx}" x2="${cx}" y1="${barH + 16 + Math.min(...js) * rowH}" y2="${barH + 16 + Math.max(...js) * rowH}" stroke="#222" stroke-width="2"/>`;
      })
      .join('');
    return `<text x="${left - 10}" y="${y + 4}" text-anchor="end" font-size="12" fill="#222">${esc(cut(t.topic, 14))} (${t.count})</text>${links}${dots}`;
  });
  const bodyH = barH + 16 + ts.length * rowH + 8;
  return frame(w, bodyH, '주제 조합 (UpSet)', [...bars, ...rows].join(''), [
    ...provenance(info),
    `집계 기준: 분석 당시 분류 주제(연구자 판단 우선)가 정확히 같은 자료끼리 한 막대 (한 자료는 한 막대에만). 막대 합 ${combos.reduce((a, c) => a + c.ids.length, 0)} + ${UNCLASSIFIED} ${u.unclassified.length} = ${u.total}편${u.combos.length > combos.length ? ` · 상위 ${combos.length}개 조합만 표시` : ''}`,
  ]);
}

export function barSvg(d: Distribution, info: ExportInfo): string {
  const left = 140;
  const rowH = 26;
  const w = 640;
  const max = Math.max(1, ...d.buckets.map((b) => b.ids.length));
  const body = d.buckets
    .map((b, i) => {
      const y = i * rowH;
      const bw = (b.ids.length / max) * (w - left - 80);
      return `<text x="${left - 10}" y="${y + 17}" text-anchor="end" font-size="12" fill="${b.special ? '#888' : '#222'}">${esc(cut(b.label, 16))}</text><rect x="${left}" y="${y + 5}" width="${bw}" height="${rowH - 10}" fill="${b.special ? '#bbb' : '#4C78A8'}"/><text x="${left + bw + 6}" y="${y + 17}" font-size="12" fill="#222">${b.ids.length}</text>`;
    })
    .join('');
  return frame(w, d.buckets.length * rowH, d.title, body, [...provenance(info), `집계 기준: ${d.basis} (합계 ${d.buckets.reduce((a, b) => a + b.ids.length, 0)} = 대상 ${d.total}편)`]);
}

/* ───────── 종합 결과 Markdown ───────── */

const EV_SRC = { fulltext: '원문', abstract: '초록', card: '비교 카드', analysis: '개별 분석' } as const;
/** 근거 위치 표시: 출처 종류 · 절(출처와 같은 이름이면 생략) · 쪽 — 화면·Markdown 공통 */
export function evidenceWhere(e: EvidenceRef): string {
  const src = e.source ? EV_SRC[e.source] : '';
  return [src, e.section && e.section !== src ? e.section : '', e.pages ? `p.${e.pages}` : ''].filter(Boolean).join(' · ');
}
/** 같은 자료의 인용 없는 근거는, 그 자료의 다른 근거가 이미 있으면 한 번만 */
export const dedupeEvidence = (list: EvidenceRef[]) => list.filter((e, i, all) => e.quote || !all.some((o, j) => j !== i && o.materialId === e.materialId && (o.quote || j < i)));

const KIND_MD ={ supported: '근거로 뒷받침', inference: '추론', insufficient: '근거 부족' } as const;
const MATCH_MD = { exact: '문구 일치', similar: '문구 유사', none: '문구 불일치', unchecked: '문구 확인 전' } as const;
const SUPPORT_MD = { supports: '주장 뒷받침', partial: '일부 뒷받침', contradicts: '주장과 반대', unrelated: '주장과 무관', unchecked: '뒷받침 확인 전' } as const;

/** 종합 결과 Markdown: 연구자 수정본 반영(숨긴 주장 제외) · 주장별 근거 · 비교표 · 집계 기준 */
export function synthesisMarkdown(info: ExportInfo): string {
  const d = info.doc;
  const snap = d.snapshot;
  const titleOf = (id: string) => snap?.items.find((x) => x.id === id)?.title ?? id;
  const eff = effectiveResult(d);
  const out = [`# ${info.title}`, '', ...provenance(info).map((x) => `> ${x}`), `> 모델 ${d.model} · 상태 ${d.status === 'done' ? '완료' : '미완료'} · AI 생성 결과 — 연구자 검토 필요`, ''];
  for (const sec of SYNTH_SECTIONS) {
    out.push(`## ${SECTION_LABEL[sec]}`, '');
    if (!eff[sec].length) out.push('- (없음)');
    for (const c of eff[sec]) {
      const edited = d.edits[c.id] ? ' · 연구자 수정' : '';
      out.push(`- ${c.text}  \n  *${KIND_MD[c.kind]} · ${c.basis === 'researcher' ? '연구자 해석' : '논문 내용'}${edited}*`);
      for (const e of dedupeEvidence(c.evidence)) {
        const where = evidenceWhere(e);
        out.push(`  - 근거: ${titleOf(e.materialId)}${where ? ` [${where}]` : ''} — ${MATCH_MD[e.match]} · ${SUPPORT_MD[e.support]}${e.quote ? (e.match === 'exact' ? `: “${e.quote}”` : ` (직접 인용 아님: ${e.quote})`) : ''}`);
      }
    }
    out.push('');
  }
  if (snap) out.push(tableMarkdown(info, snap.items));
  else out.push('> 이 결과에는 분석 당시 자료 기준이 없어 비교표를 넣지 않았습니다 (현재 자료와 섞지 않음).', '');
  return out.join('\n');
}
