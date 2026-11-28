import { describe, expect, it } from 'vitest';

import { DEMO_ACCOUNTS, DEMO_BUDGETS, DEMO_TRANSACTIONS } from '../../lib/ledger/fixtures';
import { createLedgerSession, getLedgerSummary, listDemoTransactions } from '../../lib/ledger/service';
import { LEDGER_CATEGORIES, type LedgerCategory, type TransactionType } from '../../lib/ledger/types';

/**
 * Invariants of the fictional ledger. Each case is an executable proof or a
 * recorded counterexample. Balance reconciliation is an explicit non-goal
 * (docs/PRIVACY-ARCHITECTURE.md). Defects in cent rounding and target-word
 * matching were introduced in a7f07233df48b4fdcd3816a05aceea93c84849cb and are
 * covered by tests/unit/ledger-bug-properties.test.ts.
 */

const summary = getLedgerSummary();

function sum(values: ReadonlyArray<number>) {
  return values.reduce((total, value) => total + value, 0);
}

describe('proven ledger invariants', () => {
  it('keeps cash-flow, balances, and category totals in exact integer cents', () => {
    const income = sum(DEMO_TRANSACTIONS.filter((item) => item.type === 'income').map((item) => item.amountCents));
    const expense = sum(DEMO_TRANSACTIONS.filter((item) => item.type === 'expense').map((item) => item.amountCents));
    const spentByCategory = new Map<LedgerCategory, number>();
    for (const item of DEMO_TRANSACTIONS) {
      if (item.type !== 'expense') continue;
      spentByCategory.set(item.category, (spentByCategory.get(item.category) ?? 0) + item.amountCents);
    }

    expect(summary.incomeCents).toBe(income);
    expect(summary.expenseCents).toBe(expense);
    expect(summary.netCashFlowCents).toBe(income - expense);
    expect(income + expense).toBe(sum(DEMO_TRANSACTIONS.map((item) => item.amountCents)));
    expect(summary.totalBalanceCents).toBe(sum(DEMO_ACCOUNTS.map((account) => account.balanceCents)));
    expect(summary.categoryTotals.map((row) => row.category)).toEqual(DEMO_BUDGETS.map((row) => row.category));
    for (const row of summary.categoryTotals) {
      expect(row.spentCents).toBe(spentByCategory.get(row.category) ?? 0);
      expect(row.remainingCents + row.spentCents).toBe(row.budgetCents);
    }
    expect(sum(summary.categoryTotals.map((row) => row.spentCents))).toBe(expense);
    expect(DEMO_TRANSACTIONS.every((item) => Number.isInteger(item.amountCents) && item.amountCents > 0)).toBe(true);
  });

  it('returns a capped in-order page for every filter in the fixture domain', () => {
    const dates = [undefined, '2026-08-01', '2026-08-14', '2026-08-20', '2026-08-27', '2026-08-31'];
    const categories: Array<LedgerCategory | undefined> = [undefined, ...LEDGER_CATEGORIES];
    const types: Array<TransactionType | undefined> = [undefined, 'income', 'expense'];
    const limits = [undefined, 1, 3, 8, 10, 20];
    const failures: string[] = [];

    for (const from of dates) {
      for (const to of dates) {
        if (from && to && from > to) continue;
        for (const category of categories) {
          for (const type of types) {
            for (const limit of limits) {
              const filters = {
                ...(from ? { from } : {}),
                ...(to ? { to } : {}),
                ...(category ? { category } : {}),
                ...(type ? { type } : {}),
                ...(limit ? { limit } : {}),
              };
              const result = listDemoTransactions(filters);
              const expected = DEMO_TRANSACTIONS.filter((item) => {
                if (from && item.date < from) return false;
                if (to && item.date > to) return false;
                if (category && item.category !== category) return false;
                if (type && item.type !== type) return false;
                return true;
              }).slice(0, limit ?? 10);
              const idsMatch = result.items.map((item) => item.id).join() === expected.map((item) => item.id).join();
              const capped = result.count === result.items.length && result.items.length <= (limit ?? 10) && result.items.length <= result.resultCap;
              const ordered = result.items.every((item, index) => index === 0 || item.date <= result.items[index - 1]!.date);
              if (!idsMatch || !capped || !ordered) failures.push(JSON.stringify(filters));
            }
          }
        }
      }
    }

    expect(failures).toEqual([]);
    const singleDay = listDemoTransactions({ from: '2026-08-27', to: '2026-08-27', limit: 20 });
    expect(singleDay.items.map((item) => item.id)).toEqual(['demo-tx-009']);
  });

  it('orders real ISO dates the same way as strings and as timestamps', () => {
    const dates: string[] = [];
    for (let year = 2020; year <= 2032; year += 1) {
      for (let month = 1; month <= 12; month += 1) {
        for (let day = 1; day <= 28; day += 1) {
          dates.push(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
        }
      }
    }
    const byTime = [...dates].sort((left, right) => Date.parse(`${left}T00:00:00Z`) - Date.parse(`${right}T00:00:00Z`));
    expect([...dates].sort()).toEqual(byTime);
  });

  it('keeps draft sessions isolated from posted totals and from each other', () => {
    const before = getLedgerSummary();
    const session = createLedgerSession();
    const other = createLedgerSession();
    const input = {
      type: 'expense' as const,
      amountCents: 1250,
      category: 'Home' as const,
      merchant: 'Juniper Home Supply',
      date: '2026-08-27',
    };

    expect(() => session.createDemoEntry({ ...input, amountCents: 0 })).toThrow(/amount/i);
    const first = session.createDemoEntry(input);
    const second = session.createDemoEntry({ ...input, amountCents: 2500 });
    expect(first.id).toBe('demo-draft-1');
    expect(second.id).toBe('demo-draft-2');
    expect(other.listDrafts()).toEqual([]);
    expect(getLedgerSummary().incomeCents).toBe(before.incomeCents);
    expect(getLedgerSummary().expenseCents).toBe(before.expenseCents);
    expect(getLedgerSummary().totalBalanceCents).toBe(before.totalBalanceCents);

    session.reset();
    expect(session.listDrafts()).toEqual([]);
    expect(session.createDemoEntry(input).id).toBe('demo-draft-1');
    expect(other.listDrafts()).toEqual([]);
  });

  it('does not let a caller mutate the next posted read', () => {
    const first = listDemoTransactions({ limit: 1 });
    const original = first.items[0]?.amountCents;
    try {
      (first.items[0] as { amountCents: number }).amountCents = (original ?? 0) + 1;
    } catch {
      // Frozen rows reject the write. Copies ignore it on the next read.
    }
    expect(listDemoTransactions({ limit: 1 }).items[0]?.amountCents).toBe(original);
  });
});

describe('counterexamples that are not defects', () => {
  it('account balances are not the posted cash-flow total', () => {
    expect(summary.totalBalanceCents).not.toBe(summary.netCashFlowCents);
    expect(summary.totalBalanceCents).toBe(2_120_042);
    expect(summary.netCashFlowCents).toBe(596_856);
  });

  it('count is the returned page length, not the uncapped match total', () => {
    const page = listDemoTransactions({ limit: 1 });
    const all = listDemoTransactions({ limit: 20 });
    expect(page.count).toBe(1);
    expect(all.count).toBe(DEMO_TRANSACTIONS.length);
    expect(all.count).toBeGreaterThan(page.count);
  });
});
