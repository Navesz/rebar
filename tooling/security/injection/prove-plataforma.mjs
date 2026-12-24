// THE FOUR THINGS A BROWSER DOES NOT HAVE
//
// The engines used `node:path`, `node:crypto`, `Buffer` and a `node:vm` timeout. A browser
// has none of them, so four small files took their place, for Node too. Each one is held
// here against what it replaced, over every short input that matters and over random ones.
//
//   node --test tooling/security/injection/prove-plataforma.mjs
import assert from 'node:assert/strict'
import { isUtf8 } from 'node:buffer'
import { createHash } from 'node:crypto'
import { posix as DO_NODE } from 'node:path'
import test, { describe } from 'node:test'
import { runInNewContext } from 'node:vm'

import {
  bytesUtf16,
  bytesUtf32,
  bytesUtf8,
  ehUtf8,
  textoUtf16,
  textoUtf32,
  textoUtf8,
} from './bytes.mjs'
import { posix } from './caminho.mjs'
import { sha256 } from './sha256.mjs'
import { LIMITE_DE_PASSOS, passosDaRegex } from './sonda.mjs'

/** The same numbers on every machine and every run, so a failure here can be run again. */
function sorteio(semente) {
  let a = semente
  return (n) => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % n
  }
}

describe('caminho', () => {
  const LETRAS = ['/', '.', 'a', 'b']

  test('answers what node:path answers for every path of up to six of its characters', () => {
    let vistos = 0
    const descer = (p, resta) => {
      for (const f of ['basename', 'dirname', 'extname', 'normalize'])
        assert.equal(posix[f](p), DO_NODE[f](p), `${f}(${JSON.stringify(p)})`)
      vistos++
      if (resta) for (const c of LETRAS) descer(p + c, resta - 1)
    }
    descer('', 6)
    assert.equal(vistos, (4 ** 7 - 1) / 3)
  })

  test('joins any number of pieces the same, empty ones included', () => {
    const n = sorteio(1)
    for (let k = 0; k < 5000; k++) {
      const partes = Array.from({ length: n(4) }, () =>
        Array.from({ length: n(7) }, () => LETRAS[n(4)]).join(''),
      )
      assert.equal(posix.join(...partes), DO_NODE.join(...partes), JSON.stringify(partes))
    }
  })
})

describe('sha256', () => {
  const doNode = (x) => createHash('sha256').update(x).digest('hex')

  test('every length up to three blocks, and one larger than a megabyte', () => {
    const n = sorteio(2)
    const muito = Uint8Array.from({ length: 1_100_003 }, () => n(256))
    for (let k = 0; k <= 192; k++)
      assert.equal(sha256(muito.subarray(7, 7 + k)), doNode(muito.subarray(7, 7 + k)))
    assert.equal(sha256(muito), doNode(muito))
  })

  test('a string is its UTF-8 bytes, with a lone surrogate as Buffer writes it', () => {
    for (const s of ['', 'abc', 'ação', String.fromCodePoint(0x1f600), String.fromCharCode(0xd800)])
      assert.equal(sha256(s), createHash('sha256').update(s, 'utf8').digest('hex'))
  })
})

describe('bytes', () => {
  // The bytes where UTF-8 changes its mind, and a few that are only text.
  const PONTAS = [
    0x00, 0x41, 0x7f, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0, 0xc1, 0xc2, 0xdf, 0xe0, 0xe1, 0xec,
    0xed, 0xee, 0xef, 0xf0, 0xf1, 0xf3, 0xf4, 0xf5, 0xff,
  ]

  test('UTF-8 is valid when Node says so, and reads the same when it is not', () => {
    const conferir = (lista) => {
      const b = Buffer.from(lista)
      assert.equal(ehUtf8(b), isUtf8(b), b.toString('hex'))
      assert.equal(textoUtf8(b), b.toString('utf8'), b.toString('hex'))
    }
    for (const a of PONTAS) for (const b of PONTAS) for (const c of PONTAS) conferir([a, b, c])
    const n = sorteio(3)
    for (let k = 0; k < 20_000; k++)
      conferir(Array.from({ length: 1 + n(9) }, () => PONTAS[n(PONTAS.length)]))
  })

  test('a real U+FFFD is text, and a byte order mark stays where it is', () => {
    assert.equal(ehUtf8(Buffer.from([0xef, 0xbf, 0xbd])), true)
    const doisBoms = Buffer.from([0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x61])
    assert.equal(textoUtf8(doisBoms).length, 3)
  })

  test('UTF-16 and UTF-32 keep a lone surrogate, both ways', () => {
    const n = sorteio(4)
    const unidades = Uint8Array.from({ length: 20_002 }, () => n(256))
    // Every other pair of bytes lands among the surrogates.
    for (let k = 1; k < unidades.length; k += 4) unidades[k] = 0xd8 + n(8)
    const texto = textoUtf16(unidades, false)
    assert.equal(texto, Buffer.from(unidades).toString('utf16le'))
    assert.deepEqual(Buffer.from(bytesUtf16(texto, false)), Buffer.from(unidades))
    assert.equal(textoUtf16(bytesUtf16(texto, true), true), texto)
    for (const grande of [false, true])
      assert.equal(textoUtf32(bytesUtf32(texto, grande), grande), texto)
    // A view into the middle of a buffer, which is what a blob of git is.
    assert.equal(textoUtf32(bytesUtf32('xabc', true).subarray(4), true), 'abc')
  })

  test('the odd byte at the end shows as one replacement character', () => {
    assert.equal(textoUtf16(Uint8Array.of(0x61, 0, 0x62), false), 'a\ufffd')
    assert.equal(textoUtf32(Uint8Array.of(0x61, 0, 0, 0, 0x62), false), 'a\ufffd')
    assert.deepEqual(bytesUtf8('\ud800'), Uint8Array.of(0xef, 0xbf, 0xbd))
  })
})

describe('sonda', () => {
  // As long as the longest probe of agent-config, and made of what its probes are made of.
  const LINHAS = ['x', 'zz9 q', 'cmd -e x', 'pythonx -c x']
  const passos = (fonte, flags = '') =>
    Math.max(...LINHAS.map((s) => passosDaRegex(fonte, flags, s)))

  test('an approval a person would write is far below the limit', () => {
    for (const re of [
      /^git (status|show\b.*)$/,
      /^(npm|yarn|pnpm) (run )?(test|lint|build)(\s.*)?$/i,
      /^ls(\s+-[a-z]+)*(\s+\S+)*$/,
      /^(\s*\w+\s*)*$/,
      /^(?!.*[|&;<>]).*$/,
      /(?<=git )status/,
      /^(\w+)\s\1$/,
      /^docker\s+(ps|images)(\s+(-\w+|--[\w-]+(=\S+)?))*\s*$/,
      /^\p{L}[^\x00-\x1f]*$/u,
      /^[\w--\d]+$/v,
    ]) {
      const n = passos(re.source, re.flags)
      assert.ok(n < LIMITE_DE_PASSOS / 100, `${re} needs ${n} steps`)
    }
  })

  test('one built to stall is above it, however it is spelled', () => {
    for (const fonte of [
      '^(.*.*)*(.*.*)*(.*.*)*!$',
      '^(?:(?:.*.*)*)*!',
      '^(.*)(.*)(.*)(.*)(.*)(.*)(.*)(.*)(.*)(.*)(.*)(.*)!$',
      '(?=(?:.*.*.*)*(?:.*.*.*)*!)',
      '(?<=!(?:.*.*.*)*(?:.*.*.*)*)$',
      '^(?:(.*)\\1)*(?:(.*)\\2)*(?:.*.*)*!$',
    ]) {
      assert.doesNotThrow(() => new RegExp(fonte), fonte)
      assert.ok(passos(fonte) > LIMITE_DE_PASSOS, `${fonte} counts ${passos(fonte)} steps`)
    }
  })

  test('what cannot be counted is endless, and the counting itself ends', () => {
    const fundo = '('.repeat(5000) + 'a' + ')'.repeat(5000)
    for (const fonte of [fundo, '(?:a?){5000}', '(?:)'.repeat(4000), 'a'.repeat(20_000)]) {
      const t = performance.now()
      assert.equal(passosDaRegex(fonte, '', 'zz9 q'), Infinity, fonte.slice(0, 20))
      assert.ok(performance.now() - t < 5000)
    }
  })

  test('nothing random below the limit is slow under a real clock', () => {
    // The count is only worth something if it never says little of what takes long.
    const n = sorteio(5)
    const ATOMOS = 'a x . \\w \\s [^x] [a-z] \\S \\b ^ $ n - \\1 \\d (?=x) (?!x) (?<=.)'.split(' ')
    const VEZES = ['', '', '', '*', '+', '?', '{2}', '{1,3}', '{0,5}', '*?', '+?', '{2,}']
    const GRUPOS = ['(', '(', '(?:', '(?:', '(?=', '(?!', '(?<=', '(?<!']
    const gerar = (fundo) => {
      let s = ''
      for (let k = 1 + n(4); k > 0; k--) {
        const grupo = fundo > 0 && n(2)
        const t = grupo
          ? `${GRUPOS[n(GRUPOS.length)]}${gerar(fundo - 1)}${n(3) ? '' : `|${gerar(fundo - 1)}`})`
          : ATOMOS[n(ATOMOS.length)]
        s += t + (/^(?:\^|\$|\\b|\(\?<)/.test(t) ? '' : VEZES[n(VEZES.length)])
      }
      return s
    }
    let rodaram = 0
    let barradas = 0
    for (let k = 0; k < 3000; k++) {
      const fonte = gerar(4)
      const s = LINHAS[n(LINHAS.length)]
      if (passosDaRegex(fonte, '', s) > LIMITE_DE_PASSOS) {
        barradas++
        continue
      }
      rodaram++
      // Three seconds is a hundred times what the limit should cost, on a busy machine too.
      const re = new RegExp(fonte)
      assert.doesNotThrow(() => runInNewContext('re.test(s)', { re, s }, { timeout: 3000 }), fonte)
    }
    assert.ok(rodaram > 2000 && barradas > 20, `${rodaram} ran, ${barradas} were held`)
  })
})
