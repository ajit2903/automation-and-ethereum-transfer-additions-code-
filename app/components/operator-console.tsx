'use client'

import { useState } from 'react'
import AddressActivity from './address-activity'
import BlockFeed from './block-feed'
import DirectEthTransfer from './direct-eth-transfer'
import LighthouseConfigGuide from './lighthouse-config-guide'
import LighthouseConsole from './lighthouse-console'
import StakedValidators from './staked-validators'
import WalletBalanceAlert from './wallet-balance-alert'

type TabId = 'all' | 'monitor' | 'validators' | 'lighthouse' | 'wallet' | 'blocks'

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'all', label: 'Full Panel' },
  { id: 'monitor', label: 'Address & Deposits' },
  { id: 'validators', label: 'Staked Validators' },
  { id: 'lighthouse', label: 'Lighthouse Console' },
  { id: 'wallet', label: 'Wallet Transfer' },
  { id: 'blocks', label: 'Mainnet Blocks' },
]

function isValidEthAddress(value: string) {
  return /^0x[a-fA-F0-9]{40}$/.test(value.trim())
}

const panelCardStyle: React.CSSProperties = {
  padding: '1.25rem',
  border: '1px solid #d8deea',
  borderRadius: '12px',
  background: '#fff',
  minWidth: 0,
  contain: 'layout',
}

export default function OperatorConsole({ defaultAddress }: { defaultAddress: string }) {
  const [activeTab, setActiveTab] = useState<TabId>('all')
  const [addressInput, setAddressInput] = useState(defaultAddress)
  const [activeAddress, setActiveAddress] = useState(defaultAddress)
  const [resetVersion, setResetVersion] = useState(0)
  const [connectedAccount, setConnectedAccount] = useState<string | null>(null)

  const trimmedInput = addressInput.trim()
  const inputValid = isValidEthAddress(trimmedInput)

  const handleAddressChange = (value: string) => {
    setAddressInput(value)
    const clean = value.trim()
    if (isValidEthAddress(clean)) {
      setActiveAddress(clean)
    }
  }

  const handleResetDefault = () => {
    setAddressInput(defaultAddress)
    setActiveAddress(defaultAddress)
  }

  const handleClearOldSavedData = () => {
    try {
      window.localStorage.removeItem('eth_console_watched_addresses_v1')
      window.localStorage.removeItem('eth_console_staked_validators_v1')
    } catch {
      // Ignore storage errors
    }
    setAddressInput(defaultAddress)
    setActiveAddress(defaultAddress)
    setConnectedAccount(null)
    setResetVersion((v) => v + 1)
  }

  const showMonitor = activeTab === 'all' || activeTab === 'monitor'
  const showValidators = activeTab === 'all' || activeTab === 'validators'
  const showLighthouse = activeTab === 'all' || activeTab === 'lighthouse'
  const showWallet = activeTab === 'all' || activeTab === 'wallet'
  const showBlocks = activeTab === 'all' || activeTab === 'blocks'

  return (
    <section aria-label="Ethereum Validator Operator Console">
      <div
        style={{
          padding: '1rem 1.25rem',
          border: '1px solid #d8deea',
          borderRadius: '12px',
          background: '#f8fafc',
          marginBottom: '1rem',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.5rem',
            marginBottom: '0.4rem',
          }}
        >
          <label
            htmlFor="live-global-address"
            style={{ fontSize: '0.9rem', fontWeight: 600, color: '#172033' }}
          >
            Live Receiving / Monitored Address
          </label>
          <span style={{ fontSize: '0.8rem', color: inputValid ? '#14532d' : '#8a1c1c' }}>
            {inputValid
              ? `Synced across all panels (${activeAddress})`
              : 'Enter a valid 42-character 0x address to update panels'}
          </span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
          <input
            id="live-global-address"
            type="text"
            value={addressInput}
            onChange={(event) => handleAddressChange(event.target.value)}
            spellCheck={false}
            placeholder="0x..."
            style={{
              flex: '1 1 360px',
              minWidth: 0,
              padding: '0.5rem 0.75rem',
              border: `1px solid ${inputValid ? '#9aa8bd' : '#c53030'}`,
              borderRadius: '8px',
              fontFamily: 'monospace',
              fontSize: '0.9rem',
              background: '#fff',
              color: '#172033',
            }}
          />
          {activeAddress.toLowerCase() !== defaultAddress.toLowerCase() && (
            <button
              type="button"
              onClick={handleResetDefault}
              style={{
                padding: '0.5rem 0.85rem',
                border: '1px solid #9aa8bd',
                borderRadius: '8px',
                background: '#fff',
                color: '#172033',
                cursor: 'pointer',
                fontSize: '0.85rem',
                touchAction: 'manipulation',
              }}
            >
              Reset to default
            </button>
          )}
          <button
            type="button"
            onClick={handleClearOldSavedData}
            style={{
              padding: '0.5rem 0.85rem',
              border: '1px solid #d8deea',
              borderRadius: '8px',
              background: '#fff',
              color: '#526078',
              cursor: 'pointer',
              fontSize: '0.85rem',
              touchAction: 'manipulation',
            }}
          >
            Clear Old Saved Data
          </button>
        </div>
      </div>

      <WalletBalanceAlert
        key={connectedAccount ?? 'disconnected'}
        account={connectedAccount}
        openWallet={() => setActiveTab('wallet')}
      />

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
              type="button"
              role="tab"
              aria-selected={selected}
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
        role="tabpanel"
        style={{
          display: 'grid',
          gridTemplateColumns:
            activeTab === 'all' ? 'repeat(auto-fit, minmax(min(100%, 560px), 1fr))' : '1fr',
          gap: '1rem',
          alignItems: 'start',
        }}
      >
        {showMonitor && (
          <div style={panelCardStyle}>
            <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>
              Live Address Balance, Transactions &amp; Withdrawals
            </h2>
            <AddressActivity key={`monitor-${resetVersion}`} address={activeAddress} />
          </div>
        )}

        {showValidators && (
          <div style={panelCardStyle}>
            <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>
              Full Staked Validators List (Beacon Chain)
            </h2>
            <StakedValidators key={`validators-${resetVersion}`} liveAddress={activeAddress} />
          </div>
        )}

        {showLighthouse && (
          <div style={panelCardStyle}>
            <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>
              Lighthouse Validator Keymanager Console
            </h2>
            <LighthouseConsole key={`lighthouse-${resetVersion}`} defaultAddress={activeAddress} />
            <hr style={{ margin: '1.5rem 0', border: 'none', borderTop: '1px solid #d8deea' }} />
            <h3 style={{ marginTop: 0, fontSize: '1.05rem' }}>
              CLI Startup Flags &amp; Command Generator
            </h3>
            <LighthouseConfigGuide key={`guide-${resetVersion}`} defaultAddress={activeAddress} />
          </div>
        )}

        <div style={{ ...panelCardStyle, display: showWallet ? undefined : 'none' }}>
            <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>
              Connected Wallet Transfer (Old Wallet → New Address)
            </h2>
            <DirectEthTransfer
              key={`wallet-${resetVersion}`}
              defaultRecipient={activeAddress}
              onAccountChange={setConnectedAccount}
            />
        </div>

        {showBlocks && (
          <div style={panelCardStyle}>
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
