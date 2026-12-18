import { useCallback, useRef, useState } from 'react';
import type { FullTextInfo, Material } from '../types';
import { useStore } from '../store';
import { manualDriveUpload, pdfDriveState } from '../lib/pdf-acquire';
import { manualDriveUploader, sha256 } from '../lib/pdf-drive';
import { useConnections } from './Sidebar';
import { authUser } from '../lib/auth';
import { readPdf } from '../lib/pdf';
import { EXTRACTOR_VERSION, buildFullText, fullTextMeta } from '../lib/fulltext';
import { deleteFullText, loadPdf, loadPdfChecked, saveFullText, savePdfChecked } from '../lib/fulltext-store';
import { downloadBlob, driveState, DriveError } from '../lib/drive';
import { DRIVE_BLOCKED_TEXT, driveViewUrl, pdfViewPlan } from '../lib/pdf-view';
import { PdfViewer, type PdfLoader } from './PdfViewer';
import { OcrPanel } from './OcrPanel';
import { ocrNotice, ocrSuggested } from '../lib/ocr';
import { PERSIST_DENIED, ensurePersistentStorage } from '../lib/storage-persist';
import { formatDate } from '../lib/utils';
import { Card } from './ui';

const MAX_PDF_BYTES = 60 * 1024 * 1024;
// 학위논문은 결론·한계가 뒤쪽(400쪽 이후)에 있을 수 있으므로 넉넉히 (파일 크기 상한 60MB가 함께 제한)
const MAX_PAGES = 1000;

/** 원문이 오래된 추출 방식이거나 품질 점검에서 문제가 있으면 그 이유 */
export function fullTextWarnings(m: Material): string[] {
  const ft = m.fulltext;
  if (!ft) return [];
  const w: string[] = [];
  if ((ft.extractorVersion ?? 1) < EXTRACTOR_VERSION) w.push('이전 추출 방식으로 등록된 원문입니다 (한글 누락·장·절과 쪽 범위 인식 오류가 있을 수 있음). 다시 추출을 권합니다.');
  // OCR 원문: 출처 안내는 따로 보여 주므로 품질 이유에서 뺀다
  if (ft.quality?.level === 'low') w.push(...ft.quality.reasons.filter((r) => !r.startsWith('OCR 원문')).map((r) => `추출 품질 낮음: ${r}`));
  return w;
}

/**
 * 논문 PDF 원문 등록 — 텍스트 추출과 장·절 분할은 이 브라우저에서만 한다 (AI 호출 없음).
 * 원문은 자료 JSON이 아니라 원문 보관소(IndexedDB, 가능하면 Storage)에 저장하고, 다시 추출할 수 있도록 PDF도 이 기기에 보관한다.
 */
export function FullTextPanel({ m }: { m: Material }) {
  const { state, dispatch, toast } = useStore();
  const conn = useConnections();
  const [busy, setBusy] = useState<string | null>(null);
  // 방금 고른 스캔 PDF로 OCR (승인 시 이 파일을 원본으로 이 기기에 보관)
  const [ocrFile, setOcrFile] = useState<Blob | null>(null);
  const loadOcrFile = useCallback<PdfLoader>(async () => {
    if (!ocrFile) throw new Error('파일이 없습니다.');
    return { blob: ocrFile, source: '방금 고른 파일' };
  }, [ocrFile]);
  const input = useRef<HTMLInputElement>(null);
  const ft = m.fulltext;
  const warnings = fullTextWarnings(m);

  async function extract(file: Blob, fileName: string, keepPdf: boolean) {
    const userId = authUser()?.id;
    if (!userId) return toast('로그인한 뒤 원문을 등록할 수 있습니다.', 'error');
    setBusy('PDF에서 텍스트를 추출하는 중…');
    try {
      const pdf = await readPdf(file, MAX_PAGES);
      if (pdf.pages.join('').replace(/\s/g, '').length < 500) {
        // 스캔 이미지 PDF: 글자 추출 원문은 만들지 않고, 연구자가 원하면 같은 파일로 OCR 작업창을 연다 (기존 원문은 그대로)
        if (keepPdf && window.confirm('추출된 글자가 거의 없습니다 (스캔 이미지 PDF로 보임). 이 파일로 OCR 작업창을 열까요? 승인 전에는 원문을 바꾸지 않습니다.')) setOcrFile(file);
        else toast('추출된 글자가 거의 없습니다. 스캔 이미지 PDF는 OCR로 원문을 만들 수 있습니다.', 'error');
        return;
      }
      // 제목·초록이 한국어면 본문에도 한글이 있어야 한다 (한글 누락 점검)
      const expectHangul = /[가-힣]/.test(`${m.title} ${m.abstract ?? ''}`);
      const doc = buildFullText(m.id, fileName, pdf.pages, pdf.numPages, new Date(), { expectHangul });
      setBusy('원문을 저장하는 중…');
      const r = await saveFullText(userId, doc);
      // 원본 PDF 보관: 브라우저 영구 저장을 요청하고, 보관에 실패하면 알린다 (원문 등록은 그대로 완료)
      if (keepPdf) {
        const persist = await ensurePersistentStorage();
        const kept = await savePdfChecked(userId, m.id, file);
        if (!kept.ok) toast(`원본 PDF를 이 브라우저에 보관하지 못했습니다 (${kept.reason}). 원문 등록은 완료되며, Drive가 연결돼 있으면 지금 올리는 파일로 원본을 보관합니다.`, 'error');
        else if (persist === 'denied') toast(PERSIST_DENIED, 'info');
      }
      // 원본 PDF 출처·해시: 같은 PDF로 다시 추출하면 출처·Drive 기록을 그대로, 새 PDF를 등록하면 직접 등록 기록을 새로
      // (원본을 바꾸면 Drive 기록도 새로 시작 — 옛 Drive 파일을 새 원문의 것으로 잘못 가리키지 않게)
      const pdfSha = await sha256(file);
      const prev = m.fulltext;
      const samePdf = !keepPdf && !!prev && (!prev.pdfSha256 || prev.pdfSha256 === pdfSha);
      const meta: FullTextInfo = {
        ...fullTextMeta(doc, r.cloud),
        ...(samePdf ? { ...(prev!.origin ? { origin: prev!.origin } : {}), pdfSha256: pdfSha, ...(prev!.drive ? { drive: prev!.drive } : {}) } : { origin: 'manual' as const, pdfSha256: pdfSha }),
      };
      dispatch({ type: 'update', id: m.id, patch: { fulltext: meta } });
      const cut = pdf.numPages > MAX_PAGES ? ` (앞 ${MAX_PAGES}쪽만 추출)` : '';
      const low = doc.quality?.level === 'low' ? ` 추출 품질이 낮습니다: ${doc.quality.reasons.join(', ')}` : '';
      toast(`원문을 추출했습니다: ${doc.sections.length}개 절${cut}.${r.cloud ? '' : ` ${r.cloudError}`}${low}`, low ? 'error' : r.cloud ? 'success' : 'info');
      // 새로 직접 등록한 PDF: Drive가 연결돼 있으면 바로 올림 (실패·미연결이어도 원문 등록은 완료 — 나중에 'Drive 업로드만 다시')
      if (keepPdf) {
        const project = state.projects.find((p) => p.id === m.projectId) ?? state.projects.find((p) => p.id === state.currentProjectId);
        if (conn.drive && project) setBusy('Google Drive에 원본 PDF를 올리는 중…');
        const up = await manualDriveUpload({ ...m, fulltext: meta }, file, { sha256, drive: conn.drive && project ? manualDriveUploader(project) : undefined });
        dispatch({ type: 'update', id: m.id, patch: { fulltext: up.fulltext } });
        if (conn.drive) toast(up.uploaded ? 'Google Drive 프로젝트 자료 폴더에 원본 PDF를 올렸습니다.' : up.skipped ?? 'Drive에 올리지 못했습니다.', up.uploaded ? 'success' : 'error');
      }
    } catch (e) {
      toast(`원문을 추출하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      setBusy(null);
      if (input.current) input.current.value = '';
    }
  }

  function register(file: File | undefined) {
    if (!file) return;
    if (!(file.type === 'application/pdf' || /\.pdf$/i.test(file.name))) return toast('PDF 파일만 등록할 수 있습니다.', 'error');
    if (file.size > MAX_PDF_BYTES) return toast('PDF가 너무 큽니다 (60MB 이하).', 'error');
    void extract(file, file.name, true);
  }

  /** 이 기기에 보관한 PDF로 다시 추출. 없으면(이전 버전 등록) PDF를 다시 고르게 한다 */
  async function reextract() {
    const userId = authUser()?.id;
    if (!userId || !ft) return;
    if (ft.ocr && !window.confirm('지금 원문은 OCR로 만든 원문입니다. PDF 글자 추출로 다시 만들면 OCR 원문을 바꿉니다 (OCR 쪽 결과는 이 브라우저 캐시에 남음). 계속할까요?')) return;
    const pdf = await loadPdf(userId, m.id);
    if (!pdf) {
      toast('이 기기에 원본 PDF가 없습니다 (이전 버전에서 등록). 같은 PDF를 다시 선택하면 새 방식으로 추출합니다.', 'info');
      input.current?.click();
      return;
    }
    await extract(pdf, ft.fileName, false);
  }

  // 원문 PDF 열람 (앱 안에서만 보고, 다시 등록·추출·분석하지 않음)
  const [viewing, setViewing] = useState(false);
  const [ocring, setOcring] = useState(false);
  const plan = pdfViewPlan(m, driveState().status);
  const loadForView = useCallback<PdfLoader>(async (signal) => {
    const userId = authUser()?.id;
    const problems: string[] = [];
    if (plan.tryLocal && userId) {
      try {
        const local = await loadPdfChecked(userId, m.id);
        if (local) return { blob: local, source: '이 기기' };
        problems.push('이 기기에 원본 PDF가 없습니다.');
      } catch {
        problems.push('이 기기의 원본 PDF를 읽지 못했습니다 (다른 AI-WIKI 탭을 닫고 다시 시도).');
      }
    }
    if (signal.aborted) throw new Error('취소');
    if (plan.driveFileId && !plan.driveBlocked) {
      try {
        return { blob: await downloadBlob(plan.driveFileId), source: 'Google Drive' };
      } catch (e) {
        problems.push(e instanceof DriveError && e.kind === 'auth' ? DRIVE_BLOCKED_TEXT.expired : e instanceof Error ? e.message : String(e));
      }
    } else if (plan.driveBlocked) problems.push(DRIVE_BLOCKED_TEXT[plan.driveBlocked]);
    else if (plan.tryLocal) problems.push('Drive에 올린 원본도 없습니다. 원문 텍스트는 등록돼 있으므로 분석은 그대로 쓸 수 있습니다.');
    throw new Error(problems.join(' '));
  }, [m.id, plan.tryLocal, plan.driveFileId, plan.driveBlocked]);

  async function remove() {
    const userId = authUser()?.id;
    if (!userId || !ft) return;
    const onDrive = !!pdfDriveState(m)?.fileId;
    if (!window.confirm(`등록한 원문을 이 기기와 클라우드 원문 보관소에서 지웁니다. 자료와 분석 결과·연구 기록은 그대로 둡니다.${onDrive ? '\nGoogle Drive에 올린 PDF 파일은 지우지 않습니다 (Drive에서 직접 관리).' : ''} 계속할까요?`)) return;
    await deleteFullText(userId, m.id);
    // 원문 기록과 함께 그 원문의 Drive 기록도 사라짐 (직접 등록 PDF 기록은 원문 정보에 들어 있음)
    dispatch({ type: 'update', id: m.id, patch: { fulltext: undefined } });
    toast(onDrive ? '원문을 지웠습니다. Drive의 PDF 파일은 그대로 있습니다.' : '원문을 지웠습니다.', 'info');
  }

  return (
    <Card title="논문 원문 (PDF)" extra={ft ? (warnings.length ? <span className="warn-tag">원문 확인 필요</span> : <span className="ok-tag">원문 등록됨</span>) : <span className="muted small">초록 기반 분석만 가능</span>}>
      {ft ? (
        <p className="small">
          {ft.fileName} · {ft.pages}쪽 · {ft.chars.toLocaleString()}자 · {ft.sections}개 절 · {formatDate(ft.savedAt)} 추출 ·{' '}
          {ft.cloud ? '클라우드에 보관' : <span className="warn-tag">이 기기에만 보관</span>}
          {(() => {
            const d = pdfDriveState(m);
            if (!d) return null;
            return <> · {d.fileId ? <span className="ok-tag">원본 PDF Drive 저장됨</span> : <span className="warn-tag" title={d.message}>원본 PDF Drive 미업로드</span>}{!d.fileId && d.message ? <span className="muted"> ({d.message})</span> : null}</>;
          })()}
          <br />
          <span className="muted">원문 기반 분석 시 이 원문 전체가 아니라 관련 장·절 최대 24,000자만 AI에 전송합니다.</span>
        </p>
      ) : (
        <p className="muted small">PDF를 등록하면 이 브라우저에서 글자를 추출하고 장·절로 나눕니다. 원문 기반 분석은 PDF 전체가 아니라 초록·서론·결론과 주제 관련 장·절을 골라 최대 24,000자만 AI에 보냅니다 (참고문헌 제외).</p>
      )}
      {m.drivePdf && (
        <p className="small">
          <span className="ok-tag">Drive PDF 연결됨</span> {m.drivePdf.name}
          <span className="muted"> ({m.drivePdf.match === 'exact' ? '제목 정확 일치' : m.drivePdf.match === 'similar' ? '제목 유사' : '직접 선택'}로 연결 · 열람용)</span>{' '}
          <button
            className="link small"
            onClick={() => {
              if (!window.confirm('이 자료의 Drive PDF 연결만 해제합니다. Drive 파일과 원문·분석 기록은 그대로입니다. 계속할까요?')) return;
              dispatch({ type: 'update', id: m.id, patch: { drivePdf: undefined } });
              toast('Drive PDF 연결을 해제했습니다.', 'info');
            }}
          >
            연결 해제
          </button>
        </p>
      )}
      {ft?.ocr && <p className="notice small">{ocrNotice(ft.ocr, ft.pages)}</p>}
      {warnings.length > 0 && (
        <ul className="warn-list small">
          {warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
      <div className="actions">
        <label className={`btn btn-sm ${busy ? 'disabled' : ''}`}>
          {ft ? '다른 PDF로 등록' : 'PDF 원문 등록'}
          <input ref={input} type="file" hidden accept="application/pdf,.pdf" disabled={!!busy} onChange={(e) => register(e.target.files?.[0])} />
        </label>
        {ft && <button className={`btn btn-sm ${warnings.length ? 'btn-primary' : ''}`} onClick={() => void reextract()} disabled={!!busy}>원문 다시 추출</button>}
        {ft && <button className="btn btn-sm" onClick={() => void remove()} disabled={!!busy}>원문 지우기</button>}
        {!plan.empty && <button className="btn btn-sm" onClick={() => setViewing(true)} disabled={!!busy}>원문 PDF 보기</button>}
        {plan.driveFileId && <a className="btn btn-sm" href={driveViewUrl(plan.driveFileId)} target="_blank" rel="noopener noreferrer" title="본인 Google 계정으로 Drive에서 엽니다 (공유 설정은 바꾸지 않음)">Drive에서 열기 ↗</a>}
        {!plan.empty && (
          <button className={`btn btn-sm ${ocrSuggested(m) && !ft?.ocr ? 'btn-primary' : ''}`} onClick={() => setOcring(true)} disabled={!!busy} title="스캔·글자 깨짐 PDF를 이 브라우저에서 OCR (Tesseract.js, AI 호출 없음)">
            {ft?.ocr ? 'OCR 이어서·다시' : 'OCR로 원문 만들기'}
          </button>
        )}
        {busy && <span className="muted small">{busy}</span>}
      </div>
      {ocrFile && <OcrPanel m={m} load={loadOcrFile} keepPdf onClose={() => setOcrFile(null)} />}
      {ocring && <OcrPanel m={m} load={loadForView} driveLinkId={m.drivePdf?.fileId} onClose={() => setOcring(false)} />}
      {viewing && (
        <PdfViewer
          title={m.title}
          load={loadForView}
          notices={plan.driveBlocked && !plan.tryLocal ? [DRIVE_BLOCKED_TEXT[plan.driveBlocked]] : []}
          links={plan.driveFileId ? <a className="btn btn-sm" href={driveViewUrl(plan.driveFileId)} target="_blank" rel="noopener noreferrer">Drive에서 열기 ↗</a> : undefined}
          onClose={() => setViewing(false)}
        />
      )}
    </Card>
  );
}
