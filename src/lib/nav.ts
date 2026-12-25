import type { PageKey } from '../types';

/** 연구 절차 5단계 메뉴 (설계 → 자료 수집·조사 → 자료 분석 → 챕터 집필 → 통합 집필) */
export const NAV: { key: PageKey; label: string; icon: string; step?: number }[] = [
  { key: 'home', label: '시작하기', icon: '⌂' },
  { key: 'design', label: '설계', icon: '◇', step: 1 },
  { key: 'collect', label: '자료 수집 · 조사', icon: '＋', step: 2 },
  { key: 'analysis', label: '자료 분석', icon: '◎', step: 3 },
  { key: 'writing', label: '챕터 집필', icon: '✎', step: 4 },
  { key: 'compose', label: '통합 집필', icon: '❝', step: 5 },
  { key: 'settings', label: '연구 설정', icon: '⚙' },
];

/** 메뉴에는 없지만 계속 여는 예전 주소 (#library: 자료 수집·조사의 라이브러리 영역, #dashboard: 연구 설정의 프로젝트 목록, #references: 자료 수집·조사의 서지정보 탭) */
export const LEGACY_PAGES: PageKey[] = ['library', 'dashboard', 'references'];

/** 메뉴 밖 화면 (푸터 링크로 여는 개인정보처리방침 — 로그인 전후 모두) */
export const EXTRA_PAGES: PageKey[] = ['privacy'];

/** 주소의 #화면 이름 → 화면 (없거나 모르는 이름이면 시작하기) */
export const pageOfHash = (hash: string): PageKey => {
  const h = hash.replace(/^#/, '') as PageKey;
  return LEGACY_PAGES.includes(h) || EXTRA_PAGES.includes(h) || NAV.some((n) => n.key === h) ? h : 'home';
};

/** 메뉴에서 켜 둘 항목 (라이브러리·서지정보는 자료 수집·조사, 예전 대시보드는 연구 설정) */
export const navKeyOf = (p: PageKey): PageKey => (p === 'library' || p === 'references' ? 'collect' : p === 'dashboard' ? 'settings' : p);

/** 헤더에 보일 현재 위치 (예: 연구 절차 › 2 자료 수집 · 조사 › 라이브러리) */
export function crumbOf(p: PageKey): { group?: string; step?: number; label: string; sub?: string } {
  if (p === 'privacy') return { label: '개인정보처리방침' };
  const n = NAV.find((x) => x.key === navKeyOf(p))!;
  const sub = p === 'library' ? '라이브러리' : p === 'references' ? '서지정보' : p === 'dashboard' ? '프로젝트 목록' : undefined;
  return { ...(n.step ? { group: '연구 절차', step: n.step } : {}), label: n.label, ...(sub ? { sub } : {}) };
}
