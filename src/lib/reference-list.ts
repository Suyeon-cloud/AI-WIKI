/**
 * 논문 참고문헌 목록 (통합 집필 미리보기와 HWPX 출력이 같은 기준을 쓴다).
 * - 대상: 본문에서 한 자료로 확정된 인용 ∪ 연구자가 '참고문헌 포함'으로 표시한 자료
 * - 목록에는 서지가 완성된 자료만 넣고, 불완전한 자료는 경고로 알린다 (설정·서지는 자동으로 바꾸지 않음)
 * - 학위논문: 학위논문 → 학술지논문 → 단행본 → 웹자료 순으로 유형별 소제목을 달고(빈 유형 생략),
 *   그 밖의 유형(편저 수록 장·보고서·영상)도 바꾸지 않고 자기 소제목으로 뒤에 둔다. 유형 안은 저자명·연도순.
 */
import type { Material, RefType, ThesisChapter } from '../types';
import { checkBib, sortForStyle, type CitationStyle } from './citation';
import { citedMaterialIds } from './cite-check';

export const REF_GROUP_ORDER: { type: RefType; label: string }[] = [
  { type: 'thesis', label: '학위논문' },
  { type: 'journal', label: '학술지논문' },
  { type: 'book', label: '단행본' },
  { type: 'web', label: '웹자료' },
  { type: 'chapter', label: '편저 수록 장' },
  { type: 'report', label: '보고서·기관 자료' },
  { type: 'video', label: '영상 자료' },
];
const UNTYPED = '유형 미지정';

export interface RefGroup { label: string; items: Material[] }

/** 유형별 묶음 (빈 묶음 생략, 묶음 안은 인용 양식의 저자명·연도순) */
export function groupReferences(ms: Material[], style: CitationStyle): RefGroup[] {
  const groups: RefGroup[] = REF_GROUP_ORDER.map((g) => ({ label: g.label, items: sortForStyle(ms.filter((m) => m.bib?.type === g.type), style) }));
  const known = new Set(REF_GROUP_ORDER.map((g) => g.type));
  groups.push({ label: UNTYPED, items: sortForStyle(ms.filter((m) => !m.bib?.type || !known.has(m.bib.type)), style) });
  return groups.filter((g) => g.items.length);
}

export type RefIssue = '본문 인용 · 서지 미완성' | '포함 설정 · 서지 미완성';

export interface ReferencePlan {
  /** 출력할 자료 (서지 완성). grouped면 유형 묶음 순서, 아니면 저자명·연도순 */
  included: Material[];
  /** 유형별 묶음 (grouped일 때만, 아니면 하나의 묶음) */
  groups: RefGroup[];
  grouped: boolean;
  /** 대상이지만 서지가 불완전해 빠진 자료 */
  pending: { material: Material; issue: RefIssue; missing: string[] }[];
  /** 본문에 인용돼 목록에 넣었지만 '참고문헌 포함' 표시는 없는 자료 (표시는 바꾸지 않음) */
  citedNotMarked: Material[];
  /** 집필 근거 자료지만 본문 인용도 포함 표시도 없어 목록에서 뺀 자료 */
  basisOnly: Material[];
}

export function planReferences(o: { materials: Material[]; chapters: ThesisChapter[]; basisIds: Set<string>; grouped: boolean; style?: CitationStyle }): ReferencePlan {
  const style = o.style ?? 'APA 7';
  const cited = citedMaterialIds(o.chapters, o.materials);
  const targets = o.materials.filter((m) => cited.has(m.id) || m.citationIncluded);
  const included = targets.filter((m) => checkBib(m).complete);
  const pending = targets
    .filter((m) => !checkBib(m).complete)
    .map((m) => ({ material: m, issue: (cited.has(m.id) ? '본문 인용 · 서지 미완성' : '포함 설정 · 서지 미완성') as RefIssue, missing: checkBib(m).missing }));
  const groups = o.grouped ? groupReferences(included, style) : included.length ? [{ label: '', items: sortForStyle(included, style) }] : [];
  return {
    included: groups.flatMap((g) => g.items),
    groups,
    grouped: o.grouped,
    pending,
    citedNotMarked: included.filter((m) => cited.has(m.id) && !m.citationIncluded),
    basisOnly: o.materials.filter((m) => o.basisIds.has(m.id) && !cited.has(m.id) && !m.citationIncluded),
  };
}
