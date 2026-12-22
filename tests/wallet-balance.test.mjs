import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseWalletBalance,
  formatWalletBalance,
  getWalletBalanceIncrease,
} from '../app/components/wallet-balance.mjs'

test('only alerts on increases after establishing the initial balance', () => {
  assert.equal(getWalletBalanceIncrease(null, 100n), 0n)
  assert.equal(getWalletBalanceIncrease(100n, 120n), 20n)
  assert.equal(getWalletBalanceIncrease(120n, 120n), 0n)
  assert.equal(getWalletBalanceIncrease(120n, 50n), 0n)
  assert.equal(getWalletBalanceIncrease(50n, 51n), 1n)
})

test('parses wallet balances and preserves wei precision when formatting increases', () => {
  const before = parseWalletBalance('0xde0b6b3a7640000')
  const after = parseWalletBalance('0xde0b6b3a7640001')
  assert.equal(formatWalletBalance(after - before), '0.000000000000000001')
  assert.equal(formatWalletBalance(parseWalletBalance('0x14d1120d7b160000')), '1.5')
})

test('rejects malformed balance responses instead of treating them as zero', () => {
  for (const balance of [null, 1, '0x', '10', '0x-1']) {
    assert.throws(() => parseWalletBalance(balance), /invalid balance/)
  }
})
