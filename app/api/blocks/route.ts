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

function rpcQuantity(value: unknown): bigint | null {
  if (typeof value !== 'string' || !/^0x(?:0|[1-9a-fA-F][0-9a-fA-F]*)$/.test(value)) {
    return null
  }
  return BigInt(value)
}

async function rpcCall(method: string, params: unknown[]): Promise<unknown> {
  const response = await fetch('https://ethereum-rpc.publicnode.com', {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(7500),
  })
  if (!response.ok) throw new Error(`RPC returned HTTP ${response.status}`)
  const payload: unknown = await response.json()
  if (typeof payload !== 'object' || payload === null || !('result' in payload)) {
    throw new Error('RPC returned an invalid response')
  }
  return payload.result
}

function normalizeRpcBlock(value: unknown, expectedHeight?: bigint) {
  if (typeof value !== 'object' || value === null) return null
  const block = value as Record<string, unknown>
  const height = rpcQuantity(block.number)
  const timestamp = rpcQuantity(block.timestamp)
  const gasUsed = rpcQuantity(block.gasUsed)
  const gasLimit = rpcQuantity(block.gasLimit)
  const baseFee = block.baseFeePerGas == null ? null : rpcQuantity(block.baseFeePerGas)
  if (
    height === null ||
    (expectedHeight !== undefined && height !== expectedHeight) ||
    height > BigInt(Number.MAX_SAFE_INTEGER) ||
    timestamp === null ||
    timestamp > BigInt('8640000000000') ||
    gasUsed === null ||
    gasLimit === null ||
    (block.baseFeePerGas != null && baseFee === null) ||
    typeof block.hash !== 'string' ||
    !/^0x[a-fA-F0-9]{64}$/.test(block.hash) ||
    !Array.isArray(block.transactions) ||
    !block.transactions.every((tx) => typeof tx === 'string' && /^0x[a-fA-F0-9]{64}$/.test(tx))
  ) {
    return null
  }
  const miner =
    typeof block.miner === 'string' && /^0x[a-fA-F0-9]{40}$/.test(block.miner)
      ? { hash: block.miner, name: null, ens_domain_name: null }
      : null
  return {
    height: Number(height),
    hash: block.hash,
    timestamp: new Date(Number(timestamp) * 1000).toISOString(),
    transactions_count: block.transactions.length,
    gas_used: gasUsed.toString(),
    gas_limit: gasLimit.toString(),
    base_fee_per_gas: baseFee?.toString() ?? null,
    miner,
  }
}

async function fetchRpcBlocks() {
  if (await rpcCall('eth_chainId', []) !== '0x1') {
    throw new Error('RPC is not Ethereum mainnet')
  }
  const latest = normalizeRpcBlock(await rpcCall('eth_getBlockByNumber', ['latest', false]))
  if (!latest) throw new Error('RPC returned an invalid latest block')

  const heights = Array.from({ length: Math.min(9, latest.height) }, (_, index) =>
    BigInt(latest.height - index - 1),
  )
  const blocks = await Promise.all(
    heights.map(async (height) =>
      normalizeRpcBlock(
        await rpcCall('eth_getBlockByNumber', [`0x${height.toString(16)}`, false]),
        height,
      ),
    ),
  )
  if (blocks.some((block) => block === null)) {
    throw new Error('RPC returned invalid block data')
  }
  return [latest, ...blocks]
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

  try {
    return NextResponse.json({ blocks: await fetchRpcBlocks() }, { status: 200 })
  } catch {
    // Report failure rather than displaying unverified or incomplete block data.
  }

  return NextResponse.json(
    { error: 'Unable to retrieve Ethereum mainnet blocks from the data providers.' },
    { status: 502 },
  )
}
