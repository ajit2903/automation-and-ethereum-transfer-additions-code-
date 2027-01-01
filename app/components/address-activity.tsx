'use client'

import { useEffect, useMemo, useState } from 'react'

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
  balanceUnavailable?: boolean
  transactions: AddressTx[]
  transactionsUnavailable?: boolean
  withdrawals: AddressWithdrawal[]
  withdrawalsUnavailable?: boolean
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
const WEI_PER_ETH = BigInt('1000000000000000000')

function isValidEthAddress(value: string) {
  return /^0x[a-fA-F0-9]{40}$/.test(value.trim())
}

const MAX_WALLET_LABEL_LENGTH = 40

function getWalletLabelError(rawValue: string): string | null {
  const label = rawValue.trim()
  if (label.length > MAX_WALLET_LABEL_LENGTH) {
    return `Wallet label must be ${MAX_WALLET_LABEL_LENGTH} characters or fewer.`
  }
  if (/[\u0000-\u001f\u007f]/.test(rawValue)) {
    return 'Wallet label cannot contain line breaks or control characters.'
  }
  return null
}

function normalizeWalletLabel(value: string) {
  return value.trim().toLocaleLowerCase()
}

function findDuplicateWalletLabel(
  label: string,
  savedList: SavedAddress[],
  excludeAddress?: string,
): SavedAddress | null {
  const normalized = normalizeWalletLabel(label)
  const excluded = excludeAddress?.toLowerCase()
  return (
    savedList.find(
      (item) =>
        normalizeWalletLabel(item.label) === normalized &&
        item.address.toLowerCase() !== excluded,
    ) ?? null
  )
}

function getDefaultWalletLabel(savedList: SavedAddress[]) {
  let index = savedList.length
  let candidate = `Client / Wallet ${index}`
  while (findDuplicateWalletLabel(candidate, savedList)) {
    index += 1
    candidate = `Client / Wallet ${index}`
  }
  return candidate
}

function shortenHash(value: string) {
  if (value.length <= 16) return value
  return `${value.slice(0, 8)}…${value.slice(-6)}`
}

function formatWeiBigIntToEth(wei: bigint): string {
  const whole = wei / WEI_PER_ETH
  const remainder = wei % WEI_PER_ETH
  if (remainder === BigInt(0)) return whole.toString()
  const frac = remainder.toString().padStart(18, '0').slice(0, 6).replace(/0+$/, '')
  return frac ? `${whole.toString()}.${frac}` : whole.toString()
}

function FieldValidationMessage({
  id,
  title,
  message,
  hint,
}: {
  id: string
  title: string
  message: string
  hint?: string
}) {
  return (
    <div
      id={id}
      role="alert"
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: '0.5rem',
        padding: '0.55rem 0.7rem',
        border: '1px solid #f0c2bc',
        borderRadius: '6px',
        background: '#fff4f2',
        color: '#8a1c1c',
        fontSize: '0.83rem',
        lineHeight: 1.45,
      }}
    >
      <svg
        aria-hidden="true"
        width="16"
        height="16"
        viewBox="0 0 20 20"
        fill="none"
        style={{ flex: '0 0 auto', marginTop: '0.1rem' }}
      >
        <circle cx="10" cy="10" r="8.25" stroke="currentColor" strokeWidth="1.5" />
        <path d="M10 5.75v5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="10" cy="13.75" r="0.9" fill="currentColor" />
      </svg>
      <span>
        <strong style={{ display: 'block' }}>{title}</strong>
        {message}
        {hint && <span style={{ display: 'block', color: '#9b4a42' }}>{hint}</span>}
      </span>
    </div>
  )
}

export default function AddressActivity({ address }: { address: string }) {
  const [savedList, setSavedList] = useState<SavedAddress[]>([
    { address, label: 'Primary New Address' },
  ])
  const [watchedAddress, setWatchedAddress] = useState(address)
  const [draftAddress, setDraftAddress] = useState('')
  const [draftLabel, setDraftLabel] = useState('')
  const [detailsByAddress, setDetailsByAddress] = useState<Record<string, AddressPayload>>({})
  const [viewAllCombined, setViewAllCombined] = useState(true)
  const [data, setData] = useState<AddressPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [labelError, setLabelError] = useState<string | null>(null)
  const [isRefreshing, setIsRefreshing] = useState(true)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as unknown
      if (!Array.isArray(parsed)) return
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
          hasPrimary ? valid : [{ address, label: 'Primary New Address' }, ...valid],
        )
      }
    } catch {
      // Ignore storage read issues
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
        throw new Error(payload.error || 'Unable to check Ethereum mainnet address right now.')
      }
      return {
        address: payload.address ?? target,
        balanceWei: payload.balanceWei ?? '0',
        balanceEth: payload.balanceEth ?? '0',
        balanceUnavailable: payload.balanceUnavailable === true,
        transactions: Array.isArray(payload.transactions) ? payload.transactions : [],
        transactionsUnavailable: payload.transactionsUnavailable === true,
        withdrawals: Array.isArray(payload.withdrawals) ? payload.withdrawals : [],
        withdrawalsUnavailable: payload.withdrawalsUnavailable === true,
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

  const txHistoryUnavailable = useMemo(() => {
    if (viewAllCombined && savedList.length > 1) {
      return savedList.some(
        (item) => detailsByAddress[item.address.toLowerCase()]?.transactionsUnavailable === true,
      )
    }
    return data?.transactionsUnavailable === true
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
        totalEth: formatWeiBigIntToEth(entry.totalWei),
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
    const addressIsValid = isValidEthAddress(trimmed)
    const label = draftLabel.trim() || getDefaultWalletLabel(savedList)
    const exists =
      addressIsValid &&
      savedList.some((item) => item.address.toLowerCase() === trimmed.toLowerCase())

    const nextAddressError = addressIsValid
      ? null
      : 'Enter a valid 42-character 0x Ethereum address to add to your console.'
    let nextLabelError = getWalletLabelError(draftLabel)
    if (!nextLabelError) {
      const duplicate = findDuplicateWalletLabel(
        label,
        savedList,
        exists ? trimmed : undefined,
      )
      if (duplicate) {
        nextLabelError = `A tracked wallet is already named “${duplicate.label}”. Choose a different label.`
      }
    }
    setValidationError(nextAddressError)
    setLabelError(nextLabelError)
    if (nextAddressError || nextLabelError) return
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
    setLabelError(null)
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
            const entry = detailsByAddress[item.address.toLowerCase()]
            const bal = entry && !entry.balanceUnavailable ? entry.balanceEth : undefined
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
            alignItems: 'flex-start',
          }}
        >
          <div
            style={{
              flex: '1 1 160px',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.25rem',
            }}
          >
            <input
              type="text"
              placeholder="Client or old wallet label (optional)"
              aria-label="Wallet label (optional)"
              aria-invalid={Boolean(labelError)}
              aria-describedby={
                labelError
                  ? 'label-validation-message label-character-count'
                  : 'label-character-count'
              }
              value={draftLabel}
              onChange={(event) => {
                setDraftLabel(event.target.value)
                if (labelError) setLabelError(null)
              }}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '0.45rem 0.65rem',
                border: labelError ? '1px solid #c0362c' : '1px solid #d8deea',
                borderRadius: '6px',
                background: labelError ? '#fff7f6' : '#fff',
                fontSize: '0.85rem',
                touchAction: 'manipulation',
              }}
            />
            <span
              id="label-character-count"
              style={{
                fontSize: '0.74rem',
                lineHeight: 1.2,
                color: labelError ? '#8a1c1c' : '#526078',
                textAlign: 'right',
              }}
            >
              {draftLabel.trim().length}/{MAX_WALLET_LABEL_LENGTH}
            </span>
          </div>
          <div
            style={{
              flex: '2 1 260px',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.25rem',
            }}
          >
            <input
              type="text"
              placeholder="Add client / old wallet 0x... address"
              aria-label="Ethereum address"
              aria-invalid={Boolean(validationError)}
              aria-describedby={validationError ? 'address-validation-message' : undefined}
              value={draftAddress}
              onChange={(event) => {
                setDraftAddress(event.target.value)
                if (validationError) setValidationError(null)
              }}
              spellCheck={false}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '0.45rem 0.65rem',
                border: validationError ? '1px solid #c0362c' : '1px solid #9aa8bd',
                borderRadius: '6px',
                background: validationError ? '#fff7f6' : '#fff',
                fontFamily: 'monospace',
                fontSize: '0.85rem',
                touchAction: 'manipulation',
              }}
            />
          </div>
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

        {(labelError || validationError) && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '0.5rem',
              marginTop: '0.5rem',
              maxWidth: '560px',
            }}
          >
            {labelError && (
              <FieldValidationMessage
                id="label-validation-message"
                title="Invalid wallet label"
                message={labelError}
              />
            )}
            {validationError && (
              <FieldValidationMessage
                id="address-validation-message"
                title="Invalid address"
                message={validationError}
                hint="Expected 0x followed by 40 hexadecimal characters (0-9, a-f)."
              />
            )}
          </div>
        )}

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
                const txsUnavailable = detail?.transactionsUnavailable === true
                const incomingCount = detail && !txsUnavailable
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
                      {detail
                        ? detail.balanceUnavailable
                          ? 'Unavailable'
                          : `${detail.balanceEth} ETH`
                        : 'Loading…'}
                    </td>
                    <td style={{ padding: '0.45rem 0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                      {detail
                        ? txsUnavailable
                          ? '—'
                          : incomingCount ?? 0
                        : '…'}
                    </td>
                    <td style={{ padding: '0.45rem 0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                      {detail
                        ? detail.transactionsUnavailable
                          ? '—'
                          : detail.transactions.length
                        : '…'}
                    </td>
                    <td style={{ padding: '0.45rem 0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                      {detail
                        ? detail.withdrawalsUnavailable
                          ? '—'
                          : detail.withdrawals.length
                        : '…'}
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
          {data
            ? data.balanceUnavailable
              ? 'Unavailable'
              : `${data.balanceEth} ETH`
            : isRefreshing
              ? 'Checking…'
              : 'Unavailable'}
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

      {data &&
        (data.transactionsUnavailable || data.withdrawalsUnavailable || data.balanceUnavailable) && (
          <p
            role="status"
            style={{
              padding: '0.75rem',
              color: '#8a4b08',
              background: '#fff8e6',
              borderRadius: '6px',
              fontSize: '0.9rem',
            }}
          >
            Some explorer data is temporarily unavailable
            {data.transactionsUnavailable ? ' (transaction history)' : ''}
            {data.withdrawalsUnavailable ? ' (validator withdrawals)' : ''}
            {data.balanceUnavailable ? ' (balance)' : ''}. Missing values are shown as
            &ldquo;Unavailable&rdquo; or &ldquo;—&rdquo; instead of 0.
          </p>
        )}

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
        ) : clientSummaries.length === 0 && txHistoryUnavailable ? (
          <p style={{ margin: 0, color: '#526078', fontSize: '0.9rem' }}>
            Transaction history is temporarily unavailable from the explorer. Try{' '}
            <strong>Check deposits now</strong> again in a moment.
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
                          onClick={() => {
                            setWatchedAddress(client.clientAddress)
                            setViewAllCombined(false)
                          }}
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
