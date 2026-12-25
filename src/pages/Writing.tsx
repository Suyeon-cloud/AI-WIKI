import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AiOutputKind, Material, PaperType, ThesisChapter, ThesisDraft } from '../types';
import { useStore, useProject } from '../store';
import SKILL_MD from '../../.claude/skills/hufs-thesis-writing/SKILL.md?raw';
import JOURNAL_SKILL_MD from '../../.claude/skills/journal-article-writing/SKILL.md?raw';
import { AiError, aiModelLabel, aiWritingModel, generate } from '../lib/ai';
import { viewBlockReason, viewHash } from '../lib/base-view';
import { authUser } from '../lib/auth';
import { loadCost, usageCost, usd } from '../lib/ai-cost';
import { estimateTokens, queryTerms, type FullTextDoc } from '../lib/fulltext';
import { loadFullText } from '../lib/fulltext-store';
import { compactBlock, writingEvidence } from '../lib/paper-analysis';
import { buildThesisHwpx, sectionsOf, type HwpxFigure, type HwpxTemplate, type ThesisDoc } from '../lib/hwpx';
import { checkBib, formatCitation, segsToText } from '../lib/citation';
import { checkCitations, type CiteReport } from '../lib/cite-check';
import { checkFootnotes } from '../lib/footnotes';
import { downloadFile, formatDate, safeFileName, uid } from '../lib/utils';
import { ABSTRACT_SCHEMA, CHAPTER_SCHEMA, OUTLINE_SCHEMA, thesisContext } from '../lib/prompts';
import { abstractHash, approveChapterDraft, chapterHash, draftIsStale, dropDraft, putDraft, restoreVersion, versionsOf } from '../lib/integration-review';
import { DraftCompareModal, VersionsModal } from '../components/DraftCompare';
import { IntegrationReviewCard } from '../components/IntegrationReviewCard';
import { PageEstimateCard, figureLike } from '../components/PageEstimateCard';
import { estimatePages } from '../lib/page-estimate';
import { saveOutputToDrive } from '../lib/sync';
import { Card, Empty, NeedProject, PageHeader, StatusBadge, tabListKeys } from '../components/ui';
import { OutputList } from '../components/Outputs';
import { useNav } from '../components/ProjectDialog';
import { useConnections } from '../components/Sidebar';
import { HwpxTemplateCheck } from '../components/HwpxTemplateCheck';
import { ChapterRecsCard, FiguresCard, SynthesisLinkCard, useInsertAtCursor, useSynthesisLink } from '../components/WritingLink';
import { figureRefsBlock, synthesisWritingBlock } from '../lib/writing-link';
import { captionChapters, compactCompareRows, figureNumbers, figureSource, pngSize, resolveRefs, tableRowsOf } from '../lib/figures';
import { svgToPng } from '../components/SynthesisVisuals';
import { planReferences, type ReferencePlan } from '../lib/reference-list';

/** 스킬 파일의 frontmatter를 뺀 본문 = AI 집필 시스템 지침 */
const SKILL = SKILL_MD.replace(/^---[\s\S]*?---\s*/, '');
const JOURNAL_SKILL = JOURNAL_SKILL_MD.replace(/^---[\s\S]*?---\s*/, '');

const JOURNAL_OUTLINE: { title: string; sections: string[] }[] = [
  { title: 'Ⅰ. 서론', sections: [] },
  { title: 'Ⅱ. 이론적 배경 및 선행연구', sections: ['1. 주요 개념 및 이론', '2. 선행연구 검토'] },
  { title: 'Ⅲ. 연구 방법', sections: ['1. 연구 대상 및 자료', '2. 분석 방법 및 절차'] },
  { title: 'Ⅳ. 연구 결과', sections: ['1. 분석 결과', '2. 결과 해석'] },
  { title: 'Ⅴ. 논의 및 결론', sections: ['1. 논의', '2. 결론 및 제언'] },
];

const DEFAULT_OUTLINE: { title: string; sections: string[] }[] = [
  { title: 'Ⅰ. 서론', sections: ['1. 연구의 필요성 및 목적', '2. 연구 문제', '3. 연구 방법 및 범위', '4. 선행연구 검토'] },
  { title: 'Ⅱ. 이론적 배경', sections: ['1. 주요 개념 및 이론', '2. 관련 연구 및 논의'] },
  { title: 'Ⅲ. 연구 설계', sections: ['1. 연구 대상 및 자료', '2. 연구 방법 및 절차'] },
  { title: 'Ⅳ. 연구 결과 및 논의', sections: ['1. 분석 결과', '2. 결과에 대한 논의'] },
  { title: 'Ⅴ. 결론', sections: ['1. 연구 요약', '2. 연구의 의의와 한계', '3. 후속 연구 제언'] },
];

const toChapters = (o: { title: string; sections: string[] }[], prev: ThesisChapter[] = []): ThesisChapter[] =>
  o.map((c) => {
    const old = prev.find((p) => p.title === c.title);
    return { id: old?.id ?? uid(), title: c.title, sections: c.sections, text: old?.text ?? '' };
  });

const refLine = (m: Material) => {
  const s = formatCitation(m, 'APA 7');
  return s ? segsToText(s) : m.title;
};

/**
 * 집필 화면. 같은 원고·상태를 쓰고 보여 주는 카드만 나눈다 (화면을 바꿔도 본문은 바뀌지 않음).
 * - outline: 1단계 설계의 논문 유형·목차
 * - chapters: 4단계 챕터 집필 (근거 자료·분석 연계·장별 집필·표/그림 삽입)
 * - compose: 5단계 통합 집필 (논문 정보·전체 원고·초록·각주·인용 점검·참고문헌·HWPX)
 */
export type WritingMode = 'outline' | 'chapters' | 'compose';

export function Writing({ mode = 'chapters' }: { mode?: WritingMode }) {
  const { state, dispatch, toast } = useStore();
  const { project, materials, outputs, thesis } = useProject();
  const nav = useNav();
  const conn = useConnections();
  const [active, setActive] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [chars, setChars] = useState(0);
  const [todo, setTodo] = useState<Record<string, string[]>>({});
  const [insightId, setInsightId] = useState('');
  const [length, setLength] = useState(4000);
  // 업로드 양식 (메모리에만). 없으면 기존 HWPX 출력
  const [tpl, setTpl] = useState<{ template: HwpxTemplate; label: string } | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  // 승인 대기 수정안 비교 · 이전 버전 창
  const [compareId, setCompareId] = useState<string | null>(null);
  const [versionsFor, setVersionsFor] = useState<string | null>(null);
  // 집중 모드 (화면 상태만, 저장하지 않음): 메뉴·보조 패널을 숨기고 원고만. 편집기는 다시 만들지 않으므로 원고·커서·선택 영역이 그대로 남는다
  const [focus, setFocus] = useState(false);

  const t = thesis;
  useEffect(() => {
    setActive(t?.chapters[0]?.id ?? null);
    // 근거 자료 기본값: 참고문헌 선택 자료 + 관련도 4 이상 (예전 집필 화면과 같이 챕터 집필을 열 때만)
    if (mode === 'chapters' && project && t && !t.materialIds.length && materials.length)
      dispatch({ type: 'thesis', projectId: project.id, patch: { materialIds: materials.filter((m) => m.citationIncluded || m.relevance >= 4).map((m) => m.id) } });
  }, [project?.id]);

  const basis = useMemo(() => materials.filter((m) => t?.materialIds.includes(m.id)), [materials, t?.materialIds]);
  // 참고문헌 목록: 통합 집필 미리보기와 HWPX 출력이 같은 기준 (본문 인용 ∪ 참고문헌 포함 표시, 서지 완성만)
  const refPlan = useMemo(
    () => (t ? planReferences({ materials, chapters: [...t.chapters, ...captionChapters(t.figures ?? [])], basisIds: new Set(basis.map((m) => m.id)), grouped: t.docType !== '학술지논문' }) : null),
    [t?.chapters, t?.figures, t?.docType, materials, basis],
  );
  // 인용 점검: 참고문헌 = 출력에 들어가는 목록과 같은 기준. 인용된 자료는 근거 자료가 아니어도 목록에 들어가므로, 빠졌다면 이유는 서지 미완성
  const citeReport = useMemo(
    () => (t && refPlan ? checkCitations([...t.chapters, ...captionChapters(t.figures ?? [])], materials, new Set(refPlan.included.map((m) => m.id)), new Set(materials.map((m) => m.id))) : null),
    [t?.chapters, t?.figures, materials, basis, refPlan],
  );
  const link = useSynthesisLink(project ?? null, materials, t ?? null, state.syntheses ?? []);
  const editor = useInsertAtCursor();
  const toggleFocus = (on: boolean) => {
    const el = editor.ref.current;
    const sel = el ? { start: el.selectionStart, end: el.selectionEnd, dir: el.selectionDirection, top: el.scrollTop } : null;
    setFocus(on);
    // 버튼을 누르며 빠진 포커스를 편집기로 돌려주고 선택 영역·스크롤을 되살린다
    requestAnimationFrame(() => {
      if (!el || !sel || !el.isConnected) return;
      el.focus({ preventScroll: true });
      el.setSelectionRange(sel.start, sel.end, sel.dir ?? undefined);
      el.scrollTop = sel.top;
    });
  };
  useEffect(() => {
    if (mode !== 'chapters') return;
    document.body.classList.toggle('writing-focus', focus);
    if (!focus) return () => document.body.classList.remove('writing-focus');
    // Esc: 열린 창이 없을 때만 집중 모드를 끝낸다 (창이 열려 있으면 Esc는 창 닫기)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.modal-back')) toggleFocus(false); };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); document.body.classList.remove('writing-focus'); };
  }, [focus, mode]);
  const insights = outputs.filter((o) => o.kind === '전체 분석');

  if (!project || !t)
    return mode === 'outline' ? null : (
      <>
        <PageHeader title={mode === 'compose' ? '통합 집필' : '챕터 집필'} desc="외대 학위논문 서식으로 원고를 작성합니다." />
        <NeedProject onCreate={nav.newProject} />
      </>
    );

  const set = (patch: Partial<ThesisDraft>) => dispatch({ type: 'thesis', projectId: project.id, patch });
  const isJournal = t.docType === '학술지논문';
  /** 논문 유형 전환: 지금 원고는 보관하고, 그 유형으로 쓰던 원고를 꺼낸다 */
  function switchType(next: PaperType) {
    if (next === (t!.docType ?? '학위논문')) return;
    const s = t!.stash;
    set({
      docType: next,
      chapters: s?.chapters ?? [],
      abstractKo: s?.abstractKo ?? '',
      abstractEn: s?.abstractEn ?? '',
      keywordsEn: s?.keywordsEn ?? '',
      stash: { chapters: t!.chapters, abstractKo: t!.abstractKo, abstractEn: t!.abstractEn, keywordsEn: t!.keywordsEn },
    });
    setActive(s?.chapters[0]?.id ?? null);
    setTodo({});
  }
  const chapter = t.chapters.find((c) => c.id === active) ?? null;
  const setChapter = (id: string, patch: Partial<ThesisChapter>) => set({ chapters: t.chapters.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  const outline = t.chapters.map((c) => ({ title: c.title, sections: c.sections.filter((s) => s.trim()) }));
  const insight = insights.find((o) => o.id === insightId)?.content;
  const title = t.titleKo || project.topic;

  function needAi() {
    if (!conn.ai) {
      toast('Claude API 키가 필요합니다. 연구 설정에서 입력하세요.', 'error');
      return false;
    }
    const blocked = viewBlockReason(project?.defaultView, 'AI 집필');
    if (blocked) {
      toast(`${blocked} (프로젝트 정보 수정 또는 AI 분석 화면에서 작성)`, 'error');
      return false;
    }
    return true;
  }

  async function call<T>(label: string, o: { content: string; schema: object; maxTokens?: number }) {
    // API 호출 직전에 다시 확인
    const blocked = viewBlockReason(project?.defaultView, 'AI 집필');
    if (blocked) throw new AiError(blocked);
    ctrl.current = new AbortController();
    setBusy(label);
    setChars(0);
    try {
      return await generate<T>({ model: aiWritingModel(), system: isJournal ? JOURNAL_SKILL : SKILL, content: o.content, schema: o.schema as Record<string, unknown>, maxTokens: o.maxTokens, onProgress: setChars, signal: ctrl.current.signal });
    } finally {
      setBusy(null);
    }
  }

  // 근거 자료는 저장된 AI 분석·연구자 기록을 압축해 보낸다 (원문 전체는 보내지 않음)
  const context = () => thesisContext(project!, title, outline, basis, insight, isJournal ? (t!.journalName ?? '') : undefined, compactBlock);

  async function suggestOutline() {
    if (!needAi()) return;
    try {
      const { data, model } = await call<{ chapters: { title: string; sections: string[] }[]; rationale: string }>('outline', {
        content: `${context()}\n\n위 연구 주제와 자료에 맞는 ${isJournal ? '학술지 투고 논문' : `외대 ${project!.degree} 학위논문`} 목차(장·절)를 제안하라. 현재 목차가 있으면 다듬어라.`,
        schema: OUTLINE_SCHEMA,
        maxTokens: 8000,
      });
      set({ chapters: toChapters(data.chapters, t!.chapters) });
      setActive(null);
      dispatch({
        type: 'addOutput',
        output: { viewHash: viewHash(project!.defaultView), id: uid(), projectId: project!.id, kind: '목차 제안', title: `목차 제안 — ${title}`, createdAt: new Date().toISOString(), model, content: `${data.chapters.map((c) => `## ${c.title}\n${c.sections.map((s) => `- ${s}`).join('\n')}`).join('\n\n')}\n\n## 구성 이유\n${data.rationale}`, materialIds: basis.map((m) => m.id) },
      });
      toast('AI가 목차를 제안했습니다. 지도교수와 협의한 목차로 고쳐 쓰세요.');
    } catch (e) {
      toast(e instanceof AiError ? e.message : String(e), 'error');
    }
  }

  async function writeChapter(c: ThesisChapter) {
    if (!needAi()) return false;
    if (!basis.length) {
      toast('근거 자료를 1건 이상 선택하세요. AI는 선택한 자료만 인용합니다.', 'error');
      return false;
    }
    const others = t!.chapters
      .filter((x) => x.id !== c.id && x.text.trim())
      .map((x) => `${x.title}\n${x.text.slice(0, 800)}…`)
      .join('\n\n');
    // 원문이 등록된 근거 자료에서 이 장과 관련된 장·절만 골라 붙인다 (자료당 최대 2조각, 전체 8,000자)
    const userId = authUser()?.id;
    const docs = new Map<string, FullTextDoc>();
    if (userId) for (const m of basis) if (m.fulltext) { const d = await loadFullText(userId, m.id, m.fulltext.hash); if (d) docs.set(m.id, d); }
    const ev = writingEvidence(queryTerms(c.title, c.sections, project!.keywords), basis, docs, 8000);
    const evidenceText = ev.block ? `
[관련 원문 근거 — 근거 자료 원문에서 이 장과 관련된 부분만 발췌. 인용할 때는 해당 자료의 (저자, 연도)로 표시]
${ev.block}
` : '';
    const syn = link.info?.usable ? synthesisWritingBlock(link.info, c, basis) : null;
    const synthText = syn?.block ? `\n${syn.block}\n` : '';
    const figText = figureRefsBlock(c, t!.figures ?? []);
    const extra = `${synthText}${figText ? `\n${figText}\n` : ''}`;
    const cost = loadCost(userId);
    const draftTokens = estimateTokens(context() + evidenceText + extra + others);
    if (draftTokens > cost.maxInputTokens && !window.confirm(`이번 장 쓰기의 예상 입력이 약 ${draftTokens.toLocaleString()} 토큰으로 한도(${cost.maxInputTokens.toLocaleString()})를 넘습니다. 계속할까요?`)) return false;
    try {
      const { data, model, usage } = await call<{ text: string; citedIds: string[]; todo: string[] }>(`ch:${c.id}`, {
        content: `${context()}
${evidenceText}${extra}
${others ? `[이미 쓴 다른 장 (앞부분)]\n${others}\n` : ''}
[이번에 쓸 장] ${c.title}
[절 구성] ${c.sections.filter((s) => s.trim()).join(' / ') || '(절을 적절히 구성)'}
[분량] 공백 포함 약 ${length.toLocaleString()}자

위 장의 본문을 ${isJournal ? '학술지 논문' : '외대 학위논문'} 문체와 원고 출력 형식(절은 '## ', 항은 '### ')으로 써라.`,
        schema: CHAPTER_SCHEMA,
        maxTokens: 32000,
      });
      // 이미 쓴 장: 바로 덮어쓰지 않고 수정안으로 보관 → 비교 후 승인해야 반영 (빈 장만 바로 채움)
      const draftId = uid();
      if (c.text.trim()) {
        set({ drafts: putDraft(t!.drafts, { id: draftId, kind: 'chapter', chapterId: c.id, text: data.text, citedIds: data.citedIds, todo: data.todo, baseHash: chapterHash(c.text), model, at: new Date().toISOString() }) });
        setCompareId(draftId);
      } else setChapter(c.id, { text: data.text, citedIds: data.citedIds });
      if (usage) toast(`${c.title} ${c.text.trim() ? '수정안 완료 (비교 후 승인해야 반영)' : '초안 완료'} · 입력 ${usage.inputTokens.toLocaleString()} / 출력 ${usage.outputTokens.toLocaleString()} 토큰 · 추정 ${usd(usageCost(model || aiWritingModel(), usage, cost.prices))}${ev.materials ? ` · 원문 근거 ${ev.materials}건 활용` : ''}${syn?.claims ? ` · 종합 분석 주장 ${syn.claims}건 연계` : ''}`, 'info');
      setTodo((x) => ({ ...x, [c.id]: data.todo }));
      dispatch({
        type: 'addOutput',
        output: { viewHash: viewHash(project!.defaultView), id: uid(), projectId: project!.id, kind: '집필 초안', title: `${c.title} 초안`, createdAt: new Date().toISOString(), model, content: `# ${c.title}\n\n${data.text}${data.todo.length ? `\n\n## 연구자 확인 사항\n${data.todo.map((x) => `- ${x}`).join('\n')}` : ''}`, materialIds: data.citedIds },
      });
      dispatch({ type: 'log', event: { projectId: project!.id, kind: '집필', text: `AI가 '${c.title}' 초안을 작성했습니다.` } });
      return true;
    } catch (e) {
      toast(e instanceof AiError ? e.message : String(e), 'error');
      return false;
    }
  }

  async function writeAll() {
    for (const c of t!.chapters) {
      if (c.text.trim()) continue;
      setActive(c.id);
      if (!(await writeChapter(c))) return;
    }
    toast('비어 있던 장을 모두 작성했습니다.');
  }

  async function makeAbstract() {
    if (!needAi()) return;
    // 실제 원고: 장마다 앞부분(목적·방법)과 끝부분(결과·논의)을 함께 — 미작성 장은 미작성으로 표시
    const body = t!.chapters
      .map((c) => (c.text.trim() ? `${c.title}\n${c.text.length > 3000 ? `${c.text.slice(0, 1500)}\n…\n${c.text.slice(-1500)}` : c.text}` : `${c.title}\n(미작성 — 내용을 추정하지 말 것)`))
      .join('\n\n');
    if (!t!.chapters.some((c) => c.text.replace(/\s/g, '').length > 50)) return toast('본문을 먼저 작성하세요.', 'info');
    // 분석 연계: 통합 검토 요약(있을 때)·종합 분석 결론 주장(사용 가능할 때)
    const syn = link.info?.usable ? synthesisWritingBlock(link.info, { id: 'abstract', title: '결론', sections: [], text: '' }, basis) : null;
    const reviewNote = t!.review?.summary ? `\n[통합 검토 요약 — 참고]\n${t!.review.summary.overall}\n연구 목적: ${t!.review.summary.consistency.purpose}\n결과·결론: ${t!.review.summary.consistency.results}` : '';
    try {
      const { data, model } = await call<{ abstractKo: string; keywordsKo: string[]; titleEn: string; abstractEn: string; keywordsEn: string }>('abstract', {
        content: `논문 제목: ${title}\n키워드: ${project!.keywords.join(', ')}\n${project!.overview?.trim() ? `연구 목적·개요: ${project!.overview.trim()}\n` : ''}${project!.questions?.trim() ? `연구 문제: ${project!.questions.trim()}\n` : ''}${syn?.block ? `\n${syn.block}\n` : ''}${reviewNote}\n\n[본문]\n${body}\n\n이 논문의 국문초록과 ABSTRACT(영문)를 서식에 맞게 써라. 본문에 있는 목적·방법·결과·의의만 쓰고, 미작성 장이나 본문에 없는 결과는 만들지 말라.`,
        schema: ABSTRACT_SCHEMA,
        maxTokens: 8000,
      });
      const hasAbstract = !!(t!.abstractKo.trim() || t!.abstractEn.trim() || t!.keywordsEn.trim());
      if (hasAbstract) {
        // 이미 쓴 초록은 덮어쓰지 않고 수정안으로 → 비교 후 승인
        const draftId = uid();
        set({ drafts: putDraft(t!.drafts, { id: draftId, kind: 'abstract', abstractKo: data.abstractKo, abstractEn: data.abstractEn, keywordsEn: data.keywordsEn, titleEn: data.titleEn, baseHash: abstractHash(t!), model, at: new Date().toISOString() }) });
        setCompareId(draftId);
        toast('초록 수정안을 만들었습니다. 비교한 뒤 승인해야 반영됩니다.', 'info');
      } else {
        set({ abstractKo: data.abstractKo, abstractEn: data.abstractEn, keywordsEn: data.keywordsEn, titleEn: t!.titleEn || data.titleEn });
        toast('국문초록과 ABSTRACT를 작성했습니다.');
      }
      if (data.keywordsKo.length && !project!.keywords.length) dispatch({ type: 'updateProject', id: project!.id, patch: { keywords: data.keywordsKo } });
    } catch (e) {
      toast(e instanceof AiError ? e.message : String(e), 'error');
    }
  }

  const plan = refPlan!;
  const refs = plan.included;
  const missingBib = plan.pending;

  const figNums = figureNumbers(t.chapters, t.figures ?? [], t.docType ?? '학위논문');
  const withNumbers = (text: string) => resolveRefs(text, figNums, t!.figures ?? []);

  function doc(): ThesisDoc {
    return {
      degree: project!.degree,
      titleKo: title,
      subtitle: t!.subtitle,
      titleEn: t!.titleEn,
      department: project!.department,
      departmentEn: project!.departmentEn,
      student: project!.student,
      studentEn: project!.studentEn,
      advisor: project!.advisor,
      year: t!.submitYear,
      month: t!.submitMonth,
      abstractKo: t!.abstractKo,
      keywordsKo: project!.keywords,
      abstractEn: t!.abstractEn,
      keywordsEn: t!.keywordsEn,
      chapters: t!.chapters.map((c) => ({ title: c.title, text: withNumbers(c.text) })),
      references: refs.map(refLine),
      ...(plan.grouped ? { referenceGroups: plan.groups.map((g) => ({ heading: g.label, items: g.items.map(refLine) })) } : {}),
      docType: t!.docType ?? '학위논문',
      journal: t!.journalName,
      affiliation: t!.affiliation,
    };
  }

  /** 장에 배치된 표·그림 → HWPX 개체 (그림은 SVG를 PNG로 바꿔 넣고, 실패하면 캡션·안내만) */
  async function hwpxFigures(): Promise<{ figures: HwpxFigure[]; unplaced: number; failed: number }> {
    const figures: HwpxFigure[] = [];
    let unplaced = 0;
    let failed = 0;
    for (const f of t!.figures ?? []) {
      const n = figNums.get(f.id);
      const chapter = n ? t!.chapters.findIndex((c) => c.id === n.chapterId) : -1;
      if (!n || chapter < 0) {
        unplaced++;
        continue;
      }
      const base = { kind: f.kind, label: n.label, caption: f.caption, chapter, source: figureSource(f) };
      if (f.format === 'markdown') figures.push({ ...base, rows: compactCompareRows(tableRowsOf(f.content)) });
      else {
        try {
          const data = new Uint8Array(await (await svgToPng(f.content, 2)).arrayBuffer());
          const size = pngSize(data);
          if (!size) throw new Error('PNG 아님');
          figures.push({ ...base, png: { data, ...size } });
        } catch {
          failed++;
          figures.push(base);
        }
      }
    }
    return { figures, unplaced, failed };
  }

  async function exportHwpx(toDrive: boolean) {
    if (!t!.chapters.length) return toast('목차와 본문을 먼저 작성하세요.', 'info');
    const fx = await hwpxFigures();
    const bytes = buildThesisHwpx({ ...doc(), ...(fx.figures.length ? { figures: fx.figures } : {}) }, new Date(), tpl?.template);
    if (fx.unplaced || fx.failed) toast(`${fx.unplaced ? `장에 배치하지 않은 표·그림 ${fx.unplaced}건은 넣지 않았습니다. ` : ''}${fx.failed ? `그림 ${fx.failed}건은 PNG로 바꾸지 못해 캡션만 넣었습니다 (종합 분석에서 PNG를 따로 내려받으세요).` : ''}`, 'info');
    const label = isJournal ? '학술지논문' : `${project!.degree}학위논문`;
    const name = `${safeFileName(title)}_${label}.hwpx`;
    const blob = new Blob([bytes], { type: 'application/hwp+zip' });
    const output = {
      id: uid(),
      projectId: project!.id,
      kind: (isJournal ? '학술지논문 HWPX' : '학위논문 HWPX') as AiOutputKind,
      title: `${name}`,
      createdAt: new Date().toISOString(),
      model: aiModelLabel(aiWritingModel()),
      viewHash: viewHash(project!.defaultView),
      content: `# ${title}\n\n${t!.chapters.map((c) => `## ${c.title}\n\n${withNumbers(c.text)}`).join('\n\n')}\n\n## 참고문헌\n${plan.groups.map((g) => `${g.label ? `### ${g.label}\n` : ''}${g.items.map((m) => `- ${refLine(m)}`).join('\n')}`).join('\n\n')}`,
      materialIds: basis.map((m) => m.id),
    };
    if (!toDrive) {
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: name });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      dispatch({ type: 'log', event: { projectId: project!.id, kind: '내보내기', text: `${label} HWPX를 내려받았습니다 (${name}).` } });
      toast('HWPX 파일을 내려받았습니다. 한글에서 열어 쪽 번호·목차 쪽수를 확인하세요.');
      return;
    }
    setBusy('drive');
    try {
      const r = await saveOutputToDrive(output, project!, { blob, name, mime: 'application/hwp+zip' });
      const md = await saveOutputToDrive(output, project!);
      dispatch({ type: 'addOutput', output: { ...output, driveFileId: md.fileId, driveSyncedAt: new Date().toISOString() } });
      if (!project!.driveFolderId) dispatch({ type: 'updateProject', id: project!.id, patch: { driveFolderId: r.folderId, driveCreatedAt: new Date().toISOString() } });
      dispatch({ type: 'log', event: { projectId: project!.id, kind: '내보내기', text: `${label} HWPX를 Drive 'AI 생성' 폴더에 저장했습니다.` } });
      toast(`Google Drive 'AI WIKI/${project!.name}/AI 생성' 폴더에 HWPX와 원고 Markdown을 저장했습니다.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  const totalChars = t.chapters.reduce((s, c) => s + c.text.length, 0);

  if (mode === 'outline')
    return (
      <>
      <div className="tabs analysis-tabs paper-tabs" role="tablist" aria-label="논문 유형" onKeyDown={tabListKeys(false)}>
        <button role="tab" aria-selected={!isJournal} tabIndex={!isJournal ? 0 : -1} className={!isJournal ? 'active' : ''} onClick={() => switchType('학위논문')} disabled={!!busy}>
          <b>학위논문</b>
          <small>한국외대 학위논문 서식 · 표지·심사청구서·인정서 포함</small>
        </button>
        <button role="tab" aria-selected={isJournal} tabIndex={isJournal ? 0 : -1} className={isJournal ? 'active' : ''} onClick={() => switchType('학술지논문')} disabled={!!busy}>
          <b>학술지논문</b>
          <small>투고 원고 형식 · 제목·초록·본문·참고문헌 · 유형별 원고는 따로 보관</small>
        </button>
      </div>

      <Card
            title="목차"
            extra={
              <div className="btn-group">
                <button className="btn btn-sm" onClick={() => { set({ chapters: toChapters(isJournal ? JOURNAL_OUTLINE : DEFAULT_OUTLINE, t.chapters) }); setActive(null); }} disabled={!!busy}>기본 목차</button>
                <button className="btn btn-sm btn-ai" onClick={suggestOutline} disabled={!!busy}>{busy === 'outline' ? '제안 중…' : 'AI 목차 제안'}</button>
              </div>
            }
          >
            {t.chapters.length === 0 ? (
              <Empty>{isJournal ? '투고 계획에 맞는 목차를 입력하거나' : '지도교수와 협의한 목차를 입력하거나'} 기본 목차·AI 제안으로 시작하세요.</Empty>
            ) : (
              <ul className="outline-edit">
                {t.chapters.map((c, i) => (
                  <li key={c.id} className={c.id === active ? 'active' : ''}>
                    <div className="outline-row">
                      <input value={c.title} onChange={(e) => setChapter(c.id, { title: e.target.value })} onFocus={() => setActive(c.id)} />
                      <span className={c.text.trim() ? 'ok-tag' : 'muted small'}>{c.text.trim() ? `${c.text.length.toLocaleString()}자` : '미작성'}</span>
                      <button className="link small" title="장 삭제" onClick={() => set({ chapters: t.chapters.filter((x) => x.id !== c.id) })}>✕</button>
                    </div>
                    <textarea
                      rows={Math.max(2, c.sections.length)}
                      value={c.sections.join('\n')}
                      onChange={(e) => setChapter(c.id, { sections: e.target.value.split('\n') })}
                      onFocus={() => setActive(c.id)}
                      placeholder="절 제목 (한 줄에 하나)"
                    />
                    {i === t.chapters.length - 1 && null}
                  </li>
                ))}
              </ul>
            )}
            <button className="link small" onClick={() => set({ chapters: [...t.chapters, { id: uid(), title: `${['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ', 'Ⅶ', 'Ⅷ'][t.chapters.length] ?? t.chapters.length + 1}. `, sections: [], text: '' }] })}>
              ＋ 장 추가
            </button>
          </Card>
      </>
    );

  const compareDraft = (t.drafts ?? []).find((d) => d.id === compareId) ?? null;
  const modals = (
    <>
      {compareDraft && (
        <DraftCompareModal
          t={t}
          draft={compareDraft}
          onClose={() => setCompareId(null)}
          onDiscard={() => { set({ drafts: dropDraft(t.drafts, compareDraft.id) }); setCompareId(null); toast('수정안을 버렸습니다. 원고는 그대로입니다.', 'info'); }}
          onApprove={() => {
            if (draftIsStale(t, compareDraft)) return toast('수정안을 만든 뒤 원고가 바뀌어 반영하지 않았습니다.', 'error');
            if (compareDraft.kind === 'chapter') {
              const patch = approveChapterDraft(t, compareDraft);
              if (!patch) return toast('반영할 장이 없습니다.', 'error');
              set(patch);
              if (compareDraft.todo?.length) setTodo((x) => ({ ...x, [compareDraft.chapterId!]: compareDraft.todo! }));
            } else {
              set({ abstractKo: compareDraft.abstractKo ?? t.abstractKo, abstractEn: compareDraft.abstractEn ?? t.abstractEn, keywordsEn: compareDraft.keywordsEn ?? t.keywordsEn, titleEn: t.titleEn || compareDraft.titleEn || '', drafts: dropDraft(t.drafts, compareDraft.id) });
            }
            dispatch({ type: 'log', event: { projectId: project.id, kind: '집필', text: `AI 수정안을 승인해 반영했습니다 (${compareDraft.kind === 'chapter' ? t.chapters.find((c) => c.id === compareDraft.chapterId)?.title ?? '장' : '초록'}).` } });
            setCompareId(null);
            toast('수정안을 반영했습니다. 이전 원고는 ‘이전 버전’에서 되돌릴 수 있습니다.', 'success');
          }}
        />
      )}
      {versionsFor && (() => {
        const c = t.chapters.find((x) => x.id === versionsFor);
        if (!c) return null;
        return (
          <VersionsModal
            title={c.title}
            current={c.text}
            versions={versionsOf(t.history, c.id)}
            onClose={() => setVersionsFor(null)}
            onRestore={(v) => {
              if (!window.confirm('이 버전으로 되돌립니다. 지금 원고도 이전 버전으로 보관됩니다. 계속할까요?')) return;
              const patch = restoreVersion(t, v);
              if (patch) set(patch);
              setVersionsFor(null);
              toast('이전 버전으로 되돌렸습니다.', 'success');
            }}
          />
        );
      })()}
    </>
  );
  const pendingList = (kind: 'chapter' | 'abstract') => (t.drafts ?? []).filter((d) => d.kind === kind);

  if (mode === 'compose')
    return (
      <>
        {modals}
        <PageHeader
          title="통합 집필"
          desc="장별 원고를 모아 국문초록·ABSTRACT·각주·인용·참고문헌을 점검하고, 해당 유형의 형식에 맞춰 HWPX로 출력합니다."
          badges={<><StatusBadge s="ai">{aiModelLabel(aiWritingModel())}</StatusBadge><span className="chip chip-strong">스킬: {isJournal ? 'journal-article-writing' : 'hufs-thesis-writing'}</span><span className="chip">{isJournal ? '학술지논문' : '학위논문'} — 유형은 <button className="link small" onClick={() => nav.go('design')}>설계</button>에서 변경</span></>}
        />
        <div className="writing-layout compose-layout">
          <div className="writing-side">
          <Card title={isJournal ? '논문 정보' : '논문 정보 (표지·심사청구서)'} extra={<button className="link small" onClick={() => nav.editProject(project)}>{isJournal ? '저자 정보 수정' : '학과·지도교수 수정'}</button>}>
            <label className="field">
              <span className="field-label">논문 제목</span>
              <input value={t.titleKo} onChange={(e) => set({ titleKo: e.target.value })} placeholder={project.topic} />
            </label>
            <label className="field">
              <span className="field-label">부제목</span>
              <input value={t.subtitle} onChange={(e) => set({ subtitle: e.target.value })} placeholder="선택" />
            </label>
            <label className="field">
              <span className="field-label">영문 제목</span>
              <input value={t.titleEn} onChange={(e) => set({ titleEn: e.target.value })} placeholder="초록 생성 시 AI가 제안" />
            </label>
            {isJournal ? (
              <>
                <label className="field">
                  <span className="field-label">투고 학술지</span>
                  <input value={t.journalName ?? ''} onChange={(e) => set({ journalName: e.target.value })} placeholder="미정이면 비워 두세요" />
                </label>
                <label className="field">
                  <span className="field-label">저자 소속</span>
                  <input value={t.affiliation ?? ''} onChange={(e) => set({ affiliation: e.target.value })} placeholder="예: 한국외국어대학교 대학원 석사과정" />
                </label>
                <dl className="meta small-meta">
                  <dt>저자</dt><dd>{project.student || <span className="warn-tag">미입력</span>}</dd>
                </dl>
              </>
            ) : (
            <dl className="meta small-meta">
              <dt>학위</dt><dd>{project.degree}</dd>
              <dt>학과</dt><dd>{project.department || <span className="warn-tag">미입력</span>}</dd>
              <dt>지도교수</dt><dd>{project.advisor || <span className="warn-tag">미입력</span>}</dd>
              <dt>성명</dt><dd>{project.student || <span className="warn-tag">미입력</span>}</dd>
              <dt>제출</dt>
              <dd className="inline-inputs">
                <input value={t.submitYear} onChange={(e) => set({ submitYear: e.target.value })} style={{ width: 64 }} /> 년
                <input value={t.submitMonth} onChange={(e) => set({ submitMonth: e.target.value })} style={{ width: 44 }} /> 월
              </dd>
            </dl>
            )}
          </Card>
          <Card title={`전체 원고 (${t.chapters.length}개 장 · ${totalChars.toLocaleString()}자)`} extra={<button className="link small" onClick={() => nav.go('writing')}>챕터 집필에서 수정</button>}>
            {t.chapters.length === 0 ? (
              <Empty>목차가 없습니다. <button className="link" onClick={() => nav.go('design')}>설계</button>에서 목차를 정한 뒤 챕터 집필에서 장별 원고를 쓰세요.</Empty>
            ) : (
              <ul className="check-list">
                {t.chapters.map((c) => (
                  <li key={c.id}>
                    <span>{c.title}</span> <span className={c.text.trim() ? 'ok-tag' : 'muted small'}>{c.text.trim() ? `${c.text.length.toLocaleString()}자` : '미작성'}</span>
                  </li>
                ))}
              </ul>
            )}
            {t.chapters.some((c) => c.text.trim()) && (
              <details>
                <summary className="small">전체 원고 읽기 (읽기 전용)</summary>
                <div className="small" style={{ whiteSpace: 'pre-wrap', maxHeight: 480, overflow: 'auto', marginTop: 'var(--space-8)' }}>
                  {t.chapters.map((c) => `${c.title}\n\n${c.text}`).join('\n\n')}
                </div>
              </details>
            )}
            <p className="muted small">통합 집필 화면은 원고를 직접 바꾸지 않습니다. 통합 검토 제안은 연구자가 고르고 승인한 것만 반영하며, 본문 수정은 챕터 집필에서 합니다.</p>
          </Card>
          </div>
          <div className="writing-main">
          <PageEstimateCard project={project} t={t} references={refs.length} set={set} setChapter={setChapter} />
          <IntegrationReviewCard project={project} t={t} title={title} basis={basis} set={set} canAi={needAi} toast={toast} />
          <Card title="국문초록 · ABSTRACT" extra={<button className="btn btn-sm btn-ai" onClick={makeAbstract} disabled={!!busy}>{busy === 'abstract' ? '작성 중…' : t.abstractKo.trim() || t.abstractEn.trim() ? 'AI 초록 수정안 만들기' : 'AI로 초록 쓰기'}</button>}>
            {pendingList('abstract').map((d) => (
              <p key={d.id} className="notice small">승인 대기 중인 초록 수정안이 있습니다 ({formatDate(d.at)}). <button className="link small" onClick={() => setCompareId(d.id)}>비교·승인</button></p>
            ))}
            <div className="form-grid">
              <label className="span-2">국문초록<textarea rows={4} value={t.abstractKo} onChange={(e) => set({ abstractKo: e.target.value })} /></label>
              <label className="span-2">ABSTRACT<textarea rows={4} value={t.abstractEn} onChange={(e) => set({ abstractEn: e.target.value })} /></label>
              <label className="span-2">Keywords<input value={t.keywordsEn} onChange={(e) => set({ keywordsEn: e.target.value })} /></label>
            </div>
          </Card>
          {citeReport && <CiteCheckCard report={citeReport} chapters={[...t.chapters, ...captionChapters(t.figures ?? [])]} onFix={() => nav.go('references')} />}
          <FootnoteCard chapters={t.chapters} />
          <ReferencePlanCard plan={plan} onFix={() => nav.go('references')} />
          <Card title={isJournal ? '출력 — 학술지 투고 원고 HWPX' : '출력 — 한국외대 학위논문 서식 HWPX'}>
            <ol className="export-steps">
              {isJournal ? (
                <>
                  <li>제목 · 저자 · 소속 · 국문초록 · 주제어</li>
                  <li>본문 {t.chapters.length}개 장</li>
                </>
              ) : (
                <>
                  <li>겉표지 · 속표지 · 심사청구서(지도교수) · 인정서(심사위원 {project.degree === '박사' ? 5 : 3}인)</li>
                  <li>국문초록 · 목차 · 본문 {t.chapters.length}개 장</li>
                </>
              )}
              <li>참고문헌 {refs.length}건 (APA 7, {plan.grouped ? '유형별: 학위논문 → 학술지논문 → 단행본 → 웹자료, 유형 안 저자명·연도순' : '저자명·연도순'}){missingBib.length > 0 && <span className="warn-tag">서지 미완성 {missingBib.length}건 제외 — <button className="link small" onClick={() => nav.go('references')}>서지정보에서 보완</button></span>}</li>
              {isJournal ? <li>영문 제목 · Abstract · Keywords · A4 지면, 좌우 3cm, 쪽 번호 아래 가운데</li> : <li>ABSTRACT · 19×26cm 지면, 좌 3cm · 우 2cm, 쪽 번호 아래 가운데</li>}
              {tpl && <li>양식: {tpl.label}</li>}
            </ol>
            <div className="btn-group">
              <button className="btn btn-primary" onClick={() => exportHwpx(false)} disabled={!!busy}>HWPX 내려받기</button>
              <button className="btn" onClick={() => exportHwpx(true)} disabled={!!busy || !conn.drive} title={conn.drive ? '' : '연구 설정에서 Drive 연결'}>
                {busy === 'drive' ? '저장 중…' : '☁ Drive "AI 생성" 폴더에 저장'}
              </button>
              <button className="btn" onClick={() => downloadFile(`${safeFileName(title)}_원고.json`, JSON.stringify(doc(), null, 2), 'application/json')}>원고 JSON (스킬용)</button>
            </div>
            <p className="muted small">
              {isJournal
                ? 'AI가 쓴 원고는 초안입니다. 인용·사실관계를 원문과 대조하고, 투고 학술지 규정에 맞게 한글에서 글꼴·여백·분량을 조정한 뒤 투고하세요.'
                : 'AI가 쓴 원고는 초안입니다. 인용·사실관계를 원문과 대조하고, 한글에서 목차 쪽수와 표지 줄 간격을 확인한 뒤 제출하세요.'}
            </p>
            <HwpxTemplateCheck journal={isJournal} onTemplate={setTpl} />
          </Card>
          <OutputList kinds={['학위논문 HWPX', '학술지논문 HWPX']} title="출력 기록 (HWPX)" />
          </div>
        </div>
      </>
    );

  return (
    <>
      {modals}
      <PageHeader
        title="챕터 집필"
        desc="설계에서 정한 목차에 따라, 근거 자료와 분석 결과를 연계해 장별 원고를 쓰고 표·그림을 넣습니다. 초록·참고문헌·HWPX 출력은 통합 집필에서 합니다."
        badges={<><StatusBadge s="ai">{aiModelLabel(aiWritingModel())}</StatusBadge><span className="chip chip-strong">스킬: {isJournal ? 'journal-article-writing' : 'hufs-thesis-writing'}</span><span className="chip">{isJournal ? '학술지논문' : '학위논문'} — 유형은 <button className="link small" onClick={() => nav.go('design')}>설계</button>에서 변경</span></>}
      />

      <div className={`writing-layout chapter-workspace ${focus ? 'is-focus' : ''}`}>
        {/* 왼쪽: 목차 (장 선택 · 현재 장 · 작성 상태) */}
        <nav className="chapter-outline" aria-label="목차">
          <div className="co-head">
            <span>목차</span>
            <button className="link small" onClick={() => nav.go('design')}>수정</button>
          </div>
          {t.chapters.length > 0 && (
            <div className="chapter-tabs" role="tablist" aria-label="장 선택" aria-orientation="vertical" onKeyDown={tabListKeys()}>
              {t.chapters.map((c) => {
                const len = c.text.replace(/\s/g, '').length;
                const state = c.done ? '작성 완료' : c.text.trim() ? '작성 중' : '미작성';
                return (
                  <button key={c.id} role="tab" aria-selected={c.id === active} tabIndex={c.id === active || (!active && c === t.chapters[0]) ? 0 : -1} title={`${c.title} — ${state}`} className={`${c.id === active ? 'active' : ''} ${c.done ? 'is-done' : ''}`} onClick={() => setActive(c.id)}>
                    <span className="co-num">{c.title.split('.')[0] || '장'}</span>
                    <span className="co-title">{c.title.includes('.') ? c.title.slice(c.title.indexOf('.') + 1).trim() : c.title}</span>
                    <span className="co-meta">{c.done ? '✓' : len ? `${len.toLocaleString()}자` : ''}</span>
                    {c.text.trim() && !c.done && <i className="dot" aria-hidden />}
                    <span className="sr-only"> ({state})</span>
                  </button>
                );
              })}
            </div>
          )}
          {chapter && sectionsOf(chapter.text).length > 0 && (
            <div className="co-sections">
              <div className="co-sections-label">이 장의 절</div>
              <ol>{sectionsOf(chapter.text).map((x, i) => <li key={i} title={x}>{x}</li>)}</ol>
            </div>
          )}
        </nav>

        {/* 가운데: 문서형 편집기 */}
        <div className="writing-main">
          <section className="card doc-card">
            {t.chapters.length === 0 ? (
              <Empty>목차가 없습니다. <button className="link" onClick={() => nav.go('design')}>설계</button>에서 논문 목차(장·절)를 먼저 정하세요.</Empty>
            ) : !chapter ? (
              <Empty>왼쪽 목차에서 쓸 장을 선택하세요.</Empty>
            ) : (
              <>
                <div className="doc-toolbar" role="toolbar" aria-label="집필 도구">
                  <div className="dt-group">
                    <button className="btn btn-primary btn-sm" onClick={() => writeChapter(chapter)} disabled={!!busy}>
                      {busy === `ch:${chapter.id}` ? `AI가 쓰는 중… ${chars ? `(${chars.toLocaleString()}자)` : ''}` : chapter.text.trim() ? 'AI로 이 장 다시 쓰기' : 'AI로 이 장 쓰기'}
                    </button>
                    <label className="dt-length" title="AI가 쓸 분량">
                      <span className="sr-only">AI 집필 분량</span>
                      <select value={length} onChange={(e) => setLength(Number(e.target.value))}>
                        {[2000, 4000, 6000, 8000, 12000].map((n) => <option key={n} value={n}>{n.toLocaleString()}자</option>)}
                      </select>
                    </label>
                    <button className="btn btn-sm" onClick={writeAll} disabled={!!busy}>빈 장 모두 쓰기</button>
                    {busy && <button className="btn btn-sm btn-danger-ghost" onClick={() => ctrl.current?.abort()}>취소</button>}
                  </div>
                  <div className="dt-group">
                    <button className="btn btn-sm btn-ghost" onClick={() => setVersionsFor(chapter.id)}>이전 버전 ({versionsOf(t.history, chapter.id).length})</button>
                    <label className="dt-done" title="글자 수와 관계없이 연구자가 직접 표시">
                      <input type="checkbox" checked={!!chapter.done} onChange={(e) => setChapter(chapter.id, { done: e.target.checked || undefined })} /> 작성 완료
                    </label>
                    <button className="btn btn-sm btn-ghost" onClick={() => toggleFocus(!focus)} aria-pressed={focus} title={focus ? '원래 화면으로 (Esc)' : '메뉴와 보조 패널을 숨기고 원고만 보기'}>
                      {focus ? '집중 모드 끝내기' : '집중 모드'}
                    </button>
                  </div>
                </div>
                <div className="doc-head">
                  <h2 className="doc-title">{chapter.title}</h2>
                  <div className="doc-stats">
                    <span>이 장 {chapter.text.replace(/\s/g, '').length.toLocaleString()}자</span>
                    {chapter && !isJournal ? estimatePages({ chapters: [chapter], abstractKo: '', abstractEn: '' }, { figures: figureLike(t) }).body : null !== null && <span>예상 {chapter && !isJournal ? estimatePages({ chapters: [chapter], abstractKo: '', abstractEn: '' }, { figures: figureLike(t) }).body : null}쪽</span>}
                    <span>전체 {totalChars.toLocaleString()}자</span>
                    {!isJournal && <span title="예상값입니다. 실제 쪽수는 한글에서 확인하세요.">논문 예상 {estimatePages(t, { references: refs.length, figures: figureLike(t) }).total}쪽</span>}
                  </div>
                </div>
                {pendingList('chapter').filter((d) => d.chapterId === chapter.id).map((d) => (
                  <p key={d.id} className="notice small">이 장의 AI 수정안이 승인 대기 중입니다 ({formatDate(d.at)}). 승인 전에는 본문이 바뀌지 않습니다. <button className="link small" onClick={() => setCompareId(d.id)}>비교·승인</button></p>
                ))}
                <p className="muted small">형식: 절은 <code>## 1. 제목</code>, 항은 <code>### 1) 제목</code>, 문단은 한 줄에 하나 — 이 형식대로 HWPX 문단 모양이 정해집니다. 직접 고쳐 써도 됩니다.</p>
                <textarea ref={editor.ref} onSelect={editor.remember} onKeyUp={editor.remember} onClick={editor.remember} className="editor doc-editor" aria-label={`${chapter.title} 본문`} value={chapter.text} onChange={(e) => setChapter(chapter.id, { text: e.target.value })} placeholder={'## 1. 연구의 필요성 및 목적\n본문 문단…'} />
                {sectionsOf(chapter.text).length > 0 && <p className="muted small">절: {sectionsOf(chapter.text).join(' · ')}</p>}
                <p className="muted small">
                  목차의 절 구성: {chapter.sections.filter((x) => x.trim()).join(' · ') || '없음'} — <button className="link small" onClick={() => nav.go('design')}>설계에서 목차 수정</button>
                </p>
                {todo[chapter.id]?.length ? (
                  <div className="notice">
                    <b>연구자 확인 사항 (AI 메모)</b>
                    <ul>{todo[chapter.id].map((x) => <li key={x}>{x}</li>)}</ul>
                  </div>
                ) : null}
              </>
            )}
          </section>
        </div>

        {/* 오른쪽: 접이식 보조 패널 */}
        <aside className="writing-aside" aria-label="보조 패널">
          <SidePanel title="근거 자료" count={basis.length} defaultOpen>
            <Card title={`근거 자료 (${basis.length}건)`} extra={<span className="muted small">AI는 이 자료만 인용</span>}>
              {materials.length === 0 ? (
                <Empty>자료가 없습니다.</Empty>
              ) : (
                <ul className="check-list">
                  {materials.map((m) => (
                    <li key={m.id}>
                      <label>
                        <input
                          type="checkbox"
                          checked={t.materialIds.includes(m.id)}
                          onChange={() => set({ materialIds: t.materialIds.includes(m.id) ? t.materialIds.filter((x) => x !== m.id) : [...t.materialIds, m.id] })}
                        />
                        <span>{m.title}</span>
                        {!checkBib(m).complete && <span className="warn-tag" title="참고문헌 목록에서 빠짐">서지 확인</span>}
                      </label>
                    </li>
                  ))}
                </ul>
              )}
              <label className="field" style={{ marginTop: 'var(--space-10)' }}>
                <span className="field-label">AI 전체 분석 결과 참고 (선택)</span>
                <select value={insightId} onChange={(e) => setInsightId(e.target.value)}>
                  <option value="">사용 안 함</option>
                  {insights.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
                </select>
              </label>
            </Card>
          </SidePanel>
          <SidePanel title="종합 분석 연계">
            <SynthesisLinkCard link={link} set={set} basis={basis} chapter={chapter} />
          </SidePanel>
          {chapter && (
            <SidePanel title="장별 참고자료 추천">
              <ChapterRecsCard chapter={chapter} materials={materials} basisIds={new Set(t.materialIds)} info={link.info} onAdd={(ids) => { set({ materialIds: [...new Set([...t.materialIds, ...ids])] }); toast(`근거 자료에 ${ids.length}건 추가했습니다.`); }} />
            </SidePanel>
          )}
          <SidePanel title="표 · 그림" count={(t.figures ?? []).length}>
            <FiguresCard
              thesis={t}
              set={set}
              chapters={t.chapters}
              activeId={chapter?.id ?? null}
              docType={t.docType ?? '학위논문'}
              title={title}
              onInsert={(token) => chapter && editor.insert(token, chapter.text, (next) => setChapter(chapter.id, { text: next }))}
            />
          </SidePanel>
          <SidePanel title="집필 기록 (AI 결과물)">
            <OutputList kinds={['목차 제안', '집필 초안']} title="집필 기록 (AI 결과물)" />
          </SidePanel>
        </aside>
      </div>
    </>
  );
}

/** 접이식 보조 패널 — 닫아도 안의 내용은 그대로 남는다 (입력·선택 보존) */
function SidePanel({ title, count, defaultOpen = false, children }: { title: string; count?: number; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details className="side-panel" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <span>{title}</span>
        {count !== undefined && <span className="side-count">{count}</span>}
      </summary>
      <div className="side-body">{children}</div>
    </details>
  );
}

/** 통합 집필 참고문헌 미리보기 — HWPX에 들어가는 목록 그대로 (같은 plan) */
function ReferencePlanCard({ plan, onFix }: { plan: ReferencePlan; onFix: () => void }) {
  const text = () => plan.groups.map((g) => [g.label, ...g.items.map(refLine)].filter(Boolean).join('\n')).join('\n\n');
  return (
    <Card
      title={`참고문헌 (HWPX 출력 목록 · ${plan.included.length}건)`}
      extra={<button className="btn btn-sm" disabled={!plan.included.length} onClick={() => downloadFile(`references-${new Date().toISOString().slice(0, 10)}.txt`, text(), 'text/plain')}>TXT 내보내기</button>}
    >
      <p className="muted small">
        기준: 본문에서 확인된 인용 + 서지정보 탭에서 ‘참고문헌 포함’으로 표시한 자료 중 서지가 완성된 자료 · APA 7
        {plan.grouped ? ' · 학위논문 → 학술지논문 → 단행본 → 웹자료 (그 밖의 유형은 뒤에 따로), 유형 안 저자명·연도순' : ' · 저자명·연도순 (학술지 투고 원고 형식)'}
      </p>
      {plan.included.length === 0 ? (
        <Empty>출력할 참고문헌이 없습니다. 본문에 인용하거나 서지정보 탭에서 ‘참고문헌 포함’을 표시하세요.</Empty>
      ) : (
        plan.groups.map((g) => (
          <div key={g.label || 'all'}>
            {g.label && <b className="small">{g.label} ({g.items.length})</b>}
            <ol className="ref-list">{g.items.map((m) => <li key={m.id}>{refLine(m)}</li>)}</ol>
          </div>
        ))
      )}
      {plan.pending.length > 0 && (
        <div className="ref-pending">
          <span className="field-label">서지 미완성 — 목록·HWPX에서 제외됨 ({plan.pending.length}건)</span>
          <ul>
            {plan.pending.map(({ material: m, issue, missing }) => (
              <li key={m.id}><span className="warn-tag">{issue}</span> {m.title}<span className="muted small"> — {missing.join(', ')}</span></li>
            ))}
          </ul>
          <button className="link small" onClick={onFix}>서지정보 탭에서 보완</button>
        </div>
      )}
      {plan.citedNotMarked.length > 0 && <p className="notice small">본문에 인용되어 목록에 넣은 자료 {plan.citedNotMarked.length}건은 ‘참고문헌 포함’ 표시가 없습니다 (표시는 자동으로 바꾸지 않음): {plan.citedNotMarked.map((m) => m.title).join(' · ')}</p>}
      {plan.basisOnly.length > 0 && <p className="muted small">집필 근거 자료 중 본문 인용·포함 표시가 모두 없는 {plan.basisOnly.length}건은 목록에서 뺐습니다. 넣으려면 서지정보 탭에서 ‘참고문헌 포함’을 표시하세요.</p>}
    </Card>
  );
}

/** 각주 입력 예시와 점검 (경고만, 출력은 막지 않음). 각주는 HWPX에서 한글 각주로 바뀐다. */
function FootnoteCard({ chapters }: { chapters: ThesisChapter[] }) {
  const { count, issues } = useMemo(() => checkFootnotes(chapters), [chapters]);
  return (
    <Card title="각주" extra={<span className="muted small">HWPX에서 한글 각주로 출력</span>}>
      <p className="small">
        본문에 <code>[^1]</code>을 넣고, 같은 장 아무 줄에 <code>[^1]: 각주 내용</code>을 쓰세요. 번호는 문서 전체에서 1부터 자동으로 매겨집니다.
      </p>
      <pre className="footnote-example">{'이 점은 선행연구에서도 지적되었다.[^1]\n\n[^1]: 홍길동(2020), 45쪽 참고.'}</pre>
      <p className="small">
        각주 {count}개
        {issues.length ? <span className="warn-tag">확인할 항목 {issues.length}건</span> : count ? <span className="ok-tag">문제 없음</span> : null}
      </p>
      {issues.length > 0 && (
        <ul className="cite-check">
          {issues.map((x, i) => (
            <li key={i}>
              <code>[^{x.label}]</code> {x.kind} <span className="muted small">— {x.chapter}{x.kind === '정의 없음' || x.kind === '내용 없음' ? ' · 각주로 바꾸지 않고 글자로 남음' : x.kind === '중복 정의' ? ' · 처음 정의를 사용' : x.kind === '여러 번 참조' ? ' · 참조마다 같은 내용의 각주가 생김' : ''}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** 본문 인용 ↔ 참고문헌 점검 결과. 확인용 경고만 보여 주고 출력은 막지 않는다. */
function CiteCheckCard({ report: r, chapters, onFix }: { report: CiteReport; chapters: ThesisChapter[]; onFix: () => void }) {
  const chapterTitle = (id: string) => chapters.find((c) => c.id === id)?.title ?? '';
  const issues = r.citedNotInRefs.length + r.refsNotCited.length + r.unmatched.length + r.needsCheck.length + r.aiMismatch.length;
  if (!chapters.some((c) => c.text.trim()))
    return (
      <Card title="인용 점검">
        <p className="muted small">본문을 작성하면 인용과 참고문헌의 일치 여부를 점검합니다.</p>
      </Card>
    );
  return (
    <Card title="인용 점검" extra={<span className="muted small">확인용 — 출력은 막지 않습니다</span>}>
      <p className="small">
        본문 인용 {r.citations.length}건 · 자료와 연결 {r.citations.filter((c) => c.status === 'matched').length}건
        {issues ? <span className="warn-tag">확인할 항목 {issues}건</span> : <span className="ok-tag">발견된 문제 없음</span>}
      </p>
      {r.citedNotInRefs.length > 0 && (
        <details className="cite-check" open>
          <summary>본문에 인용됐지만 참고문헌에 없는 자료 {r.citedNotInRefs.length}건</summary>
          <ul>{r.citedNotInRefs.map(({ material, reason }) => <li key={material.id}>{material.title} <span className="muted small">— {reason}</span></li>)}</ul>
          <button className="link small" onClick={onFix}>참고문헌에서 보완</button>
        </details>
      )}
      {r.refsNotCited.length > 0 && (
        <details className="cite-check">
          <summary>참고문헌에만 있는 자료 {r.refsNotCited.length}건 (본문 인용을 찾지 못함)</summary>
          <ul>{r.refsNotCited.map((m) => <li key={m.id}>{m.title}</li>)}</ul>
        </details>
      )}
      {r.unmatched.length > 0 && (
        <details className="cite-check">
          <summary>자료와 연결되지 않는 인용 {r.unmatched.length}건</summary>
          <ul>{r.unmatched.map((c, i) => <li key={i}>{c.raw} <span className="muted small">— {chapterTitle(c.chapterId)}{c.note ? ` · ${c.note}` : ''}</span></li>)}</ul>
        </details>
      )}
      {r.needsCheck.length > 0 && (
        <details className="cite-check">
          <summary>확인 필요 {r.needsCheck.length}건 (후보가 여럿이거나 인용인지 불확실)</summary>
          <ul>{r.needsCheck.map((c, i) => <li key={i}>{c.raw} <span className="muted small">— {chapterTitle(c.chapterId)} · {c.note ?? (c.status === 'unmatched' ? '해당 자료를 찾지 못함 (인용이 아닐 수 있음)' : '확인 필요')}</span></li>)}</ul>
        </details>
      )}
      {r.aiMismatch.length > 0 && (
        <details className="cite-check">
          <summary>AI 인용 기록과 본문이 다른 장 {r.aiMismatch.length}개</summary>
          <ul>
            {r.aiMismatch.map((x) => (
              <li key={x.chapterId}>
                <b>{x.chapterTitle}</b>
                {x.missingInText.length > 0 && <div className="small">AI가 인용했다고 했지만 본문에서 찾지 못함: {x.missingInText.map((m) => m.title).join(', ')}</div>}
                {x.notInAi.length > 0 && <div className="small">본문에 있지만 AI 기록에 없음: {x.notInAi.map((m) => m.title).join(', ')}</div>}
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="muted small">인용은 첫 저자와 연도로 찾습니다. 저자 표기가 다르거나 확실하지 않은 경우는 추측하지 않고 '확인 필요'로 둡니다.</p>
    </Card>
  );
}
