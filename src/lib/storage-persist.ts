/**
 * 브라우저 영구 저장 요청 (저장 공간이 부족할 때 브라우저가 이 기기의 원본 PDF를 지우지 않게). 한 번만 묻는다.
 * 'granted' 허용 · 'denied' 거부(브라우저 판단) · 'unsupported' 지원 안 함
 */
let asked: Promise<'granted' | 'denied' | 'unsupported'> | null = null;
export function ensurePersistentStorage(): Promise<'granted' | 'denied' | 'unsupported'> {
  asked ??= (async () => {
    const st = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!st?.persist || !st.persisted) return 'unsupported';
    try {
      if (await st.persisted()) return 'granted';
      return (await st.persist()) ? 'granted' : 'denied';
    } catch {
      return 'unsupported';
    }
  })();
  return asked;
}
export const PERSIST_DENIED = '브라우저가 영구 저장을 허용하지 않아, 저장 공간이 부족하면 이 기기의 원본 PDF가 지워질 수 있습니다. Google Drive 업로드로 원본을 함께 보관하세요.';
