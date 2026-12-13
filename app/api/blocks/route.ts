import { NextResponse } from "next/server";

// Disable Next.js / Vercel ISR and full-route caching
export const dynamic = "force-dynamic";
export const revalidate = 0;

const TARGET_ADDRESS = "0x9B7625Eb97AC328BAAcBbabCBCB14bcc7f06479C";
const MAINNET_CHAIN_ID = "1";
const BLOCKSCOUT_MAINNET_API = "https://api.blockscout.com/v2/api";

interface BlockscoutTxItem {
  hash: string;
  blockNumber: string;
  timeStamp: string;
  from: string;
  to: string;
  value: string;
  isError?: string;
  errCode?: string;
}

type TransferKind = "normal" | "internal";

interface FormattedTransfer {
  hash: string;
  type: TransferKind;
  blockNumber: number;
  timestamp: string;
  status: "success" | "failed";
  direction: "IN" | "OUT";
  from: string;
  to: string;
  valueWei: string;
  valueEth: string;
}

function weiToEth(weiString: string): string {
  const wei = BigInt(weiString || "0");
  const whole = wei / 10n ** 18n;
  const fraction = (wei % 10n ** 18n).toString().padStart(18, "0").slice(0, 6);
  return `${whole}.${fraction}`;
}

async function fetchAccountAction(
  apiKey: string,
  action: "txlist" | "txlistinternal"
): Promise<BlockscoutTxItem[]> {
  const params = new URLSearchParams({
    chain_id: MAINNET_CHAIN_ID,
    module: "account",
    action,
    address: TARGET_ADDRESS,
    sort: "desc",
    apikey: apiKey,
  });

  const endpoint = `${BLOCKSCOUT_MAINNET_API}?${params.toString()}`;
  const response = await fetch(endpoint, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Blockscout ${action} HTTP ${response.status}: ${response.statusText}`);
  }

  const data = await response.json();
  return Array.isArray(data.result) ? data.result : [];
}

function normalizeTransfers(
  items: BlockscoutTxItem[],
  type: TransferKind
): FormattedTransfer[] {
  const targetLower = TARGET_ADDRESS.toLowerCase();

  return items
    .filter((tx) => BigInt(tx.value || "0") > 0n)
    .map((tx) => {
      const isIncoming = tx.to?.toLowerCase() === targetLower;
      const isFailed = tx.isError === "1" || Boolean(tx.errCode);

      return {
        hash: tx.hash,
        type,
        blockNumber: Number(tx.blockNumber),
        timestamp: new Date(Number(tx.timeStamp) * 1000).toISOString(),
        status: isFailed ? "failed" : "success",
        direction: isIncoming ? "IN" : "OUT",
        from: tx.from,
        to: tx.to,
        valueWei: tx.value,
        valueEth: weiToEth(tx.value),
      };
    });
}

export async function GET() {
  const apiKey = process.env.BLOCKSCOUT_API_KEY;

  if (!apiKey) {
    return NextResponse.json(
      {
        error: "Missing BLOCKSCOUT_API_KEY environment variable",
        network: "ethereum-mainnet",
        chainId: 1,
      },
      {
        status: 500,
        headers: { "Cache-Control": "no-store, max-age=0" },
      }
    );
  }

  try {
    const [normalRaw, internalRaw] = await Promise.all([
      fetchAccountAction(apiKey, "txlist"),
      fetchAccountAction(apiKey, "txlistinternal"),
    ]);

    const normalTransfers = normalizeTransfers(normalRaw, "normal");
    const internalTransfers = normalizeTransfers(internalRaw, "internal");

    // Merge and sort newest block first, then by type/hash order
    const transfers = [...normalTransfers, ...internalTransfers].sort((a, b) => {
      if (b.blockNumber !== a.blockNumber) {
        return b.blockNumber - a.blockNumber;
      }
      return b.timestamp.localeCompare(a.timestamp);
    });

    return NextResponse.json(
      {
        network: "ethereum-mainnet",
        chainId: 1,
        address: TARGET_ADDRESS,
        totalCount: transfers.length,
        normalCount: normalTransfers.length,
        internalCount: internalTransfers.length,
        transfers,
        fetchedAt: new Date().toISOString(),
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        },
      }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown upstream error";
    console.error("[/api/blocks] Mainnet ETH transfer fetch failed:", message);

    return NextResponse.json(
      {
        error: "Failed to fetch Mainnet ETH transfers",
        network: "ethereum-mainnet",
        chainId: 1,
        address: TARGET_ADDRESS,
        details: message,
      },
      {
        status: 502,
        headers: { "Cache-Control": "no-store, max-age=0" },
      }
    );
  }
}
