/** @param {string} hostname */
function isLocalIpv4(hostname) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return false
  const [a, b] = hostname.split('.').map(Number)
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 100 && b >= 64 && b <= 127)
  )
}

/** @param {string} baseUrl */
export function isLocalKeymanagerUrl(baseUrl) {
  let hostname
  try {
    hostname = new URL(baseUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  } catch {
    return false
  }

  const mappedIpv4 = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(hostname)
  if (mappedIpv4) {
    const high = parseInt(mappedIpv4[1], 16)
    const low = parseInt(mappedIpv4[2], 16)
    return isLocalIpv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`)
  }

  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    isLocalIpv4(hostname) ||
    hostname === '::' ||
    hostname === '::1' ||
    (/^(fc|fd|fe[89ab])/.test(hostname) && hostname.includes(':'))
  )
}

/** @param {unknown} value */
export function isValidatorPublicKey(value) {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{96}$/.test(value)
}

/**
 * @param {Response} response
 * @returns {Promise<string[]>}
 */
export async function readKeystorePublicKeys(response) {
  const invalidResponse = new Error(
    'Expected a Lighthouse Keymanager keystore list. Use the validator client URL (normally http://127.0.0.1:5062), not the dashboard, /deposit or the beacon node.',
  )
  let payload
  try {
    payload = await response.json()
  } catch (error) {
    if (error instanceof SyntaxError) throw invalidResponse
    throw error
  }
  if (!Array.isArray(payload?.data)) throw invalidResponse
  return payload.data.map((item) => {
    if (!isValidatorPublicKey(item?.validating_pubkey)) throw invalidResponse
    return item.validating_pubkey
  })
}
