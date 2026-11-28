/**
 * 프로젝트별 전체 분석 대상 (Project.analysisPicks).
 * - undefined: 아직 정한 적 없음 → 프로젝트 자료 전체
 * - []: 연구자가 모두 해제함 → 빈 선택 그대로 복원
 * - 삭제된 자료 id는 복원할 때 뺀다
 * - 대상을 정한 뒤 새로 들어온 자료는 자동으로 넣지 않고 안내만 한다
 */
import type { Material, Project } from '../types';

export interface RestoredPicks {
  picked: Set<string>;
  /** 저장된 선택이 있는지 (없으면 전체 선택으로 시작) */
  configured: boolean;
}

export function restorePicks(p: Project, ms: Material[]): RestoredPicks {
  if (!p.analysisPicks) return { picked: new Set(ms.map((m) => m.id)), configured: false };
  const live = new Set(ms.map((m) => m.id));
  return { picked: new Set(p.analysisPicks.filter((id) => live.has(id))), configured: true };
}

/** 대상을 정한 뒤 새로 추가된 자료 (선택에 없고, 마지막으로 대상을 정한 시각 이후에 만든 자료) */
export function addedSincePicks(p: Project, ms: Material[]): Material[] {
  if (!p.analysisPicks || !p.analysisPicksAt) return [];
  const picked = new Set(p.analysisPicks);
  return ms.filter((m) => !picked.has(m.id) && m.createdAt > p.analysisPicksAt!);
}

/** 저장할 값: 현재 프로젝트 자료 순서대로, 있는 자료만 */
export const picksPatch = (picked: Set<string>, ms: Material[], now = new Date()): Pick<Project, 'analysisPicks' | 'analysisPicksAt'> => ({
  analysisPicks: ms.filter((m) => picked.has(m.id)).map((m) => m.id),
  analysisPicksAt: now.toISOString(),
});
