/**
 * SHA-256, fed piece by piece as a download arrives (`download.ts`): WebCrypto's `digest` takes
 * the whole file at once, which for a 157 MB weights file is one more copy of it in the worker's
 * memory - on a phone, the copy that closes the tab. FIPS 180-4, checked against `node:crypto`
 * on every length around the block boundaries and on random data (`tests/device-models.test.ts`).
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

export class Sha256 {
  private readonly h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ])
  private readonly w = new Uint32Array(64)
  /** The bytes of a block not yet whole. */
  private readonly tail = new Uint8Array(64)
  private kept = 0
  /** Bytes in all (a file is far under 2^53). */
  private length = 0
  private done = false

  update(bytes: Uint8Array): this {
    if (this.done) throw new Error('sha256: already finished')
    this.length += bytes.byteLength
    let at = 0
    if (this.kept > 0) {
      const take = Math.min(64 - this.kept, bytes.byteLength)
      this.tail.set(bytes.subarray(0, take), this.kept)
      this.kept += take
      at = take
      if (this.kept < 64) return this
      this.block(this.tail, 0)
      this.kept = 0
    }
    for (; at + 64 <= bytes.byteLength; at += 64) this.block(bytes, at)
    if (at < bytes.byteLength) {
      this.tail.set(bytes.subarray(at), 0)
      this.kept = bytes.byteLength - at
    }
    return this
  }

  /** The digest as 64 lowercase hex digits (the form the Hugging Face listing gives). */
  hex(): string {
    if (this.done) throw new Error('sha256: already finished')
    const bits = this.length * 8
    const pad = new Uint8Array((this.kept < 56 ? 64 : 128) - this.kept)
    pad[0] = 0x80
    const view = new DataView(pad.buffer)
    view.setUint32(pad.length - 8, Math.floor(bits / 0x1_0000_0000))
    view.setUint32(pad.length - 4, bits >>> 0)
    this.update(pad)
    this.done = true
    let out = ''
    for (const word of this.h) out += word.toString(16).padStart(8, '0')
    return out
  }

  private block(bytes: Uint8Array, at: number) {
    const w = this.w
    for (let i = 0; i < 16; i++) {
      const j = at + i * 4
      w[i] = (bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]
    }
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]
      const b = w[i - 2]
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3)
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0
    }
    const h = this.h
    let a = h[0]
    let b = h[1]
    let c = h[2]
    let d = h[3]
    let e = h[4]
    let f = h[5]
    let g = h[6]
    let k = h[7]
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const ch = (e & f) ^ (~e & g)
      const t1 = (k + S1 + ch + K[i] + w[i]) | 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (S0 + maj) | 0
      k = g
      g = f
      f = e
      e = (d + t1) | 0
      d = c
      c = b
      b = a
      a = (t1 + t2) | 0
    }
    h[0] += a
    h[1] += b
    h[2] += c
    h[3] += d
    h[4] += e
    h[5] += f
    h[6] += g
    h[7] += k
  }
}

/** The SHA-256 of bytes in one piece (tests, small files). */
export const sha256Hex = (bytes: Uint8Array): string => new Sha256().update(bytes).hex()
