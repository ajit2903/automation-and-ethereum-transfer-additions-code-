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
const BATCH_SIZE = 50

function shortenHex(value: string) {
  if (value.length <= 18) return value
  return `${value.slice(0, 10)}…${value.slice(-6)}`
}

function extractValidatorIds(rawInput: string): string[] {
  const trimmed = rawInput.trim()
  if (!trimmed) return []

  const results: string[] = []
  const seen = new Set<string>()

  const addId = (candidate: string) => {
    const clean = candidate.trim()
    if (!clean) return
    let normalized: string | null = null
    if (/^\d+$/.test(clean)) {
      normalized = clean
    } else if (/^0x[a-fA-F0-9]{96}$/.test(clean)) {
      normalized = clean.toLowerCase()
    } else if (/^[a-fA-F0-9]{96}$/.test(clean)) {
      normalized = `0x${clean.toLowerCase()}`
    }
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized)
      results.push(normalized)
    }
  }

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      const items = Array.isArray(parsed) ? parsed : [parsed]
      for (const item of items) {
        if (typeof item === 'string' || typeof item === 'number') {
          addId(String(item))
        } else if (typeof item === 'object' && item !== null) {
          const obj = item as { pubkey?: unknown; index?: unknown; validator_index?: unknown }
          if (typeof obj.pubkey === 'string') addId(obj.pubkey)
          if (typeof obj.index === 'string' || typeof obj.index === 'number') {
            addId(String(obj.index))
          }
          if (typeof obj.validator_index === 'string' || typeof obj.validator_index === 'number') {
            addId(String(obj.validator_index))
          }
        }
      }
      if (results.length > 0) return results
    } catch {
      // Fall through to regex extraction for partial JSON snippets
    }
  }

  const pubkeyMatches = trimmed.match(/(?:0x)?[a-fA-F0-9]{96}/g) ?? []
  for (const match of pubkeyMatches) {
    addId(match)
  }

  const withoutPubkeys = trimmed.replace(/(?:0x)?[a-fA-F0-9]{96}/g, ' ')
  for (const token of withoutPubkeys.split(/[\s,;:"'{}[\]]+/)) {
    if (/^\d+$/.test(token)) {
      addId(token)
    }
  }

  return results
}

export default function StakedValidators({ liveAddress }: { liveAddress: string }) {
  const [inputIds, setInputIds] = useState('')
  const [savedIds, setSavedIds] = useState<string[]>([])
  const [validators, setValidators] = useState<StakedValidator[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [progressText, setProgressText] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const fetchValidators = async (ids: string[]) => {
    if (ids.length === 0) {
      setValidators([])
      return
    }
    setIsLoading(true)
    setError(null)
    setProgressText(null)
    try {
      const allLoaded: StakedValidator[] = []
      for (let i = 0; i < ids.length; i += BATCH_SIZE) {
        const chunk = ids.slice(i, i + BATCH_SIZE)
        if (ids.length > BATCH_SIZE) {
          setProgressText(
            `Loading validators ${i + 1}–${Math.min(i + BATCH_SIZE, ids.length)} of ${ids.length}…`,
          )
        }
        const response = await fetch(`/api/validators?ids=${encodeURIComponent(chunk.join(','))}`, {
          cache: 'no-store',
        })
        const payload = (await response.json()) as {
          validators?: StakedValidator[]
          error?: string
        }
        if (!response.ok) {
          throw new Error(payload.error || `Validator lookup failed (HTTP ${response.status}).`)
        }
        if (Array.isArray(payload.validators)) {
          allLoaded.push(...payload.validators)
        }
      }
      setValidators(allLoaded)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load staked validators.')
    } finally {
      setIsLoading(false)
      setProgressText(null)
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

  const applyAndLoad = (rawText: string) => {
    const parsed = extractValidatorIds(rawText)
    if (parsed.length === 0) {
      setError('No valid validator indices, pubkeys, or deposit_data JSON entries were found.')
      return
    }

    setSavedIds(parsed)
    setInputIds(parsed.join('\n'))
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed))
    } catch {
      // Ignore storage write issues
    }
    void fetchValidators(parsed)
  }

  const handleLoad = (event: React.FormEvent) => {
    event.preventDefault()
    applyAndLoad(inputIds)
  }

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    setError(null)
    try {
      const text = await file.text()
      applyAndLoad(text)
    } catch {
      setError('Unable to read the selected file.')
    } finally {
      event.target.value = ''
    }
  }

  const totalStakedEth = validators.reduce((sum, item) => sum + Number(item.balanceEth || 0), 0)
  const blsCount = validators.filter(
    (item) => item.withdrawalCredentials?.startsWith('0x00'),
  ).length

  return (
    <div>
      <p style={{ margin: '0 0 0.75rem', color: '#526078', fontSize: '0.9rem' }}>
        Upload your full <code>deposit_data-*.json</code> file, or paste the full JSON / validator
        indices / public keys below to load all staked validators at once.
      </p>

      <div style={{ marginBottom: '0.75rem' }}>
        <label
          htmlFor="deposit-data-file"
          style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.3rem' }}
        >
          Upload deposit_data-*.json (loads all validators automatically)
        </label>
        <input
          id="deposit-data-file"
          type="file"
          accept=".json,application/json,.txt"
          onChange={(event) => void handleFileUpload(event)}
          disabled={isLoading}
          style={{ fontSize: '0.85rem' }}
        />
      </div>

      <form onSubmit={handleLoad} style={{ marginBottom: '0.85rem' }}>
        <label
          htmlFor="staked-validator-ids"
          style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.3rem' }}
        >
          Or paste full deposit_data JSON, validator indices, or pubkeys
        </label>
        <textarea
          id="staked-validator-ids"
          rows={4}
          value={inputIds}
          onChange={(event) => setInputIds(event.target.value)}
          placeholder='Paste full deposit_data-*.json array, or indices/pubkeys like 8499, 8500 or 0x8000...'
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
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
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
              Refresh ({savedIds.length})
            </button>
          )}
          {progressText && (
            <span style={{ fontSize: '0.82rem', color: '#526078' }}>{progressText}</span>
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
            {blsCount > 0 && (
              <>
                {' · '}
                <strong style={{ color: '#8a4b08' }}>
                  {blsCount} with 0x00 BLS credentials (withdrawal address not set on-chain)
                </strong>
              </>
            )}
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
