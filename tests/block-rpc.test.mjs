import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const source = await readFile(new URL('../app/api/blocks/route.ts', import.meta.url), 'utf8')
const javascript = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText.replace("'next/server'", JSON.stringify(import.meta.resolve('next/server.js')))
const { GET } = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`)

test('uses configured mainnet RPC when explorers fail', async (t) => {
  const previous = process.env.ETHEREUM_RPC_URL
  process.env.ETHEREUM_RPC_URL = 'https://rpc.example'
  t.after(() => {
    if (previous === undefined) delete process.env.ETHEREUM_RPC_URL
    else process.env.ETHEREUM_RPC_URL = previous
  })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url !== 'https://rpc.example') return new Response('', { status: 403 })
    const { method, params } = JSON.parse(options.body)
    if (method === 'eth_chainId') return Response.json({ result: '0x1' })
    if (method === 'eth_blockNumber') return Response.json({ result: '0x1' })
    return Response.json({ result: {
      number: params[0], timestamp: '0x6553f100', hash: '0xabc',
      transactions: ['0x123'], gasUsed: '0x5208', gasLimit: '0x1c9c380',
      baseFeePerGas: '0x3b9aca00', miner: '0xminer',
    } })
  })
  const response = await GET()
  const { blocks } = await response.json()
  assert.equal(response.status, 200)
  assert.equal(blocks.length, 2)
  assert.equal(blocks[0].height, 1)
  assert.equal(blocks[0].gas_used, '21000')
  assert.equal(blocks[0].base_fee_per_gas, '1000000000')
  assert.equal(blocks[0].timestamp, '2023-11-14T22:13:20.000Z')
})

test('rejects a configured RPC on another chain', async (t) => {
  const previous = process.env.ETHEREUM_RPC_URL
  process.env.ETHEREUM_RPC_URL = 'https://rpc.example'
  t.after(() => {
    if (previous === undefined) delete process.env.ETHEREUM_RPC_URL
    else process.env.ETHEREUM_RPC_URL = previous
  })
  t.mock.method(globalThis, 'fetch', async (url) => (
    url === 'https://rpc.example'
      ? Response.json({ result: '0xaa36a7' })
      : new Response('', { status: 403 })
  ))
  assert.equal((await GET()).status, 502)
})
