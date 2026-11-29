/**
 * /api/oa-search — DOI 없는 자료를 제목으로 OpenAlex에서 찾는다 (후보 목록만 돌려줌, 다운로드 없음).
 * - 로그인한 Google 계정만, 입력은 제목(+선택: 발행연도) 뿐. URL·기타 필드 거부
 * - OpenAlex 공식 'search.title' 사용. 검색은 유료 구간이 아니라 무료 일일 예산(키 없이 $0.10/일, 검색 1건 약 $0.001 → 약 100건/일) 안에서만 사용
 * - API 키를 쓰지 않는다. 일일 한도(429, reason: daily_budget)면 'budget'으로 알려 호출 측이 멈추게 한다
 * - 필요한 필드만(select), 후보 최대 10건
 */
import { jsonError, requireGoogleUser } from './auth.mjs';
import { createLimiter, rateReason } from './oa-pdf.mjs';

const BODY_LIMIT = 1024;
const SEARCH = 'https://api.openalex.org/works';
const SEARCH_TIMEOUT_MS = 10_000;
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
export const SEARCH_RATE = { windowMs: 10 * 60 * 1000, max: 40, concurrent: 1 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cleanDoi = (s) => (typeof s === 'string' ? s.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').toLowerCase() : '');
const DOI_RE = /^10\.\d{4,9}\/\S+$/;

/** OpenAlex 결과 → 후보 (필요한 값만) */
export function toCandidates(json) {
  const rows = Array.isArray(json?.results) ? json.results : [];
  return rows.slice(0, 10).map((w) => {
    const doi = cleanDoi(w?.doi);
    return {
      openalexId: typeof w?.id === 'string' ? w.id.replace(/^https?:\/\/openalex\.org\//, '') : '',
      doi: DOI_RE.test(doi) ? doi : undefined,
      title: typeof w?.display_name === 'string' ? w.display_name.slice(0, 500) : '',
      year: Number.isInteger(w?.publication_year) ? w.publication_year : undefined,
      authors: Array.isArray(w?.authorships) ? w.authorships.slice(0, 10).map((a) => String(a?.author?.display_name ?? a?.raw_author_name ?? '')).filter(Boolean) : [],
      isOa: w?.open_access?.is_oa === true,
      hasPdf: typeof w?.best_oa_location?.pdf_url === 'string',
    };
  }).filter((c) => /^W\d{1,12}$/.test(c.openalexId) && c.title);
}

export function createOaSearchHandler(env, deps = {}) {
  const limiter = deps.limiter ?? createLimiter(SEARCH_RATE, deps.now);
  const f = deps.fetch ?? fetch;
  const wait = deps.wait ?? sleep;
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
    if (!input || typeof input !== 'object' || Object.keys(input).some((k) => !['title', 'year'].includes(k))) return jsonError(400, '제목과 발행연도만 보낼 수 있습니다.');
    const title = String(input.title ?? '').replace(/\s+/g, ' ').trim();
    if (title.length < 8 || title.length > 300) return jsonError(400, '제목은 8~300자여야 합니다.');
    if (input.year !== undefined && !(Number.isInteger(input.year) && input.year >= 1800 && input.year <= 2100)) return jsonError(400, '발행연도 형식을 확인해 주세요.');

    const slot = limiter.take(auth.user.id);
    if (!slot.ok) return Response.json({ error: slot.reason }, { status: 429, headers: { ...headers, ...(slot.retryAfter ? { 'Retry-After': String(slot.retryAfter) } : {}) } });
    try {
      const url = `${SEARCH}?${new URLSearchParams({ 'search.title': title, per_page: '10', select: 'id,doi,display_name,publication_year,authorships,open_access,best_oa_location' })}`;
      for (let attempt = 0; ; attempt++) {
        let res;
        try {
          res = await f(url, { headers: { 'User-Agent': 'AI-WIKI-OA-Fetch/1.0', Accept: 'application/json' }, signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) });
        } catch {
          return Response.json({ status: 'error', message: 'OpenAlex에 연결하지 못했습니다.' }, { headers });
        }
        if (res.status === 429) {
          if ((await rateReason(res)) === 'daily_budget')
            return Response.json({ status: 'budget', message: 'OpenAlex 오늘 무료 검색 한도를 넘었습니다 (키 없이 하루 약 100건). UTC 자정(한국 시각 오전 9시) 이후 다시 시도하세요.' }, { headers });
          const ra = Number(res.headers.get('retry-after'));
          const secs = Number.isFinite(ra) && ra >= 0 ? ra : 1;
          if (attempt < 2 && secs <= 5) { await wait(secs * 1000); continue; }
          return Response.json({ status: 'error', message: 'OpenAlex 요청 한도에 걸렸습니다. 잠시 후 다시 시도하세요.', retryAfter: Math.ceil(secs) }, { headers });
        }
        if (!res.ok) return Response.json({ status: 'error', message: `OpenAlex 검색 오류 (${res.status})` }, { headers });
        let json;
        try { json = await res.json(); } catch { return Response.json({ status: 'error', message: 'OpenAlex 응답을 읽지 못했습니다.' }, { headers }); }
        const remaining = Number(res.headers.get('x-ratelimit-remaining'));
        return Response.json({ status: 'ok', candidates: toCandidates(json), ...(Number.isFinite(remaining) ? { remaining } : {}) }, { headers });
      }
    } finally {
      slot.release();
    }
  };
}
