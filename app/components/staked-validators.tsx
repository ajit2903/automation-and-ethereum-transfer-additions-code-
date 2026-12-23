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

type FilterMode = 'all' | 'unlocked' | 'matched' | 'other'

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
  const [filterMode, setFilterMode] = useState<FilterMode>('all')
  const [mnemonicStartIndex, setMnemonicStartIndex] = useState('0')
  const [copiedCmd, setCopiedCmd] = useState(false)
  const [showFullDetails, setShowFullDetails] = useState(true)
  const [copiedDetails, setCopiedDetails] = useState(false)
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
    let cancelled = false
    Promise.resolve().then(() => {
      if (cancelled) return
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
    })
    return () => {
      cancelled = true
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
  const unlockedValidators = validators.filter((item) =>
    item.withdrawalCredentials?.startsWith('0x00'),
  )
  const matchedValidators = validators.filter(
    (item) =>
      item.withdrawalAddress !== null &&
      item.withdrawalAddress.toLowerCase() === liveAddress.toLowerCase(),
  )
  const otherLockedValidators = validators.filter(
    (item) =>
      item.withdrawalAddress !== null &&
      item.withdrawalAddress.toLowerCase() !== liveAddress.toLowerCase(),
  )

  const filteredValidators =
    filterMode === 'unlocked'
      ? unlockedValidators
      : filterMode === 'matched'
        ? matchedValidators
        : filterMode === 'other'
          ? otherLockedValidators
          : validators

  const blsCount = unlockedValidators.length
  const unlockedEth = unlockedValidators.reduce((sum, item) => sum + Number(item.balanceEth || 0), 0)

  const cleanMnemonicStart = /^\d+$/.test(mnemonicStartIndex.trim())
    ? mnemonicStartIndex.trim()
    : '0'

  const batchBlsCommand =
    unlockedValidators.length > 0
      ? `./deposit generate-bls-to-execution-change \\\n  --chain=mainnet \\\n  --validator_start_index=${cleanMnemonicStart} \\\n  --validator_indices=${unlockedValidators.map((v) => v.index).join(',')} \\\n  --bls_withdrawal_credentials_list=${unlockedValidators.map((v) => v.withdrawalCredentials).join(',')} \\\n  --withdrawal_address=${liveAddress}`
      : null

  const handleCopyCommand = async () => {
    if (!batchBlsCommand) return
    try {
      await navigator.clipboard.writeText(batchBlsCommand)
      setCopiedCmd(true)
      window.setTimeout(() => setCopiedCmd(false), 2000)
    } catch {
      setCopiedCmd(false)
    }
  }

  const handleCopyFullDetails = async () => {
    if (filteredValidators.length === 0) return
    const header =
      'index,status,balance_eth,effective_balance_eth,slashed,pubkey,withdrawal_address,withdrawal_credentials'
    const rows = filteredValidators.map((v) =>
      [
        v.index,
        v.status,
        v.balanceEth,
        v.effectiveBalanceEth,
        v.slashed ? 'true' : 'false',
        v.pubkey,
        v.withdrawalAddress ?? '',
        v.withdrawalCredentials ?? '',
      ].join(','),
    )
    try {
      await navigator.clipboard.writeText([header, ...rows].join('\n'))
      setCopiedDetails(true)
      window.setTimeout(() => setCopiedDetails(false), 2000)
    } catch {
      setCopiedDetails(false)
    }
  }

  return (
    <div>
      <p style={{ margin: '0 0 0.75rem', color: '#526078', fontSize: '0.9rem' }}>
        Upload your full <code>deposit_data-*.json</code> file, or paste the full JSON / validator
        indices / public keys below to load all staked validators at once. This only displays
        validators. To run them, import their <code>keystore-m_12381_3600_*.json</code> files in
        the Lighthouse Validator Keymanager Console.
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
                  {blsCount} unlocked (0x00 BLS · {unlockedEth.toFixed(4)} ETH — needs securing)
                </strong>
              </>
            )}
          </div>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '0.4rem',
              marginBottom: '0.75rem',
            }}
          >
            {(
              [
                { id: 'all', label: `All (${validators.length})` },
                { id: 'unlocked', label: `Unlocked 0x00 (${unlockedValidators.length})` },
                { id: 'matched', label: `Secured to Live Address (${matchedValidators.length})` },
                { id: 'other', label: `Locked to Other (${otherLockedValidators.length})` },
              ] as Array<{ id: FilterMode; label: string }>
            ).map((btn) => {
              const active = filterMode === btn.id
              return (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => setFilterMode(btn.id)}
                  style={{
                    padding: '0.35rem 0.65rem',
                    border: `1px solid ${active ? '#172033' : '#d8deea'}`,
                    borderRadius: '6px',
                    background: active ? '#172033' : '#fff',
                    color: active ? '#fff' : '#172033',
                    fontSize: '0.8rem',
                    fontWeight: active ? 600 : 500,
                    cursor: 'pointer',
                    touchAction: 'manipulation',
                  }}
                >
                  {btn.label}
                </button>
              )
            })}
            <button
              type="button"
              onClick={() => setShowFullDetails((v) => !v)}
              style={{
                padding: '0.35rem 0.65rem',
                border: '1px solid #9aa8bd',
                borderRadius: '6px',
                background: showFullDetails ? '#eef2ff' : '#fff',
                color: '#172033',
                fontSize: '0.8rem',
                cursor: 'pointer',
                touchAction: 'manipulation',
              }}
            >
              {showFullDetails ? 'Hide Full Hex' : 'Show Full Hex'}
            </button>
            <button
              type="button"
              onClick={() => void handleCopyFullDetails()}
              style={{
                padding: '0.35rem 0.65rem',
                border: '1px solid #9aa8bd',
                borderRadius: '6px',
                background: '#fff',
                color: '#172033',
                fontSize: '0.8rem',
                cursor: 'pointer',
                touchAction: 'manipulation',
              }}
            >
              {copiedDetails ? 'Copied CSV' : 'Copy Full Details (CSV)'}
            </button>
          </div>

          {batchBlsCommand && (
            <div
              style={{
                marginBottom: '0.85rem',
                padding: '0.75rem 0.85rem',
                border: '1px solid #f59e0b',
                borderRadius: '8px',
                background: '#fffbeb',
                fontSize: '0.83rem',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.5rem',
                  marginBottom: '0.4rem',
                }}
              >
                <strong style={{ color: '#8a4b08' }}>
                  Secure all {unlockedValidators.length} unlocked (0x00 BLS) validator(s) to{' '}
                  {shortenHex(liveAddress)}
                </strong>
                <button
                  type="button"
                  onClick={() => void handleCopyCommand()}
                  style={{
                    padding: '0.3rem 0.6rem',
                    border: '1px solid #8a4b08',
                    borderRadius: '6px',
                    background: '#fff',
                    color: '#8a4b08',
                    cursor: 'pointer',
                    fontSize: '0.8rem',
                  }}
                >
                  {copiedCmd ? 'Copied' : 'Copy CLI command'}
                </button>
              </div>
              <div style={{ marginBottom: '0.45rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <label htmlFor="mnemonic-start-index" style={{ color: '#526078', fontSize: '0.8rem' }}>
                  Mnemonic key start index (<code>m/12381/3600/index/0/0</code>):
                </label>
                <input
                  id="mnemonic-start-index"
                  type="text"
                  value={mnemonicStartIndex}
                  onChange={(event) => setMnemonicStartIndex(event.target.value)}
                  style={{
                    width: '70px',
                    padding: '0.2rem 0.45rem',
                    border: '1px solid #d8deea',
                    borderRadius: '4px',
                    fontFamily: 'monospace',
                    fontSize: '0.8rem',
                  }}
                />
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: '0.6rem 0.75rem',
                  background: '#fff',
                  borderRadius: '6px',
                  overflowX: 'auto',
                  fontSize: '0.8rem',
                }}
              >
                <code>{batchBlsCommand}</code>
              </pre>
              <p style={{ margin: '0.45rem 0 0', color: '#526078', fontSize: '0.8rem' }}>
                Run offline with{' '}
                <a
                  href="https://github.com/ethstaker/ethstaker-deposit-cli/releases/latest"
                  target="_blank"
                  rel="noreferrer"
                >
                  ethstaker-deposit-cli
                </a>
                . It asks for the original mnemonic that created these validators and refuses if it
                does not match. Loading validators here does not prove ownership or import keys. The
                withdrawal address can be set only once.
              </p>
            </div>
          )}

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
                    'Balance / Effective',
                    'On-chain Withdrawal Address & Credentials',
                    'Security Status',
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
                {filteredValidators.map((validator) => {
                  const isUnlocked = Boolean(validator.withdrawalCredentials?.startsWith('0x00'))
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
                          overflowWrap: 'anywhere',
                          minWidth: showFullDetails ? '18rem' : 'auto',
                        }}
                      >
                        {showFullDetails ? validator.pubkey : shortenHex(validator.pubkey)}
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
                        <strong>{validator.balanceEth} ETH</strong>
                        <div style={{ fontSize: '0.75rem', color: '#526078' }}>
                          Eff: {validator.effectiveBalanceEth} ETH
                        </div>
                      </td>
                      <td
                        title={validator.withdrawalCredentials ?? ''}
                        style={{
                          padding: '0.45rem',
                          borderBottom: '1px solid #e8ecf2',
                          fontFamily: 'monospace',
                          overflowWrap: 'anywhere',
                          minWidth: showFullDetails ? '18rem' : 'auto',
                        }}
                      >
                        {validator.withdrawalAddress ? (
                          <a
                            href={`https://etherscan.io/address/${validator.withdrawalAddress}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {showFullDetails
                              ? validator.withdrawalAddress
                              : shortenHex(validator.withdrawalAddress)}
                          </a>
                        ) : validator.withdrawalCredentials ? (
                          '0x00 (BLS — unlocked)'
                        ) : (
                          'Unavailable'
                        )}
                        {showFullDetails && validator.withdrawalCredentials && (
                          <div style={{ fontSize: '0.72rem', color: '#526078', marginTop: '0.15rem' }}>
                            Creds: {validator.withdrawalCredentials}
                          </div>
                        )}
                      </td>
                      <td
                        style={{
                          padding: '0.45rem',
                          borderBottom: '1px solid #e8ecf2',
                          color: isUnlocked
                            ? '#8a4b08'
                            : matchesLive
                              ? '#14532d'
                              : '#8a1c1c',
                          fontWeight: 600,
                        }}
                      >
                        {isUnlocked
                          ? 'Unlocked (0x00 BLS — needs securing)'
                          : matchesLive
                            ? 'Secured (Matches Live Address)'
                            : 'Locked to other address'}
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
