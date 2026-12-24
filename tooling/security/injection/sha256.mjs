// sha256 — FIPS 180-4, in the one form the rules need: a whole value in, hex out.
//
// The fingerprints of the allowlist, of a launch and of the server file are part of a
// finding, so the browser has to compute them, and it has no synchronous hash:
// `crypto.subtle` answers with a promise, and every rule is a plain function. The same
// code runs under Node, for the reason `caminho.mjs` gives. `prove-plataforma.mjs`
// compares it with `node:crypto` at every length around a block boundary.

/** The first 32 bits of the fractional part of the `raiz`-th root of the first primes. */
function constantes(quantas, raiz) {
  const saida = []
  for (let n = 2; saida.length < quantas; n++) {
    let primo = true
    for (let d = 2; d * d <= n; d++) if (n % d === 0) primo = false
    if (primo) saida.push(((n ** (1 / raiz) % 1) * 2 ** 32) | 0)
  }
  return saida
}
const K = Int32Array.from(constantes(64, 3))
const INICIO = constantes(8, 2)

const girar = (x, n) => (x >>> n) | (x << (32 - n))

/** @param {string|Uint8Array} valor a string is hashed as its UTF-8 bytes */
export function sha256(valor) {
  const dados = typeof valor === 'string' ? new TextEncoder().encode(valor) : valor
  // The message, a 1 bit, zeros, and the length in bits as 64 bits big-endian.
  const total = (((dados.length + 8) >> 6) + 1) << 6
  const cauda = new Uint8Array(total - (dados.length & ~63))
  cauda.set(dados.subarray(dados.length & ~63))
  cauda[dados.length & 63] = 0x80
  const fim = new DataView(cauda.buffer)
  fim.setUint32(cauda.length - 8, Math.floor(dados.length / 2 ** 29))
  fim.setUint32(cauda.length - 4, dados.length << 3)

  const h = Int32Array.from(INICIO)
  const w = new Int32Array(64)
  const bloco = (b, p) => {
    for (let t = 0; t < 16; t++, p += 4)
      w[t] = (b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]
    for (let t = 16; t < 64; t++) {
      const x = w[t - 15]
      const y = w[t - 2]
      w[t] =
        (w[t - 16] +
          (girar(x, 7) ^ girar(x, 18) ^ (x >>> 3)) +
          w[t - 7] +
          (girar(y, 17) ^ girar(y, 19) ^ (y >>> 10))) |
        0
    }
    let [a, b1, c, d, e, f, g, z] = h
    for (let t = 0; t < 64; t++) {
      const t1 =
        (z + (girar(e, 6) ^ girar(e, 11) ^ girar(e, 25)) + ((e & f) ^ (~e & g)) + K[t] + w[t]) | 0
      const t2 = ((girar(a, 2) ^ girar(a, 13) ^ girar(a, 22)) + ((a & b1) ^ (a & c) ^ (b1 & c))) | 0
      z = g
      g = f
      f = e
      e = (d + t1) | 0
      d = c
      c = b1
      b1 = a
      a = (t1 + t2) | 0
    }
    for (const [k, v] of [a, b1, c, d, e, f, g, z].entries()) h[k] = (h[k] + v) | 0
  }
  const inteiros = dados.length & ~63
  for (let p = 0; p < inteiros; p += 64) bloco(dados, p)
  for (let p = 0; p < cauda.length; p += 64) bloco(cauda, p)
  return [...h].map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('')
}
