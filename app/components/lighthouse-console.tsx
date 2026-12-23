'use client'

import { useEffect, useState } from 'react'
import { isLocalKeymanagerUrl, readKeystorePublicKeys } from './keymanager-connection.mjs'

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
  const [pageOrigin, setPageOrigin] = useState('')
  useEffect(() => {
    setPageOrigin(window.location.origin)
  }, [])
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
  const isLocalNode = isLocalKeymanagerUrl(normalizedBaseUrl)
  const proxyEnabled = useServerProxy && !isLocalNode
  const trimmedToken = bearerToken.trim()
  const cleanTarget = targetAddress.trim()
  const targetValid = isValidEthAddress(cleanTarget)

  const keymanagerFetch = async (
    path: string,
    options?: { method?: 'GET' | 'POST'; body?: unknown },
  ) => {
    const method = options?.method ?? 'GET'
    if (proxyEnabled) {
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
    setValidators([])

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

      const pubkeys = await readKeystorePublicKeys(response)

      if (pubkeys.length === 0) {
        setStatusMessage(
          'Connected to Lighthouse, but this client has no validator keystores. On-chain validator lookups and deposit_data files do not import signing keys.',
        )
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
        connectError instanceof TypeError && isLocalNode
          ? `${detail} Check that Lighthouse is running on the same machine as this browser. Add --http-allow-origin ${window.location.origin} to its existing startup command, and allow local network access if your browser prompts. If browser policy still blocks the request, run this app locally as described below.`
          : detail,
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
        <strong>future</strong> proposed blocks. Your bearer token is not saved. In direct mode it
        goes only to your Lighthouse node; enabling the server proxy also sends it through this
        app&apos;s backend.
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
              checked={proxyEnabled}
              disabled={isLocalNode}
              onChange={(event) => setUseServerProxy(event.target.checked)}
            />
            Use server proxy (bypasses browser CORS/HTTPS mixed-content for remote public node URLs)
          </label>
        </div>

        {isLocalNode && (
          <div style={{ marginBottom: '0.75rem', color: '#526078', fontSize: '0.85rem' }}>
            <p>
              This is a local address, not a confirmed connection. Your browser contacts the
              validator client directly, without the server proxy. Port 5062 is an API, not a
              login page. Running <code>lighthouse bn</code> on port 5052 does not start it.
            </p>
            {normalizedBaseUrl === 'http://127.0.0.1:5062' && (
              <p>
                On the validator machine,{' '}
                <a href="http://127.0.0.1:5062/lighthouse/auth" target="_blank" rel="noreferrer">
                  check the Keymanager token file path
                </a>
                . Expect JSON with <code>token_path</code>, not the token itself. If a web page
                opens instead, do not enter a token. If there is no connection, check the
                original validator client and its data directory before starting another client.
              </p>
            )}
            <p>
              Keep your existing validator data directory and beacon node settings. If CORS blocks
              the connection, restart that same client with these additional flags:
            </p>
            <pre style={{ overflowX: 'auto', whiteSpace: 'pre-wrap' }}>
              <code>
                --http --http-port 5062 --http-allow-origin {pageOrigin || '<this page origin>'}
              </code>
            </pre>
            <p>
              Allow local network access if prompted by your browser. If the hosted page is still
              blocked, run this app on the Lighthouse machine with{' '}
              <code>npm run dev -- --port 8080</code>, open{' '}
              <code>http://localhost:8080</code>, and use{' '}
              <code>--http-allow-origin http://localhost:8080</code>. Do not expose port 5062
              publicly or run the same validator keys in two clients.
            </p>
          </div>
        )}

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
