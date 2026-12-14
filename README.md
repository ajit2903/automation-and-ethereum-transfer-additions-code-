# Ethereum mainnet validator guide

This is a public Ethereum operator console. It does not require OAuth credentials or other environment variables.

Run `npm run dev` to start the site locally. In Codespaces, run `npm run dev -- --hostname 0.0.0.0 --port 8080` to use port 8080.

Deploy to Vercel by connecting the Git repository; no authentication environment variables are required.

The site provides Lighthouse guidance, a public block feed, wallet transfers approved in a connected wallet, and a Lighthouse Keymanager console. The block feed does not control block production or route transactions. Set and verify withdrawal credentials in the official mainnet validator creation/deposit workflow before submitting a deposit. A validator's withdrawal address cannot be changed after it is set. The Lighthouse fee recipient is a separate setting from the withdrawal address.

The optional Keymanager server proxy accepts only public HTTP(S) origins (no credentials, path, query, or fragment). It validates all DNS answers, pins each connection to a validated IP, and rejects redirects. Local/private nodes require direct browser mode. The proxy permits only keystore listing and fee-recipient reads/updates; updates require exactly `{ "ethaddress": "0x..." }`. Proxy mode sends the bearer token through this app's backend; prefer HTTPS for remote nodes.

After connecting a wallet, the app checks its mainnet balance while the page is open and alerts on increases. This is best effort: increases offset by outgoing transfers or fees can be missed, and a balance change does not identify a payment or establish finality. It does not automatically transfer funds; check the destination and approve each transfer in your wallet.