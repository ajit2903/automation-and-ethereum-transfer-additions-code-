const WEI_PER_ETH = 10n ** 18n

/** @param {unknown} value */
export function parseWeiAmount(value) {
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value)
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return BigInt(value)
  }
  return null
}

/** @param {bigint} wei */
export function formatWeiToEth(wei) {
  const whole = wei / WEI_PER_ETH
  const remainder = wei % WEI_PER_ETH
  if (remainder === 0n) return whole.toString()

  const fraction = remainder.toString().padStart(18, '0').replace(/0+$/, '')
  return `${whole}.${fraction}`
}
