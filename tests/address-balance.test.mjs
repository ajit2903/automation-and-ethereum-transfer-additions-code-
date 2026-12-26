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

const address = '0x06EE840642a33367ee59fCA237F270d5119d1356'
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

test('retrieves internal transactions and withdrawals using server-only authentication', async (t) => {
  const previous = process.env.BLOCKSCOUT_API_KEY
  process.env.BLOCKSCOUT_API_KEY = 'test-only-placeholder'
  t.after(() => {
    if (previous === undefined) delete process.env.BLOCKSCOUT_API_KEY
    else process.env.BLOCKSCOUT_API_KEY = previous
  })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.startsWith('https://api.blockscout.com/1/api/v2/'))
    assert.equal(options.headers.Authorization, 'Bearer test-only-placeholder')
    if (url.endsWith('/internal-transactions')) {
      return Response.json({ items: [{
        transaction_hash: '0xinternal', from: { hash: address },
        to: { hash: address }, value: '1', success: true,
        timestamp: '2026-12-22T00:00:00Z',
      }] })
    }
    if (url.endsWith('/withdrawals')) {
      return Response.json({ items: [{
        index: 0, validator_index: 30, amount: '1000000000',
        block_number: 1, timestamp: '2026-12-22T00:00:00Z',
      }] })
    }
    if (url.endsWith('/transactions')) return Response.json({ items: [] })
    return Response.json({ coin_balance: '1' })
  })
  const response = await GET(request)
  const data = await response.json()
  assert.equal(response.status, 200)
  assert.equal(data.transactions[0].kind, 'internal')
  assert.equal(data.withdrawals[0].index, '0')
  assert.equal(data.withdrawals[0].amountEth, '0.000000001')
  assert.deepEqual(data.dataWarnings, [])
  assert.ok(!JSON.stringify(data).includes('test-only-placeholder'))
})

test('retains successful histories across providers without leaking the API key', async (t) => {
  const previous = process.env.BLOCKSCOUT_API_KEY
  process.env.BLOCKSCOUT_API_KEY = 'test-only-placeholder'
  t.after(() => {
    if (previous === undefined) delete process.env.BLOCKSCOUT_API_KEY
    else process.env.BLOCKSCOUT_API_KEY = previous
  })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.startsWith('https://api.blockscout.com/')) {
      if (url.endsWith('/withdrawals')) return Response.json({ items: [] })
      return new Response('', { status: 401 })
    }
    assert.equal(options.headers.Authorization, undefined)
    if (url === addressUrl) return Response.json({ coin_balance: '1' })
    if (url === `${addressUrl}/transactions`) return Response.json({ items: [] })
    return new Response('', { status: 503 })
  })
  const response = await GET(request)
  const data = await response.json()
  assert.equal(response.status, 200)
  assert.deepEqual(data.dataWarnings, ['Internal transaction history is unavailable.'])
})
