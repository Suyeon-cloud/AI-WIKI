import type { AiOutput, Material, Project, ThesisDraft } from '../types';

export type StepKey = 'design' | 'collect' | 'analysis' | 'writing' | 'compose';

/**
 * 연구 절차 5단계의 진행 여부 — 저장된 실제 데이터만 본다 (시작하기 체크리스트와 같은 기준).
 * 설계: 연구 개요·기본 관점 / 수집: 자료 1건 이상 / 분석: 전체·종합 분석 결과 / 챕터 집필: 본문이 있는 장 / 통합 집필: 국문초록
 */
export function stepProgress(x: { project: Project | null; materials: Material[]; outputs: AiOutput[]; thesis: ThesisDraft | null }): Record<StepKey, boolean> {
  return {
    design: !!x.project?.overview.trim() && !!x.project?.defaultView.trim(),
    collect: x.materials.length > 0,
    analysis: x.outputs.some((o) => o.kind === '전체 분석' || o.kind === '종합 분석'),
    writing: !!x.thesis?.chapters.some((ch) => ch.text.trim()),
    compose: !!x.thesis?.abstractKo.trim(),
  };
}
