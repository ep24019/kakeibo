import { useEffect, useState } from 'react';
import { ActivityIndicator, Text } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAppDatabase } from '@/lib/database-provider';
import { colors } from '@/constants/theme';
import { deleteTransaction, getTransaction } from '@/lib/db';
import type { Transaction } from '@/types/models';
import { TransactionForm } from '@/components/forms';
import { DeleteConfirmation } from '@/components/delete-confirmation';

export default function EditTransactionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useAppDatabase();
  const router = useRouter();
  const [transaction, setTransaction] = useState<Transaction | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => { void getTransaction(db, Number(id)).then(setTransaction).finally(() => setLoading(false)); }, [db, id]);
  if (loading) return <ActivityIndicator style={{ flex: 1 }} color={colors.primary} />;
  if (!transaction) return <Text>収支が見つかりません。</Text>;
  return <>
    <TransactionForm initial={transaction} onDelete={() => setConfirming(true)} />
    {confirming ? <DeleteConfirmation
      title="この収支を削除しますか？"
      onCancel={() => setConfirming(false)}
      onDelete={() => deleteTransaction(db, transaction.id)}
      onDeleted={() => router.replace('/finance')}
    /> : null}
  </>;
}
