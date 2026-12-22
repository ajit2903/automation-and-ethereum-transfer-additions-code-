"use client"

import { useState } from "react"
import Link from "next/link"

const ADDRESS = "0x9B7625Eb97AC328BAAcBbabCBCB14bcc7f06479C"

export default function DepositPage() {
  const [copied, setCopied] = useState(false)

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(ADDRESS)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <main style={{ maxWidth: 720, margin: "3rem auto", padding: "1.25rem", fontFamily: "system-ui, sans-serif" }}>
      <p>Ethereum Mainnet · ETH only</p>
      <h1>Send ETH</h1>
      <p>Send ETH only on Ethereum Mainnet (Chain ID 1).</p>
      <h2>Receiving address</h2>
      <p style={{ overflowWrap: "anywhere", fontFamily: "monospace" }}>{ADDRESS}</p>
      <button type="button" onClick={() => void copyAddress()}>
        {copied ? "Copied" : "Copy address"}
      </button>
      <p>
        <a href={`https://etherscan.io/address/${ADDRESS}`} target="_blank" rel="noreferrer">
          View address on Etherscan
        </a>
      </p>
      <h2>Before sending</h2>
      <ul>
        <li>Verify the address before approving.</li>
        <li>Use Ethereum Mainnet, Chain ID 1.</li>
        <li>Send ETH only, not tokens or funds on another network.</li>
        <li>Transfers are generally irreversible.</li>
      </ul>
      <p>This page displays the receiving address. It does not automatically verify client payments.</p>
      <Link href="/">Back to dashboard</Link>
    </main>
  )
}
