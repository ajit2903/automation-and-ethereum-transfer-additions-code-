'use client'

import { useEffect, useState } from 'react'

type Block = {
  height: number
  hash: string
  timestamp: string
  transactions_count: number
  gas_used: string
  gas_limit: string
  base_fee_per_gas: string | null
  miner: {
    hash: string
    name: string | null
    ens_domain_name: string | null
  } | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isBlock(value: unknown): value is Block {
  if (!isRecord(value)) return false
  const miner = value.miner

  return (
    Number.isSafeInteger(value.height) &&
    typeof value.hash === 'string' &&
    typeof value.timestamp === 'string' &&
    Number.isFinite(Date.parse(value.timestamp)) &&
    Number.isSafeInteger(value.transactions_count) &&
    typeof value.gas_used === 'string' &&
    typeof value.gas_limit === 'string' &&
    (value.base_fee_per_gas === null || typeof value.base_fee_per_gas === 'string') &&
    (miner === null ||
      (isRecord(miner) &&
        typeof miner.hash === 'string' &&
        (miner.name === null || typeof miner.name === 'string') &&
        (miner.ens_domain_name === null || typeof miner.ens_domain_name === 'string')))
  )
}

function formatGwei(wei: string | null) {
  if (wei === null) return 'Unavailable'
  return `${(Number(wei) / 1_000_000_000).toLocaleString(undefined, {
    maximumFractionDigits: 3,
  })} gwei`
}

export default function BlockFeed() {
  const [blocks, setBlocks] = useState<Block[]>([])
  const [error, setError] = useState<string | null>(null)
  const [isRefreshing, setIsRefreshing] = useState(true)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    let active = true
    let controller: AbortController | null = null

    const loadBlocks = async () => {
      if (controller) return
      controller = new AbortController()
      setIsRefreshing(true)
      setError(null)

      try {
        const response = await fetch('/api/blocks', {
          cache: 'no-store',
          signal: controller.signal,
        })
        const payload: unknown = await response.json()

        if (!response.ok) {
          const message =
            isRecord(payload) && typeof payload.error === 'string'
              ? payload.error
              : 'Unable to retrieve Ethereum mainnet blocks right now.'
          throw new Error(message)
        }

        if (
          !isRecord(payload) ||
          !Array.isArray(payload.blocks) ||
          payload.blocks.length === 0 ||
          !payload.blocks.every(isBlock)
        ) {
          throw new Error('The block service returned an unexpected response.')
        }

        if (active) {
          setBlocks(payload.blocks)
          setUpdatedAt(new Date())
        }
      } catch (loadError) {
        if (active && !controller?.signal.aborted) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'An unexpected error occurred while loading blocks.',
          )
        }
      } finally {
        controller = null
        if (active) setIsRefreshing(false)
      }
    }

    void loadBlocks()
    const interval = window.setInterval(() => void loadBlocks(), 15_000)

    return () => {
      active = false
      window.clearInterval(interval)
      controller?.abort()
    }
  }, [refreshKey])

  return (
    <div aria-busy={isRefreshing} style={{ margin: '1.25rem 0' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
          marginBottom: '0.75rem',
        }}
      >
        <p style={{ margin: 0, color: '#526078' }} aria-live="polite">
          {isRefreshing && blocks.length === 0
            ? 'Loading latest blocks…'
            : updatedAt
              ? `Updated ${updatedAt.toLocaleTimeString()} · refreshes every 15 seconds`
              : 'Waiting for block data'}
        </p>
        <button
          type="button"
          onClick={() => setRefreshKey((key) => key + 1)}
          disabled={isRefreshing}
          style={{
            padding: '0.45rem 0.75rem',
            border: '1px solid #9aa8bd',
            borderRadius: '6px',
            background: '#fff',
            color: '#172033',
            cursor: isRefreshing ? 'wait' : 'pointer',
          }}
        >
          {isRefreshing ? 'Refreshing…' : 'Refresh now'}
        </button>
      </div>

      {error && (
        <p
          role="alert"
          style={{
            padding: '0.75rem',
            color: '#8a1c1c',
            background: '#fff0f0',
            borderRadius: '6px',
          }}
        >
          {error} Check the block explorer link below for current chain data.
        </p>
      )}

      {blocks.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              textAlign: 'left',
              fontSize: '0.9rem',
            }}
          >
            <thead>
              <tr>
                {['Block', 'Time (local)', 'Transactions', 'Gas used', 'Base fee', 'Proposer'].map(
                  (heading) => (
                    <th
                      key={heading}
                      scope="col"
                      style={{
                        padding: '0.6rem',
                        borderBottom: '1px solid #d8deea',
                        color: '#526078',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {heading}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {blocks.map((block) => {
                const gasUsed = Number(block.gas_used)
                const gasLimit = Number(block.gas_limit)
                const proposer =
                  block.miner?.name ??
                  block.miner?.ens_domain_name ??
                  block.miner?.hash ??
                  'Unavailable'

                return (
                  <tr key={block.hash}>
                    <td style={{ padding: '0.6rem', borderBottom: '1px solid #e8ecf2' }}>
                      <a href={`https://etherscan.io/block/${block.height}`} target="_blank" rel="noreferrer">
                        {block.height.toLocaleString()}
                      </a>
                    </td>
                    <td style={{ padding: '0.6rem', borderBottom: '1px solid #e8ecf2', whiteSpace: 'nowrap' }}>
                      {new Date(block.timestamp).toLocaleTimeString()}
                    </td>
                    <td style={{ padding: '0.6rem', borderBottom: '1px solid #e8ecf2' }}>
                      {block.transactions_count.toLocaleString()}
                    </td>
                    <td style={{ padding: '0.6rem', borderBottom: '1px solid #e8ecf2', whiteSpace: 'nowrap' }}>
                      {Number.isFinite(gasUsed) && Number.isFinite(gasLimit) && gasLimit > 0
                        ? `${((gasUsed / gasLimit) * 100).toFixed(1)}%`
                        : 'Unavailable'}
                    </td>
                    <td style={{ padding: '0.6rem', borderBottom: '1px solid #e8ecf2', whiteSpace: 'nowrap' }}>
                      {formatGwei(block.base_fee_per_gas)}
                    </td>
                    <td
                      title={proposer}
                      style={{
                        maxWidth: '10rem',
                        padding: '0.6rem',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        borderBottom: '1px solid #e8ecf2',
                      }}
                    >
                      {proposer}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <p style={{ marginBottom: 0, color: '#526078', fontSize: '0.85rem' }}>
        Read-only mainnet data provided by Blockscout or a public Ethereum RPC. Block production and
        validator payouts cannot be controlled from this site.
      </p>
    </div>
  )
}
