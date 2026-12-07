import type Tesseract from 'tesseract.js';
import { parseReceiptFields } from '@/lib/receipt-fields';

const assetPath = '/receipt-ocr/v6';
type OcrWindow = Window & { Tesseract?: typeof Tesseract };
let enginePromise: Promise<typeof Tesseract> | undefined;

function loadEngine() {
  if (enginePromise) return enginePromise;
  const script = document.createElement('script');
  const pending = new Promise<typeof Tesseract>((resolve, reject) => {
    const fail = () => reject(new Error('OCRエンジンを取得できませんでした。'));
    const timer = window.setTimeout(fail, 20_000);
    script.src = `${assetPath}/tesseract.min.js`;
    script.onload = () => {
      window.clearTimeout(timer);
      const engine = (window as OcrWindow).Tesseract;
      if (engine) resolve(engine);
      else fail();
    };
    script.onerror = () => {
      window.clearTimeout(timer);
      fail();
    };
    document.head.append(script);
  });
  enginePromise = pending.catch((error: unknown) => {
    script.remove();
    enginePromise = undefined;
    throw error;
  });
  return enginePromise;
}

async function prepareImage(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    // Cap the decoded image size for recognition on memory-constrained phones.
    const scale = Math.min(1, 2800 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function readReceipt(file: File, signal: AbortSignal, onProgress: (progress: number) => void) {
  let worker: Tesseract.Worker | undefined;
  let stopped = false;
  let rejectInterruption: (error: Error) => void = () => {};
  const interrupted = new Promise<never>((_, reject) => { rejectInterruption = reject; });
  const cancel = () => rejectInterruption(new Error('読み取りを中断しました。'));
  const timer = window.setTimeout(() => rejectInterruption(new Error('読み取りに時間がかかりすぎています。')), 90_000);
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();

  const recognize = async () => {
    const [engine, image] = await Promise.all([loadEngine(), prepareImage(file)]);
    if (stopped) return {};
    const ready = await engine.createWorker(['jpn', 'eng'], engine.OEM.LSTM_ONLY, {
      workerPath: `${assetPath}/worker.min.js`,
      corePath: assetPath,
      langPath: assetPath,
      workerBlobURL: false,
      logger: ({ status, progress }) => {
        if (!stopped && status === 'recognizing text') onProgress(progress);
      },
      errorHandler: () => rejectInterruption(new Error('レシートを読み取れませんでした。')),
    });
    if (stopped) {
      await ready.terminate();
      return {};
    }
    worker = ready;
    await worker.setParameters({ tessedit_pageseg_mode: engine.PSM.AUTO });
    const { data } = await worker.recognize(image);
    if (!stopped && data.confidence < 35) return {};
    return parseReceiptFields(data.text);
  };

  try {
    return await Promise.race([recognize(), interrupted]);
  } finally {
    stopped = true;
    window.clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    await worker?.terminate();
  }
}
