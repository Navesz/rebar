// gitattributes — what `git check-attr` answers, for a tree with no git around.
//
// Five attributes decide whether a reviewer, a checkout or an archive shows something other
// than the file (`ATRIBUTOS_LIDOS` in ../injection/leitura.mjs), and on an agent file each
// of them is a finding. The git reader asks git. A browser has the text of the
// `.gitattributes` files and this: git's `attr.c` and `wildmatch.c`, the part that answers
// for a path. The odd corners are ported too, because the point is the same answer:
//
//   - patterns match BYTES, so `?` is one byte of a two-byte letter;
//   - two stars cross folders only between slashes: `a/**` does and `a**` does not;
//   - with case ignored, `[A]` does not match `a`, and `[A-B]` does.
//
// `prove-paridade.mjs` puts random patterns through both.
import { bytesUtf8 } from '../injection/bytes.mjs'

/** git skips a line this long, and a file of 100 MiB, which nobody hands to this module. */
const LINHA_MAXIMA = 2048
const BRANCO = /[ \t\r\n]+/
const NOME_VALIDO = /^[A-Za-z0-9_.][-A-Za-z0-9_.]*$/

const [ESTRELA, BARRA, INTERROGACAO, ABRE, FECHA, ESCAPE, HIFEN, NAO, CIRCUNFLEXO, DOIS_PONTOS] =
  bytesUtf8('*/?[]\\-!^:')

const maiuscula = (c) => c >= 0x41 && c <= 0x5a
const minuscula = (c) => c >= 0x61 && c <= 0x7a
const baixa = (c) => (maiuscula(c) ? c + 32 : c)

const CLASSES = {
  alnum: (c) => (c >= 0x30 && c <= 0x39) || maiuscula(c) || minuscula(c),
  alpha: (c) => maiuscula(c) || minuscula(c),
  blank: (c) => c === 0x20 || c === 0x09,
  cntrl: (c) => c < 0x20 || c === 0x7f,
  digit: (c) => c >= 0x30 && c <= 0x39,
  graph: (c) => c > 0x20 && c < 0x7f,
  lower: minuscula,
  print: (c) => c >= 0x20 && c < 0x7f,
  punct: (c) => c > 0x20 && c < 0x7f && !CLASSES.alnum(c),
  space: (c) => c === 0x20 || (c >= 0x09 && c <= 0x0d),
  upper: maiuscula,
  xdigit: (c) => (c >= 0x30 && c <= 0x39) || (baixa(c) >= 0x61 && baixa(c) <= 0x66),
}

// ───────────────────────────────────────────────────────────────── wildmatch

/**
 * A pattern as steps. `um` tests one byte, `varios` stands for any number of them, slashes
 * included or not, and `talvez` may skip the two steps after it: a double star before a
 * slash matches no folder as well as many. Null when no text can match.
 */
function compilar(p) {
  const passos = []
  let k = 0
  while (k < p.length) {
    const c = p[k]
    if (c === ESTRELA) {
      let fim = k + 1
      while (p[fim] === ESTRELA) fim++
      const depois = p[fim] === ESCAPE ? p[fim + 1] : p[fim]
      const dupla =
        fim - k > 1 && (k === 0 || p[k - 1] === BARRA) && (fim === p.length || depois === BARRA)
      if (dupla && p[fim] === BARRA) {
        passos.push({ tipo: 'talvez' })
        passos.push({ tipo: 'varios', barra: true })
        passos.push({ tipo: 'um', vale: (t) => t === BARRA })
        fim++
      } else passos.push({ tipo: 'varios', barra: dupla })
      k = fim
      continue
    }
    if (c === INTERROGACAO) passos.push({ tipo: 'um', vale: (t) => t !== BARRA })
    else if (c === ABRE) {
      const classe = lerClasse(p, k)
      if (!classe) return null
      passos.push({ tipo: 'um', vale: classe.vale })
      k = classe.fim
    } else {
      if (c === ESCAPE && ++k === p.length) return null
      const literal = p[k]
      passos.push({ tipo: 'um', vale: (t, dobra) => t === (dobra ? baixa(literal) : literal) })
    }
    k++
  }
  return passos
}

/** A bracket class that opens at `k`: its test, and the place of its closing bracket. */
function lerClasse(p, k) {
  k++
  const nega = p[k] === NAO || p[k] === CIRCUNFLEXO
  if (nega) k++
  const testes = []
  let anterior = 0
  // The first character is a member even when it is the closing bracket.
  for (let primeiro = true; primeiro || p[k] !== FECHA; k++, primeiro = false) {
    if (k >= p.length) return null
    let c = p[k]
    if (c === HIFEN && anterior && k + 1 < p.length && p[k + 1] !== FECHA) {
      if (p[++k] === ESCAPE) k++
      if (k >= p.length) return null
      const [de, ate] = [anterior, p[k]]
      testes.push(
        (t, dobra) =>
          (t >= de && t <= ate) || (dobra && minuscula(t) && t - 32 >= de && t - 32 <= ate),
      )
      anterior = 0
      continue
    }
    if (c === ABRE && p[k + 1] === DOIS_PONTOS) {
      const fim = p.indexOf(FECHA, k + 2)
      if (fim === -1) return null
      if (fim - k >= 3 && p[fim - 1] === DOIS_PONTOS) {
        const nome = String.fromCharCode(...p.slice(k + 2, fim - 1))
        if (!Object.hasOwn(CLASSES, nome)) return null
        const vale = CLASSES[nome]
        testes.push((t, dobra) => vale(t) || (dobra && nome === 'upper' && minuscula(t)))
        k = fim
        anterior = 0
        continue
      }
    }
    if (c === ESCAPE) {
      c = p[++k]
      if (k >= p.length) return null
    }
    testes.push((t) => t === c)
    anterior = c
  }
  return {
    fim: k,
    vale: (t, dobra) => t !== BARRA && testes.some((f) => f(t, dobra)) !== nega,
  }
}

/** Every step at once over every byte, so no pattern takes longer than pattern times text. */
function casa(passos, texto, dobra) {
  if (!passos) return false
  // The steps still to take. Past the last one is a match so far.
  const entrar = (conjunto, i) => {
    if (conjunto.has(i)) return conjunto
    conjunto.add(i)
    const tipo = passos[i]?.tipo
    if (tipo === 'varios' || tipo === 'talvez') entrar(conjunto, i + 1)
    if (tipo === 'talvez') entrar(conjunto, i + 3)
    return conjunto
  }
  let ativos = entrar(new Set(), 0)
  for (const bruto of texto) {
    const c = dobra ? baixa(bruto) : bruto
    const seguintes = new Set()
    for (const i of ativos) {
      const passo = passos[i]
      if (passo?.tipo === 'um' && passo.vale(c, dobra)) entrar(seguintes, i + 1)
      if (passo?.tipo === 'varios' && (passo.barra || c !== BARRA)) entrar(seguintes, i)
    }
    if (!seguintes.size) return false
    ativos = seguintes
  }
  return ativos.has(passos.length)
}

// ──────────────────────────────────────────────────────────────── the lines

/** What a double-quoted pattern spells, as C does, or null when it is not one. */
function semAspas(linha) {
  const simples = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 0x22, '\\': 0x5c }
  const bytes = []
  for (let k = 1; k < linha.length; k++) {
    if (linha[k] === '"') return { bytes, resto: linha.slice(k + 1) }
    if (linha[k] !== '\\') {
      const ch = String.fromCodePoint(linha.codePointAt(k))
      bytes.push(...bytesUtf8(ch))
      k += ch.length - 1
      continue
    }
    const octal = /^[0-3][0-7]{2}/.exec(linha.slice(k + 1))
    if (octal) bytes.push(parseInt(octal[0], 8))
    else if (Object.hasOwn(simples, linha[k + 1] ?? '')) bytes.push(simples[linha[k + 1]])
    else return null
    k += octal ? 3 : 1
  }
  return null
}

/** `-diff` is unset, `!diff` is as if nothing had been said, `diff` is set, `diff=x` is x. */
function lerEstado(palavra) {
  const sinal = /^[-!]/.exec(palavra)?.[0]
  const [nome, ...valor] = (sinal ? palavra.slice(1) : palavra).split('=')
  if (!NOME_VALIDO.test(nome)) return null
  const info =
    sinal === '-' ? 'unset' : sinal ? 'unspecified' : valor.length ? valor.join('=') : 'set'
  return { nome, info }
}

function lerLinha(bruta, naRaiz) {
  if (bytesUtf8(bruta).length >= LINHA_MAXIMA) return null
  const linha = bruta.replace(/^[ \t\r\n]+/, '')
  if (linha === '' || linha[0] === '#') return null
  let padrao
  let resto
  const citado = linha[0] === '"' ? semAspas(linha) : null
  if (citado) ({ bytes: padrao, resto } = citado)
  else {
    const fim = linha.search(BRANCO)
    padrao = [...bytesUtf8(fim === -1 ? linha : linha.slice(0, fim))]
    resto = fim === -1 ? '' : linha.slice(fim)
  }
  const palavras = resto.split(BRANCO).filter(Boolean)
  let macro = null
  if (!citado && linha.startsWith('[attr]') && padrao.length > 6) {
    if (!naRaiz) return null
    macro = linha.slice(6, 6 + padrao.length - 6).split(BRANCO)[0]
    if (!NOME_VALIDO.test(macro)) return null
  }
  const estados = palavras.map(lerEstado)
  if (estados.includes(null)) return null
  if (macro !== null) return { macro, estados }
  // A pattern that ends in a slash names folders, and only files are asked about.
  if (padrao[0] === NAO || padrao[padrao.length - 1] === BARRA) return null
  const soNome = !padrao.includes(BARRA)
  if (padrao[0] === BARRA) padrao = padrao.slice(1)
  return { soNome, passos: compilar(padrao), estados }
}

const linhaCasa = ({ soNome, passos }, caminho, dobra) =>
  casa(passos, soNome ? caminho.subarray(caminho.lastIndexOf(BARRA) + 1) : caminho, dobra)

const BINARIO = {
  macro: 'binary',
  estados: ['diff', 'merge', 'text'].map((nome) => ({ nome, info: 'unset' })),
}

/**
 * Reads the `.gitattributes` of a tree once, and answers for any path of it.
 *
 * @param {Map<string, string>} arquivos the text of each file, by its FOLDER ('' is the root)
 * @returns {(caminho: string, ignorarCaixa: boolean) => Map<string, string>} the value of
 *   every attribute something was said about: `set`, `unset`, `unspecified` or its text
 */
export function lerGitattributes(arquivos) {
  const porPasta = new Map()
  const macros = new Map([['binary', BINARIO.estados]])
  for (const [pasta, texto] of arquivos) {
    const linhas = []
    // git reads a file as one C string: nothing after a NUL is there.
    for (const bruta of texto.split('\0')[0].split('\n')) {
      const linha = lerLinha(bruta, pasta === '')
      if (linha?.macro) macros.set(linha.macro, linha.estados)
      else if (linha) linhas.push(linha)
    }
    if (linhas.length) porPasta.set(pasta, linhas.reverse())
  }

  return (caminho, ignorarCaixa) => {
    const valores = new Map()
    // The first one to speak wins, so the closest folder and its last line go first.
    const dizer = (estados) => {
      for (const { nome, info } of [...estados].reverse()) {
        if (valores.has(nome)) continue
        valores.set(nome, info)
        if (info === 'set' && macros.has(nome)) dizer(macros.get(nome))
      }
    }
    if (porPasta.size) {
      const partes = caminho.split('/')
      for (let n = partes.length - 1; n >= 0; n--) {
        const linhas = porPasta.get(partes.slice(0, n).join('/'))
        if (!linhas) continue
        const relativo = bytesUtf8(partes.slice(n).join('/'))
        for (const l of linhas) if (linhaCasa(l, relativo, ignorarCaixa)) dizer(l.estados)
      }
    }
    return valores
  }
}
