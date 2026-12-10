import type Tesseract from 'tesseract.js';
import { bestReceiptAmount, parseReceiptFields, readYen, receiptAmounts, receiptLines } from '@/lib/receipt-fields';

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
    // Keep small print legible while bounding the memory used on phones.
    const longSide = Math.max(image.naturalWidth, image.naturalHeight);
    const shortSide = Math.min(image.naturalWidth, image.naturalHeight);
    const scale = Math.min(3600 / longSide, 1800 / shortSide, Math.max(1, Math.min(2, 750 / longSide)));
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

function enhanceContrast(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d');
  if (!context) return;
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const rgba = pixels.data;
  const histogram = new Uint32Array(256);
  for (let i = 0; i < rgba.length; i += 4) {
    const gray = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
    rgba[i] = gray;
    histogram[gray]++;
  }
  const percentile = (fraction: number) => {
    let seen = 0;
    for (let gray = 0; gray < histogram.length; gray++) {
      seen += histogram[gray];
      if (seen >= rgba.length / 4 * fraction) return gray;
    }
    return 255;
  };
  const white = percentile(0.9);
  const black = Math.min(percentile(0.008), white - 18);
  for (let i = 0; i < rgba.length; i += 4) {
    const gray = (rgba[i] - black) * 255 / (white - black);
    rgba[i] = rgba[i + 1] = rgba[i + 2] = gray;
  }
  context.putImageData(pixels, 0, 0);
}

// Sparse OCR can split the label and price into separate blocks on the same row.
function rebuildRows(blocks: Tesseract.Page['blocks']) {
  const parts = blocks?.flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines)) ?? [];
  const sorted = parts.map(({ text, bbox }) => ({
    text: text.trim(), x: bbox.x0, y: (bbox.y0 + bbox.y1) / 2, height: bbox.y1 - bbox.y0,
  })).filter(({ text }) => text).sort((a, b) => a.y - b.y);
  const rows: (typeof sorted)[] = [];
  for (const part of sorted) {
    const row = rows[rows.length - 1];
    const first = row?.[0];
    if (first && Math.abs(part.y - first.y) <= Math.max(part.height, first.height) * 0.38) row.push(part);
    else rows.push([part]);
  }
  return rows.map((row) => row.sort((a, b) => a.x - b.x).map(({ text }) => text).join(' '));
}

export async function readReceipt(file: File, signal: AbortSignal, onProgress: (progress: number) => void, totalOnly = false) {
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
    const scan = async (mode: Tesseract.PSM) => {
      await ready.setParameters({ tessedit_pageseg_mode: mode });
      return (await ready.recognize(image, { rotateAuto: true }, { text: true, blocks: true })).data;
    };
    const parse = (data: Tesseract.Page) => {
      const rows = rebuildRows(data.blocks);
      const lines = receiptLines(data.text);
      const candidates = [...receiptAmounts(lines), ...receiptAmounts(rows)];
      // With a close-up, accept an isolated amount only when it is the sole text line.
      if (totalOnly && lines.length === 1 && !candidates.length) {
        const amount = readYen(lines[0]);
        if (amount !== undefined && data.confidence >= 50) candidates.push({ amount, score: 1 });
      }
      const { date, shopName } = parseReceiptFields(data.text);
      return { candidates, date, shopName };
    };

    const initial = parse(await scan(engine.PSM.AUTO));
    const amount = bestReceiptAmount(initial.candidates);
    if (stopped || (amount !== undefined && !totalOnly)) return { amount, date: initial.date, shopName: initial.shopName };

    enhanceContrast(image);
    const retry = parse(await scan(totalOnly ? engine.PSM.SINGLE_LINE : engine.PSM.SPARSE_TEXT));
    return {
      amount: bestReceiptAmount([...initial.candidates, ...retry.candidates]),
      date: totalOnly ? undefined : initial.date ?? retry.date,
      shopName: totalOnly ? undefined : initial.shopName ?? retry.shopName,
    };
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
