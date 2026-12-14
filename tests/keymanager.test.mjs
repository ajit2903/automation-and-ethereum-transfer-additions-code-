import { test } from 'node:test'
import assert from 'node:assert/strict'
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const source = await readFile(new URL('../app/api/keymanager/route.ts', import.meta.url), 'utf8')
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText.replace(
  "'next/server'",
  JSON.stringify(import.meta.resolve('next/server.js')),
)
const { POST } = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`)

const feePath = `/eth/v1/validator/0x${'a'.repeat(96)}/feerecipient`
const ethaddress = `0x${'b'.repeat(40)}`
const defaults = {
  baseUrl: 'https://node.example:5062',
  path: '/eth/v1/keystores',
  method: 'GET',
  token: 'test-token',
}
const call = (overrides = {}) => POST(new Request('https://app.example/api/keymanager', {
  method: 'POST',
  body: JSON.stringify({ ...defaults, ...overrides }),
}))

function mockUpstream(t, { status = 200, text = '{"data":[]}' } = {}) {
  const calls = []
  t.mock.method(dns, 'lookup', async () => [{ address: '8.8.8.8', family: 4 }])
  const request = (url, options, onResponse) => {
    const req = new EventEmitter()
    req.end = (body) => {
      calls.push({ url, options, body })
      queueMicrotask(() => {
        const res = new EventEmitter()
        res.statusCode = status
        res.headers = { location: 'http://127.0.0.1/private' }
        res.setEncoding = () => {}
        res.resume = () => {}
        onResponse(res)
        res.emit('data', text)
        res.emit('end')
      })
    }
    return req
  }
  t.mock.method(http, 'request', request)
  t.mock.method(https, 'request', request)
  return calls
}

test('rejects invalid payloads, methods, paths, and fee-recipient bodies before connecting', async (t) => {
  const calls = mockUpstream(t)
  for (const body of [null, [], 1]) {
    const res = await POST(new Request('https://app.example/api/keymanager', {
      method: 'POST', body: JSON.stringify(body),
    }))
    assert.equal(res.status, 400)
  }
  for (const overrides of [
    { method: 'DELETE' }, { method: undefined }, { method: 'get' },
    { method: 'POST' }, { path: '/admin' },
    { method: 'POST', path: feePath },
    ...[null, [], {}, { ethaddress: '0x1' }, { ethaddress, extra: true }].map((body) => ({
      method: 'POST', path: feePath, body,
    })),
    { body: { ethaddress } },
    ...[
      'https://user:pass@node.example', 'https://node.example/admin',
      'https://node.example/?x=', 'https://node.example/#admin',
      'file:///tmp/node',
    ].map((baseUrl) => ({ baseUrl })),
  ]) {
    assert.equal((await call(overrides)).status, 400, JSON.stringify(overrides))
  }
  assert.equal(calls.length, 0)
})

test('blocks private, loopback, mapped IPv6, special-use, and mixed DNS answers', async (t) => {
  const calls = mockUpstream(t)
  const blocked = [
    '0.0.0.0', '10.0.0.1', '100.64.0.1', '127.0.0.2',
    '169.254.169.254', '172.16.0.1', '192.168.1.1', '198.18.0.1',
    '224.0.0.1', '255.255.255.255', '::', '::1', 'fc00::1',
    'fe80::1', '::ffff:127.0.0.1', '2001:db8::1', '2002:7f00:1::',
  ]
  for (const address of blocked) {
    dns.lookup.mock.mockImplementation(async () => [
      { address, family: address.includes(':') ? 6 : 4 },
    ])
    assert.equal((await call()).status, 400, address)
    const host = address.includes(':') ? `[${address}]` : address
    assert.equal((await call({ baseUrl: `http://${host}:5062` })).status, 400, host)
  }
  dns.lookup.mock.mockImplementation(async () => [
    { address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 },
  ])
  assert.equal((await call()).status, 400)
  assert.equal(calls.length, 0)
  dns.lookup.mock.mockImplementation(async () => { throw new Error('internal DNS detail') })
  const failed = await call()
  assert.equal(failed.status, 502)
  assert.doesNotMatch(await failed.text(), /internal DNS detail/)
})

test('pins public IPv4/IPv6 connections and preserves allowed requests', async (t) => {
  const calls = mockUpstream(t)
  for (const address of ['8.8.8.8', '2606:4700:4700::1111']) {
    const family = address.includes(':') ? 6 : 4
    dns.lookup.mock.mockImplementation(async () => [{ address, family }])
    for (const overrides of [
      {}, { path: feePath }, { method: 'POST', path: feePath, body: { ethaddress } },
    ]) {
      assert.equal((await call(overrides)).status, 200)
      const { url, options, body } = calls.at(-1)
      assert.equal(url.hostname, 'node.example')
      assert.equal(url.pathname, overrides.path ?? defaults.path)
      assert.equal(options.agent, false)
      assert.equal(options.family, family)
      assert.equal(options.headers.Authorization, 'Bearer test-token')
      const dnsCalls = dns.lookup.mock.callCount()
      options.lookup('node.example', {}, (error, pinnedAddress, pinnedFamily) => {
        assert.equal(error, null)
        assert.equal(pinnedAddress, address)
        assert.equal(pinnedFamily, family)
      })
      assert.equal(dns.lookup.mock.callCount(), dnsCalls)
      assert.equal(body, overrides.body ? JSON.stringify(overrides.body) : undefined)
    }
  }
})

test('rejects redirects without following and handles bodyless updates', async (t) => {
  for (const status of [301, 302, 303, 307, 308]) {
    const calls = mockUpstream(t, { status })
    const response = await call()
    assert.equal(response.status, 502)
    assert.match(await response.text(), /redirects are not allowed/)
    assert.equal(calls.length, 1)
    t.mock.restoreAll()
  }
  for (const status of [204, 205, 400, 401, 500]) {
    mockUpstream(t, { status, text: status < 300 ? '' : '{"error":"rejected"}' })
    const response = await call({ method: 'POST', path: feePath, body: { ethaddress } })
    assert.equal(response.status, status)
    assert.equal(await response.text(), status < 300 ? '' : '{"error":"rejected"}')
    t.mock.restoreAll()
  }
})
