/** @param {string} baseUrl */
export function isLocalKeymanagerUrl(baseUrl) {
  let hostname
  try {
    hostname = new URL(baseUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  } catch {
    return false
  }

  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    /^(0|10|127)\./.test(hostname) ||
    /^169\.254\./.test(hostname) ||
    /^192\.168\./.test(hostname) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(hostname) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(hostname) ||
    hostname === '::' ||
    hostname === '::1' ||
    (/^(fc|fd|fe[89ab])/.test(hostname) && hostname.includes(':')) ||
    hostname.startsWith('::ffff:')
  )
}
