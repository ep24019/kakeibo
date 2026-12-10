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
  const totalCamera = useRef<HTMLInputElement>(null);
  const totalPicker = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [fields, setFields] = useState<ReceiptFields | null>(null);
  const [closeUp, setCloseUp] = useState(false);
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

  const selectImage = async (event: ChangeEvent<HTMLInputElement>, totalOnly = false) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file || active.current) return;
    if (!totalOnly) setFields(null);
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
      const result = await readReceipt(file, controller.signal, setProgress, totalOnly);
      if (active.current !== controller) return;
      if (totalOnly) {
        if (result.amount !== undefined) {
          const amount = result.amount;
          setFields((previous) => ({ ...previous, amount }));
          setCloseUp(false);
        } else {
          setError('合計金額を読み取れませんでした。金額の行だけが大きく写るようにお試しください。');
        }
      } else if (result.amount || result.date || result.shopName) {
        setFields(result);
      } else {
        setError('読み取れる項目が見つかりませんでした。撮り直すか、合計欄だけを読み取ってください。');
      }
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
      <input ref={totalCamera} type="file" accept="image/*" capture="environment" hidden onChange={(event) => void selectImage(event, true)} />
      <input ref={totalPicker} type="file" accept="image/*" hidden onChange={(event) => void selectImage(event, true)} />
      {reading ? (
        <View>
          <Text accessibilityLiveRegion="polite" style={styles.status}>
            {progress > 0 ? '文字を読み取り中…' : '読み取りを準備中…'}
          </Text>
          <AppButton title="読み取りを中止" variant="ghost" onPress={cancel} />
        </View>
      ) : closeUp ? (
        <View>
          <Text style={styles.copy}>「合計」とその金額の行が大きく写るように撮影してください。</Text>
          <View style={styles.actions}>
            <AppButton title="合計欄を撮る" variant="secondary" onPress={() => totalCamera.current?.click()} />
            <AppButton title="合計欄の写真を選ぶ" variant="ghost" onPress={() => totalPicker.current?.click()} />
            <AppButton title="戻る" variant="ghost" onPress={() => { setCloseUp(false); setError(''); }} />
          </View>
        </View>
      ) : fields ? (
        <View>
          <Text style={styles.result}>合計金額　{fields.amount === undefined ? '読み取れませんでした' : formatMoney(fields.amount)}</Text>
          <Text style={styles.result}>日付　{fields.date ? formatJapaneseDate(fields.date) : '読み取れませんでした'}</Text>
          <Text style={styles.result}>店名　{fields.shopName ?? '読み取れませんでした'}</Text>
          <AppButton title="フォームに反映" onPress={apply} />
          {fields.amount === undefined ? <AppButton title="合計欄だけ読み取る" variant="secondary" onPress={() => setCloseUp(true)} /> : null}
          <AppButton title="読み取り結果を破棄" variant="ghost" onPress={() => { setFields(null); setError(''); }} />
        </View>
      ) : (
        <View style={styles.actions}>
          <AppButton title="レシートを撮る" variant="secondary" onPress={() => camera.current?.click()} />
          <AppButton title="写真を選ぶ" variant="ghost" onPress={() => picker.current?.click()} />
          <AppButton title="合計欄だけ読み取る" variant="ghost" onPress={() => { setCloseUp(true); setError(''); }} />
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
