import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

const RPC_URLS = [
  process.env.ETHEREUM_RPC_URL,
  process.env.ETH_RPC_URL,
  process.env.CHAINSTACK_RPC_URL,
  process.env.EXT_PUBLIC_ETH_RPC_URL,
  'https://ethereum-rpc.publicnode.com',
  'https://cloudflare-eth.com',
].filter((url): url is string => typeof url === 'string' && /^https?:\/\//i.test(url))

const BLOCK_COUNT = 10

type RpcBlock = {
  number?: unknown
  hash?: unknown
  timestamp?: unknown
  transactions?: unknown
  gasUsed?: unknown
  gasLimit?: unknown
  baseFeePerGas?: unknown
  miner?: unknown
}

function hexQuantity(value: unknown): bigint | null {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]+$/.test(value)) return null
  return BigInt(value)
}

async function rpcCall<T>(method: string, params: unknown[]): Promise<T> {
  let lastError: unknown = new Error('No Ethereum RPC provider is configured.')

  for (const url of RPC_URLS) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(8000),
      })

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }

      const payload = (await response.json()) as {
        result?: T
        error?: { message?: string }
      }

      if (payload.error) {
        throw new Error(payload.error.message || 'RPC provider returned an error.')
      }
      if (payload.result === undefined) {
        throw new Error('RPC provider returned no result.')
      }

      return payload.result
    } catch (error) {
      lastError = error
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Unable to reach an Ethereum RPC provider.')
}

function normalizeBlock(raw: unknown) {
  if (typeof raw !== 'object' || raw === null) return null
  const block = raw as RpcBlock

  const height = hexQuantity(block.number)
  const hash = typeof block.hash === 'string' ? block.hash : null
  const timestampSeconds = hexQuantity(block.timestamp)
  const gasUsed = hexQuantity(block.gasUsed)
  const gasLimit = hexQuantity(block.gasLimit)
  const baseFee = hexQuantity(block.baseFeePerGas)
  const transactions = Array.isArray(block.transactions) ? block.transactions : null
  const minerHash = typeof block.miner === 'string' ? block.miner : null

  if (
    height === null ||
    !hash ||
    timestampSeconds === null ||
    !transactions ||
    gasUsed === null ||
    gasLimit === null
  ) {
    return null
  }

  return {
    height: Number(height),
    hash,
    timestamp: new Date(Number(timestampSeconds) * 1000).toISOString(),
    transactions_count: transactions.length,
    gas_used: gasUsed.toString(),
    gas_limit: gasLimit.toString(),
    base_fee_per_gas: baseFee === null ? null : baseFee.toString(),
    miner: minerHash
      ? {
          hash: minerHash,
          name: null,
          ens_domain_name: null,
        }
      : null,
  }
}

export async function GET() {
  try {
    const latestHex = await rpcCall<string>('eth_blockNumber', [])
    const latest = hexQuantity(latestHex)

    if (latest === null || latest <= BigInt(0)) {
      return NextResponse.json(
        { error: 'Ethereum RPC returned an invalid latest block number.' },
        { status: 502 },
      )
    }

    const heights = Array.from({ length: BLOCK_COUNT }, (_, index) => latest - BigInt(index))
    const rawBlocks = await Promise.all(
      heights.map((height) =>
        rpcCall<unknown>('eth_getBlockByNumber', [`0x${height.toString(16)}`, false]),
      ),
    )

    const blocks = rawBlocks
      .map(normalizeBlock)
      .filter((block): block is NonNullable<typeof block> => block !== null)
      .sort((a, b) => b.height - a.height)

    if (blocks.length === 0) {
      return NextResponse.json(
        { error: 'No valid mainnet blocks were returned by the Ethereum RPC provider.' },
        { status: 502 },
      )
    }

    return NextResponse.json({ blocks }, { status: 200 })
  } catch (error) {
    const message =
      error instanceof Error
        ? `Unable to reach an Ethereum RPC provider: ${error.message}`
        : 'Unable to reach an Ethereum RPC provider.'
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
