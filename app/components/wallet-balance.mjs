const WEI_PER_ETH = BigInt('1000000000000000000')

/** @param {unknown} value */
export function parseWalletBalance(value) {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]+$/.test(value)) {
    throw new Error('Wallet returned an invalid balance.')
  }
  return BigInt(value)
}

/** @param {bigint} wei */
export function formatWalletBalance(wei) {
  const whole = wei / WEI_PER_ETH
  const fraction = (wei % WEI_PER_ETH).toString().padStart(18, '0').replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : whole.toString()
}

/** @param {bigint | null} previous @param {bigint} current */
export function getWalletBalanceIncrease(previous, current) {
  return previous !== null && current > previous ? current - previous : BigInt(0)
}
