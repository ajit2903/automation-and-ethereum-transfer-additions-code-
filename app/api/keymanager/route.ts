import { NextRequest, NextResponse } from 'next/server'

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

  if (isDisallowedHost(parsedUrl.hostname)) {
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
