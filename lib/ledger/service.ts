import {
  DEMO_ACCOUNTS,
  DEMO_BUDGETS,
  DEMO_HOUSEHOLD,
  DEMO_PERIOD,
  DEMO_TRANSACTIONS,
} from './fixtures';
import {
  LEDGER_CATEGORIES,
  type DemoDraft,
  type DemoEntryInput,
  type LedgerCategory,
  type PostedLedgerTransaction,
  type TransactionFilters,
  type TransactionType,
} from './types';

const MAX_RESULT_LIMIT = 20;
const DEFAULT_RESULT_LIMIT = 10;
const MAX_AMOUNT_CENTS = 1_000_000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const EXTERNAL_PATTERN = /(?:https?:\/\/|www\.|@|mailto:|file:|post|publish|upload|send|email)/i;
const ACCOUNT_LIKE_PATTERN = /\b\d{8,}\b/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const assertNoUnexpectedFields = (input: Record<string, unknown>, allowed: ReadonlyArray<string>) => {
  const unexpected = Object.keys(input).find((key) => !allowed.includes(key));
  if (unexpected) throw new Error(`Unexpected field: ${unexpected}`);
};

const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isLeapYear(year: number) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function assertDate(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
    throw new Error(`${label} must be an ISO date`);
  }
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const maxDay = month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month] ?? 0;
  if (day < 1 || day > maxDay) {
    throw new Error(`${label} must be a real date`);
  }
}

function assertCategory(value: unknown): asserts value is LedgerCategory {
  if (!LEDGER_CATEGORIES.includes(value as LedgerCategory)) {
    throw new Error('Category must be one of the fictional demo categories');
  }
}

function assertType(value: unknown): asserts value is TransactionType {
  if (value !== 'income' && value !== 'expense') {
    throw new Error('Type must be income or expense');
  }
}

export const parseTransactionFilters = (input: unknown): TransactionFilters => {
  if (!isRecord(input)) throw new Error('Filters must be an object');
  assertNoUnexpectedFields(input, ['from', 'to', 'category', 'type', 'limit']);
  if (input.from !== undefined) assertDate(input.from, 'from');
  if (input.to !== undefined) assertDate(input.to, 'to');
  if (input.from && input.to && input.from > input.to) {
    throw new Error('Invalid date range: from must not be after to');
  }
  if (input.category !== undefined) assertCategory(input.category);
  if (input.type !== undefined) assertType(input.type);
  const limit = input.limit;
  if (limit !== undefined && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_RESULT_LIMIT)) {
    throw new Error(`Limit must be an integer from 1 to ${MAX_RESULT_LIMIT}`);
  }
  return {
    ...(input.from ? { from: input.from } : {}),
    ...(input.to ? { to: input.to } : {}),
    ...(input.category ? { category: input.category } : {}),
    ...(input.type ? { type: input.type } : {}),
    ...(limit ? { limit } : {}),
  };
};

export const parseDemoEntry = (input: unknown): DemoEntryInput => {
  if (!isRecord(input)) throw new Error('Demo entry must be an object');
  assertNoUnexpectedFields(input, ['type', 'amountCents', 'category', 'merchant', 'date', 'note']);
  assertType(input.type);
  assertCategory(input.category);
  assertDate(input.date, 'date');
  const amountCents = input.amountCents;
  if (typeof amountCents !== 'number' || !Number.isInteger(amountCents) || amountCents < 1 || amountCents > MAX_AMOUNT_CENTS) {
    throw new Error('Amount must be a positive integer no greater than 1000000 cents');
  }
  if (typeof input.merchant !== 'string' || input.merchant.trim().length < 2 || input.merchant.trim().length > 60) {
    throw new Error('Merchant must contain 2 to 60 characters');
  }
  if (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > 120)) {
    throw new Error('Note must contain no more than 120 characters');
  }
  const text = `${input.merchant} ${input.note ?? ''}`;
  if (EXTERNAL_PATTERN.test(text)) throw new Error('External URLs, addresses, and targets are not allowed');
  if (ACCOUNT_LIKE_PATTERN.test(text)) throw new Error('Account-like identifiers are not allowed');
  return {
    type: input.type,
    amountCents,
    category: input.category,
    merchant: input.merchant.trim(),
    date: input.date,
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
  };
};

const POSTED_TRANSACTIONS: ReadonlyArray<PostedLedgerTransaction> = Object.freeze(
  DEMO_TRANSACTIONS.map((item) => Object.freeze({ ...item, status: 'posted' as const })),
);

function computeLedgerSummary() {
  let incomeCents = 0;
  let expenseCents = 0;
  const spentByCategory = new Map<LedgerCategory, number>();
  for (const item of DEMO_TRANSACTIONS) {
    switch (item.type) {
      case 'income':
        incomeCents += item.amountCents;
        break;
      case 'expense':
        expenseCents += item.amountCents;
        spentByCategory.set(item.category, (spentByCategory.get(item.category) ?? 0) + item.amountCents);
        break;
      default: {
        const unexpected: never = item.type;
        throw new Error(`Unexpected transaction type: ${String(unexpected)}`);
      }
    }
  }
  let totalBalanceCents = 0;
  const balances = DEMO_ACCOUNTS.map((account) => {
    totalBalanceCents += account.balanceCents;
    return Object.freeze({ label: account.label, balanceCents: account.balanceCents });
  });
  const categoryTotals = DEMO_BUDGETS.map(({ category, budgetCents }) => {
    const spentCents = spentByCategory.get(category) ?? 0;
    return Object.freeze({
      category,
      spentCents,
      budgetCents,
      remainingCents: budgetCents - spentCents,
    });
  });
  return Object.freeze({
    household: DEMO_HOUSEHOLD,
    fictional: true as const,
    currency: 'USD' as const,
    disclaimer: 'Fictional demonstration only; not financial advice.',
    period: Object.freeze({ ...DEMO_PERIOD }),
    balances: Object.freeze(balances),
    totalBalanceCents,
    incomeCents,
    expenseCents,
    netCashFlowCents: incomeCents - expenseCents,
    categoryTotals: Object.freeze(categoryTotals),
  });
}

const LEDGER_SUMMARY = computeLedgerSummary();

export const listDemoTransactions = (rawFilters: unknown = {}) => {
  const filters = parseTransactionFilters(rawFilters);
  const limit = filters.limit ?? DEFAULT_RESULT_LIMIT;
  const items: PostedLedgerTransaction[] = [];
  for (const transaction of POSTED_TRANSACTIONS) {
    if (filters.from && transaction.date < filters.from) continue;
    if (filters.to && transaction.date > filters.to) continue;
    if (filters.category && transaction.category !== filters.category) continue;
    if (filters.type && transaction.type !== filters.type) continue;
    items.push(transaction);
    if (items.length === limit) break;
  }
  return Object.freeze({
    household: DEMO_HOUSEHOLD,
    fictional: true as const,
    resultCap: MAX_RESULT_LIMIT,
    count: items.length,
    items: Object.freeze(items),
  });
};

export const getLedgerSummary = () => LEDGER_SUMMARY;

export const createLedgerSession = () => {
  const drafts: DemoDraft[] = [];
  let sequence = 0;
  return Object.freeze({
    createDemoEntry(rawInput: unknown): DemoDraft {
      const input = parseDemoEntry(rawInput);
      sequence += 1;
      const draft: DemoDraft = Object.freeze({
        ...input,
        id: `demo-draft-${sequence}`,
        accountLabel: 'Session-only draft',
        status: 'draft',
        fictional: true,
      });
      drafts.push(draft);
      return { ...draft };
    },
    listDrafts(): ReadonlyArray<DemoDraft> {
      return drafts.map((draft) => ({ ...draft }));
    },
    reset(): void {
      drafts.length = 0;
      sequence = 0;
    },
  });
};
