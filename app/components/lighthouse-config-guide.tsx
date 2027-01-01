'use client'

import { memo, useCallback, useDeferredValue, useState, useSyncExternalStore } from 'react'

type LighthouseConfigGuideProps = {
  defaultAddress: string
}

function isValidEthAddress(value: string) {
  return /^0x[a-fA-F0-9]{40}$/.test(value.trim())
}

function subscribeToOrigin() {
  return () => {}
}

function getBrowserOrigin() {
  return window.location.origin
}

function getServerOrigin() {
  return ''
}

type CommandBlockProps = {
  title: string
  snippet: string
  copied: boolean
  onCopy: () => void
}

const CommandBlock = memo(function CommandBlock({
  title,
  snippet,
  copied,
  onCopy,
}: CommandBlockProps) {
  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          marginBottom: '0.35rem',
        }}
      >
        <strong>{title}</strong>
        <button
          type="button"
          onClick={onCopy}
          style={{
            padding: '0.35rem 0.65rem',
            border: '1px solid #9aa8bd',
            borderRadius: '6px',
            background: '#fff',
            color: '#172033',
            cursor: 'pointer',
            fontSize: '0.85rem',
            touchAction: 'manipulation',
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre
        style={{
          margin: 0,
          padding: '0.85rem 1rem',
          background: '#f1f5f9',
          borderRadius: '8px',
          overflowX: 'auto',
          fontSize: '0.85rem',
          contain: 'layout style',
        }}
      >
        <code>{snippet}</code>
      </pre>
    </div>
  )
})

export default function LighthouseConfigGuide({ defaultAddress }: LighthouseConfigGuideProps) {
  const [address, setAddress] = useState(defaultAddress)
  const [validatorPubkey, setValidatorPubkey] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const appOrigin =
    useSyncExternalStore(subscribeToOrigin, getBrowserOrigin, getServerOrigin) ||
    'https://YOUR_APP_ORIGIN'

  const deferredAddress = useDeferredValue(address)
  const deferredPubkey = useDeferredValue(validatorPubkey)

  const addressValid = isValidEthAddress(address)
  const deferredAddressValid = isValidEthAddress(deferredAddress)
  const effectiveAddress = deferredAddressValid ? deferredAddress.trim() : defaultAddress
  const effectivePubkey = deferredPubkey.trim() || '0xYOUR_VALIDATOR_PUBKEY'

  const cliFlagsSnippet = [
    `# Lighthouse Beacon Node`,
    `lighthouse bn --network mainnet --suggested-fee-recipient=${effectiveAddress}`,
    ``,
    `# Lighthouse Validator Client (Keymanager API enabled for this app's origin)`,
    `lighthouse vc --network mainnet --http --http-allow-origin=${appOrigin} --suggested-fee-recipient=${effectiveAddress}`,
  ].join('\n')

  const keymanagerSnippet = [
    `# Run on the machine hosting your Lighthouse Validator Client (default port 5062)`,
    `curl -X POST "http://127.0.0.1:5062/eth/v1/validator/${effectivePubkey}/feerecipient" \\`,
    `  -H "Authorization: Bearer $(cat ~/.lighthouse/mainnet/validators/api-token.txt)" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"ethaddress":"${effectiveAddress}"}'`,
  ].join('\n')

  const handleCopy = useCallback(async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      window.setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current))
      }, 2000)
    } catch {
      setCopiedId(null)
    }
  }, [])

  const copyCli = useCallback(() => {
    void handleCopy('cli', cliFlagsSnippet)
  }, [cliFlagsSnippet, handleCopy])

  const copyKeymanager = useCallback(() => {
    void handleCopy('keymanager', keymanagerSnippet)
  }, [handleCopy, keymanagerSnippet])

  return (
    <div style={{ marginTop: '1rem' }}>
      <div style={{ marginBottom: '1rem' }}>
        <label
          htmlFor="fee-recipient-input"
          style={{ display: 'block', fontWeight: 600, marginBottom: '0.35rem' }}
        >
          Target fee-recipient address (for future proposed blocks)
        </label>
        <input
          id="fee-recipient-input"
          type="text"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          spellCheck={false}
          style={{
            width: '100%',
            boxSizing: 'border-box',
            padding: '0.55rem 0.75rem',
            border: `1px solid ${addressValid ? '#9aa8bd' : '#c53030'}`,
            borderRadius: '6px',
            fontFamily: 'monospace',
            fontSize: '0.9rem',
            touchAction: 'manipulation',
          }}
        />
        {!addressValid && (
          <p role="alert" style={{ margin: '0.35rem 0 0', color: '#8a1c1c', fontSize: '0.85rem' }}>
            Enter a valid 42-character 0x Ethereum address. Commands below currently fall back to{' '}
            <code>{defaultAddress}</code>.
          </p>
        )}
      </div>

      <div style={{ marginBottom: '1rem' }}>
        <CommandBlock
          title="1. Lighthouse startup flags (Beacon Node & Validator Client)"
          snippet={cliFlagsSnippet}
          copied={copiedId === 'cli'}
          onCopy={copyCli}
        />
      </div>

      <div style={{ marginBottom: '1rem' }}>
        <div style={{ marginBottom: '0.5rem' }}>
          <label
            htmlFor="validator-pubkey-input"
            style={{ display: 'block', marginBottom: '0.35rem', color: '#526078', fontSize: '0.85rem' }}
          >
            Optional validator public key (for the Keymanager API command):
          </label>
          <input
            id="validator-pubkey-input"
            type="text"
            value={validatorPubkey}
            placeholder="0xYOUR_VALIDATOR_PUBKEY"
            onChange={(event) => setValidatorPubkey(event.target.value)}
            spellCheck={false}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              padding: '0.45rem 0.65rem',
              border: '1px solid #d8deea',
              borderRadius: '6px',
              fontFamily: 'monospace',
              fontSize: '0.85rem',
              touchAction: 'manipulation',
            }}
          />
        </div>
        <CommandBlock
          title="2. Live update via Lighthouse Keymanager API (no key regeneration)"
          snippet={keymanagerSnippet}
          copied={copiedId === 'keymanager'}
          onCopy={copyKeymanager}
        />
      </div>

      <p style={{ marginBottom: 0, color: '#526078', fontSize: '0.9rem' }}>
        The Validator Client command includes <code>--http</code> and{' '}
        <code>--http-allow-origin={appOrigin}</code>. Lighthouse needs both flags to accept requests
        from this page, and the Validator Client must be restarted after adding them. If this
        page&apos;s origin changes (for example, a different preview URL), copy the command again so
        the allowed origin matches.
      </p>
      <p style={{ marginTop: '0.75rem', marginBottom: 0, color: '#526078', fontSize: '0.9rem' }}>
        Note: Changing <code>--suggested-fee-recipient</code> only directs execution-layer tips and
        builder payouts on <strong>future</strong> blocks your own validator proposes. Previously
        confirmed blocks cannot be rerouted, and this website cannot execute these commands on your
        behalf.
      </p>
    </div>
  )
}
