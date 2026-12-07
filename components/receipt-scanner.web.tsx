import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AppButton, Card } from '@/components/ui';
import { colors } from '@/constants/theme';
import { formatJapaneseDate } from '@/lib/date';
import { formatMoney } from '@/lib/format';
import type { ReceiptFields } from '@/lib/receipt-fields';
import { readReceipt } from '@/lib/receipt-ocr.web';

export function ReceiptScanner({ onApply }: { onApply: (fields: ReceiptFields) => void }) {
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [fields, setFields] = useState<ReceiptFields | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  const cancel = () => {
    active.current?.abort();
    active.current = null;
    setReading(false);
    setMessage('');
  };

  const selectImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file || active.current) return;
    setFields(null);
    setMessage('');
    setError('');
    if (file.size === 0 || file.size > 25 * 1024 * 1024 || (file.type && !/^image\/(?!svg)/i.test(file.type))) {
      setError('25 MB以下の写真を選んでください。');
      return;
    }

    const controller = new AbortController();
    active.current = controller;
    setReading(true);
    setProgress(0);
    try {
      const result = await readReceipt(file, controller.signal, setProgress);
      if (active.current !== controller) return;
      if (result.amount || result.date || result.shopName) setFields(result);
      else setError('読み取れる項目が見つかりませんでした。レシート全体が写るように撮り直してください。');
    } catch {
      if (active.current === controller) {
        setError('写真を読み取れませんでした。接続を確認するか、JPEGなど別の写真でお試しください。');
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setReading(false);
      }
    }
  };

  const apply = () => {
    if (!fields) return;
    onApply(fields);
    setFields(null);
    setMessage('読み取った項目を入力しました。内容を確認して保存してください。');
  };

  return (
    <Card style={styles.card}>
      <Text accessibilityRole="header" style={styles.title}>レシート読み取り</Text>
      <Text style={styles.copy}>写真は端末内で読み取ります。</Text>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(event) => void selectImage(event)} />
      <input ref={picker} type="file" accept="image/*" hidden onChange={(event) => void selectImage(event)} />
      {reading ? (
        <View>
          <Text accessibilityLiveRegion="polite" style={styles.status}>
            {progress > 0 ? '文字を読み取り中…' : '読み取りを準備中…'}
          </Text>
          <AppButton title="読み取りを中止" variant="ghost" onPress={cancel} />
        </View>
      ) : fields ? (
        <View>
          <Text style={styles.result}>合計金額　{fields.amount === undefined ? '読み取れませんでした' : formatMoney(fields.amount)}</Text>
          <Text style={styles.result}>日付　{fields.date ? formatJapaneseDate(fields.date) : '読み取れませんでした'}</Text>
          <Text style={styles.result}>店名　{fields.shopName ?? '読み取れませんでした'}</Text>
          <AppButton title="フォームに反映" onPress={apply} />
          <AppButton title="読み取り結果を破棄" variant="ghost" onPress={() => setFields(null)} />
        </View>
      ) : (
        <View style={styles.actions}>
          <AppButton title="レシートを撮る" variant="secondary" onPress={() => camera.current?.click()} />
          <AppButton title="写真を選ぶ" variant="ghost" onPress={() => picker.current?.click()} />
        </View>
      )}
      {message ? <Text accessibilityLiveRegion="polite" style={styles.copy}>{message}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 14, padding: 14 },
  title: { color: colors.ink, fontSize: 16, fontWeight: '800' },
  copy: { color: colors.navy, fontSize: 13, lineHeight: 20, marginTop: 5 },
  status: { color: colors.navy, marginTop: 10 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  result: { color: colors.ink, marginTop: 8, fontSize: 14, lineHeight: 20 },
  error: { color: colors.danger, marginTop: 7, lineHeight: 20 },
});
