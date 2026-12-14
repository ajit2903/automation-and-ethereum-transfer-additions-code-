'use client'

import { useEffect, useState } from 'react'

type StakedValidator = {
  index: string
  pubkey: string
  status: string
  balanceEth: string
  effectiveBalanceEth: string
  slashed: boolean
  withdrawalCredentials: string | null
  withdrawalAddress: string | null
}

const STORAGE_KEY = 'eth_console_staked_validators_v1'

function shortenHex(value: string) {
  if (value.length <= 18) return value
  return `${value.slice(0, 10)}…${value.slice(-6)}`
}

export default function StakedValidators({ liveAddress }: { liveAddress: string }) {
  const [inputIds, setInputIds] = useState('')
  const [savedIds, setSavedIds] = useState<string[]>([])
  const [validators, setValidators] = useState<StakedValidator[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchValidators = async (ids: string[]) => {
    if (ids.length === 0) {
      setValidators([])
      return
    }
    setIsLoading(true)
    setError(null)
    try {
      const response = await fetch(`/api/validators?ids=${encodeURIComponent(ids.join(','))}`, {
        cache: 'no-store',
      })
      const payload = (await response.json()) as {
        validators?: StakedValidator[]
        error?: string
      }
      if (!response.ok) {
        throw new Error(payload.error || `Validator lookup failed (HTTP ${response.status}).`)
      }
      setValidators(Array.isArray(payload.validators) ? payload.validators : [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load staked validators.')
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) {
        const clean = parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
        if (clean.length > 0) {
          setSavedIds(clean)
          setInputIds(clean.join('\n'))
          void fetchValidators(clean)
        }
      }
    } catch {
      // Ignore storage read issues
    }
  }, [])

  const handleLoad = (event: React.FormEvent) => {
    event.preventDefault()
    const parsed = Array.from(
      new Set(
        inputIds
          .split(/[\s,]+/)
          .map((item) => item.trim())
          .filter(Boolean),
      ),
    ).slice(0, 50)

    setSavedIds(parsed)
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed))
    } catch {
      // Ignore storage write issues
    }
    void fetchValidators(parsed)
  }

  const totalStakedEth = validators.reduce((sum, item) => sum + Number(item.balanceEth || 0), 0)

  return (
    <div>
      <p style={{ margin: '0 0 0.75rem', color: '#526078', fontSize: '0.9rem' }}>
        Enter your validator indices or <code>0x...</code> public keys (comma or newline separated)
        to inspect your live Ethereum Mainnet staked list, balances, and on-chain withdrawal
        addresses via the public Beacon Chain API.
      </p>

      <form onSubmit={handleLoad} style={{ marginBottom: '0.85rem' }}>
        <label
          htmlFor="staked-validator-ids"
          style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.3rem' }}
        >
          Validator Indices or Public Keys (up to 50)
        </label>
        <textarea
          id="staked-validator-ids"
          rows={3}
          value={inputIds}
          onChange={(event) => setInputIds(event.target.value)}
          placeholder="Example: 123456, 123457 or 0x8f... (one per line or comma-separated)"
          spellCheck={false}
          style={{
            width: '100%',
            boxSizing: 'border-box',
            padding: '0.5rem 0.65rem',
            border: '1px solid #9aa8bd',
            borderRadius: '6px',
            fontFamily: 'monospace',
            fontSize: '0.85rem',
            marginBottom: '0.5rem',
          }}
        />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
          <button
            type="submit"
            disabled={isLoading}
            style={{
              padding: '0.45rem 0.85rem',
              border: '1px solid #172033',
              borderRadius: '6px',
              background: '#172033',
              color: '#fff',
              cursor: isLoading ? 'wait' : 'pointer',
              fontSize: '0.85rem',
              touchAction: 'manipulation',
            }}
          >
            {isLoading ? 'Loading staked list…' : 'Load Staked Validators'}
          </button>
          {savedIds.length > 0 && (
            <button
              type="button"
              disabled={isLoading}
              onClick={() => void fetchValidators(savedIds)}
              style={{
                padding: '0.45rem 0.75rem',
                border: '1px solid #9aa8bd',
                borderRadius: '6px',
                background: '#fff',
                color: '#172033',
                cursor: isLoading ? 'wait' : 'pointer',
                fontSize: '0.85rem',
                touchAction: 'manipulation',
              }}
            >
              Refresh
            </button>
          )}
        </div>
      </form>

      {error && (
        <p
          role="alert"
          style={{
            marginTop: 0,
            marginBottom: '0.75rem',
            padding: '0.6rem 0.75rem',
            color: '#8a1c1c',
            background: '#fff0f0',
            borderRadius: '6px',
            fontSize: '0.85rem',
          }}
        >
          {error}
        </p>
      )}

      {validators.length > 0 && (
        <>
          <div
            style={{
              marginBottom: '0.75rem',
              padding: '0.65rem 0.85rem',
              background: '#f8fafc',
              borderRadius: '8px',
              fontSize: '0.85rem',
            }}
          >
            <strong>Validators found:</strong> {validators.length} ·{' '}
            <strong>Total Beacon Balance:</strong> {totalStakedEth.toFixed(4)} ETH
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                textAlign: 'left',
                fontSize: '0.84rem',
              }}
            >
              <thead>
                <tr>
                  {[
                    'Index',
                    'Pubkey',
                    'Status',
                    'Balance',
                    'On-chain Withdrawal Address',
                    'Matches Live Address?',
                  ].map((heading) => (
                    <th
                      key={heading}
                      scope="col"
                      style={{
                        padding: '0.45rem',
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
                {validators.map((validator) => {
                  const matchesLive =
                    validator.withdrawalAddress !== null &&
                    validator.withdrawalAddress.toLowerCase() === liveAddress.toLowerCase()

                  return (
                    <tr key={validator.index}>
                      <td style={{ padding: '0.45rem', borderBottom: '1px solid #e8ecf2' }}>
                        <a
                          href={`https://beaconcha.in/validator/${validator.index}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {validator.index}
                        </a>
                      </td>
                      <td
                        title={validator.pubkey}
                        style={{
                          padding: '0.45rem',
                          borderBottom: '1px solid #e8ecf2',
                          fontFamily: 'monospace',
                        }}
                      >
                        {shortenHex(validator.pubkey)}
                      </td>
                      <td style={{ padding: '0.45rem', borderBottom: '1px solid #e8ecf2' }}>
                        {validator.status}
                        {validator.slashed ? ' (SLASHED)' : ''}
                      </td>
                      <td
                        style={{
                          padding: '0.45rem',
                          borderBottom: '1px solid #e8ecf2',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {validator.balanceEth} ETH
                      </td>
                      <td
                        title={validator.withdrawalCredentials ?? ''}
                        style={{
                          padding: '0.45rem',
                          borderBottom: '1px solid #e8ecf2',
                          fontFamily: 'monospace',
                        }}
                      >
                        {validator.withdrawalAddress
                          ? shortenHex(validator.withdrawalAddress)
                          : validator.withdrawalCredentials
                            ? '0x00 (BLS — not set)'
                            : 'Unavailable'}
                      </td>
                      <td
                        style={{
                          padding: '0.45rem',
                          borderBottom: '1px solid #e8ecf2',
                          color: matchesLive ? '#14532d' : '#8a1c1c',
                          fontWeight: 600,
                        }}
                      >
                        {matchesLive ? 'Yes' : 'No (locked to other address)'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
