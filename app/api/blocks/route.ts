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

async function fetchRpcHeadBlock() {
  const rpcUrl =
    process.env.CHAINSTACK_RPC_URL?.trim() ||
    process.env.ETH_RPC_URL?.trim() ||
    "https://ethereum-mainnet.core.chainstack.com/299101dc807dc58c32b450897e22b372"

  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_getBlockByNumber",
      params: ["latest", false],
    }),
    cache: "no-store",
  })
  if (!res.ok) return null
  const json = await res.json()
  const b = json?.result
  if (!b?.number) return null
  return [
    {
      number: parseInt(b.number, 16),
      hash: b.hash,
      timestamp: parseInt(b.timestamp || "0x0", 16),
      source: "chainstack-rpc",
    },
  ]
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
    const rpcBlocks = await fetchRpcHeadBlock()
    if (rpcBlocks && rpcBlocks.length > 0) {
      return NextResponse.json({ blocks: rpcBlocks, source: "chainstack-rpc" }, { status: 200 })
    }
  } catch {
    // Fall through to degraded response
  }

  return NextResponse.json(
    {
      blocks: [],
      degraded: true,
      error: 'Unable to reach a verified Blockscout provider.',
    },
    { status: 200 },
  )
}
