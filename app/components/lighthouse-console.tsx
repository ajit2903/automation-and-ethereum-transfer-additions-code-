'use client'

import { useState } from 'react'

type ValidatorFeeState = {
  pubkey: string
  feeRecipient: string | null
  status: string | null
}

function isValidEthAddress(value: string) {
  return /^0x[a-fA-F0-9]{40}$/.test(value.trim())
}

function shortenPubkey(pubkey: string) {
  if (pubkey.length <= 20) return pubkey
  return `${pubkey.slice(0, 12)}…${pubkey.slice(-8)}`
}

export default function LighthouseConsole({ defaultAddress }: { defaultAddress: string }) {
  const [apiUrl, setApiUrl] = useState('http://127.0.0.1:5062')
  const [bearerToken, setBearerToken] = useState('')
  const [useServerProxy, setUseServerProxy] = useState(false)
  const [prevDefaultAddress, setPrevDefaultAddress] = useState(defaultAddress)
  const [targetAddress, setTargetAddress] = useState(defaultAddress)
  if (prevDefaultAddress !== defaultAddress) {
    setPrevDefaultAddress(defaultAddress)
    setTargetAddress(defaultAddress)
  }
  const [validators, setValidators] = useState<ValidatorFeeState[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [updatingPubkey, setUpdatingPubkey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  const normalizedBaseUrl = apiUrl.trim().replace(/\/+$/, '')
  const trimmedToken = bearerToken.trim()
  const cleanTarget = targetAddress.trim()
  const targetValid = isValidEthAddress(cleanTarget)

  const keymanagerFetch = async (
    path: string,
    options?: { method?: 'GET' | 'POST'; body?: unknown },
  ) => {
    const method = options?.method ?? 'GET'
    if (useServerProxy) {
      return fetch('/api/keymanager', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: normalizedBaseUrl,
          path,
          method,
          token: trimmedToken,
          body: options?.body,
        }),
      })
    }

    return fetch(`${normalizedBaseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${trimmedToken}`,
        Accept: 'application/json',
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(method === 'POST' && options?.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
    })
  }

  const connectAndLoadValidators = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    setStatusMessage(null)

    if (!normalizedBaseUrl || !trimmedToken) {
      setError('Enter your Lighthouse Keymanager API URL and bearer token first.')
      return
    }

    setIsLoading(true)
    try {
      const response = await keymanagerFetch('/eth/v1/keystores')

      if (!response.ok) {
        const errBody = (await response.json().catch(() => null)) as { error?: string } | null
        throw new Error(
          errBody?.error || `Lighthouse returned HTTP ${response.status} when listing keystores.`,
        )
      }

      const json = (await response.json()) as {
        data?: Array<{ validating_pubkey?: unknown }>
      }

      const pubkeys = Array.isArray(json.data)
        ? json.data
            .map((item) =>
              typeof item?.validating_pubkey === 'string' ? item.validating_pubkey : null,
            )
            .filter((pk): pk is string => pk !== null)
        : []

      if (pubkeys.length === 0) {
        setValidators([])
        setStatusMessage('Connected to Lighthouse, but no validator keystores were returned.')
        return
      }

      const loaded = await Promise.all(
        pubkeys.map(async (pubkey): Promise<ValidatorFeeState> => {
          try {
            const feeRes = await keymanagerFetch(
              `/eth/v1/validator/${encodeURIComponent(pubkey)}/feerecipient`,
            )
            if (!feeRes.ok) {
              return { pubkey, feeRecipient: null, status: `HTTP ${feeRes.status}` }
            }
            const feeJson = (await feeRes.json()) as {
              data?: { ethaddress?: unknown }
            }
            const ethaddress =
              typeof feeJson.data?.ethaddress === 'string' ? feeJson.data.ethaddress : null
            return { pubkey, feeRecipient: ethaddress, status: 'Loaded' }
          } catch {
            return { pubkey, feeRecipient: null, status: 'Lookup failed' }
          }
        }),
      )

      setValidators(loaded)
      setStatusMessage(`Loaded ${loaded.length} validator keystore(s) from Lighthouse.`)
    } catch (connectError) {
      const detail =
        connectError instanceof Error ? connectError.message : 'Unable to connect to Lighthouse.'
      setError(
        `${detail} (If running this page over HTTPS against a local http://127.0.0.1:5062 node, your browser may block mixed content or CORS—enable --http-allow-origin on Lighthouse or run the curl commands below on the server.)`,
      )
    } finally {
      setIsLoading(false)
    }
  }

  const updateFeeRecipient = async (pubkey: string) => {
    setError(null)
    setStatusMessage(null)

    if (!targetValid) {
      setError('Enter a valid 42-character 0x Ethereum address as the target fee recipient.')
      return
    }
    if (!normalizedBaseUrl || !trimmedToken) {
      setError('Enter your Lighthouse API URL and bearer token.')
      return
    }

    setUpdatingPubkey(pubkey)
    try {
      const response = await keymanagerFetch(
        `/eth/v1/validator/${encodeURIComponent(pubkey)}/feerecipient`,
        {
          method: 'POST',
          body: { ethaddress: cleanTarget },
        },
      )

      if (!response.ok) {
        const body = await response.text()
        throw new Error(`HTTP ${response.status}: ${body || 'Update rejected by Lighthouse.'}`)
      }

      setValidators((prev) =>
        prev.map((item) =>
          item.pubkey === pubkey
            ? { ...item, feeRecipient: cleanTarget, status: 'Updated live' }
            : item,
        ),
      )
      setStatusMessage(
        `Updated fee recipient for ${shortenPubkey(pubkey)} to ${cleanTarget} for future proposed blocks.`,
      )
    } catch (updateError) {
      setError(
        updateError instanceof Error
          ? updateError.message
          : 'Failed to update validator fee recipient.',
      )
    } finally {
      setUpdatingPubkey(null)
    }
  }

  return (
    <div>
      <p style={{ margin: '0 0 0.75rem', color: '#526078', fontSize: '0.9rem' }}>
        Connect directly from your browser to your Lighthouse Validator Client Keymanager API to
        inspect validator public keys, check current fee recipients, and apply live updates for{' '}
        <strong>future</strong> proposed blocks. Your bearer token stays in memory only and is
        never sent to this app&apos;s backend.
      </p>

      <form onSubmit={(event) => void connectAndLoadValidators(event)}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '0.75rem',
            marginBottom: '0.75rem',
          }}
        >
          <div>
            <label
              htmlFor="lh-api-url"
              style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.3rem' }}
            >
              Lighthouse Keymanager URL
            </label>
            <input
              id="lh-api-url"
              type="text"
              value={apiUrl}
              onChange={(event) => setApiUrl(event.target.value)}
              spellCheck={false}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '0.45rem 0.65rem',
                border: '1px solid #9aa8bd',
                borderRadius: '6px',
                fontFamily: 'monospace',
                fontSize: '0.85rem',
                touchAction: 'manipulation',
              }}
            />
          </div>

          <div>
            <label
              htmlFor="lh-token"
              style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.3rem' }}
            >
              Keymanager API Bearer Token
            </label>
            <input
              id="lh-token"
              type="password"
              value={bearerToken}
              placeholder="From api-token.txt"
              onChange={(event) => setBearerToken(event.target.value)}
              autoComplete="off"
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '0.45rem 0.65rem',
                border: '1px solid #9aa8bd',
                borderRadius: '6px',
                fontFamily: 'monospace',
                fontSize: '0.85rem',
                touchAction: 'manipulation',
              }}
            />
          </div>
        </div>

        <div style={{ marginBottom: '0.75rem' }}>
          <label
            htmlFor="lh-target-address"
            style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.3rem' }}
          >
            Target fee-recipient address
          </label>
          <input
            id="lh-target-address"
            type="text"
            value={targetAddress}
            onChange={(event) => setTargetAddress(event.target.value)}
            spellCheck={false}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              padding: '0.45rem 0.65rem',
              border: `1px solid ${targetValid ? '#9aa8bd' : '#c53030'}`,
              borderRadius: '6px',
              fontFamily: 'monospace',
              fontSize: '0.85rem',
              touchAction: 'manipulation',
            }}
          />
        </div>

        <div style={{ marginBottom: '0.75rem' }}>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.45rem',
              fontSize: '0.84rem',
              color: '#526078',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={useServerProxy}
              onChange={(event) => setUseServerProxy(event.target.checked)}
            />
            Use server proxy (bypasses browser CORS/HTTPS mixed-content for remote public node URLs)
          </label>
        </div>

        <button
          type="submit"
          disabled={isLoading}
          style={{
            padding: '0.5rem 0.9rem',
            border: '1px solid #172033',
            borderRadius: '6px',
            background: '#172033',
            color: '#fff',
            cursor: isLoading ? 'wait' : 'pointer',
            touchAction: 'manipulation',
          }}
        >
          {isLoading ? 'Connecting…' : 'Load validators from Lighthouse'}
        </button>
      </form>

      {error && (
        <p
          role="alert"
          style={{
            marginTop: '0.75rem',
            marginBottom: 0,
            padding: '0.65rem 0.75rem',
            color: '#8a1c1c',
            background: '#fff0f0',
            borderRadius: '6px',
            fontSize: '0.85rem',
          }}
        >
          {error}
        </p>
      )}

      {statusMessage && (
        <p
          role="status"
          style={{
            marginTop: '0.75rem',
            marginBottom: 0,
            padding: '0.65rem 0.75rem',
            color: '#14532d',
            background: '#ecfdf5',
            borderRadius: '6px',
            fontSize: '0.85rem',
          }}
        >
          {statusMessage}
        </p>
      )}

      {validators.length > 0 && (
        <div style={{ overflowX: 'auto', marginTop: '0.85rem' }}>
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
                {['Validator Pubkey', 'Current Fee Recipient', 'Status', 'Action'].map((heading) => (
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
              {validators.map((validator) => (
                <tr key={validator.pubkey}>
                  <td
                    title={validator.pubkey}
                    style={{ padding: '0.5rem', borderBottom: '1px solid #e8ecf2', fontFamily: 'monospace' }}
                  >
                    {shortenPubkey(validator.pubkey)}
                  </td>
                  <td
                    style={{
                      padding: '0.5rem',
                      borderBottom: '1px solid #e8ecf2',
                      fontFamily: 'monospace',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {validator.feeRecipient ?? 'Unavailable'}
                  </td>
                  <td style={{ padding: '0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                    {validator.status ?? 'Loaded'}
                  </td>
                  <td style={{ padding: '0.5rem', borderBottom: '1px solid #e8ecf2' }}>
                    <button
                      type="button"
                      disabled={updatingPubkey === validator.pubkey || !targetValid}
                      onClick={() => void updateFeeRecipient(validator.pubkey)}
                      style={{
                        padding: '0.35rem 0.65rem',
                        border: '1px solid #172033',
                        borderRadius: '6px',
                        background: '#fff',
                        color: '#172033',
                        cursor: updatingPubkey === validator.pubkey ? 'wait' : 'pointer',
                        fontSize: '0.8rem',
                        touchAction: 'manipulation',
                      }}
                    >
                      {updatingPubkey === validator.pubkey ? 'Updating…' : 'Set target'}
                    </button>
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
