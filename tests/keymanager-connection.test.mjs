import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  checkKeymanagerAuthorization,
  checkLocalBrowserAccess,
  isLocalKeymanagerUrl,
  normalizeBearerToken,
  parseKeystoreFile,
  parseSlashingProtectionFile,
  readImportStatuses,
  readKeystorePublicKeys,
} from '../app/components/keymanager-connection.mjs'

test('the browser check targets loopback without credentials and rejects dashboard responses', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:5062/lighthouse/auth')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.equal(new Headers(options.headers).has('Authorization'), false)
    return Response.json({ token_path: '/local/api-token.txt' })
  })
  await checkLocalBrowserAccess()
  for (const response of [new Response('<html>'), Response.json({ token_path: ' ' }), Response.json({ data: [] })]) {
    request.mock.mockImplementationOnce(async () => response)
    await assert.rejects(checkLocalBrowserAccess(), /Do not enter a token/)
  }
  request.mock.mockImplementationOnce(async () => new Response(null, { status: 401 }))
  await assert.rejects(checkLocalBrowserAccess(), /token-free Lighthouse check returned HTTP 401/)
})

test('authentication failures do not display a header echoed by the validator client', () => {
  for (const status of [401, 403]) {
    const response = Response.json({ message: 'Invalid auth token: Bearer bad-input' }, { status })
    assert.throws(() => checkKeymanagerAuthorization(response), (error) => {
      assert.match(error.message, new RegExp(`HTTP ${status}`))
      assert.doesNotMatch(error.message, /bad-input/)
      return true
    })
  }
  const missing = new Response(null, { status: 404 })
  assert.equal(checkKeymanagerAuthorization(missing), missing)
})

test('distinguishes a real empty keystore list from a web page or unrelated JSON', async () => {
  assert.deepEqual(await readKeystorePublicKeys(Response.json({ data: [] })), [])
  const html = '<!DOCTYPE html><title>Send ETH</title>'
  for (const response of [
    new Response(html, { headers: { 'Content-Type': 'text/html' } }),
    new Response('1:"$Sreact.fragment"', { headers: { 'Content-Type': 'text/x-component' } }),
    new Response(`--part\r\nContent-Type: text/html\r\n\r\n${html}\r\n--part--`),
    Response.json({ raw: html }),
    Response.json({ data: { is_syncing: false } }),
    Response.json({ data: [{}] }),
    Response.json({ data: [{ validating_pubkey: '0xabcd' }] }),
  ]) {
    await assert.rejects(readKeystorePublicKeys(response), /Expected a Lighthouse Keymanager/)
  }
})

test('returns the validator public keys from a Keymanager response', async () => {
  const key = `0x${'ab'.repeat(48)}`
  const response = Response.json({ data: [{ validating_pubkey: key, readonly: false }] })
  assert.deepEqual(await readKeystorePublicKeys(response), [key])
})

test('keeps localhost and equivalent loopback URLs out of the server proxy', () => {
  for (const url of [
    'http://127.0.0.1:5062',
    'http://127.1:5062',
    'http://localhost:5062/',
    'http://LOCALHOST.:5062',
    'http://validator.localhost:5062',
    'http://[::1]:5062',
    'http://[::ffff:127.0.0.1]:5062',
  ]) {
    assert.equal(isLocalKeymanagerUrl(url), true, url)
  }
})

test('uses direct browser connections for private network nodes', () => {
  for (const host of [
    '0.0.0.0', '10.0.0.2', '192.168.1.2', '172.16.0.1', '172.31.255.254',
    '169.254.1.2', '100.64.0.1', '100.127.255.254', '[fd00::1]', '[fe80::1]',
    '[::ffff:10.1.2.3]', '[::ffff:192.168.1.1]',
  ]) {
    assert.equal(isLocalKeymanagerUrl(`http://${host}:5062`), true, host)
  }
})

test('does not disable the proxy for public nodes or classify invalid URLs as local', () => {
  for (const url of [
    'https://validator.example.com',
    'https://localhost.example.com',
    'https://127.validator.example.com',
    'https://100.64.validator.example.com',
    'http://172.15.0.1:5062',
    'http://172.32.0.1:5062',
    'http://100.63.255.254:5062',
    'http://100.128.0.1:5062',
    'http://[2001:4860:4860::8888]:5062',
    'http://[::ffff:8.8.8.8]:5062',
    '',
    'not a URL',
  ]) {
    assert.equal(isLocalKeymanagerUrl(url), false, url)
  }
})

const pubkeyHex = 'AB'.repeat(48)
const keystore = {
  crypto: { kdf: { function: 'scrypt' }, checksum: { function: 'sha256' }, cipher: { function: 'aes-128-ctr' } },
  path: 'm/12381/3600/0/0/0',
  pubkey: pubkeyHex,
  version: 4,
}

test('accepts EIP-2335 keystores and sends the original file text', () => {
  const text = JSON.stringify(keystore, null, 2)
  assert.deepEqual(parseKeystoreFile(text), {
    pubkey: `0x${pubkeyHex.toLowerCase()}`,
    path: 'm/12381/3600/0/0/0',
    keystore: text,
  })
})

test('rejects deposit data and other files that Lighthouse cannot import', () => {
  const depositData = [{ pubkey: pubkeyHex, withdrawal_credentials: '00'.repeat(32), amount: 32e9 }]
  assert.throws(() => parseKeystoreFile(JSON.stringify(depositData)), /deposit_data file/)
  for (const text of [
    'not json',
    JSON.stringify({ ...keystore, pubkey: `0x${pubkeyHex}` }),
    JSON.stringify({ ...keystore, version: 3 }),
    JSON.stringify({ ...keystore, crypto: {} }),
    JSON.stringify([keystore]),
  ]) {
    assert.throws(() => parseKeystoreFile(text), /not valid JSON|not an EIP-2335/)
  }
})

test('accepts only EIP-3076 version 5 slashing protection files', () => {
  const interchange = {
    metadata: { interchange_format_version: '5', genesis_validators_root: `0x${'4b'.repeat(32)}` },
    data: [{ pubkey: `0x${pubkeyHex}`, signed_blocks: [], signed_attestations: [] }],
  }
  const text = JSON.stringify(interchange)
  assert.deepEqual(parseSlashingProtectionFile(text), {
    interchange: text,
    pubkeys: [`0x${pubkeyHex.toLowerCase()}`],
  })
  for (const bad of [
    { ...interchange, metadata: { ...interchange.metadata, interchange_format_version: '4' } },
    { ...interchange, data: [{ pubkey: '0x1234' }] },
    keystore,
  ]) {
    assert.throws(() => parseSlashingProtectionFile(JSON.stringify(bad)), /EIP-3076/)
  }
})

test('reads one Keymanager import status per keystore', async () => {
  const response = Response.json({
    data: [{ status: 'imported' }, { status: 'duplicate' }, { status: 'error', message: 'incorrect password' }],
  })
  assert.deepEqual(await readImportStatuses(response, 3), [
    { status: 'imported', message: null },
    { status: 'duplicate', message: null },
    { status: 'error', message: 'incorrect password' },
  ])
  for (const body of [{ data: [{ status: 'imported' }] }, { data: [{ status: 'ok' }, { status: 'ok' }] }]) {
    await assert.rejects(readImportStatuses(Response.json(body), 2), /did not return a keystore import result/)
  }
})

test('sends the token once when it is pasted with a Bearer prefix', () => {
  for (const pasted of ['abc123', ' abc123\n', 'Bearer abc123', 'bearer  abc123 ']) {
    assert.equal(normalizeBearerToken(pasted), 'abc123', pasted)
  }
})
