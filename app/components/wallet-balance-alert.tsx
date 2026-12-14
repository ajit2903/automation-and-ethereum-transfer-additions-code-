'use client'

import { useEffect, useState } from 'react'
import { formatWalletBalance, getWalletBalanceIncrease, parseWalletBalance } from './wallet-balance.mjs'

export default function WalletBalanceAlert({
  account,
  openWallet,
}: {
  account: string | null
  openWallet: () => void
}) {
  const [increase, setIncrease] = useState<bigint>(BigInt(0))
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!account) return

    let active = true
    let timer: number | undefined
    let previous: bigint | null = null
    setIncrease(BigInt(0))
    setError(null)

    const poll = async () => {
      try {
        const provider = window.ethereum
        if (!provider) throw new Error('Wallet is unavailable. Reconnect it to resume monitoring.')

        const request = async (args: { method: string; params?: unknown[] }) => {
          let timeout: number | undefined
          try {
            return await Promise.race([
              provider.request(args),
              new Promise<never>((_, reject) => {
                timeout = window.setTimeout(
                  () => reject(new Error('Wallet balance monitoring timed out. Retrying.')),
                  10_000,
                )
              }),
            ])
          } finally {
            window.clearTimeout(timeout)
          }
        }

        const checkConnection = async () => {
          const [accounts, chain] = await Promise.all([
            request({ method: 'eth_accounts' }),
            request({ method: 'eth_chainId' }),
          ])
          return (
            Array.isArray(accounts) &&
            typeof accounts[0] === 'string' &&
            accounts[0].toLowerCase() === account.toLowerCase() &&
            chain === '0x1'
          )
        }

        if (!(await checkConnection())) {
          previous = null
          throw new Error('Monitoring paused. Reconnect the wallet on Ethereum Mainnet.')
        }
        const balance = parseWalletBalance(
          await request({ method: 'eth_getBalance', params: [account, 'latest'] }),
        )
        if (!(await checkConnection())) {
          previous = null
          throw new Error('Monitoring paused. Reconnect the wallet on Ethereum Mainnet.')
        }
        if (!active) return
        const delta = getWalletBalanceIncrease(previous, balance)
        if (delta > BigInt(0)) {
          setIncrease((current) => current + delta)
        }
        previous = balance
        setError(null)
      } catch (pollError) {
        if (active) {
          setError(
            pollError instanceof Error ? pollError.message : 'Wallet balance monitoring failed.',
          )
        }
      } finally {
        if (active) timer = window.setTimeout(() => void poll(), 15_000)
      }
    }

    void poll()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [account])

  if (!account) return null

  return (
    <div
      style={{
        padding: '0.75rem 1rem',
        marginBottom: '1rem',
        border: '1px solid #d8deea',
        borderRadius: '8px',
        background: '#f8fafc',
        fontSize: '0.9rem',
        overflowWrap: 'anywhere',
      }}
    >
      <p style={{ margin: 0 }}>
        Monitoring connected wallet <code>{account}</code> for balance increases while this page
        is open. Checks are best effort and can miss incoming ETH offset by outgoing transfers or
        fees. A balance increase does not identify a payment or confirm its finality.
      </p>
      {error && <p role="alert" style={{ color: '#8a1c1c', marginBottom: 0 }}>{error}</p>}
      {increase > BigInt(0) && (
        <div role="status" style={{ marginTop: '0.5rem' }}>
          Detected balance increases totaling <strong>{formatWalletBalance(increase)} ETH</strong>.
          Review your wallet activity and destination before approving a transfer.{' '}
          <button type="button" onClick={openWallet}>Open Wallet Transfer</button>{' '}
          <button type="button" onClick={() => setIncrease(BigInt(0))}>Dismiss</button>
        </div>
      )}
    </div>
  )
}
