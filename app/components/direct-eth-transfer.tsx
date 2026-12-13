import BlockFeed from './components/block-feed'
import DirectEthTransfer from './components/direct-eth-transfer'
import LighthouseConfigGuide from './components/lighthouse-config-guide'

const suppliedWithdrawalAddress = '0x9B7625Eb97AC328BAAcBbabCBCB14bcc7f06479C'

export default function Home() {
  return (
    <main
      style={{
        maxWidth: '780px',
        margin: '0 auto',
        padding: '3rem 1.5rem',
        fontFamily: 'system-ui, sans-serif',
        color: '#172033',
        lineHeight: 1.6,
      }}
    >
      <header style={{ marginBottom: '2rem' }}>
        <p style={{ margin: '0 0 0.5rem', color: '#526078' }}>Ethereum mainnet · Lighthouse</p>
        <h1 style={{ margin: 0, fontSize: '2rem', lineHeight: 1.2 }}>
          Mainnet validator withdrawal address
        </h1>
        <p style={{ color: '#526078' }}>
          Use this guide when creating a new Ethereum mainnet validator that you operate. The
          withdrawal address must be selected during validator creation and verified before the
          deposit is submitted.
        </p>
      </header>

      <section
        aria-labelledby="blocks-heading"
        style={{
          marginBottom: '1.5rem',
          padding: '1.25rem',
          background: '#f1f5f9',
          borderRadius: '12px',
        }}
      >
        <h2 id="blocks-heading" style={{ marginTop: 0, fontSize: '1.2rem' }}>
          Latest Ethereum mainnet blocks
        </h2>
        <p>
          Recent blocks update automatically. This read-only feed does not grant control over
          blocks, validator payouts, or other users&apos; funds.
        </p>
        <BlockFeed />
        <a href="https://etherscan.io/blocks" target="_blank" rel="noreferrer">
          Open the Ethereum mainnet block explorer on Etherscan
        </a>
      </section>

      <section
        aria-labelledby="address-heading"
        style={{
          marginBottom: '1.5rem',
          padding: '1.25rem',
          border: '1px solid #d8deea',
          borderRadius: '12px',
        }}
      >
        <h2 id="address-heading" style={{ marginTop: 0, fontSize: '1.2rem' }}>
          Address you provided — verify before use
        </h2>
        <code style={{ display: 'block', overflowWrap: 'anywhere' }}>
          {suppliedWithdrawalAddress}
        </code>
        <p style={{ color: '#526078' }}>
          Verify this address carefully before sending ETH or using it in a validator setup. Direct
          transfers below go straight to this address; 32-ETH validator staking deposits must still
          be submitted through the official Ethereum Staking Launchpad.
        </p>
        <DirectEthTransfer recipientAddress={suppliedWithdrawalAddress} />
      </section>

      <section aria-labelledby="steps-heading" style={{ marginBottom: '1.5rem' }}>
        <h2 id="steps-heading" style={{ fontSize: '1.2rem' }}>
          Before you deposit
        </h2>
        <ol>
          <li>
            Open the official{' '}
            <a href="https://launchpad.ethereum.org/en/" target="_blank" rel="noreferrer">
              Ethereum Staking Launchpad
            </a>{' '}
            and follow its new-validator workflow.
          </li>
          <li>
            Choose execution-address withdrawal credentials and enter the full address you control.
          </li>
          <li>
            Independently verify every character of the address in the Launchpad and your wallet
            before signing or submitting the deposit.
          </li>
        </ol>
        <p style={{ color: '#8a4b08' }}>
          Treat the withdrawal address as a critical setup choice. Do not submit a deposit if the
          address is wrong or you are unsure; changing withdrawal credentials later is not a normal
          configuration edit.
        </p>
      </section>

      <section
        aria-labelledby="lighthouse-heading"
        style={{
          marginBottom: '1.5rem',
          padding: '1.25rem',
          background: '#f1f5f9',
          borderRadius: '12px',
        }}
      >
        <h2 id="lighthouse-heading" style={{ marginTop: 0, fontSize: '1.2rem' }}>
          Lighthouse CLI option
        </h2>
        <p>
          Lighthouse documents <code>--eth1-withdrawal-address</code> for creating validator
          deposit data. See the{' '}
          <a
            href="https://github.com/sigp/lighthouse/blob/stable/book/src/validator_manager_create.md"
            target="_blank"
            rel="noreferrer"
          >
            official Lighthouse validator creation guide
          </a>
          . Follow its security guidance; never paste a seed phrase, private key, keystore, or
          password into this website or share it with anyone.
        </p>
      </section>

      <section aria-labelledby="fee-recipient-heading" style={{ marginBottom: '1.5rem' }}>
        <h2 id="fee-recipient-heading" style={{ fontSize: '1.2rem' }}>
          Withdrawal address and fee recipient are different
        </h2>
        <p>
          The withdrawal address controls where validator withdrawals are paid. Lighthouse’s
          suggested fee recipient is a separate setting for execution-layer tips and builder
          payments on future blocks your validator proposes. This page configures neither setting.
        </p>
        <LighthouseConfigGuide defaultAddress={suppliedWithdrawalAddress} />
      </section>

      <p
        role="note"
        style={{
          padding: '1rem',
          border: '1px solid #f0c36d',
          borderRadius: '8px',
          background: '#fff8e6',
        }}
      >
        Direct ETH transfers use your connected browser wallet locally. This site still does not
        connect to Lighthouse or Titan Builder, create validator keys, submit 32-ETH Beacon Chain
        deposits, or reroute previously confirmed blocks and payouts.
      </p>
    </main>
  )
}
