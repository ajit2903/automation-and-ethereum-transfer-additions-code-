'use client'

import { useState } from 'react'
import AddressActivity from './address-activity'
import BlockFeed from './block-feed'
import DirectEthTransfer from './direct-eth-transfer'
import LighthouseConfigGuide from './lighthouse-config-guide'
import LighthouseConsole from './lighthouse-console'

type TabId = 'monitor' | 'lighthouse' | 'wallet' | 'blocks'

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'monitor', label: 'Address & Deposits' },
  { id: 'lighthouse', label: 'Lighthouse Console' },
  { id: 'wallet', label: 'Wallet Transfer' },
  { id: 'blocks', label: 'Mainnet Blocks' },
]

export default function OperatorConsole({ defaultAddress }: { defaultAddress: string }) {
  const [activeTab, setActiveTab] = useState<TabId>('monitor')

  return (
    <section aria-label="Ethereum Validator Operator Console">
      <div
        role="tablist"
        aria-label="Console tools"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '0.5rem',
          marginBottom: '1rem',
        }}
      >
        {TABS.map((tab) => {
          const selected = activeTab === tab.id
          return (
            <button
              key={tab.id}
              id={`console-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls="console-tabpanel"
              onClick={() => setActiveTab(tab.id)}
              style={{
                padding: '0.55rem 0.9rem',
                border: `1px solid ${selected ? '#172033' : '#d8deea'}`,
                borderRadius: '8px',
                background: selected ? '#172033' : '#fff',
                color: selected ? '#fff' : '#172033',
                fontWeight: selected ? 600 : 500,
                fontSize: '0.9rem',
                cursor: 'pointer',
                touchAction: 'manipulation',
              }}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      <div
        id="console-tabpanel"
        role="tabpanel"
        aria-labelledby={`console-tab-${activeTab}`}
        style={{
          padding: '1.25rem',
          border: '1px solid #d8deea',
          borderRadius: '12px',
          background: '#fff',
          minHeight: '420px',
          contain: 'layout',
        }}
      >
        {activeTab === 'monitor' && (
          <div>
            <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>
              Live Address Balance, Transactions &amp; Withdrawals
            </h2>
            <AddressActivity address={defaultAddress} />
          </div>
        )}

        {activeTab === 'lighthouse' && (
          <div>
            <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>
              Lighthouse Validator Keymanager Console
            </h2>
            <LighthouseConsole defaultAddress={defaultAddress} />
            <hr style={{ margin: '1.5rem 0', border: 'none', borderTop: '1px solid #d8deea' }} />
            <h3 style={{ marginTop: 0, fontSize: '1.05rem' }}>
              CLI Startup Flags &amp; Command Generator
            </h3>
            <LighthouseConfigGuide defaultAddress={defaultAddress} />
          </div>
        )}

        {activeTab === 'wallet' && (
          <div>
            <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>
              Connected Wallet Transfer (Old Wallet → New Address)
            </h2>
            <DirectEthTransfer defaultRecipient={defaultAddress} />
          </div>
        )}

        {activeTab === 'blocks' && (
          <div>
            <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>Latest Ethereum Mainnet Blocks</h2>
            <BlockFeed />
            <a href="https://etherscan.io/blocks" target="_blank" rel="noreferrer">
              Open the Ethereum mainnet block explorer on Etherscan
            </a>
          </div>
        )}
      </div>
    </section>
  )
}
