import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { NextRequest, NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

type KeymanagerProxyBody = {
  baseUrl?: unknown
  path?: unknown
  method?: unknown
  token?: unknown
  body?: unknown
}

function isDisallowedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number(n))
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true
  }
  const [a, b] = parts
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 100 && b >= 64 && b <= 127) return true // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true // Link-local 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true // RFC1918
  if (a === 192 && b === 168) return true // RFC1918
  if (a === 192 && b === 0) return true // 192.0.0.0/24, 192.0.2.0/24
  if (a === 198 && (b === 18 || b === 19)) return true // Benchmarking 198.18.0.0/15
  if (a >= 224) return true // Multicast / reserved
  return false
}

function isDisallowedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase()
  const version = isIP(ip)
  if (version === 4) {
    return isDisallowedIpv4(ip)
  }
  if (version === 6) {
    if (ip === '::' || ip === '::1') return true
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true // Unique local fc00::/7
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true // Link-local fe80::/10
    }
    if (ip.startsWith('ff')) return true // Multicast
    if (ip.startsWith('::ffff:')) {
      const mapped = ip.slice('::ffff:'.length)
      if (isIP(mapped) === 4) {
        return isDisallowedIpv4(mapped)
      }
      // Hex-encoded IPv4-mapped IPv6 (e.g. ::ffff:7f00:1)
      const hexParts = mapped.split(':')
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16)
        const lo = parseInt(hexParts[1], 16)
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`
          return isDisallowedIpv4(v4)
        }
      }
      return true
    }
    return false
  }
  return true
}

async function validatePublicHostname(hostname: string): Promise<boolean> {
  const cleanHost = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!cleanHost || cleanHost === 'localhost' || cleanHost.endsWith('.localhost')) {
    return false
  }
  if (isIP(cleanHost) !== 0) {
    return !isDisallowedIp(cleanHost)
  }
  try {
    const records = await lookup(cleanHost, { all: true, verbatim: true })
    if (records.length === 0) return false
    return records.every((record) => !isDisallowedIp(record.address))
  } catch {
    return false
  }
}

function isFeeRecipientPath(path: string) {
  return /^\/eth\/v1\/validator\/0x[a-fA-F0-9]{96}\/feerecipient$/.test(path)
}

function isAllowedMethodAndPath(method: 'GET' | 'POST', path: string) {
  if (method === 'GET') {
    return path === '/eth/v1/keystores' || isFeeRecipientPath(path)
  }
  return isFeeRecipientPath(path)
}

function validateFeeRecipientBody(body: unknown): { ethaddress: string } | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return null
  }
  const ethaddress = (body as { ethaddress?: unknown }).ethaddress
  if (typeof ethaddress !== 'string') return null
  const trimmed = ethaddress.trim()
  if (!/^0x[a-fA-F0-9]{40}$/.test(trimmed)) return null
  return { ethaddress: trimmed }
}

export async function POST(request: NextRequest) {
  let payload: KeymanagerProxyBody
  try {
    payload = (await request.json()) as KeymanagerProxyBody
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 })
  }

  const baseUrlRaw = typeof payload.baseUrl === 'string' ? payload.baseUrl.trim() : ''
  const path = typeof payload.path === 'string' ? payload.path.trim() : ''
  const methodRaw = payload.method === undefined ? 'GET' : payload.method
  const token = typeof payload.token === 'string' ? payload.token.trim() : ''

  if (methodRaw !== 'GET' && methodRaw !== 'POST') {
    return NextResponse.json({ error: 'Unsupported HTTP method.' }, { status: 400 })
  }
  const method = methodRaw

  if (!baseUrlRaw || !path || !token) {
    return NextResponse.json(
      { error: 'baseUrl, path, and token are required.' },
      { status: 400 },
    )
  }

  if (!isAllowedMethodAndPath(method, path)) {
    return NextResponse.json({ error: 'Unsupported Keymanager API path or method.' }, { status: 400 })
  }

  let validatedBody: { ethaddress: string } | undefined
  if (method === 'POST') {
    const parsedBody = validateFeeRecipientBody(payload.body)
    if (!parsedBody) {
      return NextResponse.json(
        { error: 'Invalid fee-recipient payload; expected { ethaddress: "0x..." }.' },
        { status: 400 },
      )
    }
    validatedBody = parsedBody
  }

  let parsedUrl: URL
  try {
    parsedUrl = new URL(baseUrlRaw.replace(/\/+$/, '') + path)
  } catch {
    return NextResponse.json({ error: 'Invalid Keymanager baseUrl.' }, { status: 400 })
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return NextResponse.json({ error: 'Only http and https URLs are supported.' }, { status: 400 })
  }

  const isPublicHost = await validatePublicHostname(parsedUrl.hostname)
  if (!isPublicHost) {
    return NextResponse.json(
      {
        error:
          'Server proxy cannot reach localhost or private network IPs. Use direct browser mode on http://localhost:8080 for 127.0.0.1:5062, or enter a public node URL.',
      },
      { status: 400 },
    )
  }

  try {
    const res = await fetch(parsedUrl.toString(), {
      method,
      cache: 'no-store',
      redirect: 'manual',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(method === 'POST' && validatedBody ? { body: JSON.stringify(validatedBody) } : {}),
      signal: AbortSignal.timeout(8000),
    })

    if (res.status >= 300 && res.status < 400) {
      return NextResponse.json(
        { error: 'Server proxy does not follow redirects from Keymanager endpoints.' },
        { status: 400 },
      )
    }

    const text = await res.text()
    let data: unknown = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = { raw: text }
    }

    return NextResponse.json(data, { status: res.status })
  } catch (error) {
    const message =
      error instanceof Error
        ? `Unable to reach Keymanager API: ${error.message}`
        : 'Unable to reach Keymanager API.'
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
