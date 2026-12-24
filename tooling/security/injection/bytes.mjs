// bytes — bytes into text and back, with what a browser and Node both have.
//
// `Buffer` is Node's alone, and it is what the reader was written with. Everything here
// takes a Uint8Array, which a Buffer is, so the git reader hands over what it always did.
// Three details decide a verdict, and `prove-plataforma.mjs` holds each one against Buffer:
//
//   - `ignoreBOM: true` KEEPS a byte order mark. The default eats one, so a file with two
//     would show the rules none of the second (measured).
//   - UTF-16 is decoded by hand. A decoder turns a lone surrogate into U+FFFD, and a lone
//     surrogate is one of the things hidden-unicode looks for.
//   - the UTF-8 decoder is not the `fatal` one, which a Node built without ICU refuses.
//     Whether bytes ARE UTF-8 is read off the text: a decoder writes U+FFFD for each thing
//     that is not, and only a file that has one is walked to tell it from a real U+FFFD.

export const SUBSTITUTO = String.fromCodePoint(0xfffd)
export const NUL = String.fromCodePoint(0)

const LEITOR = new TextDecoder('utf-8', { ignoreBOM: true })
const ESCRITOR = new TextEncoder()

export const textoUtf8 = (b) => LEITOR.decode(b)
export const bytesUtf8 = (s) => ESCRITOR.encode(s)

export const comecaCom = (b, prefixo) =>
  b.length >= prefixo.length && prefixo.every((x, k) => b[k] === x)

/** Whether bytes are UTF-8 as RFC 3629 has it. `texto` is their decoded form, when at hand. */
export function ehUtf8(b, texto = textoUtf8(b)) {
  if (!texto.includes(SUBSTITUTO)) return true
  for (let k = 0; k < b.length;) {
    const c = b[k]
    if (c < 0x80) {
      k++
      continue
    }
    const n =
      c >= 0xc2 && c <= 0xdf ? 1 : c >= 0xe0 && c <= 0xef ? 2 : c >= 0xf0 && c <= 0xf4 ? 3 : 0
    if (n === 0 || k + n >= b.length) return false
    // The second byte rules out the long forms, the surrogates and what is past U+10FFFF.
    const baixo = c === 0xe0 ? 0xa0 : c === 0xf0 ? 0x90 : 0x80
    const alto = c === 0xed ? 0x9f : c === 0xf4 ? 0x8f : 0xbf
    if (b[k + 1] < baixo || b[k + 1] > alto) return false
    for (let i = 2; i <= n; i++) if ((b[k + i] & 0xc0) !== 0x80) return false
    k += n + 1
  }
  return true
}

/** Joins what `gerar` gives for 0..quantos-1, in runs a call can take as arguments. */
function emLotes(quantos, montar, gerar) {
  const pedacos = []
  for (let k = 0; k < quantos; k += 4096) {
    const lote = []
    for (let i = k; i < Math.min(quantos, k + 4096); i++) lote.push(gerar(i))
    pedacos.push(montar(...lote))
  }
  return pedacos.join('')
}

/** An odd byte at the end becomes one U+FFFD, and a lone surrogate stays one. */
export function textoUtf16(b, grande) {
  const [alto, baixo] = grande ? [0, 1] : [1, 0]
  return (
    emLotes(b.length >> 1, String.fromCharCode, (i) => (b[2 * i + alto] << 8) | b[2 * i + baixo]) +
    (b.length % 2 ? SUBSTITUTO : '')
  )
}

/**
 * A surrogate value is kept as a lone unit, so hidden-unicode sees an unpaired surrogate
 * instead of a replacement character that hides it.
 */
export function textoUtf32(b, grande) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  return (
    emLotes(b.length >> 2, String.fromCodePoint, (i) => {
      const n = v.getUint32(4 * i, !grande)
      return n > 0x10ffff ? 0xfffd : n
    }) + (b.length % 4 ? SUBSTITUTO : '')
  )
}

export function bytesUtf16(texto, grande) {
  const v = new DataView(new ArrayBuffer(texto.length * 2))
  for (let k = 0; k < texto.length; k++) v.setUint16(2 * k, texto.charCodeAt(k), !grande)
  return new Uint8Array(v.buffer)
}

export function bytesUtf32(texto, grande) {
  const pontos = [...texto]
  const v = new DataView(new ArrayBuffer(pontos.length * 4))
  pontos.forEach((ch, k) => v.setUint32(4 * k, ch.codePointAt(0), !grande))
  return new Uint8Array(v.buffer)
}
