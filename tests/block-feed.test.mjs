import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const source = await readFile(new URL('../app/api/blocks/route.ts', import.meta.url), 'utf8')
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText.replace("'next/server'", JSON.stringify(import.meta.resolve('next/server.js')))
const { GET } = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`)

const hash = `0x${'a'.repeat(64)}`
const miner = `0x${'b'.repeat(40)}`
const rpcBlock = (height) => ({
  number: `0x${height.toString(16)}`,
  hash,
  timestamp: '0x6553f100',
  transactions: [hash],
  gasUsed: '0x5208',
  gasLimit: '0x1c9c380',
  baseFeePerGas: '0x3b9aca00',
  miner,
})

test('continues using Blockscout when it responds', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.match(url, /^https:\/\/eth\.blockscout\.com/)
    return Response.json({
      items: [{
        height: 100,
        hash,
        timestamp: '2023-11-14T22:13:20.000Z',
        tx_count: 1,
        gas_used: '21000',
        gas_limit: '30000000',
      }],
    })
  })
  const response = await GET()
  assert.equal(response.status, 200)
  assert.equal((await response.json()).blocks[0].height, 100)
})

test('uses mainnet RPC blocks when explorers fail', async (t) => {
  const methods = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url !== 'https://ethereum-rpc.publicnode.com') return new Response('', { status: 403 })
    const { method, params } = JSON.parse(options.body)
    methods.push(method)
    if (method === 'eth_chainId') return Response.json({ result: '0x1' })
    const height = params[0] === 'latest' ? 100 : Number.parseInt(params[0], 16)
    return Response.json({ result: rpcBlock(height) })
  })

  const response = await GET()
  const { blocks } = await response.json()
  assert.equal(response.status, 200)
  assert.deepEqual(blocks.map((block) => block.height), [100, 99, 98, 97, 96, 95, 94, 93, 92, 91])
  assert.deepEqual(blocks[0], {
    height: 100,
    hash,
    timestamp: '2023-11-14T22:13:20.000Z',
    transactions_count: 1,
    gas_used: '21000',
    gas_limit: '30000000',
    base_fee_per_gas: '1000000000',
    miner: { hash: miner, name: null, ens_domain_name: null },
  })
  assert.equal(methods.filter((method) => method === 'eth_getBlockByNumber').length, 10)
})

test('does not use RPC data from another chain', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) =>
    url === 'https://ethereum-rpc.publicnode.com'
      ? Response.json({ result: '0x5' })
      : new Response('', { status: 403 }),
  )

  const response = await GET()
  assert.equal(response.status, 502)
  assert.match((await response.json()).error, /Unable to retrieve Ethereum mainnet blocks/)
})

test('reports failure when an RPC block is missing or malformed', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url !== 'https://ethereum-rpc.publicnode.com') return new Response('', { status: 503 })
    const { method, params } = JSON.parse(options.body)
    if (method === 'eth_chainId') return Response.json({ result: '0x1' })
    if (params[0] === '0x63') return Response.json({ result: null })
    return Response.json({ result: rpcBlock(params[0] === 'latest' ? 100 : Number.parseInt(params[0], 16)) })
  })

  assert.equal((await GET()).status, 502)
})
