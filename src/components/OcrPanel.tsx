import { useCallback, useEffect, useRef, useState } from 'react';
import type { Material } from '../types';
import { useStore } from '../store';
import { authUser } from '../lib/auth';
import { openPdf, readPdf } from '../lib/pdf';
import { buildFullText, fullTextMeta } from '../lib/fulltext';
import { saveFullText, savePdfChecked } from '../lib/fulltext-store';
import { sha256 } from '../lib/pdf-drive';
import { OCR_LANGS, cleanOcrText, composeOcrPages, defaultLangs, formatRanges, langKey, langLabel, ocrFullTextInfo, ocrInfo, ocrNotice, parsePages, planOcrRun, type OcrLang, type OcrPageResult } from '../lib/ocr';
import { clearOcrPages, loadOcrPages, saveOcrPage } from '../lib/ocr-cache';
import { createOcrEngine, freeCanvas, renderPageForOcr, type OcrEngine } from '../lib/ocr-engine';
import { PdfViewer, type PdfLoader } from './PdfViewer';

const MAX_PAGES = 1000;
type Progress = { done: number; total: number; page?: number; status: string };

/**
 * OCR 작업창 — 원문 PDF 뷰어(STEP 06)를 그대로 쓰고, 쪽 오른쪽에 OCR 결과를 나란히 보여 준다.
 * - Tesseract.js로 이 브라우저에서 쪽마다 순서대로 처리 (유료 AI API 없음). 쪽 캔버스는 처리 후 바로 비운다
 * - 완료한 쪽은 이 브라우저에 캐시하고(같은 PDF·같은 언어) 다시 열면 재사용, 고른 쪽만 다시 실행
 * - 승인 전에는 기존 원문(추출 텍스트)·분석을 바꾸지 않는다. 승인하면 기존 원문 저장소·장절 분할로 저장하고 OCR 출처를 남긴다
 */
export function OcrPanel({ m, load, driveLinkId, keepPdf, onClose }: { m: Material; load: PdfLoader; driveLinkId?: string; /** 방금 고른 파일이면 승인 시 원본으로 이 기기에 보관 */ keepPdf?: boolean; onClose: () => void }) {
  const { dispatch, toast } = useStore();
  const blob = useRef<Blob | null>(null);
  // Drive 매칭 파일로 만든 원문만 그 파일을 원본 기록으로 (이 기기 PDF로 만들었으면 Drive 기록을 붙이지 않음)
  const fromDrive = useRef(false);
  const [sha, setSha] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [langs, setLangs] = useState<OcrLang[]>(() => defaultLangs(m));
  const [results, setResultsState] = useState<Map<number, OcrPageResult>>(new Map());
  // 승인 직전 마지막 수정(입력칸을 벗어나며 저장)까지 반영하도록 최신 값을 따로 둔다
  const latest = useRef(results);
  const setResults = (f: Map<number, OcrPageResult> | ((x: Map<number, OcrPageResult>) => Map<number, OcrPageResult>)) =>
    setResultsState((x) => (latest.current = typeof f === 'function' ? f(x) : f));
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [spec, setSpec] = useState('');
  const [rerun, setRerun] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [usePdfText, setUsePdfText] = useState(true);
  const [saving, setSaving] = useState(false);
  const engine = useRef<OcrEngine | null>(null);
  const aborted = useRef(false);
  const lang = langKey(langs);

  // 뷰어가 원본을 불러올 때 함께 받아 둔다 (같은 파일을 두 번 받지 않음)
  const loadAndKeep = useCallback<PdfLoader>(async (signal) => {
    const r = await load(signal);
    blob.current = r.blob;
    fromDrive.current = r.source === 'Google Drive';
    const [s, opened] = await Promise.all([sha256(r.blob), openPdf(r.blob)]);
    setTotal(opened.doc.numPages);
    await opened.destroy();
    setSha(s);
    return { ...r, source: `${r.source} · OCR 작업` };
  }, [load]);

  // 같은 PDF·같은 언어의 완료 쪽 캐시 불러오기
  useEffect(() => {
    if (!sha || !lang) return;
    let live = true;
    loadOcrPages(m.id, sha, lang).then((r) => live && setResults(r)).catch(() => live && setResults(new Map()));
    return () => { live = false; };
  }, [m.id, sha, lang]);

  // 닫거나 화면을 떠나면 워커 정리
  useEffect(() => () => { aborted.current = true; void engine.current?.terminate(); }, []);

  const running = !!progress && progress.done < progress.total && !aborted.current;

  async function run() {
    if (!blob.current || !sha || !langs.length) return;
    const selected = [...picked].sort((a, b) => a - b);
    if (!selected.length) return toast('OCR할 쪽을 고르세요 (전체 또는 쪽 지정).', 'error');
    const plan = planOcrRun(selected, new Set(results.keys()), rerun ? new Set(selected) : new Set());
    if (!plan.run.length) return toast(`고른 ${selected.length}쪽은 모두 OCR 결과가 있습니다 (재사용). 다시 하려면 ‘이미 한 쪽도 다시’를 켜세요.`, 'info');
    aborted.current = false;
    setProgress({ done: 0, total: plan.run.length, status: '언어 데이터 준비 중…' });
    let opened: Awaited<ReturnType<typeof openPdf>> | null = null;
    let done = 0;
    try {
      engine.current = await createOcrEngine(langs, (status, p) => setProgress((x) => x && { ...x, status: `${status.includes('load') ? '언어 데이터 내려받는 중' : '준비 중'} ${Math.round(p * 100)}%` }));
      opened = await openPdf(blob.current);
      for (const n of plan.run) {
        if (aborted.current) break;
        setProgress({ done, total: plan.run.length, page: n, status: `${n}쪽 인식 중…` });
        const canvas = await renderPageForOcr(opened.doc, n);
        try {
          const r = await engine.current.recognize(canvas);
          const res: OcrPageResult = { text: cleanOcrText(r.text), confidence: Math.round(r.confidence), at: new Date().toISOString() };
          await saveOcrPage(m.id, sha, lang, n, res);
          setResults((x) => new Map(x).set(n, res));
        } finally {
          freeCanvas(canvas);
        }
        done++;
      }
      setProgress({ done, total: plan.run.length, status: aborted.current ? `중단함 — ${done}쪽 완료 (완료한 쪽은 저장됨)` : `완료 — ${done}쪽 인식${plan.reuse.length ? `, ${plan.reuse.length}쪽 재사용` : ''}` });
    } catch (e) {
      if (aborted.current) setProgress({ done, total: plan.run.length, status: `중단함 — ${done}쪽 완료 (완료한 쪽은 저장됨)` });
      else {
        const msg = e instanceof Error ? e.message : String(e);
        const net = /fetch|network|load/i.test(msg);
        setProgress({ done, total: plan.run.length, status: `오류로 멈춤 — ${done}쪽 완료 (저장됨)` });
        toast(`OCR 오류: ${net ? '언어 데이터·OCR 엔진을 내려받지 못했습니다 (인터넷 연결 확인). ' : ''}${msg}`, 'error');
      }
    } finally {
      await engine.current?.terminate().catch(() => undefined);
      engine.current = null;
      await opened?.destroy();
    }
  }

  function stop() {
    aborted.current = true;
    void engine.current?.terminate();
  }

  function editPage(n: number, patch: Partial<OcrPageResult>) {
    const cur = latest.current.get(n);
    if (!cur || !sha) return;
    const next = { ...cur, ...patch };
    setResults((x) => new Map(x).set(n, next));
    latest.current = new Map(latest.current).set(n, next);
    void saveOcrPage(m.id, sha, lang, n, next);
  }

  async function approve() {
    const userId = authUser()?.id;
    if (!userId) return toast('로그인한 뒤 저장할 수 있습니다.', 'error');
    const results = latest.current;
    if (!blob.current || !sha || !results.size) return;
    const ocrText = new Map([...results].map(([n, r]) => [n, r.text]));
    const unchecked = [...results.values()].filter((r) => !r.checked).length;
    setSaving(true);
    try {
      const pdfPages = usePdfText ? (await readPdf(blob.current, MAX_PAGES)).pages : undefined;
      const c = composeOcrPages(total, ocrText, pdfPages);
      const info = ocrInfo(langs, c, [...results.values()].filter((r) => r.edited).length);
      const prev = m.fulltext;
      const msg = [
        `OCR 결과를 이 자료의 원문으로 저장합니다.`,
        `· OCR ${c.ocrPages.length}쪽 (${formatRanges(c.ocrPages)})${c.pdfTextPages.length ? ` · PDF 글자 추출 ${c.pdfTextPages.length}쪽` : ''}${c.emptyPages.length ? ` · 텍스트 없는 쪽 ${c.emptyPages.length}쪽 (부분 원문)` : ''}`,
        unchecked ? `· 확인 표시하지 않은 쪽 ${unchecked}쪽이 있습니다.` : '',
        prev ? `· 기존 원문(${prev.pages}쪽 · ${prev.chars.toLocaleString()}자)을 이 원문으로 바꿉니다.` : '· 이 자료에 처음 원문이 생깁니다.',
        `· 기존 분석 결과는 그대로 두며, 다시 분석하지 않습니다 (필요하면 직접 다시 분석).`,
        '계속할까요?',
      ].filter(Boolean).join('\n');
      if (!window.confirm(msg)) return;
      const expectHangul = /[가-힣]/.test(`${m.title} ${m.abstract ?? ''}`);
      const fileName = keepPdf && blob.current instanceof File ? blob.current.name : prev?.fileName || `${m.id}.pdf`;
      const doc = buildFullText(m.id, fileName, c.pages, total, new Date(), { expectHangul });
      doc.quality = { ...(doc.quality ?? { level: 'good', reasons: [], charsPerPage: 0, hangulRatio: 0 }), reasons: [ocrNotice(info, total), ...(doc.quality?.reasons ?? [])] };
      const r = await saveFullText(userId, doc);
      if (keepPdf) {
        const kept = await savePdfChecked(userId, m.id, blob.current);
        if (!kept.ok) toast(`원본 PDF를 이 브라우저에 보관하지 못했습니다 (${kept.reason}). OCR 원문 저장은 계속합니다.`, 'error');
      }
      dispatch({ type: 'update', id: m.id, patch: { fulltext: ocrFullTextInfo(fullTextMeta(doc, r.cloud), keepPdf ? undefined : prev, sha, info, fromDrive.current ? driveLinkId : undefined) } });
      toast(`OCR 원문을 저장했습니다: ${doc.sections.length}개 절.${r.cloud ? '' : ` ${r.cloudError}`}`, r.cloud ? 'success' : 'info');
      onClose();
    } catch (e) {
      toast(`OCR 원문을 저장하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  const toggle = (n: number) => setPicked((x) => { const y = new Set(x); if (y.has(n)) y.delete(n); else y.add(n); return y; });
  const pct = progress ? Math.round((progress.done / Math.max(1, progress.total)) * 100) : 0;

  const header = (
    <>
      <div className="ocr-langs small">
        <b>언어</b>
        {OCR_LANGS.map((l) => (
          <label key={l.code}>
            <input type="checkbox" checked={langs.includes(l.code)} disabled={running} onChange={(e) => setLangs((x) => (e.target.checked ? [...x, l.code] : x.filter((y) => y !== l.code)))} /> {l.label}
          </label>
        ))}
        <span className="muted">언어를 바꾸면 그 언어 조합의 결과를 따로 보관합니다.</span>
      </div>
      <div className="ocr-langs small">
        <b>쪽</b>
        <button className="btn btn-sm" disabled={!total || running} onClick={() => setPicked(new Set(Array.from({ length: total }, (_, i) => i + 1)))}>전체 {total || ''}쪽</button>
        <input value={spec} onChange={(e) => setSpec(e.target.value)} placeholder="예: 1-3, 7" style={{ width: 120 }} disabled={!total || running} />
        <button className="btn btn-sm" disabled={!total || running} onClick={() => { const r = parsePages(spec, total); if (r.error) toast(r.error, 'error'); else setPicked(new Set(r.pages)); }}>지정</button>
        <button className="link small" disabled={running} onClick={() => setPicked(new Set())}>선택 해제</button>
        <span className="muted">선택 {picked.size}쪽{picked.size ? ` (${formatRanges([...picked]).slice(0, 60)})` : ''} · 완료 {results.size}쪽 · 쪽 왼쪽 위 체크로도 고름</span>
        <label><input type="checkbox" checked={rerun} onChange={(e) => setRerun(e.target.checked)} disabled={running} /> 이미 한 쪽도 다시</label>
        {running ? <button className="btn btn-sm" onClick={stop}>중단</button> : <button className="btn btn-sm btn-primary" disabled={!sha || !langs.length || !picked.size} onClick={() => void run()}>OCR 실행</button>}
        {sha && results.size > 0 && !running && (
          <button className="link small" onClick={() => { if (window.confirm(`이 PDF의 ${langLabel(langs)} OCR 결과 ${results.size}쪽을 이 브라우저에서 지웁니다 (저장한 원문에는 영향 없음). 계속할까요?`)) void clearOcrPages(m.id, sha, lang).then(() => setResults(new Map())); }}>캐시 비우기</button>
        )}
      </div>
      {progress && (
        <div className="small">
          <div className="ocr-progress"><span style={{ width: `${pct}%` }} /></div>
          {progress.status} ({progress.done}/{progress.total})
        </div>
      )}
      <div className="ocr-langs small">
        <label><input type="checkbox" checked={usePdfText} onChange={(e) => setUsePdfText(e.target.checked)} /> OCR하지 않은 쪽은 PDF 글자 추출 결과 사용</label>
        <button className="btn btn-sm btn-primary" disabled={!results.size || running || saving} onClick={() => void approve()}>{saving ? '저장 중…' : '확인 완료 — 원문으로 저장'}</button>
        <span className="muted">저장 전에는 기존 원문·분석을 바꾸지 않습니다. 쪽 이미지는 이 브라우저 밖으로 보내지 않습니다.</span>
      </div>
    </>
  );

  return (
    <PdfViewer
      title={m.title}
      modalTitle={`OCR — ${m.title}`}
      load={loadAndKeep}
      onClose={() => { stop(); onClose(); }}
      notices={['처음 실행할 때 OCR 엔진과 언어 데이터(언어당 수~수십 MB)를 공개 CDN(jsDelivr)에서 내려받고 이 브라우저에 캐시합니다. 쪽당 수 초~수십 초 걸립니다.']}
      header={header}
      pageExtra={(n) => (
        <label className="ocr-pick" title="OCR할 쪽으로 고르기">
          <input type="checkbox" checked={picked.has(n)} disabled={running} onChange={() => toggle(n)} />
        </label>
      )}
      pageAside={(n) => {
        const r = results.get(n);
        if (!r) return <span className="muted small">{progress?.page === n ? '인식 중…' : picked.has(n) ? `${n}쪽 · OCR 대기` : `${n}쪽 · OCR 결과 없음`}</span>;
        return (
          <>
            <div className="small">
              <b>{n}쪽 OCR</b> · 신뢰도 {r.confidence}%{r.confidence < 60 ? <span className="warn-tag"> 낮음</span> : null}{r.edited ? ' · 수정함' : ''}
            </div>
            <textarea defaultValue={r.text} key={`${n}-${r.at}`} onBlur={(e) => { if (e.target.value !== r.text) editPage(n, { text: e.target.value, edited: true }); }} aria-label={`${n}쪽 OCR 결과`} />
            <div className="small">
              <label><input type="checkbox" checked={!!r.checked} onChange={(e) => editPage(n, { checked: e.target.checked })} /> 원본과 대조해 확인함</label>{' '}
              <button className="link small" disabled={running} onClick={() => { setPicked(new Set([n])); setRerun(true); }}>이 쪽만 다시 실행 준비</button>
            </div>
          </>
        );
      }}
    />
  );
}
