/**
 * 한국외국어대학교 학위논문 서식 HWPX 생성 (브라우저·Node 공통, 외부 라이브러리 없음)
 *
 * 서식 근거: 한국외대 대학원 학위논문 작성 서식(thesis_korean_.hwp, 서식 1~12)
 *  - 지면(서식 5): 19 × 26 cm, 좌 3 cm · 우 2 cm(본문 폭 14 cm), 위 3.5 cm · 아래 3 cm, 쪽 번호 아래 가운데
 *  - 겉표지(1) · 속표지(2): ○○학위논문 / 논문 제목 / -부제목- / 한국외국어대학교 대학원 / ○○학과 / 성명
 *  - 심사청구서(3): 지도 ○○○ 교수 / 이 논문을 ○○학위청구논문으로 제출합니다.
 *  - 인정서(4): 이 논문을 ○○○의 ○○학위 논문으로 인정함. / 심사위원 (인) — 석사 3인, 박사 5인
 *  - 논문초록(7): '초 록' / ABSTRACT, 제목 위 2 cm · 아래 1.5 cm, 성명·소속(Department of …, Graduate School, Hankuk University of Foreign Studies), 소속 아래 1 cm
 *
 * 한글(한컴오피스)이 만든 빈 문서의 header.xml을 바탕으로 글자·문단 모양을 추가하고 본문(section0.xml)을 만든다.
 * 줄 배치 정보(linesegarray)는 넣지 않아 한글이 열 때 다시 계산한다.
 */
import { COL_PR, HEADER_XML, SECTION_OPEN, SEC_PR, SKELETON_FILES } from './hwpx-skeleton';
import { hasFootnoteSyntax, segmentLine, splitNotes, stripMarks, type NoteSeg } from './footnotes';
import type { TemplateRole } from './hwpx-template';

export interface ThesisDoc {
  degree: '석사' | '박사';
  titleKo: string;
  subtitle?: string;
  titleEn?: string;
  department: string; // 'OO학과'
  departmentEn?: string;
  student: string;
  studentEn?: string;
  advisor: string;
  year: string;
  month: string;
  abstractKo?: string;
  keywordsKo?: string[];
  abstractEn?: string;
  keywordsEn?: string;
  chapters: { title: string; text: string }[];
  references: string[];
  /** 유형별 소제목이 있는 참고문헌 (학위논문). 있으면 references 대신 이 순서·소제목으로 출력 */
  referenceGroups?: { heading: string; items: string[] }[];
  /** 없으면 학위논문 */
  docType?: '학위논문' | '학술지논문';
  journal?: string;
  affiliation?: string;
  /** 장에 배치·번호가 매겨진 표·그림 (없으면 이전과 같은 출력) */
  figures?: HwpxFigure[];
}

/** HWPX에 넣을 표·그림 (번호·캡션·출처는 집필 화면에서 계산해 넘긴다) */
export interface HwpxFigure {
  kind: '표' | '그림';
  /** '표 Ⅱ-1' — 본문 참조 '[표 Ⅱ-1]'와 같은 값 */
  label: string;
  caption: string;
  /** 배치한 장의 순서 (0부터) */
  chapter: number;
  /** 출처·주석 한 줄 */
  source: string;
  /** 표: 머리 행 포함 칸 글자 */
  rows?: string[][];
  /** 그림: PNG 바이트와 픽셀 크기. 없으면(변환 실패) 캡션·안내만 넣는다 */
  png?: { data: Uint8Array; width: number; height: number };
}

/* ───────── 단위 ───────── */

const mm = (v: number) => Math.round((v * 7200) / 25.4); // HWPUNIT = 1/7200 inch
const pt = (v: number) => Math.round(v * 100); // 글자 크기

/* ───────── 글자·문단 모양 (header.xml에 덧붙임) ───────── */

type CharKey = 'body' | 'bold' | 'title' | 'sub' | 'chapter' | 'section' | 'info' | 'small';
const CHARS: Record<CharKey, { size: number; bold?: boolean }> = {
  body: { size: 11 },
  bold: { size: 11, bold: true },
  title: { size: 22, bold: true },
  sub: { size: 15 },
  chapter: { size: 16, bold: true },
  section: { size: 13, bold: true },
  info: { size: 14 },
  small: { size: 10 },
};

type ParaKey = 'body' | 'center' | 'chapter' | 'section' | 'left' | 'ref' | 'right' | 'absTitle' | 'absAffil';
interface ParaSpec {
  align: 'JUSTIFY' | 'CENTER' | 'LEFT' | 'RIGHT';
  intent?: number;
  left?: number;
  prev?: number;
  next?: number;
  line?: number;
  keepWithNext?: boolean;
}
const PARAS: Record<ParaKey, ParaSpec> = {
  body: { align: 'JUSTIFY', intent: pt(11) * 2, line: 180 }, // 첫 줄 두 글자 들여쓰기, 줄 간격 180%
  center: { align: 'CENTER', line: 160 },
  chapter: { align: 'CENTER', prev: 1200, next: 1600, line: 160, keepWithNext: true },
  section: { align: 'LEFT', prev: 1000, next: 500, line: 160, keepWithNext: true },
  left: { align: 'LEFT', line: 180 },
  ref: { align: 'JUSTIFY', intent: -pt(11) * 3, left: 0, next: 300, line: 160 }, // 내어쓰기
  right: { align: 'RIGHT', line: 160 },
  // 논문초록(서식 7): 제목 위 2 cm(초록 제목 아래 간격 포함), 제목 아래 1.5 cm, 소속 아래 1 cm — 뒤에 덧붙여 기존 모양 id는 그대로
  absTitle: { align: 'CENTER', prev: mm(20) - 1600, next: mm(15), line: 160, keepWithNext: true },
  absAffil: { align: 'RIGHT', next: mm(10), line: 160 },
};
/** 본문 글자·문단 모양 (분량 추정에서 같은 값을 쓴다) */
export const BODY_METRICS = { sizePt: CHARS.body.size, linePct: PARAS.body.line ?? 180 } as const;

/**
 * header.xml에 이 앱의 글자·문단 모양을 덧붙인다. base: 골격 또는 업로드 양식의 header.xml.
 * 새 id는 기존 id 최댓값 다음부터 매겨 양식의 id와 겹치지 않게 한다 (골격은 id가 이어져 있어 결과가 이전과 같다).
 * withNote: 양식에 각주 스타일이 없을 때 각주용 글자·문단 모양도 덧붙인다.
 */
function buildHeader(base = HEADER_XML, withNote = false, withGap = false, thesisExtras = true): { xml: string; char: Record<CharKey, number>; para: Record<ParaKey, number>; note?: NoteRef; gap?: number } {
  let xml = base;
  const charBase = xml.match(/<hh:charPr id="0"[\s\S]*?<\/hh:charPr>/)![0];
  const paraBase = xml.match(/<hh:paraPr id="0"[\s\S]*?<\/hh:paraPr>/)![0];
  const charCnt = Number(xml.match(/<hh:charProperties itemCnt="(\d+)"/)![1]);
  const paraCnt = Number(xml.match(/<hh:paraProperties itemCnt="(\d+)"/)![1]);
  const maxId = (tag: string) => Math.max(-1, ...[...xml.matchAll(new RegExp(`<hh:${tag} id="(\\d+)"`, 'g'))].map((m) => Number(m[1])));
  const charStart = Math.max(charCnt, maxId('charPr') + 1);
  const paraStart = Math.max(paraCnt, maxId('paraPr') + 1);

  const char = {} as Record<CharKey, number>;
  const charXml = (Object.keys(CHARS) as CharKey[]).map((k, i) => {
    const id = charStart + i;
    char[k] = id;
    let c = charBase.replace('id="0"', `id="${id}"`).replace(/height="\d+"/, `height="${pt(CHARS[k].size)}"`);
    if (CHARS[k].bold) c = c.replace(/(<hh:offset [^>]*\/>)/, '$1<hh:bold/>');
    return c;
  });

  const para = {} as Record<ParaKey, number>;
  const paraOf = (id: number, s: ParaSpec) =>
    paraBase
      .replace('id="0"', `id="${id}"`)
      .replace(/<hh:align horizontal="[A-Z]+"/, `<hh:align horizontal="${s.align}"`)
      .replace(/keepWithNext="\d"/, `keepWithNext="${s.keepWithNext ? 1 : 0}"`)
      .replace(/<hc:intent value="-?\d+"/g, `<hc:intent value="${s.intent ?? 0}"`)
      .replace(/<hc:left value="-?\d+"/g, `<hc:left value="${s.left ?? 0}"`)
      .replace(/<hc:prev value="-?\d+"/g, `<hc:prev value="${s.prev ?? 0}"`)
      .replace(/<hc:next value="-?\d+"/g, `<hc:next value="${s.next ?? 0}"`)
      .replace(/<hh:lineSpacing type="PERCENT" value="\d+"/g, `<hh:lineSpacing type="PERCENT" value="${s.line ?? 160}"`);
  // 서식 7 초록 간격 모양은 학위논문에만 덧붙인다 (학술지 원고 출력은 이전과 같게)
  const paraKeys = (Object.keys(PARAS) as ParaKey[]).filter((k) => thesisExtras || (k !== 'absTitle' && k !== 'absAffil'));
  const paraXml = paraKeys.map((k, i) => {
    const id = paraStart + i;
    para[k] = id;
    return paraOf(id, PARAS[k]);
  });

  // 양식에 각주 스타일이 없을 때: 각주용 9pt 글자 모양과 문단 모양을 덧붙여 스타일 없이(0) 쓴다
  let note: NoteRef | undefined;
  if (withNote) {
    const charId = charStart + charXml.length;
    const paraId = paraStart + paraXml.length;
    charXml.push(charBase.replace('id="0"', `id="${charId}"`).replace(/height="\d+"/, `height="${pt(9)}"`));
    paraXml.push(paraOf(paraId, { align: 'JUSTIFY', line: 130 }));
    note = { style: 0, para: paraId, char: charId };
  }
  // 양식 적용 시 겉표지·속표지 빈 줄용 10pt 글자 모양 (양식 글꼴은 줄이 더 길어져 쪽이 넘칠 수 있다)
  let gap: number | undefined;
  if (withGap) {
    gap = charStart + charXml.length;
    charXml.push(charBase.replace('id="0"', `id="${gap}"`).replace(/height="\d+"/, `height="${pt(GAP_PT)}"`));
  }

  xml = xml
    .replace(/<hh:charProperties itemCnt="\d+">/, `<hh:charProperties itemCnt="${charCnt + charXml.length}">`)
    .replace('</hh:charProperties>', `${charXml.join('')}</hh:charProperties>`)
    .replace(/<hh:paraProperties itemCnt="\d+">/, `<hh:paraProperties itemCnt="${paraCnt + paraXml.length}">`)
    .replace('</hh:paraProperties>', `${paraXml.join('')}</hh:paraProperties>`);
  return { xml, char, para, note, gap };
}

/* ───────── 본문 ───────── */

const esc = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

interface Para {
  text: string;
  char: CharKey;
  para: ParaKey;
  pageBreak?: boolean;
  runs?: NoteSeg[]; // 각주가 있는 문단만: 글자/각주 조각 (text는 각주 표시를 뺀 글자)
  role?: TemplateRole; // 양식 스타일을 적용할 수 있는 본문 문단의 역할 (표지·목차 등은 없음 → 내장 서식 유지)
  gap?: boolean; // 겉표지·속표지의 빈 줄 — 양식 적용 시 글꼴이 달라 쪽이 넘치지 않도록 줄 높이를 줄인다
  obj?: { kind: 'table'; rows: string[][] } | { kind: 'pic'; bin: string; width: number; height: number }; // 표·그림 개체 문단
  flex?: boolean; // 표지·심사청구서·인정서의 빈 줄 중 쪽이 넘칠 때 줄일 수 있는 줄 (출력에는 영향 없음)
  keep?: boolean; // 다음 문단과 함께 (표·그림 캡션·그림 — 캡션·그림·출처가 한 쪽에 놓이게)
}

/** 표지 쪽 맞춤에 쓰는 지면 정보 (mm). 양식이 있으면 양식 쪽 설정에서 계산 */
export interface FrontLayout {
  bodyMm: number;
  textMm: number;
  /** 양식 적용 시 빈 줄 글자 크기 (pt) */
  gapPt?: number;
}
export const BUILTIN_LAYOUT: FrontLayout = { bodyMm: 260 - 35 - 30, textMm: 190 - 30 - 20 };
const PT_MM = 25.4 / 72;
/** 글자 폭 단위: 한글·한자·전각 1, 그 밖 0.55 (줄 수 어림용) */
const textUnits = (s: string) => [...s].reduce((a, ch) => a + (/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(ch) ? 1 : 0.55), 0);
/** 줄 간격 160% 문단 한 개의 높이(mm) 어림: 글자 크기 × 1.6 × 줄 수 */
export function paraHeightMm(p: Pick<Para, 'text' | 'char' | 'gap'>, layout: FrontLayout): number {
  const size = p.gap && layout.gapPt !== undefined ? layout.gapPt : CHARS[p.char].size;
  const perLine = Math.max(1, Math.floor(layout.textMm / (size * PT_MM)));
  const lines = p.text ? Math.max(1, Math.ceil(textUnits(p.text) / perLine)) : 1;
  return lines * size * 1.6 * PT_MM;
}
/**
 * 한 쪽 분량이 지면을 넘으면 줄일 수 있는 빈 줄만 덜어낸다 (가장 긴 빈 줄 묶음부터 한 줄씩).
 * 글자 줄·순서·내용은 그대로. 넘치지 않으면 아무것도 바꾸지 않는다 (기존 출력과 같음).
 */
export function fitPage(ps: Para[], layout: FrontLayout, extraMm = 0): Para[] {
  const out = [...ps];
  const limit = layout.bodyMm * 0.97; // 한글의 실제 줄 높이와 어림 차이를 감안한 여유
  const total = () => extraMm + out.reduce((a, p) => a + paraHeightMm(p, layout), 0);
  while (total() > limit) {
    let best = -1;
    let bestLen = 0;
    for (let i = 0; i < out.length; ) {
      if (!out[i].flex) { i++; continue; }
      let j = i;
      while (j < out.length && out[j].flex) j++;
      if (j - i > bestLen) { bestLen = j - i; best = i; }
      i = j;
    }
    if (best < 0) break;
    out.splice(best + bestLen - 1, 1);
  }
  return out;
}

/** 업로드 양식 (2단계). 넘기지 않으면 지금까지와 바이트까지 같은 출력 */
export interface HwpxTemplate {
  /** 양식 header.xml — 있으면 골격 대신 이 위에 내장 글자·문단 모양을 덧붙이고, 역할별 양식 스타일을 쓴다 */
  header?: string;
  roles?: Partial<Record<TemplateRole, { style: string; para: string; char: string }>>;
  /** 양식 쪽 설정 (사용자가 고른 경우에만). 숫자만 받아 다시 만든다 */
  page?: { landscape: 'WIDELY' | 'NARROWLY'; width: number; height: number; margin: Record<'header' | 'footer' | 'gutter' | 'left' | 'right' | 'top' | 'bottom', number> };
}

/**
 * 한글 각주 객체. 한글로 각주를 넣어 저장한 문서의 구조를 따른다.
 * 내용 문단은 골격(header.xml)의 '각주' 스타일(id 15 → 문단 모양 10, 글자 모양 3)을 쓴다. 양식을 쓰면 양식의 각주 스타일(또는 덧붙인 각주 모양)을 쓴다.
 */
type NoteRef = { style: number | string; para: number | string; char: number | string };
const NOTE_STYLE: NoteRef = { style: 15, para: 10, char: 3 };
/** 양식 적용 시 겉표지·속표지 빈 줄 글자 크기 (내장 서식 14pt → 8pt, 표지·속표지마다 약 58mm 여유) */
export const GAP_PT = 8;
const noteXml = (n: number, text: string, ref: NoteRef = NOTE_STYLE) =>
  `<hp:ctrl><hp:footNote number="${n}" suffixChar="41" instId="${1000000000 + n}">` +
  '<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">' +
  `<hp:p id="0" paraPrIDRef="${ref.para}" styleIDRef="${ref.style}" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="${ref.char}">` +
  `<hp:ctrl><hp:autoNum num="${n}" numType="FOOTNOTE"><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/></hp:autoNum></hp:ctrl>` +
  `<hp:t> ${esc(text)}</hp:t></hp:run></hp:p></hp:subList></hp:footNote></hp:ctrl>`;

/** 표지용 글자 사이 띄우기: '홍길동' → '홍   길   동' */
const spaced = (s: string, gap = '   ') => (/^[가-힣]{2,4}$/.test(s.trim()) ? [...s.trim()].join(gap) : s);

function front(d: ThesisDoc, layout: FrontLayout = BUILTIN_LAYOUT): Para[] {
  const deg = `${d.degree}학위논문`;
  const blank = (n: number, ch: CharKey = 'info'): Para[] => Array.from({ length: n }, () => ({ text: '', char: ch, para: 'center', flex: true }));
  const dept = d.department || '○○학과';
  const name = d.student || '홍길동';
  // 겉표지·속표지의 빈 줄은 gap으로 표시 (양식이 없으면 출력은 이전과 같다)
  const gaps = (n: number): Para[] => blank(n).map((p) => ({ ...p, gap: true }));
  const cover = (pageBreak: boolean): Para[] => [
    { text: '', char: 'info', para: 'center', pageBreak, gap: true },
    ...gaps(2),
    { text: deg, char: 'info', para: 'center' },
    ...gaps(3),
    { text: d.titleKo, char: 'title', para: 'center' },
    ...(d.subtitle ? [{ text: `-${d.subtitle.replace(/^-+|-+$/g, '')}-`, char: 'sub' as CharKey, para: 'center' as ParaKey }] : []),
    ...gaps(9),
    { text: '한국외국어대학교 대학원', char: 'info', para: 'center' },
    ...gaps(1),
    { text: spaced(dept.replace(/학과$/, ''), '  ') + (dept.endsWith('학과') ? '  학  과' : ''), char: 'info', para: 'center' },
    ...gaps(1),
    { text: spaced(name, '     '), char: 'info', para: 'center' },
  ];
  const date = `${d.year} 년   ${d.month} 월     일`;
  // 쪽마다 한 쪽에 들어가게 (겉표지는 구역 설정 문단 한 줄이 더 있음)
  const firstLine = paraHeightMm({ text: '', char: 'info' }, layout);
  const request: Para[] = [
    // 심사청구서 (서식 3)
    { text: '', char: 'info', para: 'center', pageBreak: true },
    ...blank(1),
    { text: deg, char: 'info', para: 'center' },
    ...blank(2),
    { text: d.titleKo, char: 'title', para: 'center' },
    ...(d.subtitle ? [{ text: `-${d.subtitle.replace(/^-+|-+$/g, '')}-`, char: 'sub' as CharKey, para: 'center' as ParaKey }] : []),
    ...(d.titleEn ? [...blank(1, 'sub'), { text: d.titleEn, char: 'sub' as CharKey, para: 'center' as ParaKey }] : []),
    ...blank(3),
    { text: `지도  ${spaced(d.advisor || '○○○', '  ')}  교수`, char: 'info', para: 'center' },
    ...blank(2),
    { text: `이 논문을 ${deg.replace('논문', '')}청구논문으로 제출합니다.`, char: 'info', para: 'center' },
    ...blank(2),
    { text: date, char: 'info', para: 'center' },
    ...blank(2),
    { text: '한국외국어대학교 대학원', char: 'info', para: 'center' },
    { text: dept, char: 'info', para: 'center' },
    { text: spaced(name, '     '), char: 'info', para: 'center' },
  ];
  const approval: Para[] = [
    // 인정서 (서식 4)
    { text: '', char: 'info', para: 'center', pageBreak: true },
    ...blank(3),
    { text: `이 논문을 ${name}의 ${deg.replace('논문', '')} 논문으로 인정함.`, char: 'info', para: 'center' },
    ...blank(3),
    { text: date, char: 'info', para: 'center' },
    ...blank(3),
    ...Array.from({ length: d.degree === '박사' ? 5 : 3 }, (): Para => ({ text: '심사위원  ________________________  (인)', char: 'info', para: 'center' })).flatMap((p) => [p, ...blank(1)]),
    ...blank(2),
    { text: '한국외국어대학교 대학원', char: 'info', para: 'center' },
  ];
  return [...fitPage(cover(false), layout, firstLine), ...fitPage(cover(true), layout), ...fitPage(request, layout), ...fitPage(approval, layout)];
}

/** 본문 텍스트 → 문단: '## ' 절 제목, '### ' 항 제목, 빈 줄은 무시. '[^1]' 각주 표시와 '[^1]: 내용' 정의를 처리한다 */
function bodyParas(text: string): Para[] {
  const notes = hasFootnoteSyntax(text) ? splitNotes(text) : null;
  const out: Para[] = [];
  for (const raw of (notes ? notes.body : text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let p: Para;
    if (line.startsWith('### ')) p = { text: line.slice(4).trim(), char: 'bold', para: 'left', role: 'subsection' };
    else if (line.startsWith('## ')) p = { text: line.slice(3).trim(), char: 'section', para: 'section', role: 'section' };
    else if (line.startsWith('# ')) p = { text: line.slice(2).trim(), char: 'chapter', para: 'chapter', role: 'chapter' };
    else p = { text: line.replace(/\*\*(.+?)\*\*/g, '$1'), char: 'body', para: 'body', role: 'body' };
    if (notes) {
      const runs = segmentLine(p.text, notes.defs);
      if (runs.some((r) => 'note' in r)) p = { ...p, text: runs.map((r) => ('text' in r ? r.text : '')).join(''), runs };
    }
    out.push(p);
  }
  return out;
}

/**
 * 장 본문 문단에 그 장의 표·그림을 끼운다: 처음 참조한 문단 바로 뒤 (참조가 없으면 장 끝).
 * 캡션은 기존 집필 지침의 자리 표시 형식 '[표 Ⅱ-1] 제목'을 개체 위에, 출처는 개체 아래에 둔다 (학교 서식 확인 후 한글에서 조정).
 */
function withFigures(ps: Para[], figs: HwpxFigure[], bins: Map<HwpxFigure, string>): Para[] {
  if (!figs.length) return ps;
  const out = [...ps];
  const seq = (f: HwpxFigure) => Number(/(\d+)$/.exec(f.label)?.[1] ?? 0);
  const ordered = [...figs].sort((a, b) => (a.kind === b.kind ? seq(a) - seq(b) : 0));
  const placed = new Map<number, number>(); // 참조 문단 위치 → 이미 끼운 문단 수
  const tail: Para[] = [];
  const blockOf = (f: HwpxFigure): Para[] => {
    const cap: Para = { text: `[${f.label}] ${f.caption}`.trim(), char: 'bold', para: 'center', keep: true };
    const src: Para[] = f.source ? [{ text: f.source, char: 'small', para: 'left' }] : [];
    if (f.kind === '표' && f.rows?.length) return [cap, { text: '', char: 'small', para: 'center', obj: { kind: 'table', rows: f.rows } }, ...src];
    const bin = bins.get(f);
    if (f.kind === '그림' && bin && f.png) return [cap, { text: '', char: 'body', para: 'center', obj: { kind: 'pic', bin, width: f.png.width, height: f.png.height }, keep: true }, ...src];
    return [cap, { text: `(${f.kind} 내용을 넣지 못함 — ${f.kind === '그림' ? '그림 PNG를 따로 내려받아 넣으세요' : '표 내용이 없음'})`, char: 'small', para: 'center' }, ...src];
  };
  for (const f of ordered) {
    const at = out.findIndex((p) => !p.obj && p.text.includes(`[${f.label}]`) && !p.text.startsWith(`[${f.label}] `));
    if (at < 0) {
      tail.push(...blockOf(f));
      continue;
    }
    const shift = placed.get(at) ?? 0;
    const block = blockOf(f);
    out.splice(at + 1 + shift, 0, ...block);
    // 끼운 뒤 뒤쪽 위치가 밀리므로 기록을 다시 맞춘다
    for (const [k, v] of [...placed]) if (k > at) { placed.delete(k); placed.set(k + block.length, v); }
    placed.set(at, shift + block.length);
  }
  return [...out, ...tail];
}

/** 표·그림 목차 순서: 배치한 장 순서 → 번호(label 끝 숫자) 순. 같은 값이면 원래 순서 유지 */
export const figureListOrder = (figs: HwpxFigure[]): HwpxFigure[] => {
  const seq = (f: HwpxFigure) => Number(/(\d+)\s*$/.exec(f.label)?.[1] ?? Number.MAX_SAFE_INTEGER);
  return figs.map((f, i) => ({ f, i })).sort((a, b) => a.f.chapter - b.f.chapter || seq(a.f) - seq(b.f) || a.i - b.i).map((x) => x.f);
};

/** 참고문헌 문단: 유형별 소제목이 있으면 소제목(굵게) 뒤에 항목, 없으면 이전처럼 항목만 */
function referenceParas(d: ThesisDoc): Para[] {
  if (!d.referenceGroups?.length) return d.references.map((r) => ({ text: r, char: 'body', para: 'ref', role: 'reference' }) as Para);
  return d.referenceGroups.filter((g) => g.items.length).flatMap((g) => [
    ...(g.heading ? [{ text: g.heading, char: 'bold', para: 'left', keep: true } as Para] : []),
    ...g.items.map((r) => ({ text: r, char: 'body', para: 'ref', role: 'reference' }) as Para),
  ]);
}

/** 표 목차·그림 목차 (학위논문). 쪽 번호는 한글에서 확인해야 하므로 넣지 않는다 */
function figureListParas(d: ThesisDoc): Para[] {
  const figs = d.figures ?? [];
  const out: Para[] = [];
  for (const kind of ['표', '그림'] as const) {
    // 본문 번호순 (장 순서 → 장 안 번호). 캡션·번호는 본문과 같은 label을 그대로 쓴다
    const xs = figureListOrder(figs.filter((f) => f.kind === kind));
    if (!xs.length) continue;
    out.push({ text: kind === '표' ? '표 목 차' : '그 림 목 차', char: 'chapter', para: 'chapter', pageBreak: true });
    for (const f of xs) out.push({ text: `[${f.label}] ${f.caption}`, char: 'body', para: 'left' });
  }
  return out;
}

/** 목차·본문 장 제목 등에서 쓸 '## 1. 제목' 형식 절 제목 목록 */
export const sectionsOf = (text: string) =>
  text
    .split(/\r?\n/)
    .filter((l) => /^##\s+/.test(l.trim()) && !/^###/.test(l.trim()))
    .map((l) => stripMarks(l.trim().replace(/^##\s+/, '')));

export function thesisParagraphs(d: ThesisDoc, bins: Map<HwpxFigure, string> = new Map(), layout: FrontLayout = BUILTIN_LAYOUT): Para[] {
  const ps: Para[] = front(d, layout);
  if (d.abstractKo?.trim()) {
    // 서식 7: 초록 제목은 '초 록', 아래 2 cm 뒤 논문 제목, 제목 아래 1.5 cm
    ps.push({ text: '초       록', char: 'chapter', para: 'chapter', pageBreak: true });
    ps.push({ text: d.titleKo, char: 'section', para: 'absTitle' });
    ps.push(...bodyParas(d.abstractKo));
    if (d.keywordsKo?.length) ps.push({ text: '', char: 'body', para: 'left' }, { text: `주제어: ${d.keywordsKo.join(', ')}`, char: 'bold', para: 'left' });
  }
  // 목차
  ps.push({ text: '목    차', char: 'chapter', para: 'chapter', pageBreak: true });
  for (const c of d.chapters) {
    ps.push({ text: c.title, char: 'bold', para: 'left' });
    for (const s of sectionsOf(c.text)) ps.push({ text: `    ${s}`, char: 'body', para: 'left' });
  }
  ps.push({ text: '참고문헌', char: 'bold', para: 'left' });
  if (d.abstractEn?.trim()) ps.push({ text: 'ABSTRACT', char: 'bold', para: 'left' });
  ps.push(...figureListParas(d));
  // 본문
  d.chapters.forEach((c, i) => {
    ps.push({ text: c.title, char: 'chapter', para: 'chapter', pageBreak: true, role: 'chapter' });
    ps.push(...withFigures(bodyParas(c.text), (d.figures ?? []).filter((f) => f.chapter === i), bins));
  });
  // 참고문헌
  ps.push({ text: '참 고 문 헌', char: 'chapter', para: 'chapter', pageBreak: true });
  ps.push(...referenceParas(d));
  // ABSTRACT (서식 7)
  if (d.abstractEn?.trim()) {
    ps.push({ text: 'ABSTRACT', char: 'chapter', para: 'chapter', pageBreak: true });
    // 서식 7: ABSTRACT 아래 2 cm → 영문 제목 → 1.5 cm → 성명·소속 → 1 cm → 본문
    ps.push({ text: d.titleEn || d.titleKo, char: 'section', para: 'absTitle' });
    ps.push({ text: d.studentEn || d.student, char: 'body', para: 'right' });
    ps.push({ text: `Department of ${d.departmentEn || d.department}`, char: 'body', para: 'right' });
    ps.push({ text: 'Graduate School', char: 'body', para: 'right' });
    ps.push({ text: 'Hankuk University of Foreign Studies', char: 'body', para: 'absAffil' });
    ps.push(...bodyParas(d.abstractEn));
    if (d.keywordsEn?.trim()) ps.push({ text: '', char: 'body', para: 'left' }, { text: `Keywords: ${d.keywordsEn}`, char: 'bold', para: 'left' });
  }
  return ps;
}

/** 학술지 투고 원고: 표지 없이 제목·저자·국문초록·본문·참고문헌·영문초록을 이어서 쓴다 (학술지 규정이 다르면 한글에서 조정) */
export function journalParagraphs(d: ThesisDoc, bins: Map<HwpxFigure, string> = new Map()): Para[] {
  const ps: Para[] = [];
  if (d.journal?.trim()) ps.push({ text: `「${d.journal.trim()}」 투고 원고`, char: 'small', para: 'center' });
  ps.push({ text: d.titleKo, char: 'title', para: 'center' });
  if (d.subtitle?.trim()) ps.push({ text: `-${d.subtitle.replace(/^-+|-+$/g, '')}-`, char: 'sub', para: 'center' });
  ps.push({ text: '', char: 'body', para: 'center' });
  if (d.student?.trim()) ps.push({ text: d.student, char: 'info', para: 'center' });
  if (d.affiliation?.trim()) ps.push({ text: d.affiliation, char: 'small', para: 'center' });
  if (d.abstractKo?.trim()) {
    ps.push({ text: '국문초록', char: 'section', para: 'section' });
    ps.push(...bodyParas(d.abstractKo));
    if (d.keywordsKo?.length) ps.push({ text: `주제어: ${d.keywordsKo.join(', ')}`, char: 'bold', para: 'left' });
  }
  d.chapters.forEach((c, i) => {
    ps.push({ text: c.title, char: 'chapter', para: 'chapter', role: 'chapter' });
    ps.push(...withFigures(bodyParas(c.text), (d.figures ?? []).filter((f) => f.chapter === i), bins));
  });
  ps.push({ text: '참고문헌', char: 'chapter', para: 'chapter', pageBreak: true });
  for (const r of d.references) ps.push({ text: r, char: 'body', para: 'ref', role: 'reference' });
  if (d.abstractEn?.trim()) {
    ps.push({ text: d.titleEn || 'Abstract', char: 'section', para: 'center', pageBreak: true });
    if (d.studentEn?.trim()) ps.push({ text: d.studentEn, char: 'body', para: 'center' });
    ps.push({ text: 'Abstract', char: 'section', para: 'section' });
    ps.push(...bodyParas(d.abstractEn));
    if (d.keywordsEn?.trim()) ps.push({ text: `Keywords: ${d.keywordsEn}`, char: 'bold', para: 'left' });
  }
  return ps;
}

function buildSection(ps: Para[], char: Record<CharKey, number>, para: Record<ParaKey, number>, journal = false, tpl?: HwpxTemplate, note: NoteRef = NOTE_STYLE, gap?: number, border?: number, keepPara?: number): string {
  // 학위논문 지면: 19 × 26 cm, 좌 30 · 우 20 mm, 위 30 + 머리말 5 mm, 아래 15 + 꼬리말 15 mm / 학술지 원고: A4, 좌우 30 mm
  const page = journal ? { w: 210, h: 297, left: 30, right: 30 } : { w: 190, h: 260, left: 30, right: 20 };
  const tp = tpl?.page;
  let secPr = SEC_PR.replace(
    /<hp:pagePr [^>]*>\s*<hp:margin [^>]*\/>/,
    tp
      ? `<hp:pagePr landscape="${tp.landscape}" width="${tp.width}" height="${tp.height}" gutterType="LEFT_ONLY"><hp:margin header="${tp.margin.header}" footer="${tp.margin.footer}" gutter="${tp.margin.gutter}" left="${tp.margin.left}" right="${tp.margin.right}" top="${tp.margin.top}" bottom="${tp.margin.bottom}"/>`
      : `<hp:pagePr landscape="WIDELY" width="${mm(page.w)}" height="${mm(page.h)}" gutterType="LEFT_ONLY"><hp:margin header="${mm(5)}" footer="${mm(15)}" gutter="0" left="${mm(page.left)}" right="${mm(page.right)}" top="${mm(30)}" bottom="${mm(15)}"/>`,
  );
  // 양식 header에 개요 번호(numbering id 1)가 없으면 구역 설정이 없는 id를 가리키지 않도록 0으로 둔다
  if (tpl?.header && !/<hh:numbering id="1"/.test(tpl.header)) secPr = secPr.replace('outlineShapeIDRef="1"', 'outlineShapeIDRef="0"');
  const pageNum = '<hp:ctrl><hp:pageNum pos="BOTTOM_CENTER" formatType="DIGIT" sideChar="-"/></hp:ctrl>';
  const first = `<hp:p id="0" paraPrIDRef="${para.center}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="${char.info}">${secPr}${COL_PR}${pageNum}</hp:run><hp:run charPrIDRef="${char.info}"><hp:t/></hp:run></hp:p>`;
  // 각주 번호는 문서 순서대로 1부터 이어진다
  let noteNo = 0;
  const runXml = (p: Para) => {
    if (!p.runs) return p.text ? `<hp:t>${esc(p.text)}</hp:t>` : '<hp:t/>';
    const xml = p.runs.map((r) => ('note' in r ? noteXml(++noteNo, r.note, note) : r.text ? `<hp:t>${esc(r.text)}</hp:t>` : '')).join('');
    return 'note' in p.runs[p.runs.length - 1] ? `${xml}<hp:t/>` : xml;
  };
  // 양식 스타일: 역할이 있는 본문 문단만, 양식 header를 쓸 때만 적용 (표지·목차 등은 내장 모양 유지)
  const styleOf = (p: Para) => (tpl?.header && p.role ? tpl.roles?.[p.role] : undefined);
  const textWidth = tp ? tp.width - tp.margin.left - tp.margin.right - tp.margin.gutter : mm(page.w - page.left - page.right);
  // 본문 높이 (위·아래 여백 + 머리말·꼬리말 제외)
  const bodyHeight = tp ? tp.height - tp.margin.top - tp.margin.bottom - tp.margin.header - tp.margin.footer : mm(page.h - 30 - 5 - 15 - 15);
  let objNo = 0;
  const body = ps
    .map((p, i) => {
      const paraId = p.keep && keepPara !== undefined ? keepPara : para[p.para];
      if (p.obj) return `<hp:p id="${i + 1}" paraPrIDRef="${p.keep && keepPara !== undefined ? keepPara : para.center}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="${char[p.char]}">${p.obj.kind === 'table' ? tableXml(p.obj.rows, ++objNo, textWidth, border ?? 1, char.small, para.left, bodyHeight) : picXml(p.obj, ++objNo, textWidth, bodyHeight)}<hp:t/></hp:run></hp:p>`;
      const s = styleOf(p);
      const c = s ? s.char : p.gap && gap !== undefined ? gap : char[p.char];
      return `<hp:p id="${i + 1}" paraPrIDRef="${s ? s.para : paraId}" styleIDRef="${s ? s.style : 0}" pageBreak="${p.pageBreak ? 1 : 0}" columnBreak="0" merged="0"><hp:run charPrIDRef="${c}">${runXml(p)}</hp:run></hp:p>`;
    })
    .join('');
  return `${SECTION_OPEN}${first}${body}</hs:sec>`;
}

/* ───────── 표·그림 개체 (한글 OWPML 구조) ───────── */

const CELL_MARGIN = { l: 510, r: 510, t: 141, b: 141 };
/** 칸 너비: 번호·연도처럼 짧은 열은 좁게 (글자 수 기준, 최소·최대 제한) */
/**
 * 칸 너비 (합계 = 본문 폭):
 * - 짧은 열(번호·연도처럼 자료 칸이 한 줄 6자 이하): 그 글자에 맞춘 고정 폭 (머리글은 줄바꿈되므로 4자까지만 반영)
 * - 긴 글 열: 한 줄에 최소 4자가 들어가는 폭을 먼저 주고, 남는 폭은 내용 분량(√글자 수)에 비례해 나눈다
 * 긴 글 열이 지나치게 좁아져 행이 비정상적으로 길어지지 않게 한다.
 */
export function colWidths(rows: string[][], total: number): number[] {
  const n = Math.max(...rows.map((r) => r.length));
  const CHAR = 1000; // 10pt 한 글자 ≈ 1000 HWPUNIT
  const PAD = CELL_MARGIN.l + CELL_MARGIN.r + 300;
  const lineMax = (t: string) => Math.max(0, ...t.split('\n').map(textUnits));
  const dataLongest = (c: number) => Math.max(0, ...rows.slice(1).map((r) => lineMax(r[c] ?? '')));
  const head = (c: number) => Math.min(4, lineMax(rows[0]?.[c] ?? ''));
  const amount = (c: number) => rows.reduce((a, r) => a + textUnits(r[c] ?? ''), 0);
  const short = Array.from({ length: n }, (_, c) => dataLongest(c) <= 6);
  const fixed = short.map((sh, c) => (sh ? Math.max(2600, Math.ceil(Math.max(dataLongest(c), head(c))) * CHAR + PAD) : 0));
  const longCols = short.map((sh, c) => (sh ? -1 : c)).filter((c) => c >= 0);
  const base = 4 * CHAR + PAD;
  let rest = total - fixed.reduce((x, y) => x + y, 0);
  if (!longCols.length || rest < longCols.length * base) {
    // 열이 많아 최소 폭도 못 주면 모든 열을 분량 비례로
    const w = Array.from({ length: n }, (_, c) => Math.sqrt(Math.max(1, amount(c))));
    const sum = w.reduce((x, y) => x + y, 0);
    const ws = w.map((x) => Math.floor((total * x) / sum));
    ws[n - 1] += total - ws.reduce((x, y) => x + y, 0);
    return ws;
  }
  rest -= longCols.length * base;
  const w = longCols.map((c) => Math.sqrt(Math.max(1, amount(c))));
  const sum = w.reduce((x, y) => x + y, 0);
  const ws = [...fixed];
  longCols.forEach((c, k) => (ws[c] = base + Math.floor((rest * w[k]) / sum)));
  ws[longCols[longCols.length - 1]] += total - ws.reduce((x, y) => x + y, 0); // 합계를 본문 폭에 정확히 맞춤
  return ws;
}
/** 칸 글자의 줄 수 어림 (10pt, 칸 안 여백 제외) */
function cellLines(text: string, colWidth: number): number {
  const perLine = Math.max(1, Math.floor((colWidth - CELL_MARGIN.l - CELL_MARGIN.r) / 1000));
  return text.split('\n').reduce((a, t) => a + Math.max(1, Math.ceil(textUnits(t) / perLine)), 0);
}
/** 칸 글자를 대략 maxLines 줄 분량씩 나눈다 (낱말 경계, 줄바꿈 유지, 글자 누락 없음) */
function chunkCell(text: string, colWidth: number, maxLines: number): string[] {
  if (cellLines(text, colWidth) <= maxLines) return [text];
  const perLine = Math.max(1, Math.floor((colWidth - CELL_MARGIN.l - CELL_MARGIN.r) / 1000));
  const budget = perLine * maxLines * 0.9; // 줄 끝 남는 칸을 감안
  const chunks: string[] = [];
  let cur = '';
  let used = 0;
  for (const para of text.split('\n')) {
    const words = para.split(/(?<=\s)/); // 공백 뒤에서 나눔 (공백은 앞 낱말에 붙여 그대로 보존)
    for (const w0 of words) {
      let w = w0;
      // 한 낱말이 예산보다 길면 글자 단위로 자른다
      while (textUnits(w) > budget) {
        let k = 0;
        let u = 0;
        while (k < w.length && u + textUnits(w[k]) <= budget - used) u += textUnits(w[k++]);
        if (k === 0) { chunks.push(cur); cur = ''; used = 0; continue; }
        cur += w.slice(0, k);
        chunks.push(cur);
        cur = '';
        used = 0;
        w = w.slice(k);
      }
      const u = textUnits(w);
      if (used + u > budget && cur) { chunks.push(cur); cur = ''; used = 0; }
      cur += w;
      used += u;
    }
    // 문단 끝: 줄바꿈 보존 (줄 하나 분량으로 계산)
    cur += '\n';
    used += perLine - (used % perLine || perLine);
  }
  chunks.push(cur.replace(/\n$/, ''));
  return chunks.filter((c, i) => c !== '' || i === 0);
}
/**
 * 한 쪽보다 길어질 행을 미리 여러 행으로 나눈다 (한글의 셀 안 쪽 나눔이 동작하지 않는 경우에도 잘리지 않게).
 * 첫 열에는 '(계속)'을 붙이고, 짧은 열(번호·연도 등)은 첫 행에만 둔다. 머리 행은 나누지 않는다.
 */
export function splitTallRows(rows: string[][], widths: number[], maxRowHeight: number): string[][] {
  const lineH = Math.round(pt(10) * 1.8); // 칸 문단: 10pt, 줄 간격 180%
  const maxLines = Math.max(3, Math.floor((maxRowHeight - CELL_MARGIN.t - CELL_MARGIN.b) / lineH));
  const out: string[][] = rows.length ? [rows[0]] : [];
  for (const r of rows.slice(1)) {
    if (!r.some((t, c) => cellLines(t, widths[c]) > maxLines)) {
      out.push(r);
      continue;
    }
    const parts = r.map((t, c) => chunkCell(t, widths[c], maxLines));
    const k = Math.max(...parts.map((p) => p.length));
    for (let i = 0; i < k; i++) out.push(r.map((_, c) => (c === 0 && i > 0 ? `${parts[0][0]} (계속)` : parts[c][i] ?? '')));
  }
  return out;
}
function tableXml(rows0: string[][], no: number, width: number, border: number, charId: number, paraId: number, bodyHeight = mm(195)): string {
  const n = Math.max(...rows0.map((r) => r.length));
  const full = rows0.map((r) => Array.from({ length: n }, (_, c) => r[c] ?? ''));
  const ws = colWidths(full, width);
  // 행 하나가 본문 높이의 60%를 넘지 않게 (머리 행 반복·캡션과 함께 한 쪽에 들어가도록)
  const rows = splitTallRows(full, ws, Math.round(bodyHeight * 0.6));
  const rowH = 1800; // 최소 높이 — 한글이 열 때 글자에 맞춰 다시 늘린다
  const cell = (text: string, r: number, c: number) => {
    const paras = text.split(/\n/).map((t, k) => `<hp:p id="${k}" paraPrIDRef="${paraId}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="${charId}">${t ? `<hp:t>${esc(t)}</hp:t>` : '<hp:t/>'}</hp:run></hp:p>`).join('');
    return (
      `<hp:tc name="" header="${r === 0 ? 1 : 0}" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="${border}">` +
      '<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">' +
      `${paras}</hp:subList><hp:cellAddr colAddr="${c}" rowAddr="${r}"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="${ws[c]}" height="${rowH}"/>` +
      `<hp:cellMargin left="${CELL_MARGIN.l}" right="${CELL_MARGIN.r}" top="${CELL_MARGIN.t}" bottom="${CELL_MARGIN.b}"/></hp:tc>`
    );
  };
  return (
    `<hp:tbl id="${1900000000 + no}" zOrder="${no}" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="1" rowCnt="${rows.length}" colCnt="${n}" cellSpacing="0" borderFillIDRef="${border}" noAdjust="0">` +
    `<hp:sz width="${width}" widthRelTo="ABSOLUTE" height="${rowH * rows.length}" heightRelTo="ABSOLUTE" protect="0"/>` +
    // pageBreak: CELL = 한글 '나눔'(셀 안 글자도 쪽 경계에서 나눔), TABLE = '셀 단위로 나눔'(행을 통째로 넘김 — 쪽보다 긴 행은 잘림)
    // 글자처럼 취급한 표는 쪽 경계에서 나뉘지 않으므로 문단에 붙여(본문과 함께 흐름) 둔다
    '<hp:pos treatAsChar="0" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>' +
    '<hp:outMargin left="0" right="0" top="0" bottom="0"/>' +
    `<hp:inMargin left="${CELL_MARGIN.l}" right="${CELL_MARGIN.r}" top="${CELL_MARGIN.t}" bottom="${CELL_MARGIN.b}"/>` +
    rows.map((r, ri) => `<hp:tr>${r.map((t, ci) => cell(t, ri, ci)).join('')}</hp:tr>`).join('') +
    '</hp:tbl>'
  );
}
/** 그림: 본문 폭을 넘지 않게 비율 유지 (원본 크기는 96dpi 기준 HWPUNIT) */
function picXml(o: { bin: string; width: number; height: number }, no: number, textWidth: number, bodyHeight = mm(195)): string {
  const ow = Math.max(1, Math.round(o.width * 75));
  const oh = Math.max(1, Math.round(o.height * 75));
  // 본문 폭 안, 그리고 캡션·출처(약 3줄)와 함께 한 쪽에 들어가는 높이 안으로 비율 유지
  const maxH = Math.max(mm(40), bodyHeight - mm(30));
  const w = Math.min(textWidth, ow, Math.floor((ow * maxH) / oh));
  const h = Math.round((oh * w) / ow);
  const sx = (w / ow).toFixed(6);
  const sy = (h / oh).toFixed(6);
  return (
    `<hp:pic id="${1800000000 + no}" zOrder="${no}" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" href="" groupLevel="0" instid="${1800000000 + no}" reverse="0">` +
    `<hp:offset x="0" y="0"/><hp:orgSz width="${ow}" height="${oh}"/><hp:curSz width="${w}" height="${h}"/><hp:flip horizontal="0" vertical="0"/>` +
    `<hp:rotationInfo angle="0" centerX="${Math.round(w / 2)}" centerY="${Math.round(h / 2)}" rotateimage="1"/>` +
    `<hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:scaMatrix e1="${sx}" e2="0" e3="0" e4="0" e5="${sy}" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/></hp:renderingInfo>` +
    `<hc:img binaryItemIDRef="${o.bin}" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/>` +
    `<hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="${ow}" y="0"/><hc:pt2 x="${ow}" y="${oh}"/><hc:pt3 x="0" y="${oh}"/></hp:imgRect>` +
    `<hp:imgClip left="0" right="${ow}" top="0" bottom="${oh}"/><hp:inMargin left="0" right="0" top="0" bottom="0"/><hp:imgDim dimwidth="${ow}" dimheight="${oh}"/><hp:effects/>` +
    `<hp:sz width="${w}" widthRelTo="ABSOLUTE" height="${h}" heightRelTo="ABSOLUTE" protect="0"/>` +
    '<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="CENTER" vertOffset="0" horzOffset="0"/>' +
    '<hp:outMargin left="0" right="0" top="0" bottom="0"/></hp:pic>'
  );
}
/** '다음 문단과 함께' 가운데 정렬 문단 모양을 덧붙인다 — 표·그림이 있을 때만 (없으면 header는 이전과 같음) */
function addKeepPara(xml: string, centerId: number): { xml: string; id: number } {
  const ids = [...xml.matchAll(/<hh:paraPr id="(\d+)"/g)].map((m) => Number(m[1]));
  const id = Math.max(0, ...ids) + 1;
  const center = xml.match(new RegExp(`<hh:paraPr id="${centerId}"[\\s\\S]*?</hh:paraPr>`))![0];
  const keep = center.replace(`id="${centerId}"`, `id="${id}"`).replace(/keepWithNext="\d"/, 'keepWithNext="1"');
  const out = xml.replace(/<hh:paraProperties itemCnt="(\d+)">/, (_, n) => `<hh:paraProperties itemCnt="${Number(n) + 1}">`).replace('</hh:paraProperties>', `${keep}</hh:paraProperties>`);
  return { xml: out, id };
}

/** 표 테두리(실선) 모양을 header.xml에 덧붙인다 — 표가 있을 때만 (없으면 header는 이전과 같음) */
function addTableBorder(xml: string): { xml: string; id: number } {
  const ids = [...xml.matchAll(/<hh:borderFill id="(\d+)"/g)].map((m) => Number(m[1]));
  const id = Math.max(0, ...ids) + 1;
  const line = (side: string) => `<hh:${side} type="SOLID" width="0.12 mm" color="#000000"/>`;
  const bf = `<hh:borderFill id="${id}" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0"><hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>${line('leftBorder')}${line('rightBorder')}${line('topBorder')}${line('bottomBorder')}<hh:diagonal type="NONE" width="0.1 mm" color="#000000"/></hh:borderFill>`;
  const out = xml.replace(/<hh:borderFills itemCnt="(\d+)">/, (_, n) => `<hh:borderFills itemCnt="${Number(n) + 1}">`).replace('</hh:borderFills>', `${bf}</hh:borderFills>`);
  return { xml: out, id };
}

/* ───────── ZIP (무압축 STORE, 한글은 mimetype이 첫 항목·무압축이어야 함) ───────── */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b: Uint8Array) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zipStore(files: { name: string; data: Uint8Array }[], date = new Date()): Uint8Array {
  const enc = new TextEncoder();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const dosDate = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(4, 20, true);
    lh.setUint16(6, 0x0800, true); // UTF-8 파일 이름
    lh.setUint16(8, 0, true); // STORE
    lh.setUint16(10, dosTime, true);
    lh.setUint16(12, dosDate, true);
    lh.setUint32(14, crc, true);
    lh.setUint32(18, f.data.length, true);
    lh.setUint32(22, f.data.length, true);
    lh.setUint16(26, name.length, true);
    lh.setUint16(28, 0, true);
    locals.push(new Uint8Array(lh.buffer), name, f.data);

    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 20, true);
    ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, 0, true);
    ch.setUint16(12, dosTime, true);
    ch.setUint16(14, dosDate, true);
    ch.setUint32(16, crc, true);
    ch.setUint32(20, f.data.length, true);
    ch.setUint32(24, f.data.length, true);
    ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    centrals.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const cdSize = centrals.reduce((s, b) => s + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const parts = [...locals, ...centrals, new Uint8Array(end.buffer)];
  const out = new Uint8Array(parts.reduce((s, b) => s + b.length, 0));
  let p = 0;
  for (const b of parts) {
    out.set(b, p);
    p += b.length;
  }
  return out;
}

/** HWPX의 header.xml·section0.xml 내용 (검사에서도 사용). tpl을 주지 않으면 이전과 같은 결과 */
export function thesisXml(d: ThesisDoc, tpl?: HwpxTemplate) {
  const footnoteStyle = tpl?.header ? tpl.roles?.footnote : undefined;
  const journal = d.docType === '학술지논문';
  const built = buildHeader(tpl?.header ?? HEADER_XML, !!tpl?.header && !footnoteStyle, !!tpl?.header && !journal, !journal);
  const { char, para, note, gap } = built;
  let header = built.xml;
  const noteRef: NoteRef = footnoteStyle ?? note ?? NOTE_STYLE;
  // 그림 PNG → BinData/imageN.png (그림마다 하나)
  const bins = new Map<HwpxFigure, string>();
  const images: { id: string; data: Uint8Array }[] = [];
  for (const f of d.figures ?? []) if (f.kind === '그림' && f.png?.data.length) { const id = `image${images.length + 1}`; bins.set(f, id); images.push({ id, data: f.png.data }); }
  const tp = tpl?.page;
  const hu = (v: number) => (v * 25.4) / 7200;
  const layout: FrontLayout = {
    ...(tp ? { bodyMm: hu(tp.height - tp.margin.top - tp.margin.bottom - tp.margin.header - tp.margin.footer), textMm: hu(tp.width - tp.margin.left - tp.margin.right - tp.margin.gutter) } : BUILTIN_LAYOUT),
    ...(gap !== undefined ? { gapPt: GAP_PT } : {}),
  };
  const ps = journal ? journalParagraphs(d, bins) : thesisParagraphs(d, bins, layout);
  let border: number | undefined;
  if (ps.some((p) => p.obj?.kind === 'table')) ({ xml: header, id: border } = addTableBorder(header));
  let keepPara: number | undefined;
  if (ps.some((p) => p.keep)) ({ xml: header, id: keepPara } = addKeepPara(header, para.center));
  return { header, section: buildSection(ps, char, para, journal, tpl, noteRef, gap, border, keepPara), ps, images };
}

/** 학위논문 HWPX 파일 바이트. tpl: 업로드 양식 (선택) */
export function buildThesisHwpx(d: ThesisDoc, now = new Date(), tpl?: HwpxTemplate): Uint8Array {
  const enc = new TextEncoder();
  const { header, section, ps, images } = thesisXml(d, tpl);
  const iso = now.toISOString().replace(/\.\d+Z$/, 'Z');
  const hpf = SKELETON_FILES['Contents/content.hpf']
    .replace(/<opf:title\/>/, `<opf:title>${esc(d.titleKo)}</opf:title>`)
    .replace(/(name="creator" content="text">)[^<]*/, `$1${esc(d.student || 'AI WIKI')}`)
    .replace(/(name="lastsaveby" content="text">)[^<]*/, `$1${esc(d.student || 'AI WIKI')}`)
    .replace(/(name="CreatedDate" content="text">)[^<]*/, `$1${iso}`)
    .replace(/(name="ModifiedDate" content="text">)[^<]*/, `$1${iso}`)
    .replace(/(name="date" content="text">)[^<]*/, `$1${now.getFullYear()}년 ${now.getMonth() + 1}월 ${now.getDate()}일`)
    // 그림 파일 목록 (그림이 없으면 바뀌지 않음)
    .replace('</opf:manifest>', `${images.map((m) => `<opf:item id="${m.id}" href="BinData/${m.id}.png" media-type="image/png" isEmbeded="1"/>`).join('')}</opf:manifest>`);
  const preview = ps
    .map((p) => p.text)
    .filter(Boolean)
    .join('\r\n')
    .slice(0, 1000);
  const files: { name: string; data: Uint8Array }[] = [
    { name: 'mimetype', data: enc.encode(SKELETON_FILES['mimetype']) },
    { name: 'version.xml', data: enc.encode(SKELETON_FILES['version.xml']) },
    { name: 'Contents/header.xml', data: enc.encode(header) },
    { name: 'Contents/section0.xml', data: enc.encode(section) },
    { name: 'Preview/PrvText.txt', data: enc.encode(preview) },
    { name: 'settings.xml', data: enc.encode(SKELETON_FILES['settings.xml']) },
    { name: 'META-INF/container.rdf', data: enc.encode(SKELETON_FILES['META-INF/container.rdf']) },
    { name: 'Contents/content.hpf', data: enc.encode(hpf) },
    { name: 'META-INF/container.xml', data: enc.encode(SKELETON_FILES['META-INF/container.xml']) },
    { name: 'META-INF/manifest.xml', data: enc.encode(SKELETON_FILES['META-INF/manifest.xml']) },
    ...images.map((m) => ({ name: `BinData/${m.id}.png`, data: m.data })),
  ];
  return zipStore(files, now);
}
