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
import { matchCandidates, searchQuery, type SearchResponse } from './oa-search';

export interface AcquirePlan extends PdfPlan {
  /** 원문은 등록됐지만 Drive 업로드가 안 된 자료 (Drive 연결 시 업로드만 다시) */
  driveRetry: string[];
  /** DOI 없는 자료의 제목 검색 (이전 검색에서 명확히 1건이 나왔으면 다시 검색하지 않고 그 결과를 씀) */
  titleTodo: { id: string; reuse?: { doi?: string; openalexId: string } }[];
}

/** 제목 검색으로 확인을 마친 상태 (연구자가 '다시 확인'을 고를 때만 다시) */
const titleSettled = (s?: PdfSource) =>
  !!s && s.lookup === 'title' && (['not_found', 'restricted', 'mismatch'].includes(s.status) || (!!s.searchResult && s.searchResult !== 'clear'));

/**
 * 지금 원문이 연구자가 직접 등록한 PDF인지.
 * 새 기록은 fulltext.origin으로, 이전 기록(origin 없음)은 공개 원문 확보 기록(pdfSource 'saved')이 없으면 직접 등록으로 본다.
 */
export const isManualFulltext = (m: Material): boolean => !!m.fulltext && (m.fulltext.origin === 'manual' || (m.fulltext.origin !== 'oa' && m.pdfSource?.status !== 'saved'));

/** 지금 원문 PDF의 Drive 상태 — 직접 등록은 fulltext.drive, 공개 원문은 pdfSource (서로 섞지 않음) */
export function pdfDriveState(m: Material): { manual: boolean; fileId?: string; message?: string } | null {
  if (isManualFulltext(m)) return { manual: true, fileId: m.fulltext!.drive?.fileId, message: m.fulltext!.drive?.message };
  if (m.pdfSource?.status === 'saved') return { manual: false, fileId: m.pdfSource.driveFileId, message: m.pdfSource.driveMessage };
  return null;
}
/** 원문은 있는데 Drive에 아직 없는 자료 */
export const needsDrive = (m: Material): boolean => {
  const s = pdfDriveState(m);
  return !!s && !s.fileId;
};

export const MANUAL_NO_LOCAL = '이 기기에 원본 PDF가 없습니다 — PDF를 등록한 기기·브라우저에서 업로드하거나, \'원본 PDF 다시 연결\'로 같은 PDF를 골라 연결하세요 (다시 등록·추출 없음).';
export const MANUAL_LOOKUP_ERROR = '이 기기의 원본 PDF를 읽지 못했습니다 — 다른 AI-WIKI 탭을 닫고 다시 시도하세요 (원본이 없는 것과 다름)';
/**
 * 직접 등록한 원문 PDF를 Drive에 올린다 (원문 등록·추출은 다시 하지 않음).
 * - 이 기기에 보관한 원본 PDF만 쓴다. 없으면 안내만 남기고 건너뜀
 * - 원본 해시가 기록과 다르면(다른 PDF로 바뀜) 올리지 않음. 이전 기록(해시 없음)은 파일 이름이 같을 때만
 * - 같은 자료 ID·같은 해시 파일이 Drive에 있으면 그 파일을 쓰고, 없으면 새 파일로만 올린다 (덮어쓰기 없음)
 * 돌려주는 값: fulltext에 덧붙일 기록 (출처·해시·Drive). 업로드 여부는 uploaded
 */
export const DRIVE_LINKED_SKIP = 'Drive PDF 매칭으로 연결된 파일이 이미 있어 올리지 않았습니다 (같은 원본인지 확인 전이라 중복 업로드·완료 처리를 하지 않음). 필요하면 원문 패널에서 매칭 연결을 해제한 뒤 다시 시도하세요.';
export async function manualDriveUpload(
  m: Material,
  pdf: Blob | undefined,
  o: { sha256: (b: Blob) => Promise<string>; drive?: (m: Material, pdf: Blob, sha256: string) => Promise<string>; now?: () => Date; confirmed?: boolean },
): Promise<{ fulltext: FullTextInfo; uploaded: boolean; skipped?: string }> {
  const ft = m.fulltext!;
  const now = (o.now ?? (() => new Date()))().toISOString();
  const keep = (message: string) => ({ fulltext: { ...ft, origin: 'manual' as const, drive: { ...ft.drive, message } }, uploaded: false, skipped: message });
  if (!pdf) return keep(MANUAL_NO_LOCAL);
  const sha = await o.sha256(pdf);
  if (ft.pdfSha256 && ft.pdfSha256 !== sha) return keep('이 기기에 보관한 PDF가 등록된 원문과 다른 파일입니다 — 올리지 않았습니다. 원문을 다시 등록하세요.');
  const name = (pdf as Blob & { name?: string }).name;
  // 연구자가 쪽수 등을 확인하고 직접 연결한 파일(confirmed)은 이름이 달라도 됨 — 해시 기록이 있으면 위에서 이미 확인
  if (!o.confirmed && !ft.pdfSha256 && name && ft.fileName && name !== ft.fileName) return keep('이 기기에 보관한 PDF의 파일 이름이 등록된 원문과 달라 올리지 않았습니다. 원문을 다시 등록하세요.');
  const base = { ...ft, origin: 'manual' as const, pdfSha256: sha };
  // Drive PDF 매칭으로 이미 연결된 파일이 있으면 같은 원본인지 확인되지 않았으므로 올리지도, 업로드 완료로 처리하지도 않는다 (중복 방지)
  if (m.drivePdf?.fileId) return { fulltext: { ...base, drive: { ...ft.drive, message: DRIVE_LINKED_SKIP } }, uploaded: false, skipped: DRIVE_LINKED_SKIP };
  if (!o.drive) return { fulltext: { ...base, drive: { ...ft.drive, message: 'Google Drive 미연결 — 연결 후 \'Drive 업로드만 다시\'로 올릴 수 있습니다.' } }, uploaded: false, skipped: 'Drive 미연결' };
  try {
    const fileId = await o.drive(m, pdf, sha);
    return { fulltext: { ...base, drive: { fileId, at: now } }, uploaded: true };
  } catch (e) {
    const message = `Drive 업로드 실패: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)} — 원문 등록은 그대로이며 나중에 다시 시도할 수 있습니다.`;
    return { fulltext: { ...base, drive: { message } }, uploaded: false, skipped: message };
  }
}

export function planAcquire(ms: Material[], o: { driveOn: boolean; retryChecked?: boolean }): AcquirePlan {
  const base = planPdfFetch(ms, { retryChecked: o.retryChecked });
  // 공개 원문으로 확보한 자료 + 직접 등록한 원문 (원문이 있고 Drive 기록이 없는 것)
  const driveRetry = o.driveOn ? ms.filter((m) => m.fulltext && needsDrive(m) && !m.drivePdf?.fileId).map((m) => m.id) : [];
  const byId = new Map(ms.map((m) => [m.id, m]));
  const titleTodo = base.noDoi
    .map((id) => byId.get(id)!)
    .filter((m) => !m.fulltext && (o.retryChecked || !titleSettled(m.pdfSource)) && m.pdfSource?.status !== 'saved')
    .map((m) => {
      const s = m.pdfSource;
      const reuse = s?.lookup === 'title' && s.searchResult === 'clear' && s.openalexId && !o.retryChecked ? { openalexId: s.openalexId, ...(s.doi ? { doi: s.doi } : {}) } : undefined;
      return { id: m.id, ...(reuse ? { reuse } : {}) };
    });
  return { ...base, driveRetry, titleTodo };
}

export type AcquireFilter = '전체' | '확보 완료' | '자동 탐색 가능' | '직접 등록 필요' | '오류' | 'Drive 미업로드';
const MANUAL: PdfSource['status'][] = ['not_found', 'restricted', 'mismatch'];

/** 자료 한 건의 현황 분류 */
export function acquireState(m: Material, _plan?: Pick<PdfPlan, 'noDoi' | 'todo'>): Exclude<AcquireFilter, '전체' | 'Drive 미업로드'> {
  if (m.fulltext) return '확보 완료';
  if (m.pdfSource?.status === 'error') return '오류';
  if (m.pdfSource && (MANUAL.includes(m.pdfSource.status) || titleSettled(m.pdfSource))) return '직접 등록 필요';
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
    driveMissing: ms.filter(needsDrive).length,
    rate: ms.length ? secured / ms.length : 0,
  };
}

export function filterAcquire(ms: Material[], f: AcquireFilter): Material[] {
  if (f === '전체') return ms;
  if (f === 'Drive 미업로드') return ms.filter(needsDrive);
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
  /** 직접 등록 PDF용 Drive 업로드 (같은 자료 ID·같은 해시일 때만 기존 파일 재사용). 미연결이면 undefined */
  manualDrive?: (m: Material, pdf: Blob, sha256: string) => Promise<string>;
  /** 제목 검색 (/api/oa-search). 없으면 DOI 없는 자료는 건너뜀 */
  search?: (q: { title: string; year?: number }) => Promise<SearchResponse>;
  /** 제목 검색으로 고른 대상(DOI 또는 OpenAlex ID)을 받아 검증 (oa-pdf checkOaPdfs) */
  checkTarget?: (m: Material, target: { doi?: string; openalexId: string }) => Promise<OaCheckResult>;
  /** 다른 기기에서 Drive 업로드를 재개할 때 공개 원문을 다시 받기 (해시가 같을 때만 업로드) */
  refetch?: (m: Material) => Promise<Blob | undefined>;
  sha256?: (b: Blob) => Promise<string>;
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
  reason?: 'stopped' | 'save_failed' | 'budget';
  /** 무료 한도 초과 등 멈춘 이유 안내 */
  message?: string;
  searched: number;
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
      deps.update(id, { fulltext: { ...info, origin: 'oa' }, pdfSource: withPdfSource(m, { status: 'saved', extractOk: true, extractMessage: undefined, savedAt: now().toISOString() }, now()) });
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
  const run: AcquireRun = { completed: false, saved: 0, uploaded: 0, failed: 0, searched: 0 };
  const cur = new Map<string, Material>();
  const get = (id: string): Material | undefined => cur.get(id) ?? deps.get(id);
  const update = (id: string, patch: Partial<Pick<Material, 'pdfSource' | 'fulltext'>>) => {
    const m = get(id);
    if (m) cur.set(id, { ...m, ...patch });
    deps.update(id, patch);
  };
  const ctx = { ...deps, get, update };
  const total = plan.driveRetry.length + plan.todo.length + (deps.search ? plan.titleTodo.length : 0);
  const now = deps.now ?? (() => new Date());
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
    // 직접 등록한 원문: 이 기기의 원본 PDF로만 올리고, 기록은 fulltext에 (공개 원문 기록 pdfSource는 건드리지 않음)
    if (m && isManualFulltext(m)) {
      if (!m.fulltext!.drive?.fileId && deps.sha256) {
        // 원본 없음과 읽기 오류를 구분 (오류면 다시 시도로 해결될 수 있음)
        let pdf: Blob | undefined;
        let lookupError: string | undefined;
        try {
          pdf = await deps.loadLocal(id);
        } catch (e) {
          lookupError = msg(e);
        }
        const r = lookupError
          ? { fulltext: { ...m.fulltext!, origin: 'manual' as const, drive: { ...m.fulltext!.drive, message: `${MANUAL_LOOKUP_ERROR} (${lookupError.slice(0, 120)})` } }, uploaded: false, skipped: MANUAL_LOOKUP_ERROR }
          : await manualDriveUpload(m, pdf, { sha256: deps.sha256, drive: deps.manualDrive, now });
        update(id, { fulltext: r.fulltext });
        if (r.uploaded) run.uploaded++;
        else if (r.skipped && deps.manualDrive) run.failed++;
      }
      deps.onProgress?.(++done, total);
      continue;
    }
    let pdf = m ? await deps.loadLocal(id).catch(() => undefined) : undefined; // 공개 원문: 읽기 오류는 기존처럼 '없음'으로 (다시 받기로 복구)
    // 이 기기에 PDF가 없으면(다른 기기에서 확보한 경우) 같은 공개 원문을 다시 받아, 기록된 해시와 같을 때만 올린다
    if (m && !pdf && deps.refetch && deps.sha256 && m.pdfSource?.sha256 && (m.pdfSource.doi || m.pdfSource.openalexId)) {
      const again = await deps.refetch(m).catch(() => undefined);
      if (again && (await deps.sha256(again)) === m.pdfSource.sha256) {
        pdf = again;
        await deps.saveLocal(id, again).catch(() => undefined);
      } else if (again) {
        update(id, { pdfSource: withPdfSource(m, { status: 'saved', driveOk: false, driveMessage: '다시 받은 PDF가 처음 등록한 파일과 달라 올리지 않았습니다. 원문을 확인한 뒤 Drive에 직접 올려 주세요.' }, now()) });
        deps.onProgress?.(++done, total);
        continue;
      }
    }
    if (m && !pdf) update(id, { pdfSource: withPdfSource(m, { status: 'saved', driveOk: false, driveMessage: '이 기기에 PDF가 없고 공개 원문을 다시 받지 못했습니다. 처음 확보한 기기에서 업로드하거나 PDF를 Drive에 직접 올려 주세요.' }, now()) });
    else if (m && pdf) await settle(id, pdf, ctx, run);
    deps.onProgress?.(++done, total);
  }
  // 2) 탐색·검증 → 등록 (같은 DOI는 한 번)
  for (const t of plan.todo) {
    if (stop()) return run;
    const group = [t.id, ...(followers.get(t.id) ?? [])];
    const res = await deps.check({ todo: [t], duplicate: (followers.get(t.id) ?? []).map((id) => ({ id, of: t.id })) });
    if (res.budget) return Object.assign(run, { reason: 'budget' as const, message: res.budget });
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
  // 3) DOI 없는 자료: 제목·저자·발행연도로 찾아 명확히 1건일 때만 받기 (같은 제목·연도는 한 번만 검색)
  if (deps.search && deps.checkTarget) {
    const cache = new Map<string, SearchResponse>();
    for (const t of plan.titleTodo) {
      if (stop()) return run;
      const m = get(t.id);
      if (!m || m.fulltext) continue;
      let target = t.reuse;
      if (!target) {
        const q = searchQuery(m);
        const key = `${q.title.toLowerCase()}|${q.year ?? ''}`;
        let res = cache.get(key);
        if (!res) {
          res = await deps.search(q);
          run.searched++;
          if (res.kind !== 'budget') cache.set(key, res);
        }
        if (res.kind === 'budget') return Object.assign(run, { reason: 'budget' as const, message: res.message });
        if (deps.signal?.aborted) return (run.reason = 'stopped'), run;
        if (res.kind === 'error') {
          update(t.id, { pdfSource: withPdfSource(m, { status: 'error', lookup: 'title', provider: 'openalex', message: `제목 검색 실패: ${res.message}` }, now()) });
          run.failed++;
          deps.onProgress?.(++done, total);
          continue;
        }
        const mt = matchCandidates(m, (res as Extract<SearchResponse, { kind: 'ok' }>).candidates);
        const candidates = mt.shown.map((c) => ({ openalexId: c.openalexId, ...(c.doi ? { doi: c.doi } : {}), title: c.title, ...(c.year ? { year: c.year } : {}) }));
        if (mt.result !== 'clear' || !mt.pick) {
          // 후보 없음은 '원문 미확인', 그 밖(여러 건·정보 부족·불일치)은 연구자 확인
          update(t.id, { pdfSource: withPdfSource(m, { status: mt.result === 'none' ? 'not_found' : 'mismatch', match: mt.result === 'none' ? undefined : 'review', lookup: 'title', provider: 'openalex', searchResult: mt.result, candidates, message: mt.result === 'none' ? `OpenAlex에서 원문 미확인 — ${mt.reason}` : `연구자 확인 필요 — ${mt.reason}` }, now()) });
          deps.onProgress?.(++done, total);
          continue;
        }
        const p = mt.pick;
        update(t.id, { pdfSource: withPdfSource(m, { status: 'pending', lookup: 'title', provider: 'openalex', searchResult: 'clear', openalexId: p.openalexId, ...(p.doi ? { doi: p.doi } : {}), foundTitle: p.title, ...(p.year ? { foundYear: p.year } : {}), candidates, message: `제목 검색: ${mt.reason}` }, now()) });
        if (!p.isOa || !p.hasPdf) {
          update(t.id, { pdfSource: withPdfSource(get(t.id)!, { status: 'not_found', message: 'OpenAlex에서 원문 미확인 — 같은 논문은 찾았지만 공개 PDF가 없습니다.' }, now()) });
          deps.onProgress?.(++done, total);
          continue;
        }
        target = { openalexId: p.openalexId, ...(p.doi ? { doi: p.doi } : {}) };
      }
      const res2 = await deps.checkTarget(get(t.id)!, target);
      if (res2.budget) return Object.assign(run, { reason: 'budget' as const, message: res2.budget });
      if (res2.stopped) return (run.reason = 'stopped'), run;
      const src = res2.sources.get(t.id);
      if (src) {
        const keep = get(t.id)!.pdfSource;
        update(t.id, { pdfSource: { ...src, lookup: 'title', ...(keep?.openalexId ? { openalexId: keep.openalexId } : {}), ...(keep?.foundTitle ? { foundTitle: keep.foundTitle } : {}), ...(keep?.foundYear ? { foundYear: keep.foundYear } : {}), searchResult: 'clear', ...(keep?.candidates ? { candidates: keep.candidates } : {}) } });
      }
      const pdf = res2.pdfs.get(t.id);
      if (pdf) await settle(t.id, pdf, ctx, run);
      deps.onProgress?.(++done, total);
    }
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
  name: (m: Material, sha256: string) => string;
}): (m: Material, pdf: Blob, sha256: string) => Promise<string> {
  let folder: Promise<string> | null = null;
  return async (m, pdf, sha) => {
    folder ??= o.folder();
    const parent = await folder;
    // 해시가 올바를 때만 해시로도 찾는다 (빈 해시로 다른 자료의 파일을 잘못 재사용하지 않게)
    const validSha = /^[0-9a-f]{64}$/.test(sha) ? sha : '';
    const existing = await o.find(parent, m.id, validSha);
    if (existing) return existing;
    return (await o.create(o.name(m, validSha), pdf, parent, { aiwikiMaterialId: m.id, aiwikiSha256: validSha })).id;
  };
}
