import { describe, expect, it } from 'vitest';

import { dollarsToCents } from '../../lib/ledger/money';
import { createLedgerSession } from '../../lib/ledger/service';

/**
 * Property coverage for defects introduced in a7f07233df48b4fdcd3816a05aceea93c84849cb.
 * Main has no later bug-fix commit. Draft PR #1 (7b96c70) only added examples.
 * Each property fails on the introduced behavior and passes once that behavior is corrected.
 */
const INTRODUCED_IN = 'a7f07233df48b4fdcd3816a05aceea93c84849cb';

const validEntry = {
  type: 'expense' as const,
  amountCents: 1000,
  category: 'Home' as const,
  merchant: 'Juniper Home Supply',
  date: '2026-08-27',
};

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomWord(random: () => number, min: number, max: number) {
  const length = min + Math.floor(random() * (max - min + 1));
  let word = '';
  for (let index = 0; index < length; index += 1) {
    word += 'abcdefghijklmnopqrstuvwxyz'[Math.floor(random() * 26)];
  }
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
}

describe(`ledger bug properties introduced in ${INTRODUCED_IN}`, () => {
  it('parses dollar strings to exact cents, including values binary rounding drops', () => {
    expect(Math.round(Number('1.005') * 100)).toBe(100);
    expect(dollarsToCents('1.005')).toBe(101);
    expect(dollarsToCents(' 42.99 ')).toBe(4299);
    expect(dollarsToCents('42.')).toBe(4200);
    expect(dollarsToCents('.5')).toBe(50);

    const mismatches: string[] = [];
    for (let cents = 0; cents <= 1_000_000; cents += 1) {
      const amount = (cents / 100).toFixed(2);
      if (dollarsToCents(amount) !== cents) mismatches.push(amount);
      if (mismatches.length === 5) break;
    }
    expect(mismatches).toEqual([]);

    const thirdDecimalMismatches: string[] = [];
    for (let mills = 0; mills <= 100_000; mills += 1) {
      const whole = Math.floor(mills / 1000);
      const frac = String(mills % 1000).padStart(3, '0');
      const amount = `${whole}.${frac}`;
      const expected = Math.floor(mills / 10) + (mills % 10 >= 5 ? 1 : 0);
      if (dollarsToCents(amount) !== expected) thirdDecimalMismatches.push(amount);
      if (thirdDecimalMismatches.length === 5) break;
    }
    expect(thirdDecimalMismatches).toEqual([]);
  });

  it('rejects amounts that are not plain non-negative decimals', () => {
    for (const amount of ['', 'abc', '1e2', '-1.00', '1.2.3', '$4.00', `${'9'.repeat(20)}.99`]) {
      expect(() => dollarsToCents(amount), amount).toThrow(/amount/i);
    }
  });

  it('accepts ordinary merchant names that merely contain target letters', () => {
    const session = createLedgerSession();
    const benign = [
      'Compost Market',
      'Outpost Goods',
      'Signpost Supply',
      'Resend Studio',
      'Postal Annex',
      'Senderly Goods',
      'Publisher Row',
      'Postcard Shop',
      'Uploader Studio',
      'Postage Shop',
      'Emailer Studio',
    ];
    const random = mulberry32(0xc0de);
    const blockedWord = /\b(?:post|publish|upload|send|sent|email)(?:s|es|ed|ing)?\b/i;
    for (let sample = 0; sample < 80; sample += 1) {
      const merchant = `${randomWord(random, 4, 10)} ${randomWord(random, 4, 10)}`;
      if (blockedWord.test(merchant)) continue;
      benign.push(merchant);
    }

    for (const merchant of benign) {
      expect(
        () => session.createDemoEntry({ ...validEntry, merchant }),
        merchant,
      ).not.toThrow();
    }
  });

  it('still rejects urls, addresses, whole-word targets, and long digit runs', () => {
    const cases: Array<{ merchant: string; note?: string }> = [
      { merchant: 'https://merchant.invalid' },
      { merchant: 'www.merchant.invalid' },
      { merchant: 'file:notes' },
      { merchant: 'Oak @ Pine' },
      { merchant: 'Send Cash' },
      { merchant: 'Upload Receipt' },
      { merchant: 'Email Draft' },
      { merchant: 'Publish Note' },
      { merchant: 'Post Payment' },
      { merchant: 'Sending Supplies' },
      { merchant: 'Posted Goods' },
      { merchant: validEntry.merchant, note: 'mailto:demo@invalid' },
      { merchant: validEntry.merchant, note: 'please send this' },
      { merchant: validEntry.merchant, note: 'Account 12345678' },
    ];
    const random = mulberry32(0x0a11);
    for (let sample = 0; sample < 30; sample += 1) {
      const digits = 8 + Math.floor(random() * 8);
      let run = '';
      for (let index = 0; index < digits; index += 1) run += String(Math.floor(random() * 10));
      cases.push({ merchant: validEntry.merchant, note: `ref ${run}` });
    }

    for (const input of cases) {
      const session = createLedgerSession();
      expect(
        () => session.createDemoEntry({ ...validEntry, ...input }),
        JSON.stringify(input),
      ).toThrow(/external|account/i);
    }
  });
});
