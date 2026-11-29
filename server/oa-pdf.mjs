/**
 * /api/oa-pdf — DOI로 OpenAlex에서 공개(OA) PDF 위치를 찾아, 안전하게 내려받아 스트리밍으로 돌려준다.
 * - 로그인한 Google 계정만 (requireGoogleUser)
 * - 입력은 DOI만. 임의 URL은 받지 않는다 (받을 주소는 OpenAlex가 알려 준 공개 위치뿐)
 * - API 키·유료 서비스 없이 단건 조회(무료)만 사용, 429는 Retry-After를 따라 짧게 재시도
 * - 사용자별 요청 횟수·동시 요청 제한 (서버 인스턴스 메모리 기준)
 * - 응답: PDF면 application/pdf 스트림 + X-OA-Meta(base64 JSON), 아니면 { status, ... } JSON
 *   status: not_found(공개 원문 없음) · restricted(접근 제한) · error(오류, 다시 시도 가능)
 * - 로그인·유료 접근 우회 없음. 쿠키·인증 정보는 보내지 않는다.
 */
import { jsonError, requireGoogleUser } from './auth.mjs';
import { SecureFetchError, limitStream, responseHeader, secureGet } from './secure-fetch.mjs';

export const MAX_PDF_BYTES = 30 * 1024 * 1024;
export const DOWNLOAD_TIMEOUT_MS = 25_000;
export const LOOKUP_TIMEOUT_MS = 10_000;
export const RATE = { windowMs: 10 * 60 * 1000, max: 60, concurrent: 2 };
const BODY_LIMIT = 1024;
const DOI_RE = /^10\.\d{4,9}\/[^\s"<>]{1,300}$/;
const OPENALEX = 'https://api.openalex.org/works/doi:';
const OPENALEX_WORK = 'https://api.openalex.org/works/';
export const OA_ID_RE = /^W\d{1,12}$/;
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const result = (body) => Response.json({ provider: 'openalex', ...body }, { headers });

const httpsUrl = (s) => {
  try { const u = new URL(s); return u.protocol === 'https:' ? u.toString() : undefined; } catch { return undefined; }
};

/** OpenAlex 응답에서 공개 PDF 후보 (best_oa_location 먼저, 같은 주소는 한 번) */
export function oaCandidates(work) {
  const locs = [work?.best_oa_location, ...(Array.isArray(work?.locations) ? work.locations : [])].filter(Boolean);
  const seen = new Set();
  const out = [];
  for (const l of locs) {
    const pdf = l?.is_oa ? httpsUrl(l.pdf_url) : undefined;
    if (!pdf || seen.has(pdf)) continue;
    seen.add(pdf);
    out.push({ pdfUrl: pdf, landingUrl: httpsUrl(l.landing_page_url), license: typeof l.license === 'string' ? l.license : undefined, version: l.version });
  }
  return out;
}

/** 사용자별 요청 제한 */
export function createLimiter(rate = RATE, now = () => Date.now()) {
  const users = new Map();
  return {
    take(id) {
      const t = now();
      const u = users.get(id) ?? { times: [], active: 0 };
      u.times = u.times.filter((x) => t - x < rate.windowMs);
      if (u.active >= rate.concurrent) return { ok: false, reason: '동시에 받을 수 있는 원문 수(2건)를 넘었습니다. 잠시 후 다시 시도하세요.' };
      if (u.times.length >= rate.max) return { ok: false, reason: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.', retryAfter: Math.ceil((rate.windowMs - (t - u.times[0])) / 1000) };
      u.times.push(t);
      u.active++;
      users.set(id, u);
      let done = false;
      return { ok: true, release: () => { if (!done) { done = true; u.active = Math.max(0, u.active - 1); } } };
    },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 429 본문의 reason (daily_budget이면 오늘 무료 한도 소진) */
export async function rateReason(res) {
  try { return String((await res.clone().json())?.reason ?? ''); } catch { return ''; }
}

/** OpenAlex 단건 조회 — DOI 또는 OpenAlex 작업 ID(W…). 단건 조회는 무료. 429는 Retry-After 5초 이하일 때만 최대 2번 재시도 */
export async function lookupWork(key, { fetch: f = fetch, wait = sleep } = {}) {
  const base = OA_ID_RE.test(key) ? OPENALEX_WORK + key : OPENALEX + key.split('/').map(encodeURIComponent).join('/');
  const url = base + '?select=id,doi,display_name,open_access,best_oa_location,locations';
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await f(url, { headers: { 'User-Agent': 'AI-WIKI-OA-Fetch/1.0', Accept: 'application/json' }, signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) });
    } catch {
      return { kind: 'error', message: 'OpenAlex에 연결하지 못했습니다.' };
    }
    if (res.status === 429) {
      if ((await rateReason(res)) === 'daily_budget') return { kind: 'error', budget: true, message: 'OpenAlex 오늘 무료 사용 한도를 넘었습니다. UTC 자정(한국 시각 오전 9시) 이후 다시 시도하세요.' };
      const ra = Number(res.headers.get('retry-after'));
      const secs = Number.isFinite(ra) && ra >= 0 ? ra : 1;
      if (attempt < 2 && secs <= 5) { await wait(secs * 1000); continue; }
      return { kind: 'error', message: 'OpenAlex 요청 한도에 걸렸습니다. 잠시 후 다시 시도하세요.', retryAfter: Math.ceil(secs) };
    }
    if (res.status === 404) return { kind: 'not_found', message: 'OpenAlex에 등록되지 않은 자료입니다.' };
    if (!res.ok) return { kind: 'error', message: `OpenAlex 응답 오류 (${res.status})` };
    try { return { kind: 'work', work: await res.json() }; } catch { return { kind: 'error', message: 'OpenAlex 응답을 읽지 못했습니다.' }; }
  }
}

const isPdfType = (ct) => /^(application\/(pdf|x-pdf|octet-stream)|binary\/octet-stream)\b/i.test(ct ?? '');
const isHtml = (ct) => /^(text\/html|application\/xhtml)/i.test(ct ?? '');

/**
 * 한 후보 주소를 받아 본다.
 * ok면 { kind:'pdf', first, rest(비동기 반복), close } / 아니면 { kind:'restricted'|'error', message }
 */
export async function tryDownload(pdfUrl, deps = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), deps.timeoutMs ?? DOWNLOAD_TIMEOUT_MS);
  const close = () => clearTimeout(timer);
  let res;
  try {
    res = await secureGet(pdfUrl, { signal: ctrl.signal, deps });
  } catch (e) {
    close();
    return { kind: 'error', message: e instanceof SecureFetchError ? e.message : '내려받지 못했습니다.', code: e?.code };
  }
  const fail = (kind, message) => { res.destroy?.(); close(); return { kind, message }; };
  if ([401, 403, 407, 451].includes(res.status)) return fail('restricted', `접근이 제한된 원문입니다 (${res.status}). 소개 페이지에서 직접 받아 등록하세요.`);
  if (res.status === 404 || res.status === 410) return fail('error', `원문 주소가 없어졌습니다 (${res.status}).`);
  if (res.status !== 200) return fail('error', `원문 서버 응답 오류 (${res.status}).`);
  const ct = responseHeader(res.headers, 'content-type');
  if (isHtml(ct)) return fail('restricted', 'PDF 대신 웹 페이지가 왔습니다 (로그인·안내 페이지일 수 있음). 소개 페이지에서 직접 받아 등록하세요.');
  if (!isPdfType(ct)) return fail('error', `PDF가 아닌 형식입니다 (${String(ct ?? '없음').slice(0, 40)}).`);
  const len = Number(responseHeader(res.headers, 'content-length'));
  if (Number.isFinite(len) && len > MAX_PDF_BYTES) return fail('error', `파일이 ${MAX_PDF_BYTES / 1024 / 1024}MB를 넘습니다.`);
  const it = limitStream(res.body, MAX_PDF_BYTES)[Symbol.asyncIterator]();
  // 첫 5바이트가 %PDF- 인지 먼저 확인 (그 전에는 응답을 시작하지 않음)
  let first = Buffer.alloc(0);
  try {
    while (first.length < 5) {
      const n = await it.next();
      if (n.done) break;
      first = Buffer.concat([first, n.value]);
    }
  } catch (e) {
    return fail('error', e instanceof SecureFetchError ? e.message : '내려받는 중 끊겼습니다.');
  }
  if (first.subarray(0, 5).toString('latin1') !== '%PDF-') return fail(first.length ? 'restricted' : 'error', first.length ? 'PDF 파일이 아닙니다 (시작 바이트 불일치).' : '빈 파일입니다.');
  return { kind: 'pdf', first, it, close: () => { close(); res.destroy?.(); } };
}

export function createOaPdfHandler(env, deps = {}) {
  const limiter = deps.limiter ?? createLimiter(RATE, deps.now);
  return async function handle(req) {
    if (req.method !== 'POST') return jsonError(405, '지원하지 않는 요청입니다.');
    const auth = await requireGoogleUser(req, env, deps.fetchUser ?? fetch);
    if (auth.denied) return auth.denied;
    if (Number(req.headers.get('content-length')) > BODY_LIMIT) return jsonError(413, '요청이 너무 큽니다.');
    let input;
    try {
      const text = await req.text();
      if (text.length > BODY_LIMIT) return jsonError(413, '요청이 너무 큽니다.');
      input = JSON.parse(text);
    } catch { return jsonError(400, '요청 형식을 확인해 주세요.'); }
    // DOI 또는 OpenAlex 작업 ID 하나만 받는다 (URL·기타 필드는 거부)
    const keys = input && typeof input === 'object' ? Object.keys(input) : [];
    if (keys.length !== 1 || !['doi', 'openalexId'].includes(keys[0])) return jsonError(400, 'DOI 또는 OpenAlex ID 하나만 보낼 수 있습니다.');
    const oaId = keys[0] === 'openalexId' ? String(input.openalexId ?? '').trim() : '';
    const doi = keys[0] === 'doi' ? String(input.doi ?? '').trim().toLowerCase() : '';
    if (keys[0] === 'doi' && !DOI_RE.test(doi)) return jsonError(400, 'DOI 형식(10.xxxx/...)이 아닙니다.');
    if (keys[0] === 'openalexId' && !OA_ID_RE.test(oaId)) return jsonError(400, 'OpenAlex ID 형식(W숫자)이 아닙니다.');

    const slot = limiter.take(auth.user.id);
    if (!slot.ok) return Response.json({ error: slot.reason }, { status: 429, headers: { ...headers, ...(slot.retryAfter ? { 'Retry-After': String(slot.retryAfter) } : {}) } });
    let streaming = false;
    try {
      const found = await lookupWork(doi || oaId, { fetch: deps.fetch ?? fetch, wait: deps.wait });
      if (found.kind !== 'work') return result({ status: found.kind === 'not_found' ? 'not_found' : found.budget ? 'budget' : 'error', doi: doi || undefined, openalexId: oaId || undefined, message: found.kind === 'not_found' ? `OpenAlex에서 원문 미확인 (등록되지 않은 ${doi ? 'DOI' : 'ID'})` : found.message, ...(found.retryAfter ? { retryAfter: found.retryAfter } : {}) });
      const w = found.work;
      const workDoi = typeof w?.doi === 'string' ? w.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').toLowerCase() : '';
      const meta = {
        doi: doi || (DOI_RE.test(workDoi) ? workDoi : undefined),
        openalexId: typeof w?.id === 'string' ? w.id.replace(/^https?:\/\/openalex\.org\//, '') : oaId || undefined,
        title: typeof w?.display_name === 'string' ? w.display_name.slice(0, 500) : undefined,
        oaStatus: typeof w?.open_access?.oa_status === 'string' ? w.open_access.oa_status : undefined,
        landingUrl: httpsUrl(w?.best_oa_location?.landing_page_url) ?? httpsUrl(w?.primary_location?.landing_page_url) ?? httpsUrl(w?.open_access?.oa_url),
      };
      const cands = oaCandidates(w).slice(0, 2);
      if (!w?.open_access?.is_oa || !cands.length) {
        return result({ status: 'not_found', ...meta, message: w?.open_access?.is_oa ? 'OpenAlex에서 원문 미확인 (공개 표시는 있으나 PDF 주소 없음 — 소개 페이지 확인)' : 'OpenAlex에서 원문 미확인 (공개 원문 표시 없음)' });
      }
      let last = { kind: 'error', message: '내려받지 못했습니다.' };
      for (const c of cands) {
        const got = await tryDownload(c.pdfUrl, deps);
        if (got.kind !== 'pdf') {
          // 접근 제한이 하나라도 있으면 접근 제한으로 알린다 (오류보다 우선)
          if (last.kind !== 'restricted') last = { ...got, pdfUrl: c.pdfUrl, landingUrl: c.landingUrl };
          continue;
        }
        const head = { ...meta, provider: 'openalex', pdfUrl: c.pdfUrl, landingUrl: c.landingUrl ?? meta.landingUrl, license: c.license, version: c.version };
        let sent = got.first.length;
        const stream = new ReadableStream({
          start(controller) { controller.enqueue(new Uint8Array(got.first)); },
          async pull(controller) {
            try {
              const n = await got.it.next();
              if (n.done) { got.close(); slot.release(); controller.close(); return; }
              sent += n.value.length;
              controller.enqueue(new Uint8Array(n.value));
            } catch (e) {
              got.close(); slot.release();
              controller.error(e instanceof SecureFetchError ? e : new Error('download_failed'));
            }
          },
          cancel() { got.close(); slot.release(); },
        });
        streaming = true;
        return new Response(stream, {
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/pdf', 'X-OA-Meta': Buffer.from(JSON.stringify(head)).toString('base64') },
        });
      }
      return result({ status: last.kind === 'restricted' ? 'restricted' : 'error', ...meta, pdfUrl: last.pdfUrl, landingUrl: last.landingUrl ?? meta.landingUrl, message: last.message });
    } finally {
      if (!streaming) slot.release();
    }
  };
}
