import { useState } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { AppButton, Card, Field, Header, Screen } from '@/components/ui';
import { colors } from '@/constants/theme';
import { useAppDatabase } from '@/lib/database-provider';
import { connectGmail, disconnectGmail, getGmailConnection, getGmailStatus, syncGmail } from '@/lib/gmail-sync';

function makeKey() {
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export default function GmailScreen() {
  const db = useAppDatabase();
  const [connection, setConnection] = useState(getGmailConnection);
  const [status, setStatus] = useState(getGmailStatus);
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await action(); }
    catch (issue) { setError(issue instanceof Error ? issue.message : '操作を完了できませんでした。'); }
    finally { setBusy(false); }
  };
  const check = async () => setStatus(await syncGmail(db));
  const connect = () => void run(async () => {
    const next = { url: url.trim(), key: key.trim() };
    await connectGmail(next);
    setConnection(next);
    setKey('');
    await check();
  });
  const disconnect = () => {
    disconnectGmail();
    setConnection(null);
    setStatus(null);
    setUrl('');
    setError('');
  };
  const copy = () => void run(async () => {
    const next = key || makeKey();
    setKey(next);
    try { await navigator.clipboard.writeText(next); }
    catch { setError('下の欄から接続キーを選択してコピーしてください。'); }
  });

  return (
    <Screen>
      <Header title="Gmail連携" subtitle="三菱UFJ VISAデビットの支出を自動で記録" />
      {Platform.OS !== 'web' ? <Text>Web版から設定してください。</Text> : connection ? (
        <Card>
          <Text style={styles.title}>接続済み</Text>
          <Text style={styles.copy}>アプリを開いたときと、表示中は約5分ごとに新着を同期します。</Text>
          {status?.scannedAt ? <Text style={styles.copy}>Gmailの最終確認 {new Date(status.scannedAt).toLocaleString('ja-JP')}</Text> : null}
          {status && !status.error ? <Text style={styles.copy}>前回の同期で {status.imported} 件を登録しました。</Text> : null}
          {status?.skipped ? <Text style={styles.copy}>直近に形式を判別できなかった通知 {status.skipped} 件</Text> : null}
          {status?.scanFailed ? <Text style={styles.error}>Google側のメール確認に失敗しています。Apps Scriptの実行履歴を確認してください。</Text> : null}
          {status?.error ? <Text style={styles.error}>{status.error}</Text> : null}
          <AppButton title={busy ? '同期中…' : '今すぐ同期'} onPress={() => void run(check)} disabled={busy} />
          <AppButton title="この端末の接続を解除" onPress={disconnect} variant="secondary" disabled={busy} />
          <Text style={styles.copy}>Google側の定期確認を止めるには Apps Script で stop を実行してください。</Text>
        </Card>
      ) : (
        <Card>
          <Text style={styles.title}>初回設定</Text>
          <Text style={styles.copy}>Google側で通知を確認し、金額・日付・利用先をこの端末に取り込みます。利用日の記載がない場合は日本時間の受信日で登録します。</Text>
          <Text style={styles.copy}>連携する端末は1台を想定しています。</Text>
          <Text style={styles.copy}>1. 接続キーを生成します。Googleのパスワードは入力しないでください。</Text>
          <AppButton title="接続キーを生成・コピー" onPress={copy} variant="secondary" disabled={busy} />
          <Field label="接続キー" value={key} onChangeText={setKey} autoCapitalize="none" autoCorrect={false} />
          <Text style={styles.copy}>2. 通知を受け取るGoogleアカウントでセットアップ手順に沿って、Apps Scriptを設定します。</Text>
          <AppButton title="Gmailのセットアップ手順" onPress={() => void Linking.openURL(window.location.origin + '/gmail-setup/guide.html')} variant="secondary" />
          <Text style={styles.copy}>3. デプロイで発行された「ウェブアプリURL」を入力します。</Text>
          <Field label="ウェブアプリURL" value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
          <AppButton title={busy ? '接続中…' : 'Gmailに接続'} onPress={connect} disabled={busy || !key.trim() || !url.trim()} />
        </Card>
      )}
      {error ? <View><Text accessibilityRole="alert" style={styles.error}>{error}</Text></View> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: '800', color: colors.ink, marginBottom: 6 },
  copy: { color: colors.navy, fontSize: 13, lineHeight: 21, marginVertical: 5 },
  error: { color: colors.danger, marginVertical: 10, lineHeight: 21 },
});
