import { NextRequest, NextResponse } from 'next/server'
import { formatWeiToEth, parseWeiAmount } from '../../eth-amount.mjs'

export const dynamic = 'force-dynamic'

const DEFAULT_ADDRESS = '0x9B7625Eb97AC328BAAcBbabCBCB14bcc7f06479C'
const RPC_BALANCE_ENDPOINTS = [
  'https://ethereum-rpc.publicnode.com',
  'https://eth.llamarpc.com',
  'https://rpc.ankr.com/eth',
  'https://cloudflare-eth.com',
]
const ADDRESS_PROVIDER_BASES = [
  'https://eth.blockscout.com/api/v2',
  'https://ethereum.blockscout.com/api/v2',
]

function isValidEthAddress(value: string) {
  return /^0x[a-fA-F0-9]{40}$/.test(value)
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

function hasItems(value: unknown): value is { items: unknown[] } {
  return typeof value === 'object' && value !== null &&
    'items' in value && Array.isArray(value.items)
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  headers: Record<string, string> = {},
): Promise<unknown | null> {
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'eth-validator-console/1.0',
        ...headers,
      },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return null
    return (await res.json()) as unknown
  } catch {
    return null
  }
}

async function fetchRpcBalanceWei(address: string): Promise<string | null> {
  const configuredRpcUrl = process.env.ETHEREUM_RPC_URL?.trim()
  const endpoints = configuredRpcUrl
    ? [configuredRpcUrl, ...RPC_BALANCE_ENDPOINTS.filter((endpoint) => endpoint !== configuredRpcUrl)]
    : RPC_BALANCE_ENDPOINTS

  for (const endpoint of endpoints) {
    try {
      if (configuredRpcUrl && endpoint === configuredRpcUrl) {
        const chainResponse = await fetch(endpoint, {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
          signal: AbortSignal.timeout(3000),
        })
        if (!chainResponse.ok) continue
        const chainData = (await chainResponse.json()) as { result?: unknown }
        if (chainData.result !== '0x1') continue
      }
      const res = await fetch(endpoint, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'eth_getBalance',
          params: [address, 'latest'],
        }),
        signal: AbortSignal.timeout(3000),
      })
      if (!res.ok) continue
      const data = (await res.json()) as { result?: unknown }
      if (typeof data.result === 'string' && /^0x[0-9a-fA-F]+$/.test(data.result)) {
        return BigInt(data.result).toString()
      }
    } catch {
      // Try the next public RPC provider.
    }
  }
  return null
}

async function fetchRoutescanTransactions(address: string): Promise<unknown[] | null> {
  const url = new URL('https://api.routescan.io/v2/network/mainnet/evm/1/etherscan/api')
  url.search = new URLSearchParams({
    module: 'account',
    action: 'txlist',
    address,
    page: '1',
    offset: '25',
    sort: 'desc',
  }).toString()
  const data = await fetchJsonWithTimeout(url.toString(), 6500)
  if (typeof data !== 'object' || data === null) return null
  const result = data as { status?: unknown; message?: unknown; result?: unknown }
  if (result.status === '0' && result.message === 'No transactions found' && Array.isArray(result.result) && result.result.length === 0) {
    return []
  }
  if (result.status !== '1' || !Array.isArray(result.result)) return null

  const transactions = result.result.map((item: unknown) => {
    if (typeof item !== 'object' || item === null) return null
    const tx = item as Record<string, unknown>
    const seconds = typeof tx.timeStamp === 'string' && /^\d+$/.test(tx.timeStamp)
      ? Number(tx.timeStamp)
      : NaN
    if (
      typeof tx.hash !== 'string' ||
      typeof tx.from !== 'string' ||
      typeof tx.to !== 'string' ||
      typeof tx.value !== 'string' ||
      !/^\d+$/.test(tx.value) ||
      !Number.isSafeInteger(seconds) ||
      !Number.isFinite(new Date(seconds * 1000).getTime()) ||
      (tx.isError !== '0' && tx.isError !== '1')
    ) return null
    return {
      hash: tx.hash,
      timestamp: new Date(seconds * 1000).toISOString(),
      from: { hash: tx.from },
      to: tx.to ? { hash: tx.to } : null,
      value: tx.value,
      status: tx.isError === '1' ? 'failed' : 'confirmed',
    }
  })
  return transactions.every((item) => item !== null) ? transactions : null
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
  let addrJson: unknown = null
  let txJson: unknown = null
  let internalJson: unknown = null
  let wdJson: unknown = null

  const apiKey = process.env.BLOCKSCOUT_API_KEY?.trim()
  const providers: { base: string; headers: Record<string, string> }[] = [
    ...(apiKey ? [{
      base: 'https://api.blockscout.com/1/api/v2',
      headers: { Authorization: `Bearer ${apiKey}` },
    }] : []),
    ...ADDRESS_PROVIDER_BASES.map((base) => ({ base, headers: {} })),
  ]

  for (const provider of providers) {
    const base = `${provider.base}/addresses/${targetAddress}`
    const [candidateAddr, candidateTx, candidateInternal, candidateWd] = await Promise.all([
      fetchJsonWithTimeout(base, 5500, provider.headers),
      fetchJsonWithTimeout(`${base}/transactions`, 6500, provider.headers),
      fetchJsonWithTimeout(`${base}/internal-transactions`, 4000, provider.headers),
      fetchJsonWithTimeout(`${base}/withdrawals`, 4500, provider.headers),
    ])

    if (addrJson === null && candidateAddr !== null) addrJson = candidateAddr
    if (!hasItems(txJson) && hasItems(candidateTx)) txJson = candidateTx
    if (!hasItems(internalJson) && hasItems(candidateInternal)) internalJson = candidateInternal
    if (!hasItems(wdJson) && hasItems(candidateWd)) wdJson = candidateWd
    if (addrJson !== null && hasItems(txJson) && hasItems(internalJson) && hasItems(wdJson)) break
  }

  let balanceWei: string | null = null
  if (typeof addrJson === 'object' && addrJson !== null) {
    const rawBal = (addrJson as { coin_balance?: unknown }).coin_balance
    if (typeof rawBal === 'string' && /^\d+$/.test(rawBal)) {
      balanceWei = BigInt(rawBal).toString()
    } else if (typeof rawBal === 'number' && Number.isSafeInteger(rawBal) && rawBal >= 0) {
      balanceWei = String(rawBal)
    }
  }

  if (balanceWei === null) {
    balanceWei = await fetchRpcBalanceWei(targetAddress)
  }

  if (balanceWei === null) {
    return NextResponse.json(
      { error: 'Unable to retrieve a verified Ethereum balance from the data providers. Please retry.' },
      { status: 502 },
    )
  }

  if (
    typeof txJson !== 'object' ||
    txJson === null ||
    !Array.isArray((txJson as { items?: unknown }).items)
  ) {
    const transactions = await fetchRoutescanTransactions(targetAddress)
    if (transactions === null) {
      return NextResponse.json(
        { error: 'Unable to retrieve transaction history from the data provider. Please retry.' },
        { status: 502 },
      )
    }
    txJson = { items: transactions }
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

    const fromMatch = from.toLowerCase() === lowerTarget
    const toMatch = to?.toLowerCase() === lowerTarget
    const direction =
      fromMatch && toMatch ? 'self' : toMatch ? 'in' : fromMatch ? 'out' : 'other'

    const status =
      typeof item.status === 'string'
        ? item.status
        : typeof item.result === 'string'
          ? item.result
          : item.success === false
            ? 'failed'
            : 'confirmed'

    const parsedWei = parseWeiAmount(item.value)
    if (parsedWei === null) return null
    const valueWei = parsedWei.toString()

    return {
      hash,
      kind,
      timestamp,
      from,
      to,
      valueWei,
      valueEth: formatWeiToEth(parsedWei),
      status,
      direction,
    }
  }

  const normalItems: RawTx[] = (txJson as { items: RawTx[] }).items.slice(0, 25)

  const internalItems: RawTx[] =
    typeof internalJson === 'object' &&
    internalJson !== null &&
    Array.isArray((internalJson as { items?: unknown }).items)
      ? ((internalJson as { items: RawTx[] }).items).slice(0, 25)
      : []

  const transactions = [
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

  const wdItems: RawWithdrawal[] =
    typeof wdJson === 'object' &&
    wdJson !== null &&
    Array.isArray((wdJson as { items?: unknown }).items)
      ? ((wdJson as { items: RawWithdrawal[] }).items).slice(0, 15)
      : []
  const dataWarnings: string[] = []
  if (
    typeof internalJson !== 'object' ||
    internalJson === null ||
    !Array.isArray((internalJson as { items?: unknown }).items)
  ) {
    dataWarnings.push('Internal transaction history is unavailable.')
  }
  if (
    typeof wdJson !== 'object' ||
    wdJson === null ||
    !Array.isArray((wdJson as { items?: unknown }).items)
  ) {
    dataWarnings.push('Validator withdrawal history is unavailable.')
  }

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
      const amountWei = parseWeiAmount(item.amount)
      if (!index || amountWei === null) return null

      return {
        index,
        validatorIndex,
        blockNumber,
        timestamp,
        amountEth: formatWeiToEth(amountWei),
      }
    })
    .filter((wd): wd is NonNullable<typeof wd> => wd !== null)

  return NextResponse.json(
    {
      address: targetAddress,
      balanceWei,
      balanceEth: formatWeiToEth(BigInt(balanceWei)),
      transactions,
      withdrawals,
      dataWarnings,
    },
    { status: 200 },
  )
}
