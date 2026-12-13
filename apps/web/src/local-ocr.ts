import type { IntakeRecognizer } from './intake-recognition';
import { attachmentMime } from './ticket-attachments';

async function recognitionCopy(file: File, signal: AbortSignal) {
  const mime = attachmentMime(file);
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const signature = mime === 'image/png' ? [137,80,78,71,13,10,26,10] : [255,216,255];
  if ((file.type && file.type !== mime) || !signature.every((byte, index) => byte === header[index])) {
    throw new Error('INVALID_IMAGE');
  }
  const bitmap = await createImageBitmap(file);
  try {
    signal.throwIfAborted();
    const { width, height } = bitmap;
    if (width * height > 24000000) throw new Error('IMAGE_TOO_LARGE');
    const scale = Math.min(1, 1200 / Math.max(width, height), 900 / Math.min(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('CANVAS_UNAVAILABLE');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally { bitmap.close(); }
}

export const localOcr: IntakeRecognizer = {
  kind: 'local-ocr',
  async recognize({ image }, signal) {
    const canvas = await recognitionCopy(image, signal);
    const { createWorker, OEM, PSM } = await import('tesseract.js');
    signal.throwIfAborted();
    const root = `${location.origin}/ocr/v7`;
    // Language loading failures can be reported only via the worker error callback.
    const creating = new Promise<import('tesseract.js').Worker>((resolve, reject) => {
      createWorker(['chi_sim', 'eng'], OEM.LSTM_ONLY, {
        workerPath: `${root}/worker.min.js`, workerBlobURL: false,
        corePath: root, langPath: root, cachePath: 'itsm-ocr-v7', errorHandler: reject,
      }).then(resolve, reject);
    });
    const worker = await new Promise<import('tesseract.js').Worker>((resolve, reject) => {
      const aborted = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      signal.addEventListener('abort', aborted, { once: true });
      creating.then(value => {
        signal.removeEventListener('abort', aborted);
        if (signal.aborted) { void value.terminate().catch(() => {}); aborted(); }
        else resolve(value);
      }, error => { signal.removeEventListener('abort', aborted); reject(error); });
    });
    const stop = () => { void worker.terminate().catch(() => {}); };
    signal.addEventListener('abort', stop, { once: true });
    try {
      signal.throwIfAborted();
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
      const { data } = await worker.recognize(canvas);
      const text = data.text.normalize('NFKC').replace(/(\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu, '$1')
        .replace(/\s+/g, ' ').trim();
      return { text, confidence: data.confidence / 100 };
    } finally {
      signal.removeEventListener('abort', stop);
      stop();
    }
  },
};
