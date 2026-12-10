import { useRef, useState, type ChangeEvent } from 'react';
import { useRouter } from 'expo-router';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { AppButton, Card, Header, Screen } from '@/components/ui';
import { colors } from '@/constants/theme';
import { useAppDatabase } from '@/lib/database-provider';
import { formatMoney, formatSignedMoney } from '@/lib/format';
import { parsePayPayCsv, type PayPayPreview } from '@/lib/paypay-csv';
import { WebDatabase } from '@/lib/web-database';

const pageSize = 30;
const downloadHelp = 'https://paypay.ne.jp/help/c0447/';
type Preview = PayPayPreview & { filename: string };
type Result = { imported: number; duplicate: number; month?: string };

export default function PayPayCsvScreen() {
  const db = useAppDatabase();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const working = useRef(false);
  const [busy, setBusy] = useState<'read' | 'save' | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [excluded, setExcluded] = useState(new Set<string>());
  const [limit, setLimit] = useState(pageSize);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');

  const read = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file || working.current || !(db instanceof WebDatabase)) return;
    working.current = true;
    setBusy('read');
    setPreview(null);
    setResult(null);
    setError('');
    setExcluded(new Set());
    setLimit(pageSize);
    try {
      if (file.size === 0 || file.size > 8 * 1024 * 1024) throw new Error('空のファイルは読み込めません。8 MB以下のCSVを選んでください。');
      const parsed = parsePayPayCsv(await file.text());
      const previous = db.payPayImportedIds();
      const entries = parsed.entries.filter(({ id }) => !previous.has(id));
      setPreview({ ...parsed, entries, filename: file.name, duplicates: parsed.duplicates + parsed.entries.length - entries.length });
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'CSVを読み込めませんでした。');
    } finally {
      working.current = false;
      setBusy(null);
    }
  };

  const selected = preview?.entries.filter(({ id }) => !excluded.has(id)) ?? [];
  const totals = selected.reduce((sum, { type, amount, refund }) => {
    if (refund) sum.refund += amount;
    else sum[type] += amount;
    return sum;
  }, { expense: 0, income: 0, refund: 0 });

  const save = async () => {
    if (working.current || !selected.length || !(db instanceof WebDatabase)) return;
    working.current = true;
    setBusy('save');
    setError('');
    try {
      const imported = await db.importPayPay(selected);
      setResult({ imported, duplicate: selected.length - imported, month: selected[0].date.slice(0, 7) });
      setPreview(null);
    } catch {
      setError('家計簿に保存できませんでした。保存先の空き容量を確認してから再試行してください。');
    } finally {
      working.current = false;
      setBusy(null);
    }
  };

  return (
    <Screen>
      <Header title="PayPay CSV取り込み" subtitle="取引履歴からまとめて登録" />
      <Card style={styles.section}>
        <Text style={styles.copy}>PayPayアプリでダウンロードしたCSVを選んでください。ファイルはこの端末で読み込みます。</Text>
        <input ref={input} type="file" accept=".csv,text/csv,application/csv" hidden onChange={event => void read(event)} />
        <AppButton title={busy === 'read' ? '読み込み中…' : 'CSVファイルを選ぶ'} onPress={() => input.current?.click()} disabled={busy !== null} />
        <Text accessibilityRole="link" onPress={() => void Linking.openURL(downloadHelp)} style={styles.link}>
          PayPayのダウンロード手順
        </Text>
      </Card>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {result ? (
        <Card style={styles.section}>
          <Text accessibilityRole="header" style={styles.title}>{result.imported}件を登録しました</Text>
          {result.duplicate ? <Text style={styles.copy}>登録済み {result.duplicate}件を除外しました。</Text> : null}
          <AppButton title="家計簿へ戻る" onPress={() => router.replace({ pathname: '/finance', params: { month: result.month } })} variant="secondary" />
        </Card>
      ) : null}
      {preview ? (
        <Card style={styles.section}>
          <Text accessibilityRole="header" style={styles.title}>取り込み内容を確認</Text>
          <Text style={styles.copy} numberOfLines={2}>{preview.filename}</Text>
          <Text style={styles.copy}>重複 {preview.duplicates}件・資金移動やポイント等 {preview.transfers}件・対象外 {preview.unsupported}件・読み取れない明細 {preview.invalid}件を除外</Text>
          {preview.entries.length ? (
            <>
              <Text style={styles.copy}>手入力やメールで登録済みの明細は、一覧で選択を外してください。</Text>
              <Text style={styles.total}>支出 {formatMoney(totals.expense)}　収入 {formatMoney(totals.income)}　返金 {formatMoney(totals.refund)}</Text>
              <AppButton title={busy === 'save' ? '保存中…' : `${selected.length}件を登録する`} onPress={() => void save()} disabled={busy !== null || !selected.length} />
              {preview.entries.slice(0, limit).map(entry => {
                const checked = !excluded.has(entry.id);
                const kind = entry.refund ? '返金' : entry.type === 'income' ? '収入' : '支出';
                const amount = formatSignedMoney(entry.amount, entry.refund ? 'income' : entry.type);
                return (
                  <Pressable key={entry.id} accessibilityRole="checkbox" accessibilityState={{ checked, disabled: busy !== null }}
                    accessibilityLabel={`${entry.shopName ?? entry.description} ${entry.date} ${kind} ${amount}`}
                    disabled={busy !== null} style={styles.row} onPress={() => {
                      setExcluded(previous => {
                        const next = new Set(previous);
                        if (next.has(entry.id)) next.delete(entry.id);
                        else next.add(entry.id);
                        return next;
                      });
                    }}>
                    <Text style={[styles.check, checked && styles.checked]}>{checked ? '✓' : ''}</Text>
                    <View style={styles.detail}>
                      <Text style={styles.merchant}>{entry.shopName ?? entry.description}</Text>
                      <Text style={styles.copy}>{entry.dateTime.slice(0, 16)}　{kind}</Text>
                    </View>
                    <Text style={styles.total}>{amount}</Text>
                  </Pressable>
                );
              })}
              {preview.entries.length > limit ? <AppButton title="次の明細を表示" onPress={() => setLimit(value => value + pageSize)} variant="secondary" disabled={busy !== null} /> : null}
            </>
          ) : <Text style={styles.copy}>今回登録できる新しい明細はありません。</Text>}
        </Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { marginBottom: 12 },
  title: { color: colors.ink, fontSize: 17, fontWeight: '800', marginBottom: 5 },
  copy: { color: colors.navy, fontSize: 13, lineHeight: 20, marginBottom: 5 },
  link: { color: colors.primary, fontWeight: '700', paddingVertical: 8 },
  error: { color: colors.danger, marginBottom: 10, lineHeight: 20 },
  total: { color: colors.ink, fontWeight: '800', fontSize: 13 },
  row: { minHeight: 54, flexDirection: 'row', gap: 10, alignItems: 'center', borderTopWidth: 1, borderColor: colors.line, paddingVertical: 7 },
  check: { width: 22, height: 22, borderRadius: 5, textAlign: 'center', lineHeight: 20, borderWidth: 1, borderColor: colors.muted },
  checked: { backgroundColor: colors.primary, color: colors.surface, borderColor: colors.primary },
  detail: { flex: 1, minWidth: 0 },
  merchant: { color: colors.ink, fontWeight: '700' },
});
