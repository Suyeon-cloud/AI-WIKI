/**
 * 브라우저 OCR 엔진 (Tesseract.js). 쪽 이미지는 이 브라우저 안에서만 처리하고 어디에도 보내지 않는다.
 * 처음 쓸 때 Tesseract 실행 파일(worker·wasm)과 언어 데이터를 공개 CDN(jsDelivr)에서 내려받고, 언어 데이터는 브라우저(IndexedDB)에 캐시한다.
 * 유료 AI API는 쓰지 않는다.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { langKey, ocrScale, type OcrLang } from './ocr';

export interface OcrEngine {
  recognize(canvas: HTMLCanvasElement): Promise<{ text: string; confidence: number }>;
  terminate(): Promise<void>;
}

/** 언어 데이터를 준비한 OCR 워커 하나 (쪽은 순서대로 하나씩 처리) */
export async function createOcrEngine(langs: OcrLang[], onLoad?: (status: string, progress: number) => void): Promise<OcrEngine> {
  const T = await import('tesseract.js');
  const worker = await T.createWorker(langKey(langs), T.OEM.LSTM_ONLY, {
    logger: (m: { status: string; progress: number }) => {
      if (!/recogniz/i.test(m.status)) onLoad?.(m.status, m.progress);
    },
  });
  return {
    async recognize(canvas) {
      const r = await worker.recognize(canvas);
      return { text: r.data.text ?? '', confidence: r.data.confidence ?? 0 };
    },
    async terminate() {
      await worker.terminate();
    },
  };
}

/** OCR용으로 한 쪽을 캔버스에 그린다. 다 쓰면 freeCanvas로 메모리를 돌려준다 */
export async function renderPageForOcr(doc: PDFDocumentProxy, n: number): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(n);
  try {
    const vp1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: ocrScale(vp1.width, vp1.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return canvas;
  } finally {
    page.cleanup();
  }
}
export const freeCanvas = (c: HTMLCanvasElement) => { c.width = 0; c.height = 0; };
