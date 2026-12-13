'use client'

import { useState } from 'react'

type Eip1193Provider = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider
  }
}

type DirectEthTransferProps = {
  recipientAddress: string
}

function parseEthToWeiHex(amountInput: string): string | null {
  const trimmed = amountInput.trim()
  if (!/^\d+(\.\d{1,18})?$/.test(trimmed)) return null

  const [wholePart, fracPart = ''] = trimmed.split('.')
  const paddedFrac = fracPart.padEnd(18, '0')
  const wei = BigInt(wholePart) * BigInt('1000000000000000000') + BigInt(paddedFrac)

  if (wei <= BigInt(0)) return null
  return `0x${wei.toString(16)}`
}

export default function DirectEthTransfer({ recipientAddress }: DirectEthTransferProps) {
  const [account, setAccount] = useState<string | null>(null)
  const [chainId, setChainId] = useState<string | null>(null)
  const [amountEth, setAmountEth] = useState('')
  const [isBusy, setIsBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [txHash, setTxHash] = useState<string | null>(null)

  const connectWallet = async () => {
    setError(null)
    if (typeof window === 'undefined' || !window.ethereum) {
      setError('No browser wallet detected. Install or open MetaMask / an EIP-1193 wallet.')
      return
    }

    setIsBusy(true)
    try {
      const accounts = (await window.ethereum.request({
        method: 'eth_requestAccounts',
      })) as unknown
      const currentChain = (await window.ethereum.request({
        method: 'eth_chainId',
      })) as unknown

      if (Array.isArray(accounts) && typeof accounts[0] === 'string') {
        setAccount(accounts[0])
      } else {
        throw new Error('Wallet did not return an account address.')
      }

      setChainId(typeof currentChain === 'string' ? currentChain : null)
    } catch (walletError) {
      setError(walletError instanceof Error ? walletError.message : 'Unable to connect wallet.')
    } finally {
      setIsBusy(false)
    }
  }

  const switchToMainnet = async () => {
    if (!window.ethereum) return
    setError(null)
    setIsBusy(true)
    try {
      await window.ethereum.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: '0x1' }],
      })
      setChainId('0x1')
    } catch (switchError) {
      setError(
        switchError instanceof Error
          ? switchError.message
          : 'Unable to switch wallet network to Ethereum mainnet.',
      )
    } finally {
      setIsBusy(false)
    }
  }

  const sendTransfer = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    setTxHash(null)

    if (!window.ethereum || !account) {
      setError('Connect a browser wallet first.')
      return
    }

    if (chainId !== '0x1') {
      setError('Switch your wallet to Ethereum mainnet (Chain ID 1) before sending.')
      return
    }

    const valueHex = parseEthToWeiHex(amountEth)
    if (!valueHex) {
      setError('Enter a valid positive ETH amount (up to 18 decimals).')
      return
    }

    setIsBusy(true)
    try {
      const hash = await window.ethereum.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: account,
            to: recipientAddress,
            value: valueHex,
          },
        ],
      })

      if (typeof hash !== 'string') {
        throw new Error('Wallet did not return a transaction hash.')
      }

      setTxHash(hash)
      setAmountEth('')
    } catch (txError) {
      setError(txError instanceof Error ? txError.message : 'Transaction was cancelled or failed.')
    } finally {
      setIsBusy(false)
    }
  }

  return (
    <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid #d8deea' }}>
      <h3 style={{ margin: '0 0 0.5rem', fontSize: '1rem' }}>
        Send direct ETH transfer from your wallet
      </h3>
      <p style={{ margin: '0 0 0.75rem', color: '#526078', fontSize: '0.9rem' }}>
        Connect a browser wallet (such as MetaMask) to send an on-chain Ethereum mainnet ETH
        transfer directly to <code>{recipientAddress}</code>. Your wallet signs locally; this page
        never sees your keys.
      </p>

      {!account ? (
        <button
          type="button"
          onClick={() => void connectWallet()}
          disabled={isBusy}
          style={{
            padding: '0.55rem 0.9rem',
            border: '1px solid #172033',
            borderRadius: '6px',
            background: '#172033',
            color: '#fff',
            cursor: isBusy ? 'wait' : 'pointer',
            touchAction: 'manipulation',
          }}
        >
          {isBusy ? 'Connecting…' : 'Connect browser wallet'}
        </button>
      ) : (
        <form onSubmit={(event) => void sendTransfer(event)}>
          <p style={{ margin: '0 0 0.5rem', fontSize: '0.85rem', color: '#526078' }}>
            Connected: <code style={{ overflowWrap: 'anywhere' }}>{account}</code> · Network:{' '}
            <strong>{chainId === '0x1' ? 'Ethereum Mainnet' : chainId ?? 'Unknown'}</strong>
          </p>

          {chainId !== '0x1' && (
            <div style={{ marginBottom: '0.75rem' }}>
              <button
                type="button"
                onClick={() => void switchToMainnet()}
                disabled={isBusy}
                style={{
                  padding: '0.45rem 0.75rem',
                  border: '1px solid #8a4b08',
                  borderRadius: '6px',
                  background: '#fff8e6',
                  color: '#8a4b08',
                  cursor: isBusy ? 'wait' : 'pointer',
                  touchAction: 'manipulation',
                }}
              >
                Switch wallet to Ethereum Mainnet
              </button>
            </div>
          )}

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '0.5rem',
              alignItems: 'center',
            }}
          >
            <label htmlFor="eth-amount-input" style={{ fontSize: '0.9rem', fontWeight: 600 }}>
              Amount (ETH):
            </label>
            <input
              id="eth-amount-input"
              type="text"
              inputMode="decimal"
              placeholder="0.01"
              value={amountEth}
              onChange={(event) => setAmountEth(event.target.value)}
              style={{
                width: '10rem',
                padding: '0.45rem 0.65rem',
                border: '1px solid #9aa8bd',
                borderRadius: '6px',
                fontFamily: 'monospace',
                touchAction: 'manipulation',
              }}
            />
            <button
              type="submit"
              disabled={isBusy || chainId !== '0x1'}
              style={{
                padding: '0.5rem 0.9rem',
                border: '1px solid #172033',
                borderRadius: '6px',
                background: chainId === '0x1' ? '#172033' : '#9aa8bd',
                color: '#fff',
                cursor: isBusy ? 'wait' : chainId === '0x1' ? 'pointer' : 'not-allowed',
                touchAction: 'manipulation',
              }}
            >
              {isBusy ? 'Confirm in wallet…' : 'Send ETH'}
            </button>
          </div>
        </form>
      )}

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
            fontSize: '0.9rem',
          }}
        >
          {error}
        </p>
      )}

      {txHash && (
        <p
          role="status"
          style={{
            marginTop: '0.75rem',
            marginBottom: 0,
            padding: '0.65rem 0.75rem',
            color: '#14532d',
            background: '#ecfdf5',
            borderRadius: '6px',
            fontSize: '0.9rem',
            overflowWrap: 'anywhere',
          }}
        >
          Transaction submitted:{' '}
          <a href={`https://etherscan.io/tx/${txHash}`} target="_blank" rel="noreferrer">
            {txHash}
          </a>
        </p>
      )}
    </div>
  )
}
