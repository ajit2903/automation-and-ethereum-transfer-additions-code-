import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

type BlockscoutMiner = {
  hash?: unknown
  name?: unknown
  ens_domain_name?: unknown
}

type BlockscoutItem = {
  height?: unknown
  hash?: unknown
  timestamp?: unknown
  tx_count?: unknown
  transactions_count?: unknown
  gas_used?: unknown
  gas_limit?: unknown
  base_fee_per_gas?: unknown
  miner?: unknown
}

function toStringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function normalizeBlock(item: unknown) {
  if (typeof item !== 'object' || item === null) return null
  const raw = item as BlockscoutItem

  const height = typeof raw.height === 'number' ? raw.height : Number(raw.height)
  const hash = typeof raw.hash === 'string' ? raw.hash : null
  const timestamp = typeof raw.timestamp === 'string' ? raw.timestamp : null
  const txCountRaw = raw.transactions_count ?? raw.tx_count
  const transactions_count =
    typeof txCountRaw === 'number' ? txCountRaw : Number(txCountRaw)
  const gas_used =
    raw.gas_used !== undefined && raw.gas_used !== null ? String(raw.gas_used) : null
  const gas_limit =
    raw.gas_limit !== undefined && raw.gas_limit !== null ? String(raw.gas_limit) : null
  const base_fee_per_gas =
    raw.base_fee_per_gas === null || raw.base_fee_per_gas === undefined
      ? null
      : String(raw.base_fee_per_gas)

  if (
    !Number.isSafeInteger(height) ||
    !hash ||
    !timestamp ||
    !Number.isFinite(Date.parse(timestamp)) ||
    !Number.isSafeInteger(transactions_count) ||
    gas_used === null ||
    gas_limit === null
  ) {
    return null
  }

  let miner: {
    hash: string
    name: string | null
    ens_domain_name: string | null
  } | null = null

  if (typeof raw.miner === 'object' && raw.miner !== null) {
    const rawMiner = raw.miner as BlockscoutMiner
    if (typeof rawMiner.hash === 'string') {
      miner = {
        hash: rawMiner.hash,
        name: toStringOrNull(rawMiner.name),
        ens_domain_name: toStringOrNull(rawMiner.ens_domain_name),
      }
    }
  }

  return {
    height,
    hash,
    timestamp,
    transactions_count,
    gas_used,
    gas_limit,
    base_fee_per_gas,
    miner,
  }
}

async function fetchRpcBlocks() {
  const endpoint = process.env.ETHEREUM_RPC_URL?.trim()
  if (!endpoint) return null
  const rpcEndpoint = endpoint

  async function rpc(method: string, params: unknown[]) {
    const response = await fetch(rpcEndpoint, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(7500),
    })
    if (!response.ok) throw new Error('RPC request failed')
    const data: unknown = await response.json()
    if (typeof data !== 'object' || data === null || !('result' in data)) {
      throw new Error('Invalid RPC response')
    }
    return data.result
  }

  function hexNumber(value: unknown) {
    if (typeof value !== 'string' || !/^0x[0-9a-f]+$/i.test(value)) return null
    const number = Number(BigInt(value))
    return Number.isSafeInteger(number) ? number : null
  }

  try {
    if ((await rpc('eth_chainId', [])) !== '0x1') return null
    const height = hexNumber(await rpc('eth_blockNumber', []))
    if (height === null) return null
    const results = await Promise.all(
      Array.from({ length: Math.min(height + 1, 10) }, (_, index) =>
        rpc('eth_getBlockByNumber', [`0x${(height - index).toString(16)}`, false]),
      ),
    )
    const blocks = results.map((result, index) => {
      if (typeof result !== 'object' || result === null) return null
      const block = result as Record<string, unknown>
      const timestamp = hexNumber(block.timestamp)
      const blockHeight = hexNumber(block.number)
      if (
        blockHeight !== height - index ||
        timestamp === null ||
        !Number.isFinite(new Date(timestamp * 1000).getTime()) ||
        typeof block.hash !== 'string' ||
        !Array.isArray(block.transactions) ||
        typeof block.gasUsed !== 'string' ||
        !/^0x[0-9a-f]+$/i.test(block.gasUsed) ||
        typeof block.gasLimit !== 'string' ||
        !/^0x[0-9a-f]+$/i.test(block.gasLimit) ||
        (block.baseFeePerGas != null &&
          (typeof block.baseFeePerGas !== 'string' || !/^0x[0-9a-f]+$/i.test(block.baseFeePerGas)))
      ) return null
      return {
        height: blockHeight,
        hash: block.hash,
        timestamp: new Date(timestamp * 1000).toISOString(),
        transactions_count: block.transactions.length,
        gas_used: BigInt(block.gasUsed).toString(),
        gas_limit: BigInt(block.gasLimit).toString(),
        base_fee_per_gas: typeof block.baseFeePerGas === 'string'
          ? BigInt(block.baseFeePerGas).toString()
          : null,
        miner: typeof block.miner === 'string'
          ? { hash: block.miner, name: null, ens_domain_name: null }
          : null,
      }
    })
    return blocks.every((block) => block !== null) && blocks.length > 0 ? blocks : null
  } catch {
    return null
  }
}

export async function GET() {
  const endpoints = [
    'https://eth.blockscout.com/api/v2/blocks?type=block',
    'https://ethereum.blockscout.com/api/v2/blocks?type=block',
  ]

  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'eth-validator-console/1.0',
        },
        signal: AbortSignal.timeout(7500),
      })

      if (!response.ok) continue

      const data: unknown = await response.json()
      const items =
        typeof data === 'object' &&
        data !== null &&
        Array.isArray((data as { items?: unknown }).items)
          ? (data as { items: unknown[] }).items
          : null

      if (!items) continue

      const blocks = items
        .slice(0, 10)
        .map(normalizeBlock)
        .filter((block): block is NonNullable<typeof block> => block !== null)

      if (blocks.length > 0) {
        return NextResponse.json({ blocks }, { status: 200 })
      }
    } catch {
      // Try the next Blockscout-compatible provider.
    }
  }

  const rpcBlocks = await fetchRpcBlocks()
  if (rpcBlocks) return NextResponse.json({ blocks: rpcBlocks }, { status: 200 })

  return NextResponse.json(
    { error: 'Unable to retrieve blocks from Blockscout or the configured mainnet RPC.' },
    { status: 502 },
  )
}
