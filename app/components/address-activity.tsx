'use client'

import { useEffect, useMemo, useState } from 'react'
import { formatWeiToEth, parseWeiAmount } from '../eth-amount.mjs'

type AddressTx = {
  hash: string
  kind?: 'normal' | 'internal'
  timestamp: string | null
  from: string
  to: string | null
  valueWei?: string
  valueEth: string
  status: string
  direction: 'in' | 'out' | 'self' | 'other'
}

type AddressWithdrawal = {
  index: string
  validatorIndex: string | null
  blockNumber: string | null
  timestamp: string | null
  amountEth: string
}

type AddressPayload = {
  address: string
  balanceWei: string
  balanceEth: string
  transactions: AddressTx[]
  withdrawals: AddressWithdrawal[]
  dataWarnings: string[]
}

type ClientSummary = {
  clientAddress: string
  count: number
  totalEth: string
  lastTimestamp: string | null
}

type SavedAddress = {
  address: string
  label: string
}

const STORAGE_KEY = 'eth_console_watched_addresses_v1'
function isValidEthAddress(value: string) {
  return /^0x[a-fA-F0-9]{40}$/.test(value.trim())
}

function shortenHash(value: string) {
  if (value.length <= 16) return value
  return `${value.slice(0, 8)}…${value.slice(-6)}`
}

export default function AddressActivity({ address }: { address: string }) {
  const [savedList, setSavedList] = useState<SavedAddress[]>([
    { address, label: 'Primary New Address' },
  ])
  const [prevAddress, setPrevAddress] = useState(address)
  const [watchedAddress, setWatchedAddress] = useState(address)
  if (prevAddress !== address) {
    setPrevAddress(address)
    setWatchedAddress(address)
  }
  const [draftAddress, setDraftAddress] = useState('')
  const [draftLabel, setDraftLabel] = useState('')
  const [detailsByAddress, setDetailsByAddress] = useState<Record<string, AddressPayload>>({})
  const [viewAllCombined, setViewAllCombined] = useState(true)
  const [data, setData] = useState<AddressPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isRefreshing, setIsRefreshing] = useState(true)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (cancelled) return
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY)
        if (!raw) {
          setSavedList([{ address, label: 'Primary Live Address' }])
          return
        }
        const parsed = JSON.parse(raw) as unknown
        if (!Array.isArray(parsed)) {
          setSavedList([{ address, label: 'Primary Live Address' }])
          return
        }
        const valid = parsed.filter(
          (item): item is SavedAddress =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as SavedAddress).address === 'string' &&
            isValidEthAddress((item as SavedAddress).address) &&
            typeof (item as SavedAddress).label === 'string',
        )
        if (valid.length > 0) {
          const hasPrimary = valid.some(
            (item) => item.address.toLowerCase() === address.toLowerCase(),
          )
          setSavedList(
            hasPrimary ? valid : [{ address, label: 'Primary Live Address' }, ...valid],
          )
        } else {
          setSavedList([{ address, label: 'Primary Live Address' }])
        }
      } catch {
        setSavedList([{ address, label: 'Primary Live Address' }])
      }
    })
    return () => {
      cancelled = true
    }
  }, [address])

  const persistSavedList = (next: SavedAddress[]) => {
    setSavedList(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore storage write issues
    }
  }

  useEffect(() => {
    let active = true
    let controller: AbortController | null = null

    const fetchDirectAddress = async (
      target: string,
      signal: AbortSignal,
    ): Promise<AddressPayload> => {
      const providers = [
        'https://eth.blockscout.com/api/v2',
        'https://ethereum.blockscout.com/api/v2',
      ]

      for (const provider of providers) {
        try {
          const base = `${provider}/addresses/${target}`
          const [addressResponse, transactionsResponse, withdrawalsResponse] = await Promise.all([
            fetch(base, { cache: 'no-store', signal }),
            fetch(`${base}/transactions`, { cache: 'no-store', signal }),
            fetch(`${base}/withdrawals`, { cache: 'no-store', signal }),
          ])

          if (!addressResponse.ok || !transactionsResponse.ok) continue

          const addressJson = (await addressResponse.json()) as { coin_balance?: unknown }
          const transactionsJson = (await transactionsResponse.json()) as { items?: unknown }
          let withdrawalsJson: { items?: unknown } | null = null
          if (withdrawalsResponse.ok) {
            try {
              withdrawalsJson = (await withdrawalsResponse.json()) as { items?: unknown }
            } catch {
              withdrawalsJson = null
            }
          }

          const rawBalance = addressJson.coin_balance
          let balanceWei =
            typeof rawBalance === 'string' && /^\d+$/.test(rawBalance)
              ? BigInt(rawBalance)
              : null

          if (balanceWei === null) {
            for (const rpc of [
              'https://eth.llamarpc.com',
              'https://rpc.ankr.com/eth',
              'https://cloudflare-eth.com',
            ]) {
              try {
                const rpcResponse = await fetch(rpc, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    jsonrpc: '2.0',
                    id: 1,
                    method: 'eth_getBalance',
                    params: [target, 'latest'],
                  }),
                  signal,
                })
                if (!rpcResponse.ok) continue
                const rpcJson = (await rpcResponse.json()) as { result?: unknown }
                if (
                  typeof rpcJson.result === 'string' &&
                  /^0x[0-9a-fA-F]+$/.test(rpcJson.result)
                ) {
                  balanceWei = BigInt(rpcJson.result)
                  break
                }
              } catch {
                // Try the next public RPC provider.
              }
            }
          }

          if (
            balanceWei === null ||
            !Array.isArray(transactionsJson.items)
          ) {
            continue
          }

          const lowerTarget = target.toLowerCase()
          const transactions = (
            transactionsJson.items
            .map((item: unknown) => {
              if (typeof item !== 'object' || item === null) return null
              const raw = item as {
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
              const hash =
                typeof raw.hash === 'string'
                  ? raw.hash
                  : typeof raw.transaction_hash === 'string'
                    ? raw.transaction_hash
                    : null
              const from =
                typeof raw.from === 'object' &&
                raw.from !== null &&
                typeof (raw.from as { hash?: unknown }).hash === 'string'
                  ? (raw.from as { hash: string }).hash
                  : null
              const to =
                typeof raw.to === 'object' &&
                raw.to !== null &&
                typeof (raw.to as { hash?: unknown }).hash === 'string'
                  ? (raw.to as { hash: string }).hash
                  : null
              const parsedWei = parseWeiAmount(raw.value)
              if (!hash || !from || parsedWei === null) return null

              const fromMatch = from.toLowerCase() === lowerTarget
              const toMatch = to?.toLowerCase() === lowerTarget
              return {
                hash,
                timestamp: typeof raw.timestamp === 'string' ? raw.timestamp : null,
                from,
                to,
                valueWei: parsedWei.toString(),
                valueEth: formatWeiToEth(parsedWei),
                status:
                  typeof raw.status === 'string'
                    ? raw.status
                    : typeof raw.result === 'string'
                      ? raw.result
                      : raw.success === false
                        ? 'failed'
                        : 'confirmed',
                direction:
                  fromMatch && toMatch
                    ? ('self' as const)
                    : toMatch
                      ? ('in' as const)
                      : fromMatch
                        ? ('out' as const)
                        : ('other' as const),
              }
            })
            .filter((tx) => tx !== null)
            .sort((a, b) => {
              const ta = a.timestamp ? Date.parse(a.timestamp) : 0
              const tb = b.timestamp ? Date.parse(b.timestamp) : 0
              return tb - ta
            })
            .slice(0, 30)
          ) as AddressTx[]

          const withdrawals = Array.isArray(withdrawalsJson?.items)
            ? withdrawalsJson.items
                .map((item: unknown) => {
                  if (typeof item !== 'object' || item === null) return null
                  const raw = item as {
                    index?: unknown
                    validator_index?: unknown
                    block_number?: unknown
                    timestamp?: unknown
                    amount?: unknown
                  }
                  const amountWei = parseWeiAmount(raw.amount)
                  if (amountWei === null) return null
                  return {
                    index:
                      typeof raw.index === 'number' || typeof raw.index === 'string'
                        ? String(raw.index)
                        : '',
                    validatorIndex:
                      typeof raw.validator_index === 'number' ||
                      typeof raw.validator_index === 'string'
                        ? String(raw.validator_index)
                        : null,
                    blockNumber:
                      typeof raw.block_number === 'number' ||
                      typeof raw.block_number === 'string'
                        ? String(raw.block_number)
                        : null,
                    timestamp: typeof raw.timestamp === 'string' ? raw.timestamp : null,
                    amountEth: formatWeiToEth(amountWei),
                  }
                })
                .filter((item): item is AddressWithdrawal => item !== null)
                .slice(0, 15)
            : []

          return {
            address: target,
            balanceWei: balanceWei.toString(),
            balanceEth: formatWeiToEth(balanceWei),
            transactions,
            withdrawals,
            dataWarnings: [
              'Balance and activity were retrieved directly by your browser.',
            ],
          }
        } catch {
          // Try the next public explorer provider.
        }
      }

      throw new Error(
        'Ethereum providers are currently unreachable. Open the address on Etherscan for direct verification.',
      )
    }

    const fetchOneAddress = async (target: string, signal: AbortSignal): Promise<AddressPayload> => {
      const response = await fetch(`/api/address?address=${encodeURIComponent(target)}`, {
        cache: 'no-store',
        signal,
      })
      const contentType = response.headers.get('content-type') ?? ''
      if (!contentType.includes('application/json')) {
        throw new Error(`Address service returned an unexpected response (HTTP ${response.status}).`)
      }
      const payload = (await response.json()) as Partial<AddressPayload> & { error?: string }
      if (!response.ok) {
        try {
          return await fetchDirectAddress(target, signal)
        } catch (directError) {
          throw new Error(
            directError instanceof Error
              ? directError.message
              : payload.error || 'Unable to check Ethereum mainnet address right now.',
          )
        }
      }
      const balanceWei = parseWeiAmount(payload.balanceWei)
      if (
        balanceWei === null ||
        typeof payload.balanceEth !== 'string' ||
        !Array.isArray(payload.transactions) ||
        !Array.isArray(payload.withdrawals)
      ) {
        throw new Error('Address service returned incomplete balance or activity data.')
      }
      return {
        address: payload.address ?? target,
        balanceWei: balanceWei.toString(),
        balanceEth: payload.balanceEth,
        transactions: payload.transactions,
        withdrawals: payload.withdrawals,
        dataWarnings: Array.isArray(payload.dataWarnings)
          ? payload.dataWarnings.filter((warning): warning is string => typeof warning === 'string')
          : [],
      }
    }

    const loadAll = async () => {
      if (controller) return
      controller = new AbortController()
      const signal = controller.signal
      setIsRefreshing(true)
      setError(null)

      try {
        const selectedPayload = await fetchOneAddress(watchedAddress, signal)
        if (!active) return

        setData(selectedPayload)
        setDetailsByAddress((prev) => ({
          ...prev,
          [selectedPayload.address.toLowerCase()]: selectedPayload,
        }))
        setUpdatedAt(new Date())

        const others = savedList
          .map((item) => item.address)
          .filter((addr) => addr.toLowerCase() !== watchedAddress.toLowerCase())

        if (others.length > 0) {
          const settled = await Promise.allSettled(
            others.map((addr) => fetchOneAddress(addr, signal)),
          )
          if (!active) return
          setDetailsByAddress((prev) => {
            const next = { ...prev }
            for (const result of settled) {
              if (result.status === 'fulfilled') {
                next[result.value.address.toLowerCase()] = result.value
              }
            }
            return next
          })
        }
      } catch (loadError) {
        if (active && !signal.aborted) {
          setData(null)
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'An unexpected error occurred while checking address activity.',
          )
        }
      } finally {
        controller = null
        if (active) setIsRefreshing(false)
      }
    }

    setData(null)
    setUpdatedAt(null)
    void loadAll()
    const interval = window.setInterval(() => void loadAll(), 15_000)

    return () => {
      active = false
      window.clearInterval(interval)
      controller?.abort()
    }
  }, [watchedAddress, savedList, refreshKey])

  const activeTransactions = useMemo<Array<AddressTx & { trackedOwner?: string }>>(() => {
    if (viewAllCombined && savedList.length > 1) {
      const seen = new Set<string>()
      const merged: Array<AddressTx & { trackedOwner?: string }> = []
      for (const item of savedList) {
        const payload = detailsByAddress[item.address.toLowerCase()]
        if (!payload) continue
        for (const tx of payload.transactions) {
          const dedupeKey = `${tx.hash}-${tx.kind ?? 'normal'}-${item.address.toLowerCase()}`
          if (seen.has(dedupeKey)) continue
          seen.add(dedupeKey)
          merged.push({ ...tx, trackedOwner: item.label })
        }
      }
      return merged
        .sort((a, b) => {
          const ta = a.timestamp ? Date.parse(a.timestamp) : 0
          const tb = b.timestamp ? Date.parse(b.timestamp) : 0
          return tb - ta
        })
        .slice(0, 50)
    }
    return data ? data.transactions : []
  }, [viewAllCombined, savedList, detailsByAddress, data])

  const activeWithdrawals = useMemo<AddressWithdrawal[]>(() => {
    if (viewAllCombined && savedList.length > 1) {
      const merged: AddressWithdrawal[] = []
      for (const item of savedList) {
        const payload = detailsByAddress[item.address.toLowerCase()]
        if (!payload) continue
        merged.push(...payload.withdrawals)
      }
      return merged.slice(0, 30)
    }
    return data ? data.withdrawals : []
  }, [viewAllCombined, savedList, detailsByAddress, data])

  const clientSummaries = useMemo<ClientSummary[]>(() => {
    if (activeTransactions.length === 0) return []
    const map = new Map<
      string,
      { clientAddress: string; count: number; totalWei: bigint; lastTimestamp: string | null }
    >()

    for (const tx of activeTransactions) {
      if (tx.direction !== 'in') continue
      const key = tx.from.toLowerCase()
      const wei = tx.valueWei && /^\d+$/.test(tx.valueWei) ? BigInt(tx.valueWei) : BigInt(0)
      const existing = map.get(key)
      if (!existing) {
        map.set(key, {
          clientAddress: tx.from,
          count: 1,
          totalWei: wei,
          lastTimestamp: tx.timestamp,
        })
      } else {
        existing.count += 1
        existing.totalWei += wei
        if (
          tx.timestamp &&
          (!existing.lastTimestamp ||
            Date.parse(tx.timestamp) > Date.parse(existing.lastTimestamp))
        ) {
          existing.lastTimestamp = tx.timestamp
        }
      }
    }

    return Array.from(map.values())
      .sort((a, b) => (b.totalWei > a.totalWei ? 1 : b.totalWei < a.totalWei ? -1 : 0))
      .map((entry) => ({
        clientAddress: entry.clientAddress,
        count: entry.count,
        totalEth: formatWeiToEth(entry.totalWei),
        lastTimestamp: entry.lastTimestamp,
      }))
  }, [activeTransactions])

  const handleCopyAddress = async () => {
    try {
      await navigator.clipboard.writeText(watchedAddress)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  const handleAddWatchedAddress = (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    const trimmed = draftAddress.trim()
    if (!isValidEthAddress(trimmed)) {
      setError('Enter a valid 42-character 0x Ethereum address to add to your console.')
      return
    }
    const label = draftLabel.trim() || `Client / Wallet ${savedList.length}`
    const exists = savedList.some((item) => item.address.toLowerCase() === trimmed.toLowerCase())
    if (!exists) {
      persistSavedList([...savedList, { address: trimmed, label }])
    }
    setWatchedAddress(trimmed)
    setDraftAddress('')
    setDraftLabel('')
  }

  const handleRemoveWatchedAddress = (target: string) => {
    if (target.toLowerCase() === address.toLowerCase()) return
    const next = savedList.filter((item) => item.address.toLowerCase() !== target.toLowerCase())
    persistSavedList(next)
    if (watchedAddress.toLowerCase() === target.toLowerCase()) {
      setWatchedAddress(address)
    }
  }

  return (
    <div>
      <div style={{ marginBottom: '1rem' }}>
        <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#526078', marginBottom: '0.4rem' }}>
          Tracked Wallets &amp; Client Addresses ({savedList.length})
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem' }}>
          {savedList.map((item) => {
            const active = item.address.toLowerCase() === watchedAddress.toLowerCase()
            const bal = detailsByAddress[item.address.toLowerCase()]?.balanceEth
            const isPrimary = item.address.toLowerCase() === address.toLowerCase()
            return (
              <div
                key={item.address}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  border: `1px solid ${active ? '#172033' : '#d8deea'}`,
                  borderRadius: '8px',
                  background: active ? '#172033' : '#f8fafc',
                  color: active ? '#fff' : '#172033',
                  padding: '0.35rem 0.6rem',
                  fontSize: '0.82rem',
                }}
              >
                <button
                  type="button"
                  onClick={() => setWatchedAddress(item.address)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: 'inherit',
                    cursor: 'pointer',
                    padding: 0,
                    textAlign: 'left',
                    fontSize: 'inherit',
                    touchAction: 'manipulation',
                  }}
                >
                  <strong>{item.label}</strong> ({shortenHash(item.address)})
                  {bal !== undefined ? ` · ${bal} ETH` : ''}
                </button>
                {!isPrimary && (
                  <button
                    type="button"
                    aria-label={`Remove ${item.label}`}
                    onClick={() => handleRemoveWatchedAddress(item.address)}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: active ? '#cbd5e1' : '#526078',
                      cursor: 'pointer',
                      padding: '0 0.2rem',
                      fontSize: '0.9rem',
                      touchAction: 'manipulation',
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            )
          })}
        </div>

        <form
          onSubmit={handleAddWatchedAddress}
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '0.5rem',
            alignItems: 'center',
          }}
        >
          <input
            type="text"
            placeholder="Client or old wallet label (optional)"
            value={draftLabel}
            onChange={(event) => setDraftLabel(event.target.value)}
            style={{
              flex: '1 1 160px',
              padding: '0.45rem 0.65rem',
              border: '1px solid #d8deea',
              borderRadius: '6px',
              fontSize: '0.85rem',
              touchAction: 'manipulation',
            }}
          />
          <input
            type="text"
            placeholder="Add client / old wallet 0x... address"
            value={draftAddress}
            onChange={(event) => setDraftAddress(event.target.value)}
            spellCheck={false}
            style={{
              flex: '2 1 260px',
              padding: '0.45rem 0.65rem',
              border: '1px solid #9aa8bd',
              borderRadius: '6px',
              fontFamily: 'monospace',
              fontSize: '0.85rem',
              touchAction: 'manipulation',
            }}
          />
          <button
            type="submit"
            style={{
              padding: '0.45rem 0.85rem',
              border: '1px solid #172033',
              borderRadius: '6px',
              background: '#172033',
              color: '#fff',
              cursor: 'pointer',
              fontSize: '0.85rem',
              touchAction: 'manipulation',
            }}
          >
            Add &amp; Inspect
          </button>
        </form>

        <div style={{ overflowX: 'auto', marginTop: '0.85rem' }}>
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              textAlign: 'left',
              fontSize: '0.83rem',
            }}
          >
            <thead>
              <tr>
                {['Label', 'Address', 'Balance', 'Incoming', 'Total Txs', 'Withdrawals', 'Action'].map(
                  (heading) => (
                    <th
                      key={heading}
                      scope="col"
                      style={{
                        padding: '0.45rem 0.5rem',
                        borderBottom: '1px solid #d8deea',
                        color: '#526078',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {heading}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {savedList.map((item) => {
                const detail = detailsByAddress[item.address.toLowerCase()]
                const incomingCount = detail
                  ? detail.transactions.filter((tx) => tx.direction === 'in').length
                  : null
                const isSelected = item.address.toLowerCase() === watchedAddress.toLowerCase()
                return (
                  <tr
                    key={`overview-${item.address}`}
                    style={{ background: isSelected ? '#f8fafc' : 'transparent' }}
                  >
                    <td style={{ padding: '0.45rem 0.5rem', borderBottom: '1px solid #e8ecf2', fontWeight: 600 }}>
                      {item.label}
                    </td>
                    <td style={{ padding: '0.45rem 0.5rem', borderBottom: '1px solid #e8ecf2', fontFamily: 'monospace' }}>
                      <a href={`https://etherscan.io/address/${item.address}`} target="_blank" rel="noreferrer">
                        {shortenHash(item.address)}
                      </a>
                    </td>
                    <td style={{ padding: '0.45rem 0.5rem', borderBottom: '1px solid #e8ecf2', whiteSpace: 'nowrap' }}>
                      {detail ? `${detail.balanceEth} ETH` : 'Loading…'}
                    </td>
                    <td style={{ padding: '0.45rem 0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                      {incomingCount !== null ? incomingCount : '…'}
                    </td>
                    <td style={{ padding: '0.45rem 0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                      {detail ? detail.transactions.length : '…'}
                    </td>
                    <td style={{ padding: '0.45rem 0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                      {detail ? detail.withdrawals.length : '…'}
                    </td>
                    <td style={{ padding: '0.45rem 0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                      <button
                        type="button"
                        onClick={() => {
                          setWatchedAddress(item.address)
                          setViewAllCombined(false)
                        }}
                        style={{
                          padding: '0.25rem 0.55rem',
                          border: '1px solid #9aa8bd',
                          borderRadius: '5px',
                          background: '#fff',
                          color: '#172033',
                          cursor: 'pointer',
                          fontSize: '0.78rem',
                          touchAction: 'manipulation',
                        }}
                      >
                        Details
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '0.65rem',
          marginBottom: '0.85rem',
        }}
      >
        <button
          type="button"
          onClick={() => void handleCopyAddress()}
          style={{
            padding: '0.45rem 0.75rem',
            border: '1px solid #9aa8bd',
            borderRadius: '6px',
            background: '#fff',
            color: '#172033',
            cursor: 'pointer',
            fontSize: '0.85rem',
            touchAction: 'manipulation',
          }}
        >
          {copied ? 'Address copied' : 'Copy selected address'}
        </button>
        <button
          type="button"
          onClick={() => setRefreshKey((k) => k + 1)}
          disabled={isRefreshing}
          style={{
            padding: '0.45rem 0.75rem',
            border: '1px solid #9aa8bd',
            borderRadius: '6px',
            background: '#fff',
            color: '#172033',
            cursor: isRefreshing ? 'wait' : 'pointer',
            fontSize: '0.85rem',
            touchAction: 'manipulation',
            minWidth: '148px',
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          {isRefreshing ? 'Checking…' : 'Check deposits now'}
        </button>
        <a
          href={`https://etherscan.io/address/${watchedAddress}`}
          target="_blank"
          rel="noreferrer"
          style={{ fontSize: '0.9rem' }}
        >
          Open on Etherscan
        </a>
      </div>

      <div
        style={{
          padding: '0.85rem 1rem',
          background: '#f1f5f9',
          borderRadius: '8px',
          marginBottom: '0.9rem',
        }}
      >
        <div style={{ fontSize: '0.85rem', color: '#526078', overflowWrap: 'anywhere' }}>
          Balance for <code>{watchedAddress}</code>
        </div>
        <div style={{ fontSize: '1.4rem', fontWeight: 700, color: '#172033' }}>
          {data ? `${data.balanceEth} ETH` : isRefreshing ? 'Checking…' : 'Unavailable'}
        </div>
        <div style={{ fontSize: '0.8rem', color: '#526078' }}>
          {updatedAt
            ? `Last checked ${updatedAt.toLocaleTimeString()} · auto-refreshes every 15 seconds`
            : 'Waiting for Ethereum mainnet data'}
        </div>
      </div>

      {error && (
        <p
          role="alert"
          style={{
            padding: '0.75rem',
            color: '#8a1c1c',
            background: '#fff0f0',
            borderRadius: '6px',
            fontSize: '0.9rem',
          }}
        >
          {error}
        </p>
      )}
      {data?.dataWarnings.map((warning) => (
        <p
          key={warning}
          role="status"
          style={{
            padding: '0.65rem 0.75rem',
            color: '#8a4b08',
            background: '#fff8e6',
            borderRadius: '6px',
            fontSize: '0.9rem',
          }}
        >
          {warning}
        </p>
      ))}

      <div style={{ marginBottom: '1rem', minHeight: '3.25rem' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.5rem',
            marginBottom: '0.4rem',
          }}
        >
          <strong style={{ fontSize: '0.95rem' }}>
            Incoming Clients Summary ({clientSummaries.length})
          </strong>
          {savedList.length > 1 && (
            <button
              type="button"
              onClick={() => setViewAllCombined((v) => !v)}
              style={{
                padding: '0.25rem 0.6rem',
                border: '1px solid #9aa8bd',
                borderRadius: '5px',
                background: viewAllCombined ? '#172033' : '#fff',
                color: viewAllCombined ? '#fff' : '#172033',
                cursor: 'pointer',
                fontSize: '0.78rem',
                touchAction: 'manipulation',
              }}
            >
              {viewAllCombined ? 'Showing: All Tracked Wallets' : 'Showing: Selected Wallet Only'}
            </button>
          )}
        </div>
        {!data ? (
          <p style={{ margin: 0, color: '#526078', fontSize: '0.9rem' }}>
            {isRefreshing ? 'Loading incoming client transfers…' : 'Waiting for address data.'}
          </p>
        ) : clientSummaries.length === 0 ? (
          <p style={{ margin: 0, color: '#526078', fontSize: '0.9rem' }}>
            No incoming client transfers found on{' '}
            {viewAllCombined && savedList.length > 1 ? 'your tracked addresses' : 'this address'}{' '}
            yet. If your clients sent ETH to your old wallet or hold ETH in their own wallets, add
            those <code>0x...</code> addresses in the form above to view all their balances and
            transactions here.
          </p>
        ) : (
            <div style={{ overflowX: 'auto' }}>
              <table
                style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  textAlign: 'left',
                  fontSize: '0.85rem',
                }}
              >
                <thead>
                  <tr>
                    {['Client Address (From)', 'Deposits', 'Total Received', 'Last Seen', 'Action'].map(
                      (heading) => (
                        <th
                          key={heading}
                          scope="col"
                          style={{
                            padding: '0.5rem',
                            borderBottom: '1px solid #d8deea',
                            color: '#526078',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {heading}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {clientSummaries.map((client) => (
                    <tr key={client.clientAddress}>
                      <td style={{ padding: '0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                        <a
                          href={`https://etherscan.io/address/${client.clientAddress}`}
                          target="_blank"
                          rel="noreferrer"
                          style={{ fontFamily: 'monospace' }}
                        >
                          {shortenHash(client.clientAddress)}
                        </a>
                      </td>
                      <td style={{ padding: '0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                        {client.count}
                      </td>
                      <td
                        style={{
                          padding: '0.5rem',
                          borderBottom: '1px solid #e8ecf2',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {client.totalEth} ETH
                      </td>
                      <td
                        style={{
                          padding: '0.5rem',
                          borderBottom: '1px solid #e8ecf2',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {client.lastTimestamp
                          ? new Date(client.lastTimestamp).toLocaleTimeString()
                          : 'Unavailable'}
                      </td>
                      <td style={{ padding: '0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                        <button
                          type="button"
                          onClick={() => setWatchedAddress(client.clientAddress)}
                          style={{
                            padding: '0.25rem 0.55rem',
                            border: '1px solid #9aa8bd',
                            borderRadius: '5px',
                            background: '#fff',
                            color: '#172033',
                            cursor: 'pointer',
                            fontSize: '0.8rem',
                            touchAction: 'manipulation',
                          }}
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

      {activeTransactions.length > 0 && (
        <div style={{ overflowX: 'auto', marginTop: '0.75rem' }}>
          <strong style={{ display: 'block', marginBottom: '0.4rem', fontSize: '0.95rem' }}>
            All Recent Transactions ({activeTransactions.length})
          </strong>
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              textAlign: 'left',
              fontSize: '0.85rem',
            }}
          >
            <thead>
              <tr>
                {['Tx Hash', 'From', 'To', 'Dir', 'Amount', 'Status', 'Time'].map((heading) => (
                  <th
                    key={heading}
                    scope="col"
                    style={{
                      padding: '0.5rem',
                      borderBottom: '1px solid #d8deea',
                      color: '#526078',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {activeTransactions.map((tx, idx) => (
                <tr key={`${tx.hash}-${tx.kind ?? 'normal'}-${tx.trackedOwner ?? ''}-${idx}`}>
                  <td style={{ padding: '0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                    <a
                      href={`https://etherscan.io/tx/${tx.hash}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {shortenHash(tx.hash)}
                    </a>
                  </td>
                  <td
                    title={tx.from}
                    style={{
                      padding: '0.5rem',
                      borderBottom: '1px solid #e8ecf2',
                      fontFamily: 'monospace',
                    }}
                  >
                    {shortenHash(tx.from)}
                  </td>
                  <td
                    title={tx.to ?? ''}
                    style={{
                      padding: '0.5rem',
                      borderBottom: '1px solid #e8ecf2',
                      fontFamily: 'monospace',
                    }}
                  >
                    {tx.to ? shortenHash(tx.to) : 'Contract'}
                  </td>
                  <td style={{ padding: '0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                    {tx.direction.toUpperCase()}
                  </td>
                  <td
                    style={{
                      padding: '0.5rem',
                      borderBottom: '1px solid #e8ecf2',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {tx.valueEth} ETH
                  </td>
                  <td style={{ padding: '0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                    {tx.status}
                  </td>
                  <td
                    style={{
                      padding: '0.5rem',
                      borderBottom: '1px solid #e8ecf2',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {tx.timestamp ? new Date(tx.timestamp).toLocaleTimeString() : 'Unavailable'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeWithdrawals.length > 0 && (
        <div style={{ overflowX: 'auto', marginTop: '0.75rem' }}>
          <strong style={{ display: 'block', marginBottom: '0.4rem', fontSize: '0.95rem' }}>
            Recent Validator Withdrawals ({activeWithdrawals.length})
          </strong>
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              textAlign: 'left',
              fontSize: '0.85rem',
            }}
          >
            <thead>
              <tr>
                {['Validator', 'Block', 'Amount', 'Time (local)'].map((heading) => (
                  <th
                    key={heading}
                    scope="col"
                    style={{
                      padding: '0.5rem',
                      borderBottom: '1px solid #d8deea',
                      color: '#526078',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {activeWithdrawals.map((wd, idx) => (
                <tr key={`${wd.index}-${idx}`}>
                  <td style={{ padding: '0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                    {wd.validatorIndex ?? 'Unavailable'}
                  </td>
                  <td style={{ padding: '0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                    {wd.blockNumber ?? 'Unavailable'}
                  </td>
                  <td
                    style={{
                      padding: '0.5rem',
                      borderBottom: '1px solid #e8ecf2',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {wd.amountEth} ETH
                  </td>
                  <td
                    style={{
                      padding: '0.5rem',
                      borderBottom: '1px solid #e8ecf2',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {wd.timestamp ? new Date(wd.timestamp).toLocaleTimeString() : 'Unavailable'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
