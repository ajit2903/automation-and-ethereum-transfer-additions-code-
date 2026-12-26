import Link from 'next/link'
import OperatorConsole from './components/operator-console'

const suppliedWithdrawalAddress = '0x9B7625Eb97AC328BAAcBbabCBCB14bcc7f06479C'

export default function Home() {
  return (
    <main
      style={{
        maxWidth: '1400px',
        margin: '0 auto',
        padding: '2rem 1.25rem',
        fontFamily: 'system-ui, sans-serif',
        color: '#172033',
        lineHeight: 1.6,
      }}
    >
      <header style={{ marginBottom: '1.25rem' }}>
        <p style={{ margin: '0 0 0.35rem', color: '#526078', fontSize: '0.9rem' }}>
          Ethereum mainnet · Lighthouse Operator Console
        </p>
        <h1 style={{ margin: 0, fontSize: '1.85rem', lineHeight: 1.2 }}>
          Validator &amp; Address Operations Console
        </h1>
        <p style={{ margin: '0.75rem 0 0' }}>
          <Link href="/deposit">View ETH receiving address</Link>
          {' · '}Shows the default address, not the monitored address selected below.
        </p>
      </header>

      <OperatorConsole defaultAddress={suppliedWithdrawalAddress} />

      <section
        aria-labelledby="protocol-rules-heading"
        style={{
          marginTop: '1.5rem',
          padding: '1.1rem 1.25rem',
          borderRadius: '10px',
          background: '#f1f5f9',
          fontSize: '0.92rem',
        }}
      >
        <h2 id="protocol-rules-heading" style={{ marginTop: 0, fontSize: '1.05rem' }}>
          Protocol &amp; Security Boundaries
        </h2>
        <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.25rem' }}>
          <li>
            <strong>Wallet Transfers:</strong> Only execute when signed locally by a connected wallet
            (such as moving funds from an old wallet to <code>{suppliedWithdrawalAddress}</code>).
          </li>
          <li>
            <strong>Lighthouse Keymanager API:</strong> Connects directly from your browser to your
            own running Lighthouse node to update <code>--suggested-fee-recipient</code> for{' '}
            <strong>future</strong> proposed blocks.
          </li>
          <li>
            <strong>32-ETH Validator Deposits &amp; Withdrawals:</strong> New validators must be
            created via the{' '}
            <a href="https://launchpad.ethereum.org/en/" target="_blank" rel="noreferrer">
              Ethereum Staking Launchpad
            </a>{' '}
            using{' '}
            <a
              href="https://github.com/sigp/lighthouse/blob/stable/book/src/validator_manager_create.md"
              target="_blank"
              rel="noreferrer"
            >
              Lighthouse CLI
            </a>
            . Mainnet uses canonical deposit contract{' '}
            <code>0x00000000219ab540356cBB839Cbe05303d7705Fa</code> (override via{' '}
            <code>DEPOSIT_CONTRACT_ADDRESS</code> only for non-mainnet/custom setups). Never paste
            seed phrases or private keys into any website; previously confirmed blocks and existing{' '}
            <code>0x01</code> withdrawal credentials cannot be rerouted.
          </li>
        </ul>
      </section>
    </main>
  )
}
