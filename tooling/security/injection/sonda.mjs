// sonda — may this regular expression be run at all?
//
// A `chat.tools.terminal.autoApprove` key can be a regular expression, and it is written by
// the repository being judged. The rule tries it on a few short lines to see how much it
// approves, and `^(.*.*)*(.*.*)*!$` runs for minutes on twelve characters. Until 2026-12-24
// a `node:vm` timeout cut it at 200 ms. A browser has no such thing, and a clock is a bad
// judge anywhere: on a busy machine an honest key can take 200 ms too.
//
// So the work is COUNTED before anything runs. A backtracking engine that finds no match
// visits every way the pieces can share the text, and on a text of at most a dozen characters
// that number is a small sum: for each piece and each place it starts at, how many ways it
// ends at each other place. Pieces in a row multiply, alternatives add, a repetition is the
// sum of its powers. No number here depends on the machine, so the same key gets the same
// verdict on every one.
//
// The count errs upward. Whether one character matches one atom is asked of the engine
// itself, an atom at a time, and a back reference is counted as if it could match any
// length. A key this file cannot read, or one nested past LIMITE_DE_NIVEIS, counts as
// endless. `prove-plataforma.mjs` runs random expressions under a real clock and holds that
// none below the limit is slow.

/** Steps an expression may need on one text. The engine does this many in some 10 ms. */
export const LIMITE_DE_PASSOS = 1e6

const LIMITE_DE_FONTE = 10_000
const LIMITE_DE_NIVEIS = 100
const LIMITE_DE_VOLTAS = 1000
/** Above any limit and far from overflowing when two are multiplied. */
const MUITO = 1e100

class Ilegivel extends Error {}

// ──────────────────────────────────────────────────────────────── the parser

/**
 * The expression as a tree of `atomo`, `sequencia`, `escolha`, `repete`, `olhada`,
 * `ancora` and `referencia`. Only the shape matters: an atom keeps its source text.
 */
function analisar(fonte, flags) {
  const unicode = /[uv]/.test(flags)
  const grupos = contarGrupos(fonte, flags)
  let k = 0
  const resta = (s) => fonte.startsWith(s, k)
  const atomo = (fim, modo) => {
    const no = { tipo: 'atomo', fonte: fonte.slice(k, fim), modo }
    k = fim
    return no
  }

  function escolha(nivel, modo) {
    if (nivel > LIMITE_DE_NIVEIS) throw new Ilegivel('too deep')
    const opcoes = [sequencia(nivel, modo)]
    while (resta('|')) {
      k++
      opcoes.push(sequencia(nivel, modo))
    }
    return opcoes.length === 1 ? opcoes[0] : { tipo: 'escolha', opcoes }
  }

  function sequencia(nivel, modo) {
    const itens = []
    while (k < fonte.length && fonte[k] !== '|' && fonte[k] !== ')')
      itens.push(quantificar(termo(nivel, modo)))
    return { tipo: 'sequencia', itens }
  }

  function quantificar(no) {
    const m = /^(?:([*+?])|\{(\d+)(?:(,)(\d*))?\})\??/.exec(fonte.slice(k, k + 64))
    if (!m) return no
    k += m[0].length
    const [min, max] = m[1]
      ? { '*': [0, Infinity], '+': [1, Infinity], '?': [0, 1] }[m[1]]
      : [Number(m[2]), m[3] ? (m[4] ? Number(m[4]) : Infinity) : Number(m[2])]
    return { tipo: 'repete', no, min, max }
  }

  function termo(nivel, modo) {
    const c = fonte[k]
    if (c === '^' || c === '$') return ((k += 1), { tipo: 'ancora', qual: c, modo })
    if (c === '[') return atomo(fimDaClasse(fonte, k, flags.includes('v')), modo)
    if (c === '(') return grupo(nivel, modo)
    if (c !== '\\') return atomo(k + (unicode && fonte.codePointAt(k) > 0xffff ? 2 : 1), modo)

    if (resta('\\b') || resta('\\B')) {
      k += 2
      return { tipo: 'ancora', qual: fonte.slice(k - 2, k), modo }
    }
    const nome = /^\\k<[^>]*>/.exec(fonte.slice(k))
    const numero = /^\\([1-9]\d*)/.exec(fonte.slice(k, k + 12))
    // Past the last group the number is an old octal escape, one character.
    if (nome || (numero && Number(numero[1]) <= grupos)) {
      k += (nome ?? numero)[0].length
      return { tipo: 'referencia' }
    }
    const escape =
      /^\\(?:u\{[^}]*\}|u[\da-fA-F]{4}|x[\da-fA-F]{2}|[pP]\{[^}]*\}|c[A-Za-z]|[0-3]?[0-7]{1,2}|[^])/.exec(
        fonte.slice(k),
      )
    if (!escape) throw new Ilegivel('a lone backslash')
    return atomo(k + escape[0].length, modo)
  }

  function grupo(nivel, modo) {
    const m = /^\((?:\?(?:(<?[=!])|<[^>]*>|([ims]*)(?:-([ims]*))?:))?/.exec(fonte.slice(k))
    k += m[0].length
    let dentro = modo
    if (m[2]) dentro += m[2]
    for (const f of m[3] ?? '') dentro = dentro.replaceAll(f, '')
    const no = escolha(nivel + 1, dentro)
    if (!resta(')')) throw new Ilegivel('an open group')
    k++
    return m[1] ? { tipo: 'olhada', no, atras: m[1].startsWith('<'), nega: m[1].endsWith('!') } : no
  }

  const arvore = escolha(0, flags.replace(/[^imsuv]/g, ''))
  if (k !== fonte.length) throw new Ilegivel('a group closed twice')
  return arvore
}

/** Where a class that opens at `k` ends. Under the `v` flag classes nest. */
function fimDaClasse(fonte, k, aninha) {
  let aberto = 0
  for (; k < fonte.length; k++) {
    if (fonte[k] === '\\') k++
    else if (fonte[k] === '[' && (aninha || aberto === 0)) aberto++
    else if (fonte[k] === ']' && --aberto === 0) return k + 1
  }
  throw new Ilegivel('an open class')
}

function contarGrupos(fonte, flags) {
  let n = 0
  for (let k = 0; k < fonte.length; k++) {
    if (fonte[k] === '\\') k++
    else if (fonte[k] === '[') k = fimDaClasse(fonte, k, flags.includes('v')) - 1
    else if (fonte[k] === '(' && /^\((?!\?)|^\(\?<[^=!]/.test(fonte.slice(k, k + 4))) n++
  }
  return n
}

// ────────────────────────────────────────────────────────────────── the sum

/**
 * What a node costs on `texto`: `vias[p][q]`, the ways it goes from place p to place q, and
 * `passos[p]`, the steps of trying them all from p. `sentido` is -1 inside a look behind,
 * which is matched from its end to its start.
 */
function pesar(no, texto, sentido) {
  const n = texto.length + 1
  const lugares = Array.from({ length: n }, (_, p) => p)
  const teto = (x) => Math.min(x, MUITO)
  const nada = () => lugares.map(() => new Array(n).fill(0))
  const parado = (vale) => {
    const m = nada()
    for (const p of lugares) if (vale(p)) m[p][p] = 1
    return m
  }
  const vezes = (a, b) =>
    lugares.map((p) =>
      lugares.map((q) => teto(lugares.reduce((s, r) => s + (a[p][r] && a[p][r] * b[r][q]), 0))),
    )
  /** The steps of `passos` taken once from each place the ways of `vias` arrive at. */
  const depoisDe = (vias, passos) =>
    lugares.map((p) =>
      teto(lugares.reduce((s, q) => s + (vias[p][q] && vias[p][q] * passos[q]), 0)),
    )
  const somar = (a, b) => a.map((x, k) => teto(x + b[k]))
  const umPasso = () => lugares.map(() => 1)
  const palavra = (p) => p >= 0 && p < texto.length && /\w/.test(texto[p])

  function de(x) {
    if (x.tipo === 'atomo') {
      const re = new RegExp(`^(?:${x.fonte})$`, x.modo)
      const vias = nada()
      for (const p of lugares) {
        const q = p + sentido
        if (q >= 0 && q < n && re.test(texto[Math.min(p, q)])) vias[p][q] = 1
      }
      return { vias, passos: umPasso() }
    }
    if (x.tipo === 'ancora') {
      const vale = {
        '^': (p) => p === 0,
        $: (p) => p === texto.length,
        '\\b': (p) => palavra(p - 1) !== palavra(p),
        '\\B': (p) => palavra(p - 1) === palavra(p),
      }[x.qual]
      return { vias: parado(vale), passos: umPasso() }
    }
    if (x.tipo === 'referencia') {
      const vias = nada()
      for (const p of lugares) for (const q of lugares) if ((q - p) * sentido >= 0) vias[p][q] = 1
      return { vias, passos: umPasso() }
    }
    if (x.tipo === 'olhada') {
      const { vias, passos } = pesar(x.no, texto, x.atras ? -1 : 1)
      return {
        vias: parado((p) => vias[p].some(Boolean) !== x.nega),
        passos: somar(passos, umPasso()),
      }
    }
    if (x.tipo === 'escolha') {
      const partes = x.opcoes.map(de)
      return {
        vias: partes.map((a) => a.vias).reduce((a, b) => a.map((l, p) => somar(l, b[p]))),
        passos: partes.map((a) => a.passos).reduce(somar, umPasso()),
      }
    }
    if (x.tipo === 'sequencia') {
      let vias = parado(() => true)
      let passos = umPasso()
      for (const item of sentido === 1 ? x.itens : [...x.itens].reverse()) {
        const a = de(item)
        passos = somar(passos, depoisDe(vias, a.passos))
        vias = vezes(vias, a.vias)
      }
      return { vias, passos }
    }
    // A repetition. Once the minimum is met, a turn that consumes nothing is refused.
    const a = de(x.no)
    const semParar = a.vias.map((l, p) => l.map((v, q) => (p === q ? 0 : v)))
    let atual = parado(() => true)
    let vias = x.min === 0 ? atual : nada()
    let passos = umPasso()
    for (let volta = 1; volta <= x.max; volta++) {
      if (!atual.some((l) => l.some(Boolean))) break
      if (volta > LIMITE_DE_VOLTAS) throw new Ilegivel('too many turns')
      passos = somar(passos, depoisDe(atual, a.passos))
      atual = vezes(atual, volta <= x.min ? a.vias : semParar)
      if (volta >= x.min) vias = vias.map((l, p) => somar(l, atual[p]))
    }
    return { vias, passos }
  }
  return de(no)
}

/**
 * The most steps `new RegExp(fonte, flags).test(texto)` can take, `Infinity` when this file
 * cannot tell. The expression must compile, and `texto` be ASCII with no line break.
 */
export function passosDaRegex(fonte, flags, texto) {
  if (fonte.length > LIMITE_DE_FONTE) return Infinity
  try {
    const { passos } = pesar(analisar(fonte, flags), texto, 1)
    return passos.reduce((a, b) => a + b, 0)
  } catch (e) {
    if (e instanceof Ilegivel || e instanceof SyntaxError || e instanceof RangeError)
      return Infinity
    throw e
  }
}
