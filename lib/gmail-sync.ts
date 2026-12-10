import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import type { DatabaseLike } from '@/lib/database';
import { isEmailExpense, type EmailExpense } from '@/lib/email-expense';
import { WebDatabase } from '@/lib/web-database';

export const gmailConnectionKey = 'life-manager.gmail-connection.v1';
const statusKey = 'life-manager.gmail-status.v1';
const changedEvent = 'life-manager:email-expenses';
export const gmailIntervalMs = 5 * 60 * 1000;

export type GmailConnection = { url: string; key: string };
export type GmailStatus = { checkedAt: number; scannedAt: number; skipped: number; scanFailed: boolean; imported: number; error?: string };
type BridgeReply = { transactions: EmailExpense[]; scannedAt: number; scanFailed: boolean; skipped: number };

export function isGmailUrl(value: string) {
  return /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,180}\/exec$/.test(value);
}

function readStored<T>(key: string): T | null {
  try {
    return typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(key) || 'null') as T | null : null;
  } catch {
    return null;
  }
}

export const getGmailConnection = () => readStored<GmailConnection>(gmailConnectionKey);
export const getGmailStatus = () => readStored<GmailStatus>(statusKey);
export const storeGmailConnection = (value: GmailConnection) => localStorage.setItem(gmailConnectionKey, JSON.stringify(value));
export function disconnectGmail() {
  localStorage.removeItem(gmailConnectionKey);
  localStorage.removeItem(statusKey);
}

const errorMessages: Record<string, string> = {
  unauthorized: '接続キーが一致しません。Google側で setup を実行してから接続してください。',
  busy: 'Google側でメールを確認中です。少し待って再試行してください。',
  deployment: 'ウェブアプリを開けません。URLとApps Scriptのデプロイ設定を確認してください。',
};

async function requestBatch(connection: GmailConnection, ack: string[]): Promise<BridgeReply> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 16_000);
  try {
    const response = await fetch('/api/gmail-bridge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...connection, ack }),
      cache: 'no-store',
      signal: controller.signal,
    });
    const result = await response.json();
    if (!response.ok || result?.ok !== true) {
      throw new Error(errorMessages[result?.error] || 'Gmail連携先へ接続できませんでした。');
    }
    if (!Array.isArray(result.transactions) || result.transactions.length > 30 ||
        !result.transactions.every(isEmailExpense) || !Number.isFinite(result.scannedAt) ||
        typeof result.scanFailed !== 'boolean' || !Number.isSafeInteger(result.skipped)) {
      throw new Error('連携の応答を読み取れませんでした。');
    }
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (Object.values(errorMessages).includes(message) || message === '連携の応答を読み取れませんでした。') throw error;
    throw new Error('Gmail連携先へ接続できませんでした。通信状態とURLを確認してください。');
  } finally {
    clearTimeout(timer);
  }
}

export async function connectGmail(connection: GmailConnection) {
  if (!isGmailUrl(connection.url) || !/^[a-f0-9]{64}$/.test(connection.key)) throw new Error('ウェブアプリURLと接続キーを確認してください。');
  await requestBatch(connection, []);
  storeGmailConnection(connection);
}

let running: Promise<GmailStatus | null> | null = null;
export function syncGmail(db: DatabaseLike): Promise<GmailStatus | null> {
  if (!(db instanceof WebDatabase)) return Promise.resolve(null);
  if (running) return running;
  const connection = getGmailConnection();
  if (!connection) return Promise.resolve(null);
  const stillConnected = () => {
    const current = getGmailConnection();
    return current?.key === connection.key && current?.url === connection.url;
  };

  running = (async () => {
    const status: GmailStatus = { checkedAt: Date.now(), scannedAt: 0, scanFailed: false, skipped: 0, imported: 0 };
    let ack: string[] = [];
    try {
      for (let batch = 0; batch < 8; batch++) {
        if (!stillConnected()) return null;
        const result = await requestBatch(connection, ack);
        if (!stillConnected()) return null;
        status.scannedAt = result.scannedAt;
        status.scanFailed = result.scanFailed;
        status.skipped = result.skipped;
        if (result.transactions.length === 0) break;
        status.imported += await db.importEmailExpenses(result.transactions);
        ack = result.transactions.map(row => row.id);
      }
    } catch (error) {
      status.error = error instanceof Error ? error.message : '同期できませんでした。';
    }
    if (!stillConnected()) return null;
    try { localStorage.setItem(statusKey, JSON.stringify(status)); } catch { /* Keep the current status even if it cannot be cached. */ }
    window.dispatchEvent(new CustomEvent(changedEvent, { detail: status }));
    return status;
  })().finally(() => { running = null; });
  return running;
}

export function useGmailRefresh(onChanged: () => void) {
  useFocusEffect(useCallback(() => {
    if (typeof document === 'undefined') return;
    const refresh = (event: Event) => {
      if ((event as CustomEvent<GmailStatus>).detail?.imported) onChanged();
    };
    window.addEventListener(changedEvent, refresh);
    return () => window.removeEventListener(changedEvent, refresh);
  }, [onChanged]));
}
