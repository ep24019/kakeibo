export type ReceiptFields = {
  amount?: number;
  date?: string;
  shopName?: string;
};

const productOrSubtotal = /小計|税抜|外税|内税|対象|割引|点数|値引|消費税|SUBTOTAL|SUB TOTAL/i;
const tender = /お預|預り|お釣|釣銭|残高|ポイント|CHANGE|TENDER|CASH RECEIVED/i;
const totals = [
  /お支払(?:い)?(?:金額|合計)|ご請求(?:金額|額)|お買上(?:げ)?(?:合計|金額)|税込(?:合計|金額)|合計(?:金額)?\(?税込\)?|総合計|GRANDTOTAL|AMOUNTDUE/i,
  /合計(?:金額)?|領収(?:金額|額)|TOTAL/i,
];

function yenOnLine(line: string) {
  if (/%|税率|\d[:/.\-]\d|[−-]\s*(?:[¥\\]\s*)?\d|[¥\\]\s*[−-]\s*\d|(?:^|[^\d])T\d{13}/i.test(line)) return undefined;
  const yen = line.match(/(?:[¥\\]\s*([\d,]+)|([\d,]+)\s*円|(?:JPY\s*)([\d,]+))/i);
  const plain = line.match(/^[:\s]*([\d,]+)[\s*※]*$/);
  const number = yen?.slice(1).find(Boolean) ?? plain?.[1];
  if (!number || !/^(?:\d{1,9}|\d{1,3}(?:,\d{3}){1,2})$/.test(number)) return undefined;
  const amount = Number(number.replace(/,/g, ''));
  return amount > 0 ? amount : undefined;
}

function findAmount(lines: string[]) {
  for (const labelPattern of totals) {
    const candidates = new Set<number>();
    lines.forEach((line, index) => {
      const compact = line.replace(/\s/g, '');
      const label = compact.match(labelPattern);
      if (!label || label.index === undefined || tender.test(compact) || productOrSubtotal.test(compact)) return;
      const afterLabel = compact.slice(label.index + label[0].length);
      const nextLine = lines[index + 1]?.replace(/\s/g, '') ?? '';
      const amount = yenOnLine(afterLabel) ?? (/^[:：]?$/.test(afterLabel) ? yenOnLine(nextLine) : undefined);
      if (amount !== undefined) candidates.add(amount);
    });
    if (candidates.size === 1) return [...candidates][0];
    if (candidates.size > 1) return undefined;
  }
  return undefined;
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
  const lines = text.normalize('NFKC').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return { amount: findAmount(lines), date: findDate(lines), shopName: findShop(lines) };
}
