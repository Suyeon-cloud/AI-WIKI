/**
 * 출력 상한(max_tokens) 초과 대응 — 서버는 출력이 끊기면 code 'max_tokens'와 그 요청의 사용량을 함께 알린다.
 * 잘린 출력은 쓰지 않는다 (단순 잘라내기 금지): 비교 카드는 그 묶음만 반으로 나눠, 주제별·최종은 출력 상한을 늘려 다시 요청한다.
 */
import { estimate, type CallPlan, type CostSettings, type Usage } from './ai-cost';

/** 서버가 허용하는 출력 상한 (server/claude.mjs와 같음) */
export const MAX_OUTPUT_TOKENS = 32_000;
export const OUTPUT_LIMIT_CODE = 'max_tokens';

/** 출력이 상한에 걸려 끊긴 오류인지 (이전 서버의 문구만 있는 오류도 인식) */
export function isOutputLimit(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  if ((e as { code?: unknown }).code === OUTPUT_LIMIT_CODE) return true;
  return e instanceof Error && /중간에 끊겼/.test(e.message);
}

/** 끊긴 요청의 사용량 (서버가 알려 준 경우) — 끊긴 요청도 비용이 발생하므로 합산한다 */
export function limitUsage(e: unknown): Usage | undefined {
  const u = e && typeof e === 'object' ? (e as { usage?: unknown }).usage : undefined;
  if (!u || typeof u !== 'object') return undefined;
  const x = u as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
  return { inputTokens: n(x.inputTokens), outputTokens: n(x.outputTokens), cacheReadTokens: n(x.cacheReadTokens), cacheWriteTokens: n(x.cacheWriteTokens) };
}

/** 다음 시도의 출력 상한: 두 배, 서버 상한까지. 이미 상한이면 null (더 늘릴 수 없음) */
export const raisedLimit = (n: number): number | null => (n >= MAX_OUTPUT_TOKENS ? null : Math.min(MAX_OUTPUT_TOKENS, n * 2));

/**
 * 출력 초과 시 추가 비용 어림 (최대): 모든 호출이 한 번씩 끊겨 다시 요청한다고 볼 때.
 * 끊긴 요청(입력 + 상한까지의 출력) + 다시 요청(입력 + 두 배 상한) — 실제로는 끊긴 호출만큼만 든다.
 */
export function overflowReserveUsd(model: string, calls: CallPlan[], s: CostSettings): number {
  const wasted = estimate(model, calls, s).maxUsd;
  const retry = estimate(model, calls.map((c) => ({ ...c, maxOutputTokens: raisedLimit(c.maxOutputTokens) ?? c.maxOutputTokens })), s).maxUsd;
  return wasted + retry;
}
