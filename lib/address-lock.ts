export const LOCKED_ADDRESS = "0x9B7625Eb97AC328BAAcBbabCBCB14bcc7f06479C" as const
export const CANONICAL_DEPOSIT_CONTRACT = "0x00000000219ab540356cBB839Cbe05303d7705Fa" as const
export const CHAINSTACK_RPC_URL =
  process.env.CHAINSTACK_RPC_URL?.trim() ||
  "https://ethereum-mainnet.core.chainstack.com/299101dc807dc58c32b450897e22b372"
export const CHAINSTACK_BEACON_URL =
  process.env.CHAINSTACK_BEACON_URL?.trim() ||
  "https://ethereum-mainnet.core.chainstack.com/beacon/299101dc807dc58c32b450897e22b372"
