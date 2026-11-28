import { DEMO_ACCOUNTS, DEMO_BUDGETS, DEMO_HOUSEHOLD, DEMO_PERIOD, DEMO_TRANSACTIONS } from '../lib/ledger/fixtures';
import { createLedgerSession, getLedgerSummary, listDemoTransactions } from '../lib/ledger/service';

const iterations = 20_000;

function baselineSummary() {
  const incomeCents = DEMO_TRANSACTIONS.filter((item) => item.type === 'income').reduce((total, item) => total + item.amountCents, 0);
  const expenseCents = DEMO_TRANSACTIONS.filter((item) => item.type === 'expense').reduce((total, item) => total + item.amountCents, 0);
  const categoryTotals = DEMO_BUDGETS.map(({ category, budgetCents }) => {
    const spentCents = DEMO_TRANSACTIONS.filter((item) => item.type === 'expense' && item.category === category).reduce(
      (total, item) => total + item.amountCents,
      0,
    );
    return { category, spentCents, budgetCents, remainingCents: budgetCents - spentCents };
  });
  return Object.freeze({
    household: DEMO_HOUSEHOLD,
    fictional: true as const,
    currency: 'USD' as const,
    disclaimer: 'Fictional demonstration only; not financial advice.',
    period: { ...DEMO_PERIOD },
    balances: DEMO_ACCOUNTS.map((account) => ({ ...account })),
    totalBalanceCents: DEMO_ACCOUNTS.reduce((total, account) => total + account.balanceCents, 0),
    incomeCents,
    expenseCents,
    netCashFlowCents: incomeCents - expenseCents,
    categoryTotals,
  });
}

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

function baselineRealDate(value: string) {
  if (!datePattern.test(value)) throw new Error('bad date');
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) throw new Error('bad date');
}

function baselineList() {
  const from = '2026-08-01';
  const to = '2026-08-31';
  baselineRealDate(from);
  baselineRealDate(to);
  const items = DEMO_TRANSACTIONS.filter((transaction) => transaction.type === 'expense' && transaction.date >= from && transaction.date <= to)
    .slice(0, 20)
    .map((item) => ({ ...item, status: 'posted' as const }));
  return Object.freeze({
    household: DEMO_HOUSEHOLD,
    fictional: true as const,
    resultCap: 20,
    count: items.length,
    items: items.map((item) => ({ ...item })),
  });
}

const draftInput = {
  type: 'expense' as const,
  amountCents: 100,
  category: 'Home' as const,
  merchant: 'Juniper Home Supply',
  date: '2026-08-27',
  accountLabel: 'Session-only draft',
  status: 'draft' as const,
  fictional: true as const,
};

function baselineDrafts(count: number) {
  let drafts: ReadonlyArray<typeof draftInput> = Object.freeze([]);
  for (let index = 0; index < count; index += 1) {
    const draft = Object.freeze({ ...draftInput, id: `demo-draft-${index + 1}` });
    drafts = Object.freeze([...drafts, draft]);
  }
  return drafts.map((draft) => ({ ...draft })).length;
}

function pushedDrafts(count: number) {
  const drafts: Array<typeof draftInput & { id: string }> = [];
  for (let index = 0; index < count; index += 1) {
    const draft = Object.freeze({ ...draftInput, id: `demo-draft-${index + 1}` });
    drafts.push(draft);
  }
  return drafts.map((draft) => ({ ...draft })).length;
}

function time(label: string, run: () => number, count = iterations) {
  let acc = 0;
  for (let index = 0; index < 200; index += 1) acc += run();
  const started = performance.now();
  for (let index = 0; index < count; index += 1) acc += run();
  const elapsed = performance.now() - started;
  const ns = (elapsed * 1_000_000) / count;
  process.stdout.write(`${label}: ${ns.toFixed(1)} ns/op\n`);
  if (acc === Number.MIN_SAFE_INTEGER) process.stdout.write('unused\n');
  return ns;
}

const summaryBefore = time('summary before', () => baselineSummary().totalBalanceCents);
const summaryAfter = time('summary after', () => getLedgerSummary().totalBalanceCents);
const listBefore = time('filtered list before', () => baselineList().count);
const listAfter = time('filtered list after', () =>
  listDemoTransactions({ type: 'expense', from: '2026-08-01', to: '2026-08-31', limit: 20 }).count,
);
const draftCount = 4_000;
const draftBefore = time('4000 draft appends before', () => baselineDrafts(draftCount), 20);
const draftAfter = time('4000 draft appends after', () => pushedDrafts(draftCount), 20);
const validated = time(
  '4000 validated creates',
  () => {
    const session = createLedgerSession();
    for (let index = 0; index < draftCount; index += 1) {
      session.createDemoEntry({
        type: draftInput.type,
        amountCents: draftInput.amountCents,
        category: draftInput.category,
        merchant: draftInput.merchant,
        date: draftInput.date,
      });
    }
    return session.listDrafts().length;
  },
  10,
);
process.stdout.write(`validated createDemoEntry: ${(validated / draftCount / 1000).toFixed(2)} us/create (includes parsing)\n`);

const report = (name: string, before: number, after: number) => {
  process.stdout.write(`${name} speedup: ${(before / after).toFixed(2)}x\n`);
};
report('summary', summaryBefore, summaryAfter);
report('filtered list', listBefore, listAfter);
report('draft append', draftBefore, draftAfter);
