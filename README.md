# Ethereum mainnet validator guide

This is a public, read-only informational site. It does not require OAuth credentials or other environment variables.

Run `npm run dev` to start the site locally. In Codespaces, run `npm run dev -- --hostname 0.0.0.0 --port 8080` to use port 8080.

Deploy to Vercel by connecting the Git repository; no authentication environment variables are required.

The site provides guidance for setting a withdrawal address while creating a new Lighthouse validator and a read-only feed of recent Ethereum mainnet blocks. The feed refreshes automatically and uses public Blockscout data; it does not control block production, validator payouts, or transactions. The site does not configure Lighthouse or Titan Builder, create validator keys, submit a deposit, send ETH, or route transactions. Set and verify withdrawal credentials in the official mainnet validator creation/deposit workflow before submitting a deposit. A validator's withdrawal address cannot be changed after it is set. The Lighthouse fee recipient is a separate setting from the withdrawal address.