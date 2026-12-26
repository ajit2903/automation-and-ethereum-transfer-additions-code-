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
    if (ids.length === 0) {

      return NextResponse.json({ validators: [] }, { status: 200 })

    }


    const beaconBases = [

      process.env.BEACON_API_URL?.trim(),

      process.env.CHAINSTACK_BEACON_URL?.trim(),

      'https://ethereum-mainnet.core.chainstack.com/beacon/299101dc807dc58c32b450897e22b372',

      'https://ethereum-beacon-api.publicnode.com',

    ]

      .filter((v): v is string => Boolean(v))

      .map((u) => u.replace(/\/+$/, ''))


    let response: Response | null = null

    let lastError: unknown = null


    for (const base of Array.from(new Set(beaconBases))) {

      try {

        const candidate = await fetch(

          `${base}/eth/v1/beacon/states/head/validators?${params.toString()}`,

          {

            headers: { accept: 'application/json' },

            cache: 'no-store',

            signal: AbortSignal.timeout(6000),

          }

        )

        if (candidate.ok) {

          response = candidate

          break

        }

        lastError = new Error(`Beacon HTTP ${candidate.status} from ${base}`)

      } catch (err) {

        lastError = err

      }

    }


    if (!response) {

      throw lastError ?? new Error('All Beacon endpoints failed')

    }

    return NextResponse.json({ validators: [] }, { status: 200 })
  } catch (error) {
    const message =
      error instanceof Error
        ? `Unable to reach Beacon API: ${error.message}`
        : 'Unable to reach Beacon API.'
    return NextResponse.json({ validators: [], degraded: true, error: message }, { status: 200 })
  }
}
