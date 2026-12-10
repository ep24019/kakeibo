import type { TransactionType } from '@/types/models';

export type PayPayEntry = {
  id: string;
  date: string;
  dateTime: string;
  amount: number;
  shopName: string | null;
  type: TransactionType;
  refund: boolean;
  description: string;
};

export type PayPayPreview = {
  entries: PayPayEntry[];
  duplicates: number;
  transfers: number;
  unsupported: number;
  invalid: number;
};

const headers = ['取引日', '出金金額(円)', '入金金額(円)', '取引内容', '取引先', '取引番号'] as const;
const maxRecords = 20_000;

function csvRecords(text: string) {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let closedQuote = false;
  const finishField = () => {
    record.push(field);
    field = '';
    closedQuote = false;
  };
  const finishRecord = () => {
    finishField();
    if (record.some(value => value.trim())) records.push(record);
    if (records.length > maxRecords + 1) throw new Error('2万件を超えています。期間を分けてダウンロードしてください。');
    record = [];
  };
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
        closedQuote = true;
      } else {
        field += char;
      }
    } else if (char === ',') {
      finishField();
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      finishRecord();
    } else if (char === '"' && !field && !closedQuote) {
      quoted = true;
    } else {
      if (closedQuote || char === '"') throw new Error('CSVの引用符が正しくありません。PayPayからダウンロードした元のファイルを選んでください。');
      field += char;
    }
  }
  if (quoted) throw new Error('CSVの終わりが途中で切れています。ファイルを再ダウンロードしてください。');
  finishRecord();
  return records;
}

function parseYen(value: string) {
  const normalized = value.normalize('NFKC').trim();
  if (!normalized || /^[-−–—]$/.test(normalized)) return 0;
  const digits = normalized.replace(/^¥\s*/, '').replace(/\s*円$/, '');
  if (!/^(?:\d{1,9}|\d{1,3}(?:,\d{3}){1,2})$/.test(digits)) return null;
  return Number(digits.replaceAll(',', ''));
}

function parseDateTime(value: string) {
  const match = value.normalize('NFKC').trim().match(/^(20\d{2})[/-](\d{1,2})[/-](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!match) return null;
  const [, year, month, day, hour = '00', minute = '00', second = '00'] = match;
  if (+hour > 23 || +minute > 59 || +second > 59) return null;
  const date = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
  const parsed = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return null;
  return { date, dateTime: date + ' ' + [hour.padStart(2, '0'), minute, second].join(':') };
}

function classify(description: string) {
  const value = description.normalize('NFKC').replace(/\s/g, '');
  if (/^(チャージ(?:取[り]?消[し]?)?|銀行口座への出金|出金|残高チャージ|ポイント(?:獲得|付与)|PayPayポイント|資産運用)$/.test(value)) return 'transfer';
  if (/^(返金|支払いの返金|支払い返金|払い戻し)$/.test(value)) return 'refund';
  if (/^(支払い(?:完了)?|請求書払い|寄付|送金(?:\(譲渡\))?|譲渡|送る)$/.test(value)) return 'expense';
  if (/^(受け取り(?:完了)?|受取(?:完了)?|給与(?:受取|受け取り)?|PayPay給与受取)$/.test(value)) return 'income';
  return 'unsupported';
}

export function parsePayPayCsv(text: string): PayPayPreview {
  const [head = [], ...records] = csvRecords(text);
  const normalized = head.map(value => value.normalize('NFKC').replace(/\s/g, ''));
  const columns = headers.map(header => normalized.indexOf(header));
  if (columns.includes(-1) || headers.some(header => normalized.indexOf(header) !== normalized.lastIndexOf(header))) {
    throw new Error('PayPayの取引履歴CSVを選んでください。取引日、入出金金額、取引内容、取引先、取引番号の列が必要です。');
  }

  const entries = new Map<string, PayPayEntry>();
  const conflicting = new Set<string>();
  let duplicates = 0;
  let transfers = 0;
  let unsupported = 0;
  let invalid = 0;
  for (const record of records) {
    if (record.length !== head.length) { invalid++; continue; }
    const [timestamp, out, incoming, label, merchant, transactionNumber] = columns.map(index => record[index].trim());
    const kind = classify(label);
    if (kind === 'transfer') { transfers++; continue; }
    if (kind === 'unsupported') { unsupported++; continue; }

    const refund = kind === 'refund';
    const date = parseDateTime(timestamp);
    const debit = parseYen(out);
    const credit = parseYen(incoming);
    const amount = kind === 'expense' ? debit : credit;
    const otherAmount = kind === 'expense' ? credit : debit;
    const code = transactionNumber.normalize('NFKC');
    if (!date || !amount || otherAmount !== 0 || !/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(code) || merchant.length > 200) {
      invalid++;
      continue;
    }
    // Keep the identifier as text. An explicit refund may use the same number as its payment.
    const id = (refund ? 'refund:' : 'transaction:') + code;
    if (conflicting.has(id)) { invalid++; continue; }
    const entry: PayPayEntry = {
      id, ...date, amount, type: kind === 'income' ? 'income' : 'expense', refund,
      shopName: merchant.replace(/\s+/g, ' ') || null, description: label,
    };
    const previous = entries.get(id);
    if (previous && (previous.dateTime !== entry.dateTime || previous.amount !== entry.amount || previous.type !== entry.type)) {
      entries.delete(id);
      conflicting.add(id);
      invalid += 2;
      continue;
    }
    if (previous) duplicates++;
    else entries.set(id, entry);
  }
  return { entries: [...entries.values()].sort((a, b) => b.dateTime.localeCompare(a.dateTime)), duplicates, transfers, unsupported, invalid };
}
