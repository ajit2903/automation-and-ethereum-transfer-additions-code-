# Ethereum mainnet validator guide

This is a public Ethereum operator console. It does not require OAuth credentials or other environment variables.

Run `npm run dev` to start the site locally. In Codespaces, run `npm run dev -- --hostname 0.0.0.0 --port 8080` to use port 8080.

Deploy to Vercel by connecting the Git repository; no authentication environment variables are required.

## Local Lighthouse Keymanager

Port `5052` is the beacon node API (`lighthouse bn`). Port `5062` is the separate validator client API (`lighthouse vc --http`), not a web login. The `/deposit` page only displays a receiving address. Neither the page nor a connected wallet supplies a validator configuration.

On the validator machine, check `http://127.0.0.1:5062/lighthouse/auth` without a token. A running Lighthouse validator API returns JSON with `token_path` (a file path, not the token). HTML or a Next.js component stream is not a Keymanager response. Do not send a token to that address. If the configured token file differs from the mainnet default, set `LIGHTHOUSE_TOKEN_FILE` to its path for the generated terminal command. Never publish the token.

If there is no listener, `lighthouse --network mainnet account validator list` checks the default validator definitions without starting a signer. A missing `validator_definitions.yml` means that directory is not configured. Locate the original validator host or directory; use `lighthouse --network mainnet account validator --validator-dir /path/to/validators list` to check a custom directory. Preserve the original slashing protection database. An empty client does not restore access.

Open the console in a browser on the Lighthouse machine. Local and private-IP nodes always use direct browser requests; the server proxy is disabled because Vercel cannot reach your machine's localhost. The bearer token is not saved; direct mode sends it only to Lighthouse, while an explicitly enabled proxy for a public node also receives it on the app's backend.

Keep the validator's existing data directory and beacon node configuration. To allow the console's browser requests, add `--http --http-port 5062 --http-allow-origin https://YOUR-APP.vercel.app` to that client's startup command, replacing the origin with the console's exact scheme, hostname, and port (no path). The console displays the origin-specific flags. Keep the API bound to localhost; do not expose port 5062 publicly.

Use **Check browser access without a token** in Lighthouse Console with the default URL. It requests `/lighthouse/auth` directly from the browser. A successful check confirms reachability, not authentication. If it fails, open the trusted dashboard directly (not in an embedded preview). In Chrome, open the site's **Site settings**, allow **Loopback network** or **Local network access** if listed, and reload. Visiting `/eth/v1/keystores` in the address bar normally returns `401` because navigation does not attach a bearer token. A `403` from a preflight can mean the running client's allowed origin differs from the dashboard's exact origin.

`bash scripts/allow-console.sh https://YOUR-APP.vercel.app` is for the `~/ethereum-mainnet/node.sh` launcher only. It requires a running Lighthouse VC on port 5062, `run/vc.pid`, a multiline `vc` command with a separate `--http --http-port 5062` line, and a `start` action that skips running services. It configures the supplied origin plus `http://localhost:8080`, saving the first backup as `node.sh.bak`. It checks the GET preflight and sends an authenticated GET to loopback without printing the token. Terminal cannot grant browser permissions. Set `NODE_SCRIPT` or `LIGHTHOUSE_TOKEN_FILE` for other paths.

For an exposed token, run `bash scripts/allow-console.sh --rotate-token https://YOUR-APP.vercel.app` with the trusted dashboard origin. This requires the default mainnet token file. A configuration change or rotation briefly interrupts validator duties. Rotation stops the identified VC, moves `api-token.txt` aside as `api-token.txt.revoked.<timestamp>`, and starts the client so Lighthouse generates a fresh token. Update any other local tools using the old token. Do not share either token or put it in Vercel environment variables.

If Terminal accepts the token but the console reports HTTP 403, run `bash scripts/check-browser-token.sh` (it uses `sudo tcpdump` on the loopback interface), then click **Load validators from Lighthouse**. It first sends a token-free request to `/lighthouse/auth` to prove the capture works, then compares the browser's `Authorization` header with `api-token.txt` and any `api-token.txt.revoked.*` file, and prints only the page origin, the result and token lengths. If no browser request arrives after **Capture works**, press Ctrl+C: the page did not send the token to port 5062.

If browser policy blocks local requests from the hosted page, run the app on the Lighthouse machine with `npm run dev -- --hostname 127.0.0.1 --port 8080`, open `http://localhost:8080`, and use `--http-allow-origin http://localhost:8080` instead. An empty keystore list means that Lighthouse instance has no imported signing keys; displaying on-chain validators or uploading deposit data does not import keys. Never run the same validator keys in two clients simultaneously.

### Importing validator keystores

The console's **Import validator keystores** form loads `keystore-m_12381_3600_*.json` files into a connected local or private-network validator client through Keymanager `POST /eth/v1/keystores`. It needs the keystore password and, if the keys ran elsewhere, an EIP-3076 slashing protection export, which Lighthouse imports before the keys. The browser reads the files and sends them only to the Lighthouse URL; the server proxy never accepts keystores or passwords. `deposit_data-*.json` files cannot be imported. Stop the keys in every other client first, and keep `--enable-doppelganger-protection` on the receiving client. Importing does not change withdrawal credentials.

The site provides Lighthouse guidance, a public block feed, wallet transfers approved in a connected wallet, and a Lighthouse Keymanager console. The block feed does not control block production or route transactions. Set and verify withdrawal credentials in the official mainnet validator creation/deposit workflow before submitting a deposit. A validator's withdrawal address cannot be changed after it is set. The Lighthouse fee recipient is a separate setting from the withdrawal address.

After connecting a wallet, the app checks its mainnet balance while the page is open and alerts on increases. This is best effort: increases offset by outgoing transfers or fees can be missed, and a balance change does not identify a payment or establish finality. It does not automatically transfer funds; check the destination and approve each transfer in your wallet.

The address activity panel preserves wei-level balance precision. If the balance or main transaction-history providers are unavailable, it shows an error rather than displaying a fabricated zero balance or empty transaction list.