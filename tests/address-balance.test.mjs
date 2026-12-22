import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'
import { formatWeiToEth, parseWeiAmount } from '../app/eth-amount.mjs'

const source = await readFile(new URL('../app/api/address/route.ts', import.meta.url), 'utf8')
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText
  .replace("'next/server'", JSON.stringify(import.meta.resolve('next/server.js')))
  .replace(
    "'../../eth-amount.mjs'",
    JSON.stringify(new URL('../app/eth-amount.mjs', import.meta.url).href),
  )
const { GET } = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`)

const address = '0x9B7625Eb97AC328BAAcBbabCBCB14bcc7f06479C'
const addressUrl = `https://eth.blockscout.com/api/v2/addresses/${address}`
const request = {
  nextUrl: new URL(`http://localhost/api/address?address=${address}`),
}

test('formats wei without hiding sub-micro-ETH balances', () => {
  assert.equal(formatWeiToEth(0n), '0')
  assert.equal(formatWeiToEth(1n), '0.000000000000000001')
  assert.equal(formatWeiToEth(1_000_000_000n), '0.000000001')
  assert.equal(formatWeiToEth(1_500_000_000_000_000_000n), '1.5')
  assert.equal(parseWeiAmount('1'), 1n)
  assert.equal(parseWeiAmount('9007199254740993'), 9007199254740993n)
  assert.equal(parseWeiAmount(9007199254740992), null)
  assert.equal(parseWeiAmount('0x1'), null)
})

test('reports balance-provider failures rather than returning a fabricated zero', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }))

  const response = await GET(request)
  assert.equal(response.status, 502)
  assert.match((await response.json()).error, /verified Ethereum balance/)
})

test('reports missing transaction history instead of claiming there are no deposits', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === addressUrl) {
      return Response.json({ coin_balance: '0' })
    }
    if (url === `${addressUrl}/transactions`) {
      return new Response('', { status: 503 })
    }
    if (typeof url === 'string' && url.includes('ethereum.blockscout.com')) {
      return new Response('', { status: 503 })
    }
    return Response.json({ items: [] })
  })

  const response = await GET(request)
  assert.equal(response.status, 502)
  assert.match((await response.json()).error, /transaction history/)
})

test('returns a true zero and retains fractional balances when providers respond', async (t) => {
  let balanceWei = '0'
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === addressUrl) return Response.json({ coin_balance: balanceWei })
    if (url === `${addressUrl}/transactions`) return Response.json({ items: [] })
    return Response.json({ items: [] })
  })

  const zeroResponse = await GET(request)
  assert.equal(zeroResponse.status, 200)
  assert.equal((await zeroResponse.json()).balanceEth, '0')

  balanceWei = '1'
  const fractionalResponse = await GET(request)
  assert.equal((await fractionalResponse.json()).balanceEth, '0.000000000000000001')
})

test('falls back to the mainnet RPC when the explorer balance is invalid', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === addressUrl) return Response.json({ coin_balance: 'unavailable' })
    if (url === 'https://ethereum-rpc.publicnode.com') {
      return Response.json({ result: '0x1' })
    }
    return Response.json({ items: [] })
  })

  const response = await GET(request)
  assert.equal(response.status, 200)
  assert.equal((await response.json()).balanceEth, '0.000000000000000001')
})

test('tries another RPC when the first balance provider fails', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === addressUrl) return Response.json({ coin_balance: 'unavailable' })
    if (url === 'https://ethereum-rpc.publicnode.com') {
      return new Response('', { status: 503 })
    }
    if (url === 'https://eth.llamarpc.com') {
      return Response.json({ result: '0x2' })
    }
    return Response.json({ items: [] })
  })

  const response = await GET(request)
  assert.equal(response.status, 200)
  assert.equal((await response.json()).balanceEth, '0.000000000000000002')
})

test('uses Routescan transactions when Blockscout is unavailable', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === 'https://ethereum-rpc.publicnode.com') return Response.json({ result: '0x1' })
    if (typeof url === 'string' && url.startsWith('https://api.routescan.io/')) {
      return Response.json({ status: '1', result: [{
        hash: '0xabc', timeStamp: '1700000000', from: address, to: '', value: '12', isError: '0',
      }] })
    }
    return new Response('', { status: 503 })
  })

  const response = await GET(request)
  const data = await response.json()
  assert.equal(response.status, 200)
  assert.equal(data.balanceWei, '1')
  assert.equal(data.transactions[0].valueWei, '12')
  assert.equal(data.transactions[0].direction, 'out')
  assert.equal(data.transactions[0].timestamp, '2023-11-14T22:13:20.000Z')
  assert.ok(data.dataWarnings.includes('Validator withdrawal history is unavailable.'))
})

test('does not treat a Routescan error as empty history', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === 'https://ethereum-rpc.publicnode.com') return Response.json({ result: '0x1' })
    if (typeof url === 'string' && url.startsWith('https://api.routescan.io/')) {
      return Response.json({ status: '0', message: 'NOTOK', result: 'rate limit' })
    }
    return new Response('', { status: 503 })
  })

  const response = await GET(request)
  assert.equal(response.status, 502)
  assert.match((await response.json()).error, /transaction history/)
})

test('does not use a configured RPC balance from another chain', async (t) => {
  const previous = process.env.ETHEREUM_RPC_URL
  process.env.ETHEREUM_RPC_URL = 'https://rpc.example'
  t.after(() => {
    if (previous === undefined) delete process.env.ETHEREUM_RPC_URL
    else process.env.ETHEREUM_RPC_URL = previous
  })
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === addressUrl) return Response.json({ coin_balance: 'unavailable' })
    if (url === 'https://rpc.example') return Response.json({ result: '0xaa36a7' })
    if (url === 'https://ethereum-rpc.publicnode.com') return Response.json({ result: '0x2' })
    return Response.json({ items: [] })
  })
  const response = await GET(request)
  assert.equal((await response.json()).balanceWei, '2')
})
