const PLAIN_DECIMAL = /^(?:\d+\.?\d*|\.\d+)$/;

export function dollarsToCents(amount: string): number {
  const trimmed = amount.trim();
  if (!PLAIN_DECIMAL.test(trimmed)) {
    throw new Error('Amount must be a positive dollar amount');
  }
  const [wholePart, fracPart = ''] = trimmed.split('.');
  const dollars = BigInt(wholePart === '' ? '0' : wholePart);
  const digits = `${fracPart}000`.slice(0, 3);
  let cents = dollars * BigInt(100) + BigInt(digits.slice(0, 2));
  if (digits.charAt(2) >= '5') cents += BigInt(1);
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Amount must be a positive dollar amount');
  }
  return Number(cents);
}
