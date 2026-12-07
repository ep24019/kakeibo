import { useRef, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { AppButton, Card } from '@/components/ui';
import { colors } from '@/constants/theme';

type Props = {
  title: string;
  message?: string;
  onCancel: () => void;
  onDelete: () => Promise<void>;
  onDeleted: () => void;
};

export function DeleteConfirmation({ title, message, onCancel, onDelete, onDeleted }: Props) {
  const pending = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  const cancel = () => {
    if (!pending.current) onCancel();
  };

  const confirm = async () => {
    if (pending.current) return;
    pending.current = true;
    setDeleting(true);
    setError('');
    try {
      await onDelete();
    } catch {
      pending.current = false;
      setDeleting(false);
      setError('削除できませんでした。もう一度お試しください。');
      return;
    }
    onCancel();
    onDeleted();
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={cancel}>
      <View style={styles.overlay} accessibilityViewIsModal>
        <Card style={styles.dialog}>
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          {message ? <Text style={styles.message}>{message}</Text> : null}
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          <AppButton title={deleting ? '削除中…' : '削除する'} onPress={() => void confirm()} variant="danger" disabled={deleting} />
          <AppButton title="キャンセル" onPress={cancel} variant="secondary" disabled={deleting} />
        </Card>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, padding: 20, justifyContent: 'center', alignItems: 'center', backgroundColor: '#15233B66' },
  dialog: { width: '100%', maxWidth: 400 },
  title: { color: colors.ink, fontSize: 18, fontWeight: '800', marginBottom: 8 },
  message: { color: colors.ink, lineHeight: 21, marginBottom: 10 },
  error: { color: colors.danger, marginBottom: 10 },
});
