'use client'

import { memo, useCallback, useState } from 'react'
import { isValidatorPublicKey } from './keymanager-connection.mjs'

type LighthouseConfigGuideProps = {
  defaultAddress: string
}

function isValidEthAddress(value: string) {
  return /^0x[a-fA-F0-9]{40}$/.test(value.trim())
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
  const [prevDefaultAddress, setPrevDefaultAddress] = useState(defaultAddress)
  const [address, setAddress] = useState(defaultAddress)
  if (prevDefaultAddress !== defaultAddress) {
    setPrevDefaultAddress(defaultAddress)
    setAddress(defaultAddress)
  }
  const [validatorPubkey, setValidatorPubkey] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const addressValid = isValidEthAddress(address)
  const effectiveAddress = addressValid ? address.trim() : defaultAddress
  const effectivePubkey = validatorPubkey.trim()

  const feeRecipientFlag = `--suggested-fee-recipient=${effectiveAddress}`
  const cliFlagsSnippet = `--http --http-port 5062 ${feeRecipientFlag}`

  const keymanagerSnippet = [
    `(`,
    `  token_file="\${LIGHTHOUSE_TOKEN_FILE:-$HOME/.lighthouse/mainnet/validators/api-token.txt}"`,
    `  if [ ! -f "$token_file" ] || [ ! -r "$token_file" ] || [ ! -s "$token_file" ]; then`,
    `    echo 'Check http://127.0.0.1:5062/lighthouse/auth and set LIGHTHOUSE_TOKEN_FILE to the token_path.' >&2`,
    `    exit 1`,
    `  fi`,
    `  token=$(cat "$token_file") || exit 1`,
    `  printf 'Authorization: Bearer %s\\n' "$token" |`,
    `    curl --noproxy '*' -fsS -X POST "http://127.0.0.1:5062/eth/v1/validator/${effectivePubkey}/feerecipient" \\`,
    `      -H @- -H "Content-Type: application/json" \\`,
    `      -d '{"ethaddress":"${effectiveAddress}"}'`,
    `)`,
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
        <p>
          Use the original mainnet validator client and its data directory. If{' '}
          <code>lighthouse --network mainnet account validator list</code> reports no definitions,
          locate the original configuration first. Do not start a second signer. For an existing
          beacon node, the fee flag alone is <code>{feeRecipientFlag}</code>; keep its execution
          endpoint and JWT settings.
        </p>
        <CommandBlock
          title="1. Flags to add to the existing lighthouse vc command (not a separate command)"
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
        {isValidatorPublicKey(effectivePubkey) && addressValid ? (
          <CommandBlock
            title="2. Live update via Lighthouse Keymanager API (no key regeneration)"
            snippet={keymanagerSnippet}
            copied={copiedId === 'keymanager'}
            onCopy={copyKeymanager}
          />
        ) : (
          <p>Enter a valid target address and a full validator public key to generate the live update command.</p>
        )}
      </div>

      <p style={{ marginBottom: 0, color: '#526078', fontSize: '0.9rem' }}>
        Note: Changing <code>--suggested-fee-recipient</code> only directs execution-layer tips and
        builder payouts on <strong>future</strong> blocks your own validator proposes. Previously
        confirmed blocks cannot be rerouted, and this website cannot execute these commands on your
        behalf.
      </p>
    </div>
  )
}
