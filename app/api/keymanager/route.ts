import { NextRequest, NextResponse } from 'next/server'
import { lookup } from 'node:dns/promises'

export const dynamic = 'force-dynamic'

type KeymanagerProxyBody = {
  baseUrl?: unknown
  path?: unknown
  method?: unknown
  token?: unknown
  body?: unknown
}

function isDisallowedHost(hostname: string) {
  const lower = hostname.toLowerCase()
  if (lower.includes(':')) {
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd')) {
      return true
    }
    if (lower.startsWith('fe8') || lower.startsWith('fe9') ||
        lower.startsWith('fea') || lower.startsWith('feb')) {
      return true
    }
  }
  return (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.startsWith('169.254.') ||
    lower.startsWith('10.') ||
    lower.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(lower)
  )
}

function isPrivateIp(address: string) {
  const normalized = address.toLowerCase()
  if (normalized.includes(':')) {
    return (
      normalized === '::' ||
      normalized === '::1' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    )
  }

  const parts = normalized.split('.').map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true
  }
  const [a, b] = parts
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  )
}

async function isPublicResolvedHost(hostname: string) {
  if (isDisallowedHost(hostname)) return false

  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':')) {
    return !isPrivateIp(hostname)
  }

  try {
    const addresses = await lookup(hostname, { all: true, verbatim: true })
    return addresses.length > 0 && addresses.every(({ address }) => !isPrivateIp(address))
  } catch {
    return false
  }
}

function isAllowedPath(path: string) {
  return (
    path === '/eth/v1/keystores' ||
    /^\/eth\/v1\/validator\/0x[a-fA-F0-9]{96}\/feerecipient$/.test(path)
  )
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
  const method = payload.method === 'POST' ? 'POST' : 'GET'
  const token = typeof payload.token === 'string' ? payload.token.trim() : ''

  if (!baseUrlRaw || !path || !token) {
    return NextResponse.json(
      { error: 'baseUrl, path, and token are required.' },
      { status: 400 },
    )
  }

  if (!isAllowedPath(path)) {
    return NextResponse.json({ error: 'Unsupported Keymanager API path.' }, { status: 400 })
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

  if (
    parsedUrl.username ||
    parsedUrl.password ||
    parsedUrl.search ||
    parsedUrl.hash
  ) {
    return NextResponse.json(
      { error: 'The Keymanager baseUrl must not contain credentials, query parameters, or a fragment.' },
      { status: 400 },
    )
  }

  if (!(await isPublicResolvedHost(parsedUrl.hostname))) {
    return NextResponse.json(
      {
        error:
          'Server proxy cannot reach localhost or private network IPs. Use direct browser mode on http://localhost:8080 for 127.0.0.1:5062, or enter a public node URL.',
      },
      { status: 400 },
    )
  }

  if (method === 'POST') {
    if (!/^\/eth\/v1\/validator\/0x[a-fA-F0-9]{96}\/feerecipient$/.test(path)) {
      return NextResponse.json(
        { error: 'POST requests are only supported for validator fee recipients.' },
        { status: 400 },
      )
    }
    if (
      typeof payload.body !== 'object' ||
      payload.body === null ||
      Array.isArray(payload.body) ||
      typeof (payload.body as { ethaddress?: unknown }).ethaddress !== 'string' ||
      !/^0x[a-fA-F0-9]{40}$/.test((payload.body as { ethaddress: string }).ethaddress)
    ) {
      return NextResponse.json(
        { error: 'POST body must contain a valid 42-character ethaddress.' },
        { status: 400 },
      )
    }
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
      ...(method === 'POST' && payload.body !== undefined
        ? { body: JSON.stringify(payload.body) }
        : {}),
      signal: AbortSignal.timeout(8000),
    })

    if (res.status >= 300 && res.status < 400) {
      return NextResponse.json(
        { error: 'Redirect responses are not allowed for Keymanager API requests.' },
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
