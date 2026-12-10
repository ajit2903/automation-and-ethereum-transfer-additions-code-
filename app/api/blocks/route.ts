import { NextResponse } from 'next/server'

type Block = {
  height: number
  hash: string
  timestamp: string
  transactions_count: number
  gas_used: string
  gas_limit: string
  base_fee_per_gas: string | null
  miner: {
    hash: string
    name: string | null
    ens_domain_name: string | null
  } | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseBlock(value: unknown): Block | null {
  if (!isRecord(value)) return null

  const miner = value.miner
  let parsedMiner: Block['miner'] = null

  if (miner !== null) {
    if (
      !isRecord(miner) ||
      typeof miner.hash !== 'string' ||
      (miner.name !== null && typeof miner.name !== 'string') ||
      (miner.ens_domain_name !== null && typeof miner.ens_domain_name !== 'string')
    ) {
      return null
    }

    parsedMiner = {
      hash: miner.hash,
      name: miner.name,
      ens_domain_name: miner.ens_domain_name,
    }
  }

  if (
    typeof value.height !== 'number' ||
    !Number.isSafeInteger(value.height) ||
    typeof value.hash !== 'string' ||
    typeof value.timestamp !== 'string' ||
    !Number.isFinite(Date.parse(value.timestamp)) ||
    typeof value.transactions_count !== 'number' ||
    !Number.isSafeInteger(value.transactions_count) ||
    typeof value.gas_used !== 'string' ||
    typeof value.gas_limit !== 'string' ||
    (value.base_fee_per_gas !== null && typeof value.base_fee_per_gas !== 'string')
  ) {
    return null
  }

  return {
    height: value.height,
    hash: value.hash,
    timestamp: value.timestamp,
    transactions_count: value.transactions_count,
    gas_used: value.gas_used,
    gas_limit: value.gas_limit,
    base_fee_per_gas: value.base_fee_per_gas,
    miner: parsedMiner,
  }
}

export async function GET() {
  try {
    const response = await fetch('https://eth.blockscout.com/api/v2/blocks', {
      headers: { accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    })

    if (!response.ok) {
      console.error(`Blockscout returned HTTP ${response.status}`)
      return NextResponse.json(
        { error: 'The block data provider is temporarily unavailable.' },
        { status: 502 },
      )
    }

    const payload: unknown = await response.json()
    if (!isRecord(payload) || !Array.isArray(payload.items)) {
      console.error('Blockscout returned an unexpected blocks response.')
      return NextResponse.json(
        { error: 'The block data provider returned an unexpected response.' },
        { status: 502 },
      )
    }

    const blocks: Block[] = []
    for (const item of payload.items.slice(0, 8)) {
      const block = parseBlock(item)
      if (block === null) {
        console.error('Blockscout returned invalid block data.')
        return NextResponse.json(
          { error: 'The block data provider returned invalid block data.' },
          { status: 502 },
        )
      }
      blocks.push(block)
    }

    if (blocks.length === 0) {
      console.error('Blockscout returned invalid block data.')
      return NextResponse.json(
        { error: 'The block data provider returned invalid block data.' },
        { status: 502 },
      )
    }

    return NextResponse.json(
      { blocks },
      { headers: { 'Cache-Control': 'public, s-maxage=10, stale-while-revalidate=20' } },
    )
  } catch (error) {
    console.error('Failed to retrieve Ethereum mainnet blocks.', error)
    return NextResponse.json(
      { error: 'Unable to retrieve Ethereum mainnet blocks right now.' },
      { status: 502 },
    )
  }
}
