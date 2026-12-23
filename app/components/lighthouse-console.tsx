'use client'

import { useEffect, useRef, useState } from 'react'
import {
  checkKeymanagerAuthorization,
  checkLocalBrowserAccess,
  DEFAULT_KEYMANAGER_URL,
  isLocalKeymanagerUrl,
  normalizeBearerToken,
  parseKeystoreFile,
  parseSlashingProtectionFile,
  readImportStatuses,
  readKeystorePublicKeys,
} from './keymanager-connection.mjs'

type ValidatorFeeState = {
  pubkey: string
  feeRecipient: string | null
  status: string | null
}

type SelectedKeystore = {
  fileName: string
  pubkey: string
  path: string | null
  keystore: string
}

type SlashingProtectionFile = {
  fileName: string
  interchange: string
  pubkeys: string[]
}

type ImportResult = {
  pubkey: string
  status: 'imported' | 'duplicate' | 'error'
  message: string | null
}

const MAX_KEYSTORE_FILE_BYTES = 64 * 1024
const MAX_SLASHING_PROTECTION_FILE_BYTES = 20 * 1024 * 1024

function isValidEthAddress(value: string) {
  return /^0x[a-fA-F0-9]{40}$/.test(value.trim())
}

function shortenPubkey(pubkey: string) {
  if (pubkey.length <= 20) return pubkey
  return `${pubkey.slice(0, 12)}…${pubkey.slice(-8)}`
}

export default function LighthouseConsole({ defaultAddress }: { defaultAddress: string }) {
  const [apiUrl, setApiUrl] = useState(DEFAULT_KEYMANAGER_URL)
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
  const [checkingAccess, setCheckingAccess] = useState(false)
  const [updatingPubkey, setUpdatingPubkey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const keystoreInputRef = useRef<HTMLInputElement>(null)
  const slashingInputRef = useRef<HTMLInputElement>(null)
  const [selectedKeystores, setSelectedKeystores] = useState<SelectedKeystore[]>([])
  const [keystorePassword, setKeystorePassword] = useState('')
  const [slashingFile, setSlashingFile] = useState<SlashingProtectionFile | null>(null)
  const [keysStoppedElsewhere, setKeysStoppedElsewhere] = useState(false)
  const [isImporting, setIsImporting] = useState(false)
  const [importResults, setImportResults] = useState<ImportResult[]>([])
  const [importError, setImportError] = useState<string | null>(null)
  const [importMessage, setImportMessage] = useState<string | null>(null)

  const normalizedBaseUrl = apiUrl.trim().replace(/\/+$/, '')
  const isLocalNode = isLocalKeymanagerUrl(normalizedBaseUrl)
  const proxyEnabled = useServerProxy && !isLocalNode
  const trimmedToken = normalizeBearerToken(bearerToken)
  const cleanTarget = targetAddress.trim()
  const targetValid = isValidEthAddress(cleanTarget)

  const browserHelp = `Open the console directly on the validator machine. In Chrome, open Site settings for ${pageOrigin} and allow Loopback network or Local network access, then reload. Check that the running validator client allows --http-allow-origin ${pageOrigin}.`

  const testBrowserAccess = async () => {
    setError(null)
    setStatusMessage(null)
    setCheckingAccess(true)
    try {
      await checkLocalBrowserAccess()
      setStatusMessage(
        'This browser can reach Lighthouse on port 5062. No token was sent. Use "Load validators from Lighthouse" to check your token.',
      )
    } catch (err) {
      setError(
        err instanceof Error && !(err instanceof TypeError) && err.name !== 'TimeoutError'
          ? err.message
          : `Browser access failed before authentication. ${browserHelp}`,
      )
    } finally {
      setCheckingAccess(false)
    }
  }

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
      }).then(checkKeymanagerAuthorization)
    }

    return fetch(`${normalizedBaseUrl}${path}`, {
      method,
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${trimmedToken}`,
        Accept: 'application/json',
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(method === 'POST' && options?.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
    }).then(checkKeymanagerAuthorization)
  }

  const loadValidators = async () => {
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
          'Connected to Lighthouse, but this client has no validator keystores. On-chain validator lookups and deposit_data files do not import signing keys. Use "Import validator keystores" below with your keystore-m_12381_3600_*.json files.',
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
          ? `No readable response from Lighthouse. This does not mean your token is invalid. ${browserHelp}`
          : detail,
      )
    } finally {
      setIsLoading(false)
    }
  }

  const connectAndLoadValidators = async (event: React.FormEvent) => {
    event.preventDefault()
    await loadValidators()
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

  const resetImportFeedback = () => {
    setImportError(null)
    setImportMessage(null)
    setImportResults([])
  }

  const handleKeystoreFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    resetImportFeedback()
    const parsed: SelectedKeystore[] = []
    const problems: string[] = []
    for (const file of Array.from(event.target.files ?? [])) {
      if (file.size > MAX_KEYSTORE_FILE_BYTES) {
        problems.push(`${file.name}: too large to be a validator keystore.`)
        continue
      }
      try {
        const keystore = parseKeystoreFile(await file.text())
        if (parsed.some((item) => item.pubkey === keystore.pubkey)) {
          problems.push(`${file.name}: same validator as another selected file, skipped.`)
          continue
        }
        parsed.push({ fileName: file.name, ...keystore })
      } catch (fileError) {
        problems.push(
          `${file.name}: ${fileError instanceof Error ? fileError.message : 'Unable to read file.'}`,
        )
      }
    }
    setSelectedKeystores(parsed)
    if (problems.length > 0) setImportError(problems.join(' '))
  }

  const handleSlashingFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    resetImportFeedback()
    setSlashingFile(null)
    const file = event.target.files?.[0]
    if (!file) return
    try {
      if (file.size > MAX_SLASHING_PROTECTION_FILE_BYTES) {
        throw new Error('File is too large for a slashing protection export.')
      }
      setSlashingFile({ fileName: file.name, ...parseSlashingProtectionFile(await file.text()) })
    } catch (fileError) {
      event.target.value = ''
      setImportError(
        `${file.name}: ${fileError instanceof Error ? fileError.message : 'Unable to read file.'}`,
      )
    }
  }

  const importKeystores = async (event: React.FormEvent) => {
    event.preventDefault()
    resetImportFeedback()

    if (!isLocalNode) {
      setImportError(
        'Keystore import only works in direct mode with a validator client on this machine or your private network, so keystores and passwords never pass through this app\'s server.',
      )
      return
    }
    if (!trimmedToken) {
      setImportError('Enter the Keymanager API bearer token above first.')
      return
    }
    if (selectedKeystores.length === 0) {
      setImportError('Choose at least one keystore-m_12381_3600_*.json file.')
      return
    }
    if (!keystorePassword) {
      setImportError('Enter the password you set when these keystores were created.')
      return
    }
    if (!keysStoppedElsewhere) {
      setImportError('Confirm that these validator keys are stopped in every other validator client.')
      return
    }

    const batch = selectedKeystores
    setIsImporting(true)
    try {
      const response = await keymanagerFetch('/eth/v1/keystores', {
        method: 'POST',
        body: {
          keystores: batch.map((item) => item.keystore),
          passwords: batch.map(() => keystorePassword),
          ...(slashingFile ? { slashing_protection: slashingFile.interchange } : {}),
        },
      })
      if (!response.ok) {
        const body = await response.text()
        throw new Error(`HTTP ${response.status}: ${body || 'Import rejected by Lighthouse.'}`)
      }

      const results = (await readImportStatuses(response, batch.length)).map((result, index) => ({
        pubkey: batch[index].pubkey,
        ...result,
      }))
      setImportResults(results)
      const imported = results.filter((result) => result.status === 'imported').length
      const duplicates = results.filter((result) => result.status === 'duplicate').length
      const failed = results.length - imported - duplicates
      const summary = `Imported ${imported}, already loaded ${duplicates}, failed ${failed}.`
      if (failed > 0) {
        setImportError(`${summary} See the reasons below.`)
      } else {
        setImportMessage(
          imported > 0
            ? `${summary} If doppelganger protection is enabled, Lighthouse waits about 2–3 epochs before signing.`
            : summary,
        )
        setSelectedKeystores([])
        setSlashingFile(null)
        setKeysStoppedElsewhere(false)
        if (keystoreInputRef.current) keystoreInputRef.current.value = ''
        if (slashingInputRef.current) slashingInputRef.current.value = ''
      }
      if (imported > 0) await loadValidators()
    } catch (importFailure) {
      const detail =
        importFailure instanceof Error ? importFailure.message : 'Unable to import keystores.'
      setImportError(
        importFailure instanceof TypeError
          ? `No readable import response. Check the validator list before retrying. ${browserHelp}`
          : detail,
      )
    } finally {
      setKeystorePassword('')
      setIsImporting(false)
    }
  }

  const missingSlashingProtection = slashingFile
    ? selectedKeystores.filter((item) => !slashingFile.pubkeys.includes(item.pubkey))
    : []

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
              disabled={checkingAccess}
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
            {normalizedBaseUrl === DEFAULT_KEYMANAGER_URL && (
              <p>
                <button
                  type="button"
                  disabled={checkingAccess || isLoading || isImporting}
                  onClick={() => void testBrowserAccess()}
                >
                  {checkingAccess ? 'Checking…' : 'Check browser access without a token'}
                </button>{' '}
                or{' '}
                <a href={`${DEFAULT_KEYMANAGER_URL}/lighthouse/auth`} target="_blank" rel="noreferrer">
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
              <code>npm run dev -- --hostname 127.0.0.1 --port 8080</code>, open{' '}
              <code>http://localhost:8080</code>, and use{' '}
              <code>--http-allow-origin http://localhost:8080</code>. Do not expose port 5062
              publicly or run the same validator keys in two clients.
            </p>
          </div>
        )}

        <button
          type="submit"
          disabled={isLoading || checkingAccess}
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

      <form
        onSubmit={(event) => void importKeystores(event)}
        style={{ marginTop: '1.25rem', paddingTop: '1rem', borderTop: '1px solid #d8deea' }}
      >
        <h3 style={{ margin: '0 0 0.4rem', fontSize: '0.98rem' }}>Import validator keystores</h3>
        <p style={{ margin: '0 0 0.75rem', color: '#526078', fontSize: '0.85rem' }}>
          Upload the <code>keystore-m_12381_3600_*.json</code> files and their password to load
          validators into the Lighthouse client above (Keymanager <code>POST /eth/v1/keystores</code>
          ). <code>deposit_data</code> files cannot be imported. Files are read in this browser and
          sent only to that Lighthouse URL, never to this app&apos;s server. Importing does not
          change withdrawal credentials.
        </p>

        {!isLocalNode && (
          <p style={{ margin: '0 0 0.75rem', color: '#8a1c1c', fontSize: '0.85rem' }}>
            Keystore import is only available for a validator client on this machine or your
            private network, for example <code>http://127.0.0.1:5062</code>.
          </p>
        )}

        <div style={{ marginBottom: '0.75rem' }}>
          <label
            htmlFor="lh-keystore-files"
            style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.3rem' }}
          >
            Validator keystore files
          </label>
          <input
            id="lh-keystore-files"
            ref={keystoreInputRef}
            type="file"
            multiple
            accept=".json,application/json"
            disabled={isImporting}
            onChange={(event) => void handleKeystoreFiles(event)}
            style={{ fontSize: '0.85rem' }}
          />
          {selectedKeystores.length > 0 && (
            <ul style={{ margin: '0.45rem 0 0', paddingLeft: '1.1rem', fontSize: '0.82rem' }}>
              {selectedKeystores.map((item) => (
                <li key={item.pubkey} style={{ overflowWrap: 'anywhere' }}>
                  <code title={item.pubkey}>{shortenPubkey(item.pubkey)}</code>
                  {item.path ? ` · ${item.path}` : ''} · {item.fileName}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div style={{ marginBottom: '0.75rem' }}>
          <label
            htmlFor="lh-keystore-password"
            style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.3rem' }}
          >
            Keystore password
          </label>
          <input
            id="lh-keystore-password"
            type="password"
            value={keystorePassword}
            onChange={(event) => setKeystorePassword(event.target.value)}
            autoComplete="off"
            disabled={isImporting}
            style={{
              width: '100%',
              maxWidth: '420px',
              boxSizing: 'border-box',
              padding: '0.45rem 0.65rem',
              border: '1px solid #9aa8bd',
              borderRadius: '6px',
              fontFamily: 'monospace',
              fontSize: '0.85rem',
              touchAction: 'manipulation',
            }}
          />
          <p style={{ margin: '0.3rem 0 0', color: '#526078', fontSize: '0.8rem' }}>
            The same password is used for every selected file. Import files with different
            passwords separately. The password is not saved and is cleared after each attempt.
          </p>
        </div>

        <div style={{ marginBottom: '0.75rem' }}>
          <label
            htmlFor="lh-slashing-file"
            style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.3rem' }}
          >
            Slashing protection file (EIP-3076, recommended if these keys ran elsewhere)
          </label>
          <input
            id="lh-slashing-file"
            ref={slashingInputRef}
            type="file"
            accept=".json,application/json"
            disabled={isImporting}
            onChange={(event) => void handleSlashingFile(event)}
            style={{ fontSize: '0.85rem' }}
          />
          {missingSlashingProtection.length > 0 && (
            <p style={{ margin: '0.3rem 0 0', color: '#8a4b00', fontSize: '0.8rem' }}>
              This file has no history for {missingSlashingProtection.length} selected keystore(s).
            </p>
          )}
        </div>

        <label
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '0.45rem',
            marginBottom: '0.75rem',
            fontSize: '0.84rem',
            color: '#526078',
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={keysStoppedElsewhere}
            disabled={isImporting}
            onChange={(event) => setKeysStoppedElsewhere(event.target.checked)}
          />
          <span>
            These keys are stopped in every other validator client and will not be restarted
            there. Running the same key in two clients can get the validator slashed.
          </span>
        </label>

        <button
          type="submit"
          disabled={isImporting || !isLocalNode || selectedKeystores.length === 0}
          style={{
            padding: '0.5rem 0.9rem',
            border: '1px solid #172033',
            borderRadius: '6px',
            background: '#172033',
            color: '#fff',
            cursor: isImporting ? 'wait' : 'pointer',
            touchAction: 'manipulation',
          }}
        >
          {isImporting
            ? 'Importing… (decrypting can take a minute)'
            : `Import ${selectedKeystores.length} keystore(s)`}
        </button>

        {importError && (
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
            {importError}
          </p>
        )}

        {importMessage && (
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
            {importMessage}
          </p>
        )}

        {importResults.length > 0 && (
          <ul style={{ margin: '0.6rem 0 0', paddingLeft: '1.1rem', fontSize: '0.82rem' }}>
            {importResults.map((result) => (
              <li key={result.pubkey} style={{ overflowWrap: 'anywhere' }}>
                <code title={result.pubkey}>{shortenPubkey(result.pubkey)}</code>:{' '}
                {result.status === 'imported'
                  ? 'Imported'
                  : result.status === 'duplicate'
                    ? 'Already loaded'
                    : `Failed${result.message ? ` (${result.message})` : ''}`}
              </li>
            ))}
          </ul>
        )}
      </form>
    </div>
  )
}
