// Set these two values in your private Apps Script project before running setup.
const BANK_SENDER = '';
const PAIRING_KEY = '';
const WINDOW_MS = 24 * 60 * 60 * 1000;
const BATCH_LIMIT = 30;

function setup() {
  const sender = BANK_SENDER.trim().toLowerCase();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(sender)) throw new Error('通知メールの差出人アドレスを設定してください。');
  if (!/^[a-f0-9]{64}$/.test(PAIRING_KEY)) throw new Error('アプリで発行した接続キーを設定してください。');
  const account = Gmail.Users.getProfile('me').emailAddress.toLowerCase();
  const properties = PropertiesService.getScriptProperties();
  const previousSender = properties.getProperty('sender');
  properties.setProperties({
    sender,
    account,
    keyHash: digest(PAIRING_KEY),
    startAt: previousSender === sender ? properties.getProperty('startAt') || String(Date.now()) : String(Date.now()),
  });
  if (sender !== previousSender) properties.deleteProperty('scannedAt');
  ScriptApp.getProjectTriggers().filter(trigger => trigger.getHandlerFunction() === 'collectDebitNotices')
    .forEach(trigger => ScriptApp.deleteTrigger(trigger));
  ScriptApp.newTrigger('collectDebitNotices').timeBased().everyMinutes(5).create();
  collectDebitNotices();
}

function stop() {
  ScriptApp.getProjectTriggers().filter(trigger => trigger.getHandlerFunction() === 'collectDebitNotices')
    .forEach(trigger => ScriptApp.deleteTrigger(trigger));
  PropertiesService.getScriptProperties().deleteProperty('keyHash');
}

function collectDebitNotices() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  const properties = PropertiesService.getScriptProperties();
  try {
    const state = properties.getProperties();
    if (!state.keyHash) return;
    const through = Date.now();
    const startAt = Number(state.startAt);
    const since = Math.max(startAt, Number(state.scannedAt || startAt) - WINDOW_MS);
    const q = 'from:' + state.sender + ' after:' + Math.max(0, Math.floor(since / 1000) - 1);
    let pageToken;
    do {
      const page = Gmail.Users.Messages.list('me', { q, maxResults: 100, pageToken });
      for (const { id } of page.messages || []) {
        const key = 'notice:' + digest(state.account + '\n' + id);
        if (state[key]) continue;
        const message = Gmail.Users.Messages.get('me', id, { format: 'full' });
        const receivedAt = Number(message.internalDate);
        if (!Number.isFinite(receivedAt) || receivedAt < since || receivedAt > through) continue;
        if (!matchesSender(message.payload.headers, state.sender)) continue;
        const transaction = parseDebitNotice(bodyText(message.payload), receivedAt);
        const record = transaction ? { ...transaction, receivedAt } : { receivedAt, skipped: true };
        properties.setProperty(key, JSON.stringify(record));
      }
      pageToken = page.nextPageToken;
    } while (pageToken);

    // Acknowledged IDs remain through the re-scan window. Pending rows stay until the app saves them.
    for (const key of Object.keys(state).filter(key => key.startsWith('notice:'))) {
      const value = JSON.parse(state[key]);
      if ((value.done || value.skipped) && value.receivedAt < through - 2 * WINDOW_MS) properties.deleteProperty(key);
    }
    properties.setProperties({ scannedAt: String(through), scanFailed: '' });
  } catch {
    properties.setProperty('scanFailed', '1');
    throw new Error('Gmailの確認に失敗しました。Gmailの権限とスクリプトの実行履歴を確認してください。');
  } finally {
    lock.releaseLock();
  }
}

function doPost(event) {
  try {
    const raw = event?.postData?.contents;
    if (!raw || raw.length > 6000) return reply({ ok: false, error: 'invalid' });
    const request = JSON.parse(raw);
    if (typeof request.key !== 'string' || !/^[a-f0-9]{64}$/.test(request.key)) return reply({ ok: false, error: 'unauthorized' });
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(1500)) return reply({ ok: false, error: 'busy' });
    try {
      const properties = PropertiesService.getScriptProperties();
      const state = properties.getProperties();
      if (!sameDigest(digest(request.key), state.keyHash)) return reply({ ok: false, error: 'unauthorized' });
      if (!Array.isArray(request.ack) || request.ack.length > BATCH_LIMIT ||
          request.ack.some(id => typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id))) return reply({ ok: false, error: 'invalid' });

      const acknowledged = new Set(request.ack.map(id => 'notice:' + id));
      const rows = [];
      const saved = {};
      let skipped = 0;
      for (const key of Object.keys(state).filter(key => key.startsWith('notice:'))) {
        const value = JSON.parse(state[key]);
        if (value.skipped) skipped++;
        else if (!value.done) {
          if (acknowledged.has(key)) saved[key] = JSON.stringify({ done: true, receivedAt: value.receivedAt });
          else rows.push({ id: key.slice(7), amount: value.amount, date: value.date, shopName: value.shopName, receivedAt: value.receivedAt });
        }
      }
      if (Object.keys(saved).length) properties.setProperties(saved);
      rows.sort((a, b) => a.receivedAt - b.receivedAt);
      return reply({
        ok: true,
        transactions: rows.slice(0, BATCH_LIMIT),
        scannedAt: Number(state.scannedAt || 0),
        scanFailed: state.scanFailed === '1',
        skipped,
      });
    } finally {
      lock.releaseLock();
    }
  } catch {
    return reply({ ok: false, error: 'bridge' });
  }
}

function reply(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function digest(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value)
    .map(byte => (byte & 255).toString(16).padStart(2, '0')).join('');
}

function sameDigest(actual, expected) {
  if (!expected || expected.length !== actual.length) return false;
  let difference = 0;
  for (let i = 0; i < actual.length; i++) difference |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return difference === 0;
}

function matchesSender(headers, expected) {
  const header = name => (headers || []).find(part => part.name.toLowerCase() === name)?.value || '';
  const from = header('from').trim();
  const address = (from.match(/<([^<>]+)>\s*$/)?.[1] || from).toLowerCase();
  if (address !== expected) return false;
  const authentication = (headers || []).find(part => part.name.toLowerCase() === 'authentication-results' &&
    /^\s*mx\.google\.com\s*;/i.test(part.value))?.value || '';
  const domain = expected.split('@')[1];
  return authentication.split(';').some(part => {
    if (!/^\s*dmarc\s*=\s*pass\b/i.test(part)) return false;
    const verified = part.match(/\bheader\.from=([a-z0-9.-]+)/i)?.[1]?.toLowerCase();
    return verified === domain;
  });
}

function bodyText(payload) {
  const parts = [];
  function collect(part) {
    if (part.filename) return;
    if (part.body?.data && ['text/plain', 'text/html'].includes(part.mimeType)) parts.push(part);
    for (const child of part.parts || []) collect(child);
  }
  collect(payload);
  const part = parts.find(part => part.mimeType === 'text/plain') || parts.find(part => part.mimeType === 'text/html');
  if (!part || part.body.data.length > 300000) return '';
  const contentType = (part.headers || []).find(header => header.name.toLowerCase() === 'content-type')?.value || '';
  const charset = contentType.match(/\bcharset\s*=\s*"?([a-z0-9_-]+)/i)?.[1] || 'UTF-8';
  const text = Utilities.newBlob(Utilities.base64DecodeWebSafe(part.body.data)).getDataAsString(charset);
  if (part.mimeType === 'text/plain') return text;
  return text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\b[^>]*>|<\/(?:p|div|tr|li)>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&yen;/gi, '¥')
    .replace(/&#(?:x([0-9a-f]{1,6})|(\d{1,7}));/gi, (_, hex, dec) => {
      const point = hex ? Number.parseInt(hex, 16) : Number(dec);
      return point <= 0x10ffff ? String.fromCodePoint(point) : ' ';
    })
    .replace(/&amp;/gi, '&');
}

function parseDebitNotice(value, receivedAt) {
  const text = value.normalize('NFKC');
  if (!/三菱\s*UFJ[\s‐‑–—-]*VISA\s*デビット/i.test(text)) return null;
  if (!/ご利用がありました/.test(text) || /ご利用(?:の|を)?取消|取消金額|返金金額|ご利用のキャンセル|ご利用いただけません/.test(text)) return null;
  const amountLines = [...text.matchAll(/^[ \t]*ご利用金額[ \t]*\([ \t]*円[ \t]*\)[ \t]*:[ \t]*([\d,]+)[ \t]*円?[ \t]*\r?$/gm)];
  const merchantLines = [...text.matchAll(/^[ \t]*ご利用先[ \t]*:[ \t]*([^\r\n]+)$/gm)];
  if (amountLines.length !== 1 || merchantLines.length !== 1) return null;
  const rawAmount = amountLines[0][1];
  if (!/^(?:\d{1,9}|\d{1,3}(?:,\d{3}){1,2})$/.test(rawAmount)) return null;
  const amount = Number(rawAmount.replace(/,/g, ''));
  const shopName = merchantLines[0][1].trim().replace(/[ \t]+/g, ' ');
  if (!amount || !shopName || shopName.length > 100 || /[\u0000-\u001f\u007f]/.test(shopName)) return null;
  const dates = [...text.matchAll(/^[ \t]*ご?利用(?:日時|日)[ \t]*:[ \t]*(20\d{2})[/.年-](\d{1,2})[/.月-](\d{1,2})日?(?=[\s(]|$)/gm)];
  let date = Utilities.formatDate(new Date(receivedAt), 'Asia/Tokyo', 'yyyy-MM-dd');
  if (dates.length === 1) {
    const [, year, month, day] = dates[0];
    const iso = year + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0');
    const parsed = new Date(iso + 'T00:00:00Z');
    if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso) date = iso;
  }
  return { amount, date, shopName };
}
