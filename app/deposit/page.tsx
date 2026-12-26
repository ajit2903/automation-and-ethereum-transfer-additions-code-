"use client"

import { useState, useEffect } from "react"
import Link from "next/link"

const ADDRESS = "0x9B7625Eb97AC328BAAcBbabCBCB14bcc7f06479C"

export default function DepositPage() {
  const [balanceWei, setBalanceWei] = useState<string>("0")
  const [lastChecked, setLastChecked] = useState<string>("")
  const [pollError, setPollError] = useState<string>("")
  const [refreshing, setRefreshing] = useState<boolean>(false)

  const fetchBalanceOnce = async () => {
    setRefreshing(true)
    try {
      const res = await fetch(`/api/address?address=${encodeURIComponent(ADDRESS)}`, {
        cache: "no-store",
      })
      const data = await res.json()
      if (typeof data?.balanceWei === "string") {
        setBalanceWei(data.balanceWei)
      }
      setLastChecked(new Date().toLocaleTimeString())
      setPollError("")
    } catch {
      setPollError("Balance check failed; retrying...")
    } finally {
      setRefreshing(false)
    }
  }

  useEffect(() => {
    let active = true

    const pollBalance = async () => {
      try {
        const res = await fetch(`/api/address?address=${encodeURIComponent(ADDRESS)}`, {
          cache: "no-store",
        })
        const data = await res.json()
        if (!active) return
        if (typeof data?.balanceWei === "string") {
          setBalanceWei(data.balanceWei)
        }
        setLastChecked(new Date().toLocaleTimeString())
        setPollError("")
      } catch {
        if (active) setPollError("Balance check failed; retrying...")
      }
    }

    pollBalance()
    const id = window.setInterval(pollBalance, 15000)
    return () => {
      active = false
      window.clearInterval(id)
    }
  }, [])

  const balanceEth = (Number(BigInt(balanceWei || "0")) / 1e18).toFixed(6)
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
          <div className="mt-4 rounded border p-3 text-sm">
        <div>Live balance: <strong>{balanceEth} ETH</strong> ({balanceWei} wei)</div>
        <button
          type="button"
          onClick={() => void fetchBalanceOnce()}
          disabled={refreshing}
          className="mt-2 rounded border px-3 py-1 text-xs font-medium disabled:opacity-50"
        >
          {refreshing ? "Refreshing..." : "Refresh now"}
        </button>
        <div className="text-xs opacity-75">Polling every 15s{lastChecked ? ` · Last checked ${lastChecked}` : ""}</div>
        {pollError ? <div className="text-xs text-red-500">{pollError}</div> : null}
      </div>
</main>
  )
}
