import { NextRequest, NextResponse } from 'next/server'
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type KeymanagerProxyBody = {
  baseUrl?: unknown
  path?: unknown
  method?: unknown
  token?: unknown
  body?: unknown
}

const privateAddresses = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10],
  ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) {
  privateAddresses.addSubnet(address, prefix, 'ipv4')
}
const publicIpv6 = new BlockList()
publicIpv6.addSubnet('2000::', 3, 'ipv6')
for (const [address, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
] as const) {
  privateAddresses.addSubnet(address, prefix, 'ipv6')
}

function isPublicAddress(address: string) {
  if (isIP(address) === 4) return !privateAddresses.check(address, 'ipv4')
  return isIP(address) === 6 &&
    publicIpv6.check(address, 'ipv6') &&
    !privateAddresses.check(address, 'ipv6')
}

function isAllowedPath(path: string) {
  return (
    path === '/eth/v1/keystores' ||
    /^\/eth\/v1\/validator\/0x[a-fA-F0-9]{96}\/feerecipient$/.test(path)
  )
}

export async function POST(request: NextRequest) {
  let input: unknown
  try {
    input = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 })
  }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return NextResponse.json({ error: 'Expected a JSON object.' }, { status: 400 })
  }
  const payload: KeymanagerProxyBody = input

  const baseUrlRaw = typeof payload.baseUrl === 'string' ? payload.baseUrl.trim() : ''
  const path = typeof payload.path === 'string' ? payload.path.trim() : ''
  const method = payload.method
  const token = typeof payload.token === 'string' ? payload.token.trim() : ''

  if (!baseUrlRaw || !path || !token) {
    return NextResponse.json(
      { error: 'baseUrl, path, and token are required.' },
      { status: 400 },
    )
  }

  if (
    (method !== 'GET' && method !== 'POST') ||
    !isAllowedPath(path) ||
    (method === 'POST' && path === '/eth/v1/keystores')
  ) {
    return NextResponse.json({ error: 'Unsupported Keymanager method or path.' }, { status: 400 })
  }

  let body: string | undefined
  if (method === 'POST') {
    const value = payload.body
    if (
      typeof value !== 'object' || value === null || Array.isArray(value) ||
      Object.keys(value).length !== 1 || !('ethaddress' in value) ||
      typeof value.ethaddress !== 'string' || !/^0x[a-fA-F0-9]{40}$/.test(value.ethaddress)
    ) {
      return NextResponse.json({ error: 'Expected only a valid ethaddress in the POST body.' }, { status: 400 })
    }
    body = JSON.stringify({ ethaddress: value.ethaddress })
  } else if (payload.body !== undefined) {
    return NextResponse.json({ error: 'GET requests must not include a body.' }, { status: 400 })
  }

  let parsedUrl: URL
  try {
    parsedUrl = new URL(baseUrlRaw)
  } catch {
    return NextResponse.json({ error: 'Invalid Keymanager baseUrl.' }, { status: 400 })
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return NextResponse.json({ error: 'Only http and https URLs are supported.' }, { status: 400 })
  }

  if (
    parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash ||
    parsedUrl.pathname !== '/'
  ) {
    return NextResponse.json(
      { error: 'baseUrl must be an origin without credentials, path, query, or fragment.' },
      { status: 400 },
    )
  }
  parsedUrl.pathname = path

  try {
    const hostname = parsedUrl.hostname.replace(/^\[|\]$/g, '')
    const family = isIP(hostname)
    const addresses = family
      ? [{ address: hostname, family }]
      : await dns.lookup(hostname, { all: true, verbatim: true })
    if (addresses.length === 0 || addresses.some(({ address }) => !isPublicAddress(address))) {
      return NextResponse.json(
        { error: 'Server proxy only supports public IP addresses. Use direct browser mode for a local node.' },
        { status: 400 },
      )
    }
    const pinned = addresses[0]
    // Pin DNS for the connection while retaining the original Host and TLS identity.
    // Native requests never follow redirects.
    const upstream = await new Promise<{ status: number; text: string }>((resolve, reject) => {
      const transport = parsedUrl.protocol === 'https:' ? https : http
      const req = transport.request(parsedUrl, {
        method,
        agent: false,
        family: pinned.family,
        lookup: (_hostname, _options, callback) => callback(null, pinned.address, pinned.family),
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        signal: AbortSignal.timeout(8000),
      }, (res) => {
        const status = res.statusCode ?? 502
        if (status >= 300 && status < 400) {
          res.resume()
          resolve({ status, text: '' })
          return
        }
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          text += chunk
          if (text.length > 1_048_576) req.destroy(new Error('Upstream response too large.'))
        })
        res.on('end', () => resolve({ status, text }))
        res.on('error', reject)
      })
      req.on('error', reject)
      req.end(body)
    })

    if (upstream.status >= 300 && upstream.status < 400) {
      return NextResponse.json({ error: 'Keymanager redirects are not allowed.' }, { status: 502 })
    }
    if (upstream.status === 204 || upstream.status === 205) {
      return new NextResponse(null, { status: upstream.status })
    }
    const text = upstream.text
    let data: unknown = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = { raw: text }
    }

    return NextResponse.json(data, { status: upstream.status })
  } catch {
    return NextResponse.json({ error: 'Unable to reach Keymanager API.' }, { status: 502 })
  }
}
