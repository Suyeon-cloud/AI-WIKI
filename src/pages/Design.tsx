import { useEffect, useState } from 'react';
import { useProject, useStore } from '../store';
import { Card, NeedProject, PageHeader } from '../components/ui';
import { BaseViewField } from '../components/BaseViewField';
import { useNav } from '../components/ProjectDialog';
import { checkView } from '../lib/base-view';
import type { Project } from '../types';
import { Writing } from './Writing';

type Form = { topic: string; keywords: string; overview: string; questions: string; defaultView: string };
const formOf = (p: Project): Form => ({ topic: p.topic, keywords: p.keywords.join(', '), overview: p.overview, questions: p.questions ?? '', defaultView: p.defaultView });

/**
 * 1단계 설계: 연구 주제·목적·문제·기본 관점·목차.
 * 기존 프로젝트 정보(주제·키워드·개요·기본 관점)와 집필의 목차 편집을 한곳에 모은 화면이다.
 * 고친 내용은 '저장'을 눌러야 프로젝트에 반영된다 (자동 저장·자동 변경 없음).
 */
export function Design() {
  const { dispatch, toast } = useStore();
  const { project } = useProject();
  const nav = useNav();
  const [f, setF] = useState<Form | null>(project ? formOf(project) : null);
  useEffect(() => setF(project ? formOf(project) : null), [project?.id]);

  if (!project || !f)
    return (
      <>
        <PageHeader title="설계" desc="연구 주제·목적·문제·기본 관점·목차를 정합니다." />
        <NeedProject onCreate={nav.newProject} />
      </>
    );

  const saved = formOf(project);
  const dirty = (Object.keys(f) as (keyof Form)[]).some((k) => f[k].trim() !== saved[k].trim());
  const set = (k: keyof Form, v: string) => setF({ ...f, [k]: v });
  const view = checkView(f.defaultView);

  function save() {
    const keywords = f!.keywords.split(',').map((k) => k.trim()).filter(Boolean);
    dispatch({
      type: 'updateProject',
      id: project!.id,
      patch: { topic: f!.topic.trim() || project!.topic, keywords, overview: f!.overview.trim(), questions: f!.questions.trim() || undefined, defaultView: f!.defaultView },
    });
    dispatch({ type: 'log', event: { projectId: project!.id, kind: '수정', text: '설계(연구 주제·목적·문제·기본 관점)를 저장했습니다.' } });
    toast('설계 내용을 저장했습니다. 자료 분석·집필은 저장된 기준을 사용합니다.');
  }

  return (
    <>
      <PageHeader
        title="설계"
        desc="연구 주제·목적·문제와 나의 기본 관점, 논문 목차를 정합니다. 여기서 저장한 값이 자료 분석과 챕터·통합 집필의 기준이 됩니다."
        badges={<span className="chip chip-strong">{project.degree} 학위논문</span>}
      />

      <div className="design-layout">
      <Card
        className="design-info"
        title="연구 주제 · 목적 · 문제"
        extra={<button className="link small" onClick={() => nav.editProject(project)}>학위·학과·지도교수 정보 수정</button>}
      >
        <div className="form-grid design-form">
          <label className="span-2">
            연구 주제 <b className="req">*</b>
            <input value={f.topic} onChange={(e) => set('topic', e.target.value)} placeholder="예: AI 모션그래픽을 활용한 중국 드라마 문화교육 콘텐츠" />
          </label>
          <label className="span-2">
            핵심 키워드 (쉼표 구분)
            <input value={f.keywords} onChange={(e) => set('keywords', e.target.value)} placeholder="예: 모션그래픽, 문화교육, 중국 드라마" />
          </label>
          <label className="span-2">
            연구 목적 · 범위
            <textarea rows={3} value={f.overview} onChange={(e) => set('overview', e.target.value)} placeholder="연구 목적과 범위를 2~3문장으로" />
          </label>
          <label className="span-2">
            연구 문제 (한 줄에 하나)
            <textarea rows={3} value={f.questions} onChange={(e) => set('questions', e.target.value)} placeholder={'연구 문제 1: …\n연구 문제 2: …'} />
          </label>
          <div className="span-2 design-view">
            <BaseViewField value={f.defaultView} onChange={(v) => set('defaultView', v)} note="자료 분석·집필·분류는 저장된 관점만 사용합니다. 고친 뒤 아래 ‘저장’을 눌러 주세요." />
          </div>
        </div>
        <div className="actions">
          <button className="btn btn-primary btn-sm" onClick={save} disabled={!dirty}>저장</button>
          {dirty && <button className="btn btn-sm" onClick={() => setF(saved)}>되돌리기</button>}
          {dirty && <span className="warn-tag">저장하지 않은 수정 내용이 있습니다</span>}
          {!view.ok && <span className="warn-tag">기본 관점 {view.missing.toLocaleString()}자 부족 — 신규 분석·집필 불가</span>}
        </div>
        <p className="muted small">연구 문제는 연구자 기록으로만 보관되며, 이번 단계에서는 AI 요청에 새로 넣지 않습니다.</p>
      </Card>

      <div className="design-outline"><Writing mode="outline" /></div>
      </div>
    </>
  );
}
