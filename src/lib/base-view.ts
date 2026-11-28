/**
 * 나의 기본 관점 분량 기준.
 * - 신규 AI 분석·재분석·AI 집필은 최소 4,000자부터 실행한다 (상한 없음).
 * - 글자 수는 공백 포함으로 세되, 연속된 공백·줄바꿈은 1자로 본다 → 공백만 늘려서는 기준을 채울 수 없다.
 * - 저장·열람·수정은 제한하지 않는다 (실행할 때만 확인).
 */
import { textHash } from './fulltext';

export const VIEW_MIN_CHARS = 4000;
export const VIEW_RECOMMENDED = [4000, 5000] as const;

/** 작성 가이드 (연구 배경 → 차별성 순서) */
export const VIEW_GUIDE: { title: string; hint: string }[] = [
  { title: '연구 배경', hint: '이 주제를 연구하게 된 사회·학문적 배경과 현재 상황' },
  { title: '문제의식', hint: '기존 연구·현장에서 부족하거나 잘못 다뤄지고 있다고 보는 점' },
  { title: '연구 목적', hint: '이 연구로 밝히거나 만들고자 하는 것' },
  { title: '연구 범위', hint: '대상·자료·시기·매체 등 다루는 범위와 다루지 않는 것' },
  { title: '연구 방법', hint: '자료 수집·분석 방법, 개발·검증 절차' },
  { title: '차별성', hint: '선행연구와 비교해 이 연구만의 관점·기여' },
];

/** 결과에 남기는 관점 지문 (공백 차이는 무시) */
export const viewHash = (s: string | undefined) => textHash((s ?? '').trim().replace(/\s+/g, ' '));

/** 결과가 어느 관점 기준인지: 현재 관점 / 이전 관점 / 기록 없음(이 기능 이전 결과) */
export type ViewState = 'current' | 'stale' | 'unknown';
export const viewState = (recorded: string | undefined, currentView: string | undefined): ViewState =>
  !recorded ? 'unknown' : recorded === viewHash(currentView) ? 'current' : 'stale';
export const VIEW_STATE_LABEL: Record<ViewState, string> = { current: '현재 관점 기준', stale: '이전 관점 기준', unknown: '관점 기록 없음' };

/** 기준 글자 수: 앞뒤 공백 제거, 연속 공백·줄바꿈은 1자 */
export const viewChars = (s: string | undefined) => (s ?? '').trim().replace(/\s+/g, ' ').length;

export interface ViewCheck {
  chars: number;
  ok: boolean;
  /** 기준까지 남은 글자 수 */
  missing: number;
  /** 0~1 (기준 대비 진행률) */
  progress: number;
}

export function checkView(s: string | undefined): ViewCheck {
  const chars = viewChars(s);
  return { chars, ok: chars >= VIEW_MIN_CHARS, missing: Math.max(0, VIEW_MIN_CHARS - chars), progress: Math.min(1, chars / VIEW_MIN_CHARS) };
}

/** 실행 전 확인: 기준 미달이면 안내 문구, 충족하면 null */
export function viewBlockReason(s: string | undefined, action: 'AI 분석' | 'AI 집필' = 'AI 분석'): string | null {
  const c = checkView(s);
  if (c.ok) return null;
  return `${action}을 시작하려면 '나의 기본 관점'을 ${VIEW_MIN_CHARS.toLocaleString()}자 이상 작성해야 합니다 (현재 ${c.chars.toLocaleString()}자, ${c.missing.toLocaleString()}자 부족). 연구 배경·문제의식·목적·범위·방법·차별성을 보완해 주세요.`;
}
