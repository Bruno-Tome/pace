// Whose account a session spends (.agents/decisions/0017-quota-is-provider-and-account.md): the email the harness
// signed in with, hashed with one key pace keeps on this machine, so the same email gives the same id in every
// harness and the id cannot be traced back to it. The hash is written here, in plain TypeScript, because the core
// imports no runtime's crypto. Pure.

import type { PaceFeed, PaceProvider } from './host.ts'

/** A string's UTF-8 bytes, by hand, so the core uses no runtime's codec (it was written for one with no TextEncoder; the engine and Node have one, and this still serves both) */
export function utf8(s: string): Uint8Array {
  // At most three bytes for a UTF-16 unit (a surrogate pair is two units for four bytes), so one allocation holds it
  const out = new Uint8Array(s.length * 3)
  let n = 0
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i)
    if (c < 0x80) out[n++] = c
    else if (c < 0x800) { out[n++] = 0xc0 | (c >> 6); out[n++] = 0x80 | (c & 63) }
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      c = 0x10000 + ((c & 0x3ff) << 10) + (s.charCodeAt(++i) & 0x3ff)
      out[n++] = 0xf0 | (c >> 18); out[n++] = 0x80 | ((c >> 12) & 63); out[n++] = 0x80 | ((c >> 6) & 63); out[n++] = 0x80 | (c & 63)
    } else { out[n++] = 0xe0 | (c >> 12); out[n++] = 0x80 | ((c >> 6) & 63); out[n++] = 0x80 | (c & 63) }
  }
  return out.slice(0, n)
}

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
  0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
  0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

/** SHA-256 of `msg` (FIPS 180-4) */
function sha256(msg: Uint8Array): Uint8Array {
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
  const padded = new Uint8Array(Math.ceil((msg.length + 9) / 64) * 64)
  padded.set(msg)
  padded[msg.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, Math.floor(msg.length / 0x20000000))
  view.setUint32(padded.length - 4, (msg.length * 8) >>> 0)
  const w = new Uint32Array(64)
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4)
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]!
      const y = w[i - 2]!
      w[i] = w[i - 16]! + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + w[i - 7]! + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10))
    }
    let a = h[0]!, b = h[1]!, c = h[2]!, d = h[3]!, e = h[4]!, f = h[5]!, g = h[6]!, hh = h[7]!
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K[i]! + w[i]!) >>> 0
      const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0
    }
    h[0] = h[0]! + a; h[1] = h[1]! + b; h[2] = h[2]! + c; h[3] = h[3]! + d; h[4] = h[4]! + e; h[5] = h[5]! + f; h[6] = h[6]! + g; h[7] = h[7]! + hh
  }
  const digest = new Uint8Array(32)
  const dv = new DataView(digest.buffer)
  for (let i = 0; i < 8; i++) dv.setUint32(i * 4, h[i]!)
  return digest
}

/** HMAC-SHA-256 (RFC 2104) */
export function hmacSha256(key: Uint8Array, msg: Uint8Array): Uint8Array {
  const k = new Uint8Array(64)
  k.set(key.length > 64 ? sha256(key) : key)
  const inner = new Uint8Array(64 + msg.length)
  const outer = new Uint8Array(96)
  for (let i = 0; i < 64; i++) {
    inner[i] = k[i]! ^ 0x36
    outer[i] = k[i]! ^ 0x5c
  }
  inner.set(msg, 64)
  outer.set(sha256(inner), 64)
  return sha256(outer)
}

const hexOf = (b: Uint8Array) => [...b].map(x => x.toString(16).padStart(2, '0')).join('')
const bytesOf = (hex: string) => new Uint8Array((hex.match(/../g) ?? []).map(x => parseInt(x, 16)))

/** The SHA-256 of a text's UTF-8 bytes, as 64 lowercase hex digits */
export function sha256Hex(text: string): string {
  return hexOf(sha256(utf8(text)))
}

/** An account's id: the sign-in's email, trimmed and lower-cased, hashed under pace's key (hex); 16 hex digits */
export function accountId(email: string, keyHex: string): string {
  return hexOf(hmacSha256(bytesOf(keyHex), utf8(email.trim().toLowerCase()))).slice(0, 16)
}

/** The accounts pace has seen, by provider, in the order it first saw each */
export type Accounts = Partial<Record<string, string[]>>

/** Whether text is pace's key: 64 lower-case hex digits */
export const isKey = (text: string): boolean => /^[0-9a-f]{64}$/.test(text)

/** The accounts an accounts file holds, what parses of them: a list of ids per provider, and none from a value that is not an object */
export function accountsOf(v: unknown): Accounts {
  if (typeof v !== 'object' || v == null || Array.isArray(v)) return {}
  return Object.fromEntries(Object.entries(v).map(([k, ids]) => [k, Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : []]))
}

/** The accounts with `id` added to its provider's, when it is new */
export function numbered(reg: Accounts, provider: string, id: string): Accounts {
  const ids = reg[provider] ?? []
  return ids.includes(id) ? reg : { ...reg, [provider]: [...ids, id] }
}

/** How an account is listed: `Codex account 2 · 1233ab…`; the provider alone when the account is not known */
export function accountLabel(name: string, reg: Accounts, provider: string, id: string | undefined): string {
  if (!id) return name
  const n = (reg[provider] ?? []).indexOf(id) + 1
  return `${name} account ${n || '?'} · ${id.slice(0, 6)}…`
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** A base64url text's bytes, as a string; null when it is not base64url */
function fromBase64url(s: string): string | null {
  let bits = 0
  let acc = 0
  const out: number[] = []
  for (const ch of s.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')) {
    const v = B64.indexOf(ch)
    if (v < 0) return null
    acc = (acc << 6) | v
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((acc >> bits) & 0xff)
    }
  }
  // UTF-8 by hand, as `utf8` is: the core uses no runtime's codec
  try {
    return decodeURIComponent(out.map(b => `%${b.toString(16).padStart(2, '0')}`).join(''))
  } catch {
    return null
  }
}

/** The `email` claim of a sign-in token (a JWT); null when it carries none */
export function emailOfJwt(token: string): string | null {
  const payload = token.split('.')[1]
  if (!payload) return null
  try {
    const claims = JSON.parse(fromBase64url(payload) ?? '') as unknown
    const email = typeof claims === 'object' && claims != null ? (claims as Record<string, unknown>).email : undefined
    return typeof email === 'string' && email.includes('@') ? email : null
  } catch {
    return null
  }
}

/** The one account `provider`'s live feeds name, for a host that cannot tell; none when they name none or more than one */
export function soleAccount(feeds: readonly PaceFeed[], provider: PaceProvider): string | undefined {
  const ids = new Set(feeds.filter(f => f.provider === provider && f.account).map(f => f.account!))
  return ids.size === 1 ? [...ids][0] : undefined
}

/**
 * The feeds a session learns its quota's history from. One that knows its account takes them all, and the quota picks
 * its own (core/history/meter.ts). One that does not, while its provider has two accounts or more here, takes only the feeds
 * that name none: any other could be another account's, and its readings would be the wrong quota's
 */
export function learnsFrom(feeds: readonly PaceFeed[], provider: PaceProvider, account: string | undefined): PaceFeed[] {
  if (account) return [...feeds]
  const ids = new Set(feeds.filter(f => f.provider === provider && f.account).map(f => f.account))
  return ids.size > 1 ? feeds.filter(f => f.provider !== provider || !f.account) : [...feeds]
}
