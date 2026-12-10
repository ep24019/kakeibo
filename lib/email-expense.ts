export type EmailExpense = { id: string; amount: number; date: string; shopName: string };

export function isEmailExpense(x: unknown): x is EmailExpense {
  if (!x || typeof x !== 'object') return false;
  const { id, amount, date, shopName } = x as Partial<EmailExpense>;
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) || typeof amount !== 'number' ||
      !Number.isSafeInteger(amount) || amount < 1 || amount > 999_999_999 ||
      typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      typeof shopName !== 'string' || !shopName.trim() || shopName.length > 100) return false;
  const parsed = new Date(date + 'T00:00:00Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}
