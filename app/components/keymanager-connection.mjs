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

/**
 * Accepts the raw api-token.txt value, also when pasted with a "Bearer " prefix.
 * @param {string} value
 */
export function normalizeBearerToken(value) {
  return value.trim().replace(/^Bearer\s+/i, '')
}

export const DEFAULT_KEYMANAGER_URL = 'http://127.0.0.1:5062'

// This request triggers browser network permissions without sending a token.
export async function checkLocalBrowserAccess() {
  const response = await fetch(`${DEFAULT_KEYMANAGER_URL}/lighthouse/auth`, {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) {
    throw new Error(`The token-free Lighthouse check returned HTTP ${response.status}. Check the validator API on port 5062.`)
  }
  const unexpected = new Error('Port 5062 did not return a Lighthouse token path. Do not enter a token.')
  let data
  try {
    data = await response.json()
  } catch (error) {
    if (error instanceof SyntaxError) throw unexpected
    throw error
  }
  if (typeof data?.token_path !== 'string' || !data.token_path.trim()) throw unexpected
}

/** @param {Response} response */
export function checkKeymanagerAuthorization(response) {
  // Lighthouse can echo the entire Authorization header in its error body.
  if (response.status === 401) {
    throw new Error('HTTP 401: Lighthouse did not receive authorization. Enter the API token in the token box, not in the URL.')
  }
  if (response.status === 403) {
    throw new Error('HTTP 403: Lighthouse denied access. Check the allowed origin and use the current token from this validator client.')
  }
  return response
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

/** @param {unknown} value */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** @param {string} text */
function parseJsonFile(text) {
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('This file is not valid JSON.')
  }
}

/**
 * Validates an EIP-2335 voting keystore before it is sent to the Keymanager API.
 * @param {string} text
 * @returns {{ pubkey: string, path: string | null, keystore: string }}
 */
export function parseKeystoreFile(text) {
  const json = parseJsonFile(text)
  const looksLikeDepositData = (item) =>
    isPlainObject(item) && ('withdrawal_credentials' in item || 'deposit_data_root' in item)
  if (Array.isArray(json) ? json.some(looksLikeDepositData) : looksLikeDepositData(json)) {
    throw new Error(
      'This is a deposit_data file. It only lists public keys and cannot run a validator. Choose the keystore-m_12381_3600_*.json files from the same validator_keys folder.',
    )
  }
  if (
    !isPlainObject(json) ||
    json.version !== 4 ||
    !isPlainObject(json.crypto) ||
    !isPlainObject(json.crypto.kdf) ||
    !isPlainObject(json.crypto.checksum) ||
    !isPlainObject(json.crypto.cipher) ||
    typeof json.pubkey !== 'string' ||
    !/^[0-9a-fA-F]{96}$/.test(json.pubkey)
  ) {
    throw new Error('This is not an EIP-2335 validator keystore (keystore-m_12381_3600_*.json).')
  }
  return {
    pubkey: `0x${json.pubkey.toLowerCase()}`,
    path: typeof json.path === 'string' ? json.path : null,
    keystore: text,
  }
}

/**
 * Validates an EIP-3076 slashing protection interchange file.
 * @param {string} text
 * @returns {{ interchange: string, pubkeys: string[] }}
 */
export function parseSlashingProtectionFile(text) {
  const json = parseJsonFile(text)
  if (
    !isPlainObject(json) ||
    !isPlainObject(json.metadata) ||
    String(json.metadata.interchange_format_version) !== '5' ||
    !/^0x[0-9a-fA-F]{64}$/.test(String(json.metadata.genesis_validators_root)) ||
    !Array.isArray(json.data) ||
    !json.data.every((item) => isPlainObject(item) && isValidatorPublicKey(item.pubkey))
  ) {
    throw new Error('Expected an EIP-3076 slashing protection file (interchange format version 5).')
  }
  return {
    interchange: text,
    pubkeys: json.data.map((item) => item.pubkey.toLowerCase()),
  }
}

/**
 * @param {Response} response
 * @param {number} expectedCount
 * @returns {Promise<Array<{ status: 'imported' | 'duplicate' | 'error', message: string | null }>>}
 */
export async function readImportStatuses(response, expectedCount) {
  const invalidResponse = new Error(
    'Lighthouse did not return a keystore import result. Check the validator client log before retrying.',
  )
  let payload
  try {
    payload = await response.json()
  } catch (error) {
    if (error instanceof SyntaxError) throw invalidResponse
    throw error
  }
  if (!Array.isArray(payload?.data) || payload.data.length !== expectedCount) throw invalidResponse
  return payload.data.map((item) => {
    if (!isPlainObject(item) || !['imported', 'duplicate', 'error'].includes(item.status)) {
      throw invalidResponse
    }
    return { status: item.status, message: typeof item.message === 'string' ? item.message : null }
  })
}
