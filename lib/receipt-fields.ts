export type ReceiptFields = {
  amount?: number;
  date?: string;
  shopName?: string;
};

const excluded = /小計|税抜|外税|内税|対象|非課税|割引|点数|値引|消費税|税率|税額|お預|預り|お釣|釣銭|残高|ポイント|入金|SUBTOTAL|CHANGE|TENDER|CASHRECEIVED|EXCL\.?TAX|TAXABLE/i;
const totalLabels = [
  /お?支払(?:い)?(?:総?合計(?:金額)?|金額|額)|ご?請求(?:総?合計(?:金額)?|金額|額)|お?買上(?:げ)?(?:総?合計(?:金額)?|金額)|税込(?:み)?(?:総?合計(?:金額)?|金額)|総合計(?:金額)?|GRANDTOTAL|AMOUNTDUE|TOTALDUE/i,
  /合[計訂](?:金額)?(?:\(税込(?:み)?\)|税込(?:み)?)?|領収(?:金額|額)|TOTAL(?:\(INCL\.?TAX\))?/i,
];

export type ReceiptAmount = { amount: number; score: number };

export function receiptLines(text: string) {
  return text.normalize('NFKC').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

export function totalLabel(line: string) {
  const chars = Array.from(line.normalize('NFKC').replace(/^[*\s※・]+/, ''));
  const compact = chars.filter((char) => !/\s/.test(char)).join('');
  if (excluded.test(compact.split(/[:¥\\￥\d]/, 1)[0])) return undefined;
  for (const [index, pattern] of totalLabels.entries()) {
    const label = compact.match(pattern);
    // Permit small decorations and receipt headings before the label.
    if (!label || label.index === undefined || !/^[*※・(【\[]*$/.test(compact.slice(0, label.index))) continue;
    let remaining = label.index + label[0].length;
    const offset = chars.findIndex((char) => !/\s/.test(char) && remaining-- === 0);
    const tail = (offset === -1 ? '' : chars.slice(offset).join('')).replace(/^[)】\]:：\s]+/, '');
    if (excluded.test(tail.split(/[¥\\￥\d]/, 1)[0].replace(/\s/g, ''))) continue;
    return { score: index === 0 ? 4 : 3, tail };
  }
  return undefined;
}

export function readYen(value: string) {
  const line = value.normalize('NFKC').trim();
  // The amount must begin this field. Anything following it must be a receipt annotation.
  const match = line.match(/^(¥|\\|Y(?=\s*\d)|JPY)?\s*(\d+(?:(?:\s*[,.'’]\s*|\s+)\d+)*)\s*(円|JPY)?(?:\s*(?:[*※]+\s*|\.\s*[-−]\s*))*\s*(.*)$/i);
  if (!match) return undefined;
  const [, prefix, raw, suffix, annotation] = match;
  if (annotation && !/^(?:\(?税込(?:み)?\)?|\(?(?:うち|内消費税|消費税|税額|対象|incl\.?\s*tax))/i.test(annotation)) return undefined;
  const compact = raw.replace(/\s*([,.'’])\s*/g, '$1');
  const validPlain = /^\d{1,9}$/.test(compact);
  const validGrouped = /^\d{1,3}([,.'’\s])\d{3}(?:\1\d{3})?$/.test(compact);
  if (!validPlain && !validGrouped) return undefined;
  // A dot may be a decimal separator. Treat it as thousands punctuation only with a yen marker.
  if (compact.includes('.') && !prefix && !suffix) return undefined;
  const amount = Number(compact.replace(/\D/g, ''));
  return amount > 0 ? amount : undefined;
}

export function receiptAmounts(lines: string[]) {
  const candidates: ReceiptAmount[] = [];
  lines.forEach((line, index) => {
    const label = totalLabel(line);
    if (!label) return;
    const inline = readYen(label.tail);
    const nextLine = !label.tail && lines[index + 1] ? readYen(lines[index + 1]) : undefined;
    const amount = inline ?? nextLine;
    if (amount !== undefined) candidates.push({ amount, score: label.score * 3 + (inline !== undefined ? 2 : 0) });
  });
  return candidates;
}

export function bestReceiptAmount(candidates: ReceiptAmount[]) {
  const max = Math.max(0, ...candidates.map(({ score }) => score));
  const amounts = new Set(candidates.filter(({ score }) => score === max).map(({ amount }) => amount));
  return amounts.size === 1 ? [...amounts][0] : undefined;
}

function findDate(lines: string[]) {
  const yearMonthDay = /(?:(20\d{2})\s*[/.年-]|令和\s*(\d{1,2}|元)\s*年)\s*(\d{1,2})\s*[/.月-]\s*(\d{1,2})(?:日|(?!\d))/g;
  for (const line of lines) {
    for (const match of line.matchAll(yearMonthDay)) {
      const year = match[1] ? Number(match[1]) : 2018 + (match[2] === '元' ? 1 : Number(match[2]));
      const month = Number(match[3]);
      const day = Number(match[4]);
      const date = new Date(year, month - 1, day);
      if (date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day) {
        return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }
  }
  return undefined;
}

function findShop(lines: string[]) {
  const header = lines.slice(0, 9);
  const explicit = header.map((line) => line.match(/^(?:店\s*名|店舗名|店舗)\s*:\s*(.+)$/)?.[1]).find(Boolean);
  if (explicit) return explicit.slice(0, 80);

  return header.find((line) => {
    const text = line.replace(/\s/g, '');
    return /[\p{L}]/u.test(text) && text.length >= 2 && text.length <= 60
      && !/領収|レシート|明細|伝票|お買上|ありがとう|電話|登録番号|取引|担当|取扱|住所|番号|日時|営業|発行|合計|小計|預り|お釣|消費税|^(?:TEL|FAX|RECEIPT|INVOICE|WELCOME)\b|https?:|^〒|^[\d¥\\-]|\d+円|[¥\\]|\d+[丁目番地]/i.test(text);
  })?.replace(/(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]) +(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー])/gu, '');
}

export function parseReceiptFields(text: string): ReceiptFields {
  const lines = receiptLines(text);
  return { amount: bestReceiptAmount(receiptAmounts(lines)), date: findDate(lines), shopName: findShop(lines) };
}
