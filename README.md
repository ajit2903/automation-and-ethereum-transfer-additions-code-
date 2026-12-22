# Ethereum mainnet validator guide

This is a public Ethereum operator console. It does not require OAuth credentials or other environment variables.

Run `npm run dev` to start the site locally at `http://localhost:8080`. In Codespaces, run `npm run dev -- --hostname 0.0.0.0` to allow access through port forwarding.

Deploy to Vercel by connecting the Git repository; no authentication environment variables are required.

The site provides Lighthouse guidance, a public block feed, wallet transfers approved in a connected wallet, and a Lighthouse Keymanager console. The block feed does not control block production or route transactions. Set and verify withdrawal credentials in the official mainnet validator creation/deposit workflow before submitting a deposit. A validator's withdrawal address cannot be changed after it is set. The Lighthouse fee recipient is a separate setting from the withdrawal address.

After connecting a wallet, the app checks its mainnet balance while the page is open and alerts on increases. This is best effort: increases offset by outgoing transfers or fees can be missed, and a balance change does not identify a payment or establish finality. It does not automatically transfer funds; check the destination and approve each transfer in your wallet.

The address activity panel preserves wei-level balance precision. If the balance or main transaction-history providers are unavailable, it shows an error rather than displaying a fabricated zero balance or empty transaction list.

For a local Ethereum mainnet RPC such as Chainstack, set `ETHEREUM_RPC_URL` in the server environment before starting the app. Keep the URL private: it may contain credentials. The app can use it for the balance and, if Blockscout is unavailable, the block feed. Normal transaction history falls back to Routescan; internal transactions and withdrawals may be unavailable.

To retrieve internal transactions and validator withdrawals when public Blockscout endpoints are blocked, set `BLOCKSCOUT_API_KEY` to a valid Blockscout Pro API key in `.env.local` or the server environment, then restart the app. The address service tries the authenticated Ethereum mainnet API first and retains successful histories if another provider fails. Keep the key server-only (never use a `NEXT_PUBLIC_` prefix); `.env.local` is ignored by Git. Invalid keys, exhausted quotas, or provider outages still produce unavailable-history warnings rather than fabricated empty histories.