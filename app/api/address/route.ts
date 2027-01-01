import { NextRequest, NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

const DEFAULT_ADDRESS = '0x9B7625Eb97AC328BAAcBbabCBCB14bcc7f06479C'
const WEI_PER_ETH = BigInt('1000000000000000000')

const RPC_URLS = [
  process.env.ETHEREUM_RPC_URL,
  process.env.ETH_RPC_URL,
  process.env.CHAINSTACK_RPC_URL,
  process.env.EXT_PUBLIC_ETH_RPC_URL,
  'https://ethereum-rpc.publicnode.com',
  'https://cloudflare-eth.com',
].filter((url): url is string => typeof url === 'string' && /^https?:\/\//i.test(url))

function isValidEthAddress(value: string) {
  return /^0x[a-fA-F0-9]{40}$/.test(value)
}

function formatWeiToEth(weiInput: unknown): string {
  if (typeof weiInput !== 'string' && typeof weiInput !== 'number') return '0'
  const raw = String(weiInput).trim()
  if (!/^\d+$/.test(raw)) return '0'

  const wei = BigInt(raw)
  const whole = wei / WEI_PER_ETH
  const remainder = wei % WEI_PER_ETH
  if (remainder === BigInt(0)) return whole.toString()

  const fracPadded = remainder.toString().padStart(18, '0').slice(0, 6).replace(/0+$/, '')
  return fracPadded ? `${whole.toString()}.${fracPadded}` : whole.toString()
}

function extractHash(party: unknown): string | null {
  if (typeof party !== 'object' || party === null) return null
  const hash = (party as { hash?: unknown }).hash
  return typeof hash === 'string' ? hash : null
}

type RawTx = {
  hash?: unknown
  transaction_hash?: unknown
  timestamp?: unknown
  from?: unknown
  to?: unknown
  value?: unknown
  status?: unknown
  result?: unknown
  success?: unknown
}

type RawWithdrawal = {
  index?: unknown
  validator_index?: unknown
  amount?: unknown
  block_number?: unknown
  timestamp?: unknown
}

type EthplorerTx = {
  hash?: unknown
  timestamp?: unknown
  from?: unknown
  to?: unknown
  rawValue?: unknown
  success?: unknown
}

async function fetchJsonWithTimeout(url: string, timeoutMs: number): Promise<unknown | null> {
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'eth-validator-console/1.0',
      },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return null
    return (await res.json()) as unknown
  } catch {
    return null
  }
}

async function rpcCall<T>(method: string, params: unknown[]): Promise<T> {
  let lastError: unknown = new Error('No Ethereum RPC provider is configured.')

  for (const url of RPC_URLS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(5000),
      })

      if (!res.ok) throw new Error(`HTTP ${res.status}`)

      const payload = (await res.json()) as {
        result?: T
        error?: { message?: string }
      }

      if (payload.error) throw new Error(payload.error.message || 'RPC provider returned an error.')
      if (payload.result === undefined) throw new Error('RPC provider returned no result.')

      return payload.result
    } catch (error) {
      lastError = error
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Unable to reach an Ethereum RPC provider.')
}

async function fetchRpcBalanceWei(address: string): Promise<string | null> {
  try {
    const result = await rpcCall<unknown>('eth_getBalance', [address, 'latest'])
    if (typeof result === 'string' && /^0x[0-9a-fA-F]+$/.test(result)) {
      return BigInt(result).toString()
    }
    return null
  } catch {
    return null
  }
}

async function fetchEthplorerTransactions(address: string): Promise<EthplorerTx[] | null> {
  try {
    const res = await fetch(
      `https://api.ethplorer.io/getAddressTransactions/${encodeURIComponent(address)}?apiKey=freekey&limit=25`,
      {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      },
    )
    if (!res.ok) return null
    const data: unknown = await res.json()
    return Array.isArray(data) ? (data as EthplorerTx[]) : null
  } catch {
    return null
  }
}

function directionFor(from: string, to: string | null, lowerTarget: string) {
  const fromMatch = from.toLowerCase() === lowerTarget
  const toMatch = to?.toLowerCase() === lowerTarget
  return fromMatch && toMatch ? 'self' : toMatch ? 'in' : fromMatch ? 'out' : 'other'
}

function normalizeEthplorerTx(item: EthplorerTx, lowerTarget: string) {
  const hash = typeof item.hash === 'string' ? item.hash : null
  const from = typeof item.from === 'string' ? item.from : null
  const to = typeof item.to === 'string' ? item.to : null
  if (!hash || !from) return null

  const tsSeconds = typeof item.timestamp === 'number' ? item.timestamp : Number(item.timestamp)
  const timestamp = Number.isFinite(tsSeconds)
    ? new Date(tsSeconds * 1000).toISOString()
    : null
  const rawValue =
    typeof item.rawValue === 'string'
      ? item.rawValue
      : typeof item.rawValue === 'number'
        ? String(item.rawValue)
        : ''
  const valueWei = /^\d+$/.test(rawValue) ? rawValue : '0'

  return {
    hash,
    kind: 'normal' as const,
    timestamp,
    from,
    to,
    valueWei,
    valueEth: formatWeiToEth(valueWei),
    status: item.success === false ? 'failed' : 'confirmed',
    direction: directionFor(from, to, lowerTarget),
  }
}

export async function GET(request: NextRequest) {
  const requested = request.nextUrl.searchParams.get('address')?.trim() ?? ''
  if (requested && !isValidEthAddress(requested)) {
    return NextResponse.json(
      { error: 'Invalid Ethereum address format. Expected a 42-character 0x address.' },
      { status: 400 },
    )
  }

  const targetAddress = requested || DEFAULT_ADDRESS
  const base = `https://eth.blockscout.com/api/v2/addresses/${targetAddress}`

  const [addrJson, txJson, internalJson, wdJson] = await Promise.all([
    fetchJsonWithTimeout(base, 5500),
    fetchJsonWithTimeout(`${base}/transactions`, 6500),
    fetchJsonWithTimeout(`${base}/internal-transactions`, 4000),
    fetchJsonWithTimeout(`${base}/withdrawals`, 4500),
  ])

  let balanceWei: string | null = null
  if (typeof addrJson === 'object' && addrJson !== null) {
    const rawBal = (addrJson as { coin_balance?: unknown }).coin_balance
    if (typeof rawBal === 'string' || typeof rawBal === 'number') {
      balanceWei = String(rawBal)
    }
  }

  if (balanceWei === null) {
    balanceWei = await fetchRpcBalanceWei(targetAddress)
  }

  const lowerTarget = targetAddress.toLowerCase()

  const normalizeTx = (item: RawTx, kind: 'normal' | 'internal') => {
    const hash =
      typeof item.hash === 'string'
        ? item.hash
        : typeof item.transaction_hash === 'string'
          ? item.transaction_hash
          : null
    const timestamp = typeof item.timestamp === 'string' ? item.timestamp : null
    const from = extractHash(item.from)
    const to = extractHash(item.to)
    if (!hash || !from) return null

    const status =
      typeof item.status === 'string'
        ? item.status
        : typeof item.result === 'string'
          ? item.result
          : item.success === false
            ? 'failed'
            : 'confirmed'

    const rawWei =
      typeof item.value === 'string' || typeof item.value === 'number'
        ? String(item.value).trim()
        : '0'
    const valueWei = /^\d+$/.test(rawWei) ? rawWei : '0'

    return {
      hash,
      kind,
      timestamp,
      from,
      to,
      valueWei,
      valueEth: formatWeiToEth(valueWei),
      status,
      direction: directionFor(from, to, lowerTarget),
    }
  }

  const normalItems: RawTx[] =
    typeof txJson === 'object' &&
    txJson !== null &&
    Array.isArray((txJson as { items?: unknown }).items)
      ? ((txJson as { items: RawTx[] }).items).slice(0, 25)
      : []

  const internalItems: RawTx[] =
    typeof internalJson === 'object' &&
    internalJson !== null &&
    Array.isArray((internalJson as { items?: unknown }).items)
      ? ((internalJson as { items: RawTx[] }).items).slice(0, 25)
      : []

  const blockscoutTxAvailable = txJson !== null || internalJson !== null

  let transactions = [
    ...normalItems.map((item) => normalizeTx(item, 'normal')),
    ...internalItems.map((item) => normalizeTx(item, 'internal')),
  ]
    .filter((tx): tx is NonNullable<typeof tx> => tx !== null)
    .sort((a, b) => {
      const ta = a.timestamp ? Date.parse(a.timestamp) : 0
      const tb = b.timestamp ? Date.parse(b.timestamp) : 0
      return tb - ta
    })
    .slice(0, 30)

  let transactionsUnavailable = false

  if (!blockscoutTxAvailable) {
    const ethplorerItems = await fetchEthplorerTransactions(targetAddress)

    if (ethplorerItems !== null) {
      transactions = ethplorerItems
        .map((item) => normalizeEthplorerTx(item, lowerTarget))
        .filter((tx): tx is NonNullable<typeof tx> => tx !== null)
        .sort((a, b) => {
          const ta = a.timestamp ? Date.parse(a.timestamp) : 0
          const tb = b.timestamp ? Date.parse(b.timestamp) : 0
          return tb - ta
        })
        .slice(0, 30)
    } else {
      transactionsUnavailable = true
    }
  }

  const wdItems: RawWithdrawal[] =
    typeof wdJson === 'object' &&
    wdJson !== null &&
    Array.isArray((wdJson as { items?: unknown }).items)
      ? ((wdJson as { items: RawWithdrawal[] }).items).slice(0, 15)
      : []

  const withdrawalsUnavailable = wdJson === null

  const withdrawals = wdItems
    .map((item) => {
      const index =
        typeof item.index === 'number' || typeof item.index === 'string'
          ? String(item.index)
          : null
      const validatorIndex =
        typeof item.validator_index === 'number' || typeof item.validator_index === 'string'
          ? String(item.validator_index)
          : null
      const blockNumber =
        typeof item.block_number === 'number' || typeof item.block_number === 'string'
          ? String(item.block_number)
          : null
      const timestamp = typeof item.timestamp === 'string' ? item.timestamp : null
      if (!index) return null

      return {
        index,
        validatorIndex,
        blockNumber,
        timestamp,
        amountEth: formatWeiToEth(item.amount),
      }
    })
    .filter((wd): wd is NonNullable<typeof wd> => wd !== null)

  if (balanceWei === null && transactionsUnavailable && withdrawalsUnavailable) {
    return NextResponse.json(
      { error: 'Ethereum mainnet data providers timed out. Please retry in a few seconds.' },
      { status: 502 },
    )
  }

  const finalBalanceWei = balanceWei ?? '0'

  return NextResponse.json(
    {
      address: targetAddress,
      balanceWei: finalBalanceWei,
      balanceEth: formatWeiToEth(finalBalanceWei),
      balanceUnavailable: balanceWei === null,
      transactions,
      transactionsUnavailable,
      withdrawals,
      withdrawalsUnavailable,
    },
    { status: 200 },
  )
}
