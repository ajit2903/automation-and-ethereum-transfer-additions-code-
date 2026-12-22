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
  defaultRecipient: string
  onAccountChange: (account: string | null) => void
}

const WEI_PER_ETH = BigInt('1000000000000000000')

function isValidEthAddress(value: string) {
  return /^0x[a-fA-F0-9]{40}$/.test(value.trim())
}

function parseEthToWeiHex(amountInput: string): string | null {
  const trimmed = amountInput.trim()
  if (!/^\d+(\.\d{1,18})?$/.test(trimmed)) return null

  const [wholePart, fracPart = ''] = trimmed.split('.')
  const paddedFrac = fracPart.padEnd(18, '0')
  const wei = BigInt(wholePart) * WEI_PER_ETH + BigInt(paddedFrac)

  if (wei <= BigInt(0)) return null
  return `0x${wei.toString(16)}`
}

function formatHexWeiToEth(hexBalance: unknown): string {
  if (typeof hexBalance !== 'string' || !/^0x[0-9a-fA-F]+$/.test(hexBalance)) return '0'
  const wei = BigInt(hexBalance)
  const whole = wei / WEI_PER_ETH
  const remainder = wei % WEI_PER_ETH
  if (remainder === BigInt(0)) return whole.toString()
  const frac = remainder.toString().padStart(18, '0').slice(0, 6).replace(/0+$/, '')
  return frac ? `${whole.toString()}.${frac}` : whole.toString()
}

export default function DirectEthTransfer({ defaultRecipient, onAccountChange }: DirectEthTransferProps) {
  const [account, setAccount] = useState<string | null>(null)
  const [chainId, setChainId] = useState<string | null>(null)
  const [walletBalanceEth, setWalletBalanceEth] = useState<string | null>(null)
  const [prevDefaultRecipient, setPrevDefaultRecipient] = useState(defaultRecipient)
  const [recipient, setRecipient] = useState(defaultRecipient)
  if (prevDefaultRecipient !== defaultRecipient) {
    setPrevDefaultRecipient(defaultRecipient)
    setRecipient(defaultRecipient)
  }
  const [amountEth, setAmountEth] = useState('')
  const [isBusy, setIsBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [txHash, setTxHash] = useState<string | null>(null)

  const refreshWalletState = async (address: string) => {
    if (!window.ethereum) return
    const [currentChain, hexBal] = await Promise.all([
      window.ethereum.request({ method: 'eth_chainId' }),
      window.ethereum.request({ method: 'eth_getBalance', params: [address, 'latest'] }),
    ])
    setChainId(typeof currentChain === 'string' ? currentChain : null)
    setWalletBalanceEth(formatHexWeiToEth(hexBal))
  }

  const connectWallet = async () => {
    setError(null)
    if (typeof window === 'undefined' || !window.ethereum) {
      setError(
        'No browser wallet detected. Open this page in a desktop browser with MetaMask, or inside your mobile wallet app browser.',
      )
      return
    }

    setIsBusy(true)
    try {
      const accounts = (await window.ethereum.request({
        method: 'eth_requestAccounts',
      })) as unknown

      if (Array.isArray(accounts) && typeof accounts[0] === 'string') {
        await refreshWalletState(accounts[0])
        setAccount(accounts[0])
        onAccountChange(accounts[0])
      } else {
        throw new Error('Wallet did not return an account address.')
      }
    } catch (walletError) {
      setError(walletError instanceof Error ? walletError.message : 'Unable to connect wallet.')
    } finally {
      setIsBusy(false)
    }
  }

  const linkMainnetRpc = async () => {
    if (!window.ethereum || !account) return
    setError(null)
    setIsBusy(true)
    try {
      await window.ethereum.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: '0x1',
            chainName: 'Ethereum Mainnet (PublicNode)',
            rpcUrls: [
              'https://ethereum-rpc.publicnode.com',
              'https://eth.llamarpc.com',
              'https://rpc.ankr.com/eth',
              'https://cloudflare-eth.com',
            ],
            nativeCurrency: {
              name: 'Ether',
              symbol: 'ETH',
              decimals: 18,
            },
            blockExplorerUrls: ['https://etherscan.io'],
          },
        ],
      })
      await refreshWalletState(account)
    } catch (rpcError) {
      setError(
        rpcError instanceof Error
          ? rpcError.message
          : 'Unable to add Ethereum Mainnet RPC in wallet.',
      )
    } finally {
      setIsBusy(false)
    }
  }

  const switchToMainnet = async () => {
    if (!window.ethereum || !account) return
    setError(null)
    setIsBusy(true)
    try {
      await window.ethereum.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: '0x1' }],
      })
      await refreshWalletState(account)
    } catch (switchError) {
      const code =
        typeof switchError === 'object' && switchError !== null && 'code' in switchError
          ? (switchError as { code?: unknown }).code
          : null
      if (code === 4902) {
        await linkMainnetRpc()
        return
      }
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
      setError('Connect your browser wallet first.')
      return
    }

    if (chainId !== '0x1') {
      setError('Switch your wallet to Ethereum mainnet (Chain ID 1) before sending.')
      return
    }

    const cleanRecipient = recipient.trim()
    if (!isValidEthAddress(cleanRecipient)) {
      setError('Recipient must be a valid 42-character 0x Ethereum address.')
      return
    }

    const valueHex = parseEthToWeiHex(amountEth)
    if (!valueHex) {
      setError('Enter a valid positive ETH amount (up to 18 decimals).')
      return
    }

    setIsBusy(true)
    try {
      const [currentAccounts, currentChain] = await Promise.all([
        window.ethereum.request({ method: 'eth_accounts' }),
        window.ethereum.request({ method: 'eth_chainId' }),
      ])
      if (
        !Array.isArray(currentAccounts) ||
        typeof currentAccounts[0] !== 'string' ||
        currentAccounts[0].toLowerCase() !== account.toLowerCase() ||
        currentChain !== '0x1'
      ) {
        throw new Error('Wallet account or network changed. Reconnect on Ethereum Mainnet.')
      }
      const hash = await window.ethereum.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: account,
            to: cleanRecipient,
            value: valueHex,
          },
        ],
      })

      if (typeof hash !== 'string') {
        throw new Error('Wallet did not return a transaction hash.')
      }

      setTxHash(hash)
      setAmountEth('')
      await refreshWalletState(account)
    } catch (txError) {
      setError(txError instanceof Error ? txError.message : 'Transaction was cancelled or failed.')
    } finally {
      setIsBusy(false)
    }
  }

  return (
    <div>
      <p style={{ margin: '0 0 0.75rem', color: '#526078', fontSize: '0.9rem' }}>
        Connect your own Ethereum wallet (for example, your old wallet or a client wallet) to check
        its live balance and send an on-chain Ethereum Mainnet transfer directly to{' '}
        <code>{defaultRecipient}</code>. Transactions are signed locally inside your wallet.
      </p>

      {!account ? (
        <button
          type="button"
          onClick={() => void connectWallet()}
          disabled={isBusy}
          style={{
            padding: '0.55rem 0.95rem',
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
          <div
            style={{
              padding: '0.75rem 0.9rem',
              background: '#f1f5f9',
              borderRadius: '8px',
              marginBottom: '0.85rem',
              fontSize: '0.85rem',
            }}
          >
            <div style={{ overflowWrap: 'anywhere' }}>
              Connected wallet: <code>{account}</code>
            </div>
            <div style={{ marginTop: '0.25rem', color: '#526078' }}>
              Network: <strong>{chainId === '0x1' ? 'Ethereum Mainnet' : chainId ?? 'Unknown'}</strong>
              {walletBalanceEth !== null && (
                <>
                  {' · '}Balance: <strong>{walletBalanceEth} ETH</strong>
                </>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.85rem' }}>
            <button
              type="button"
              onClick={() => void connectWallet()}
              disabled={isBusy}
              style={{
                padding: '0.45rem 0.75rem',
                border: '1px solid #9aa8bd',
                borderRadius: '6px',
                background: '#fff',
                color: '#172033',
                cursor: isBusy ? 'wait' : 'pointer',
              }}
            >
              Reconnect wallet
            </button>
            {chainId !== '0x1' && (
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
            )}
            <button
              type="button"
              onClick={() => void linkMainnetRpc()}
              disabled={isBusy}
              style={{
                padding: '0.45rem 0.75rem',
                border: '1px solid #9aa8bd',
                borderRadius: '6px',
                background: '#fff',
                color: '#172033',
                cursor: isBusy ? 'wait' : 'pointer',
                fontSize: '0.84rem',
                touchAction: 'manipulation',
              }}
            >
              Link Mainnet RPC (PublicNode)
            </button>
          </div>

          <div style={{ marginBottom: '0.75rem' }}>
            <label
              htmlFor="wallet-recipient-input"
              style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.3rem' }}
            >
              Destination address
            </label>
            <input
              id="wallet-recipient-input"
              type="text"
              value={recipient}
              onChange={(event) => setRecipient(event.target.value)}
              spellCheck={false}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '0.5rem 0.7rem',
                border: '1px solid #9aa8bd',
                borderRadius: '6px',
                fontFamily: 'monospace',
                fontSize: '0.85rem',
                touchAction: 'manipulation',
              }}
            />
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <label htmlFor="wallet-amount-input" style={{ fontSize: '0.9rem', fontWeight: 600 }}>
              Amount (ETH):
            </label>
            <input
              id="wallet-amount-input"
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
