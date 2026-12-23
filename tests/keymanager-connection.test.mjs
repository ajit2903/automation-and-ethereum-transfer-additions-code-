import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  isLocalKeymanagerUrl,
  readKeystorePublicKeys,
} from '../app/components/keymanager-connection.mjs'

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
