import { NextRequest, NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

const GWEI_PER_ETH = BigInt('1000000000')

type RawBeaconValidatorEntry = {
  index?: unknown
  balance?: unknown
  status?: unknown
  validator?: {
    pubkey?: unknown
    withdrawal_credentials?: unknown
    effective_balance?: unknown
    slashed?: unknown
  }
}

function isValidValidatorId(value: string) {
  return /^\d+$/.test(value) || /^0x[a-fA-F0-9]{96}$/.test(value)
}

function formatGweiToEth(gweiInput: unknown): string {
  if (typeof gweiInput !== 'string' && typeof gweiInput !== 'number') return '0'
  const raw = String(gweiInput).trim()
  if (!/^\d+$/.test(raw)) return '0'

  const gwei = BigInt(raw)
  const whole = gwei / GWEI_PER_ETH
  const remainder = gwei % GWEI_PER_ETH
  if (remainder === BigInt(0)) return whole.toString()

  const fracPadded = remainder.toString().padStart(9, '0').slice(0, 6).replace(/0+$/, '')
  return fracPadded ? `${whole.toString()}.${fracPadded}` : whole.toString()
}

function extractWithdrawalAddress(credentials: string | null): string | null {
  if (!credentials || !/^0x[a-fA-F0-9]{64}$/.test(credentials)) return null
  if (credentials.startsWith('0x01') || credentials.startsWith('0x02')) {
    return `0x${credentials.slice(-40)}`
  }
  return null
}

export async function GET(request: NextRequest) {
  const rawIds = request.nextUrl.searchParams.get('ids') ?? ''
  const ids = rawIds
    .split(/[\s,]+/)
    .map((id) => id.trim())
    .filter(Boolean)
    .slice(0, 50)

  if (ids.length === 0) {
    return NextResponse.json({ validators: [] }, { status: 200 })
  }

  const invalid = ids.find((id) => !isValidValidatorId(id))
  if (invalid) {
    return NextResponse.json(
      {
        error: `Invalid validator ID "${invalid}". Expected a numeric validator index or 98-character 0x pubkey.`,
      },
      { status: 400 },
    )
  }

  const params = new URLSearchParams()
  for (const id of ids) {
    params.append('id', id)
  }

  try {
    const response = await fetch(
      `https://ethereum-beacon-api.publicnode.com/eth/v1/beacon/states/head/validators?${params.toString()}`,
      {
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'eth-validator-console/1.0',
        },
        signal: AbortSignal.timeout(8000),
      },
    )

    if (!response.ok) {
      return NextResponse.json(
        { error: `Beacon API returned HTTP ${response.status}.` },
        { status: 502 },
      )
    }

    const json = (await response.json()) as { data?: unknown }
    const entries = Array.isArray(json.data) ? (json.data as RawBeaconValidatorEntry[]) : []

    const validators = entries.map((entry) => {
      const credentials =
        typeof entry.validator?.withdrawal_credentials === 'string'
          ? entry.validator.withdrawal_credentials
          : null

      return {
        index: typeof entry.index === 'string' ? entry.index : String(entry.index ?? ''),
        pubkey: typeof entry.validator?.pubkey === 'string' ? entry.validator.pubkey : '',
        status: typeof entry.status === 'string' ? entry.status : 'unknown',
        balanceEth: formatGweiToEth(entry.balance),
        effectiveBalanceEth: formatGweiToEth(entry.validator?.effective_balance),
        slashed: entry.validator?.slashed === true,
        withdrawalCredentials: credentials,
        withdrawalAddress: extractWithdrawalAddress(credentials),
      }
    })

    return NextResponse.json({ validators }, { status: 200 })
  } catch (error) {
    const message =
      error instanceof Error
        ? `Unable to reach Beacon API: ${error.message}`
        : 'Unable to reach Beacon API.'
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
