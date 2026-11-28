/**
 * PDF 원문 확보 실행 엔진: 탐색·검증(oa-pdf) → 본문 추출·원문 저장 → Drive 업로드.
 * - 단계별 결과를 따로 기록 (extractOk · driveOk). 성공한 단계는 다시 하지 않고 실패한 단계만 재시도
 * - 이미 원문이 있는 자료는 덮어쓰지 않는다 (이 기능으로 등록한 자료의 Drive 업로드 재시도만 허용)
 * - 같은 DOI 자료는 한 번만 받고, 자료마다 따로 원문을 등록·기록한다
 * - 저장·다운로드·추출·Drive는 주입받는다 (화면은 실제 함수, 테스트는 가짜)
 */
import type { FullTextInfo, Material, PdfSource } from '../types';
import { planPdfFetch, withPdfSource, type PdfPlan } from './pdf-source';
import type { OaCheckResult } from './oa-pdf';

export interface AcquirePlan extends PdfPlan {
  /** 원문은 등록됐지만 Drive 업로드가 안 된 자료 (Drive 연결 시 업로드만 다시) */
  driveRetry: string[];
}

export function planAcquire(ms: Material[], o: { driveOn: boolean; retryChecked?: boolean }): AcquirePlan {
  const base = planPdfFetch(ms, { retryChecked: o.retryChecked });
  const driveRetry = o.driveOn ? ms.filter((m) => m.fulltext && m.pdfSource?.status === 'saved' && !m.pdfSource.driveFileId).map((m) => m.id) : [];
  return { ...base, driveRetry };
}

export type AcquireFilter = '전체' | '확보 완료' | '자동 탐색 가능' | '직접 등록 필요' | '오류' | 'Drive 미업로드';
const MANUAL: PdfSource['status'][] = ['not_found', 'restricted', 'mismatch'];

/** 자료 한 건의 현황 분류 */
export function acquireState(m: Material, plan: Pick<PdfPlan, 'noDoi' | 'todo'>): Exclude<AcquireFilter, '전체' | 'Drive 미업로드'> {
  if (m.fulltext) return '확보 완료';
  if (m.pdfSource?.status === 'error') return '오류';
  if (plan.noDoi.includes(m.id) || (m.pdfSource && MANUAL.includes(m.pdfSource.status))) return '직접 등록 필요';
  return '자동 탐색 가능';
}

export interface AcquireSummary {
  total: number;
  secured: number;
  auto: number;
  manual: number;
  errors: number;
  driveMissing: number;
  /** 원문 확보율 (0~1) */
  rate: number;
}

export function acquireSummary(ms: Material[]): AcquireSummary {
  const plan = planPdfFetch(ms);
  const count = (s: ReturnType<typeof acquireState>) => ms.filter((m) => acquireState(m, plan) === s).length;
  const secured = count('확보 완료');
  return {
    total: ms.length,
    secured,
    auto: count('자동 탐색 가능'),
    manual: count('직접 등록 필요'),
    errors: count('오류'),
    driveMissing: ms.filter((m) => m.pdfSource?.status === 'saved' && !m.pdfSource.driveFileId).length,
    rate: ms.length ? secured / ms.length : 0,
  };
}

export function filterAcquire(ms: Material[], f: AcquireFilter): Material[] {
  if (f === '전체') return ms;
  if (f === 'Drive 미업로드') return ms.filter((m) => m.pdfSource?.status === 'saved' && !m.pdfSource.driveFileId);
  const plan = planPdfFetch(ms);
  return ms.filter((m) => acquireState(m, plan) === f);
}

export interface AcquireDeps {
  /** 같은 DOI 묶음 하나를 탐색·검증 (oa-pdf checkOaPdfs) */
  check: (plan: Pick<PdfPlan, 'todo' | 'duplicate'>) => Promise<OaCheckResult>;
  /** 최신 자료 (실행 중 연구자가 직접 등록했을 수도 있음) */
  get: (id: string) => Material | undefined;
  /** 본문 추출·원문 저장 (readPdf → buildFullText → saveFullText). 실패하면 throw */
  extract: (m: Material, pdf: Blob) => Promise<FullTextInfo>;
  /** 이 기기에 PDF 보관 (savePdf) / 꺼내기 (loadPdf) */
  saveLocal: (id: string, pdf: Blob) => Promise<void>;
  loadLocal: (id: string) => Promise<Blob | undefined>;
  /** Drive 업로드 (중복이면 기존 파일 id). 미연결이면 undefined */
  drive?: (m: Material, pdf: Blob, sha256: string) => Promise<string>;
  /** 자료별 저장 (호출 측이 바로 dispatch) */
  update: (id: string, patch: Partial<Pick<Material, 'pdfSource' | 'fulltext'>>) => void;
  /** 저장이 막혔는지 (서버 저장 실패) — true면 다음 항목으로 넘어가지 않음 */
  blocked?: () => boolean;
  signal?: AbortSignal;
  now?: () => Date;
  onProgress?: (done: number, total: number) => void;
}

export interface AcquireRun {
  completed: boolean;
  reason?: 'stopped' | 'save_failed';
  saved: number;
  uploaded: number;
  failed: number;
}

/** 실행 중 최신 상태: 화면 상태가 다시 그려지기 전에도 방금 기록한 내용을 이어서 쓴다 */
interface Ctx {
  get: (id: string) => Material | undefined;
  update: (id: string, patch: Partial<Pick<Material, 'pdfSource' | 'fulltext'>>) => void;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

/** 검증된 PDF 하나를 자료에 반영: 추출 → (성공 여부와 별개로) Drive */
async function settle(id: string, pdf: Blob, deps: AcquireDeps & Ctx, run: AcquireRun) {
  const now = deps.now ?? (() => new Date());
  let m = deps.get(id);
  if (!m) return;
  if (m.fulltext && !(m.pdfSource?.status === 'saved')) {
    // 그사이 연구자가 직접 원문을 등록함 → 덮어쓰지 않음
    deps.update(id, { pdfSource: withPdfSource(m, { status: m.pdfSource?.status ?? 'found', extractOk: false, extractMessage: '이미 등록된 원문이 있어 새 PDF로 바꾸지 않았습니다.' }, now()) });
    return;
  }
  if (!m.fulltext) {
    try {
      const info = await deps.extract(m, pdf);
      await deps.saveLocal(id, pdf).catch(() => undefined);
      deps.update(id, { fulltext: info, pdfSource: withPdfSource(m, { status: 'saved', extractOk: true, extractMessage: undefined, savedAt: now().toISOString() }, now()) });
      run.saved++;
    } catch (e) {
      deps.update(id, { pdfSource: withPdfSource(m, { status: 'found', extractOk: false, extractMessage: `본문 추출 실패: ${msg(e)}` }, now()) });
      run.failed++;
    }
  }
  m = deps.get(id);
  if (!m || m.pdfSource?.driveFileId) return;
  if (!deps.drive) {
    deps.update(id, { pdfSource: withPdfSource(m, { status: m.pdfSource?.status ?? 'found', driveMessage: 'Google Drive 미연결 — 연결 후 업로드만 다시 시도할 수 있습니다.' }, now()) });
    return;
  }
  try {
    const fileId = await deps.drive(m, pdf, m.pdfSource?.sha256 ?? '');
    deps.update(id, { pdfSource: withPdfSource(m, { status: m.pdfSource?.status ?? 'found', driveOk: true, driveFileId: fileId, driveMessage: undefined }, now()) });
    run.uploaded++;
  } catch (e) {
    deps.update(id, { pdfSource: withPdfSource(m, { status: m.pdfSource?.status ?? 'found', driveOk: false, driveMessage: `Drive 업로드 실패: ${msg(e)}` }, now()) });
    run.failed++;
  }
}

export async function runAcquire(plan: AcquirePlan, deps: AcquireDeps): Promise<AcquireRun> {
  const run: AcquireRun = { completed: false, saved: 0, uploaded: 0, failed: 0 };
  const cur = new Map<string, Material>();
  const get = (id: string): Material | undefined => cur.get(id) ?? deps.get(id);
  const update = (id: string, patch: Partial<Pick<Material, 'pdfSource' | 'fulltext'>>) => {
    const m = get(id);
    if (m) cur.set(id, { ...m, ...patch });
    deps.update(id, patch);
  };
  const ctx = { ...deps, get, update };
  const total = plan.driveRetry.length + plan.todo.length;
  let done = 0;
  const stop = (): boolean => {
    if (deps.signal?.aborted) return (run.reason = 'stopped'), true;
    if (deps.blocked?.()) return (run.reason = 'save_failed'), true;
    return false;
  };
  const followers = new Map<string, string[]>();
  plan.duplicate.forEach((d) => followers.set(d.of, [...(followers.get(d.of) ?? []), d.id]));

  // 1) Drive 업로드만 다시 (원문 등록은 이미 성공)
  for (const id of plan.driveRetry) {
    if (stop()) return run;
    const m = get(id);
    const pdf = m ? await deps.loadLocal(id) : undefined;
    if (m && !pdf) update(id, { pdfSource: withPdfSource(m, { status: 'saved', driveOk: false, driveMessage: '이 기기에 보관한 PDF가 없어 업로드할 수 없습니다. PDF를 다시 등록하세요.' }, (deps.now ?? (() => new Date()))()) });
    else if (m && pdf) await settle(id, pdf, ctx, run);
    deps.onProgress?.(++done, total);
  }
  // 2) 탐색·검증 → 등록 (같은 DOI는 한 번)
  for (const t of plan.todo) {
    if (stop()) return run;
    const group = [t.id, ...(followers.get(t.id) ?? [])];
    const res = await deps.check({ todo: [t], duplicate: (followers.get(t.id) ?? []).map((id) => ({ id, of: t.id })) });
    if (res.stopped) return (run.reason = 'stopped'), run;
    for (const id of group) {
      const src = res.sources.get(id);
      if (src) update(id, { pdfSource: src });
    }
    for (const id of group) {
      const pdf = res.pdfs.get(id);
      if (pdf) await settle(id, pdf, ctx, run);
    }
    deps.onProgress?.(++done, total);
  }
  run.completed = true;
  return run;
}

/**
 * Drive 업로드 함수 만들기: 같은 폴더에서 자료 ID·파일 해시로 이미 올린 파일을 찾으면 그 파일을 쓰고,
 * 없을 때만 새 파일을 만든다 (기존 파일을 덮어쓰는 갱신 호출은 하지 않음). 폴더는 한 번만 준비.
 */
export function driveUploader(o: {
  folder: () => Promise<string>;
  find: (parent: string, materialId: string, sha256: string) => Promise<string | null>;
  create: (name: string, pdf: Blob, parent: string, props: { aiwikiMaterialId: string; aiwikiSha256: string }) => Promise<{ id: string }>;
  name: (m: Material) => string;
}): (m: Material, pdf: Blob, sha256: string) => Promise<string> {
  let folder: Promise<string> | null = null;
  return async (m, pdf, sha) => {
    folder ??= o.folder();
    const parent = await folder;
    // 해시가 올바를 때만 해시로도 찾는다 (빈 해시로 다른 자료의 파일을 잘못 재사용하지 않게)
    const validSha = /^[0-9a-f]{64}$/.test(sha) ? sha : '';
    const existing = await o.find(parent, m.id, validSha);
    if (existing) return existing;
    return (await o.create(o.name(m), pdf, parent, { aiwikiMaterialId: m.id, aiwikiSha256: validSha })).id;
  };
}
