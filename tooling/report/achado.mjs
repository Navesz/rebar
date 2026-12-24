// achado — one finding as DATA, next to the sentence a rule already wrote.
//
// WHY IT EXISTS. Every rule of the two rulers answers with one string, and the
// string joins its findings with ` · ` and stops at twelve. On 2026-12-24 that was
// 58 credentials of `anthropics/claude-code-action` in one line of 900 characters,
// 46 of them only as a count. A person cannot click it, a pull request cannot place
// it on the diff, and parsing it back is guessing: the path in it was chosen by the
// repository being judged and may hold `:3:14 ` itself.
//
// WHY A SIDE CHANNEL AND NOT A NEW RETURN VALUE. The string is `motivo` in the
// `--json` that CI jobs and the MCP server already read, so it stays byte for byte.
// The rule RECORDS its findings on the way, in the list the executor hung on `r`,
// the shape `sugerirEntrada` already uses for the allowlist. No list, no record: a
// proof that calls a rule by itself sees nothing new.
//
// `toString` is what keeps the two from becoming two lists: an Achado goes into the
// same array the engine always joined, and there it reads as the old sentence.
import { escaparSaida } from '../security/texto-seguro.mjs'

/** A repository path is at most PATH_MAX bytes on Linux. Longer is text, not a path. */
const LIMITE_DO_CAMINHO = 4096

/** `path`, `path:line` or `path:line:column`, with every invisible character labelled. */
export function escreverLugar({ caminho, linha, coluna }) {
  let s = escaparSaida(caminho, { limite: LIMITE_DO_CAMINHO })
  if (linha) s += `:${linha}`
  if (linha && coluna) s += `:${coluna}`
  return s
}

export class Achado {
  #frase

  /**
   * @param {object|string|null} lugar where it is. `{ caminho, linha, coluna }` for a
   *   file; `{ caminho, falta: true }` for a file that should exist and does not;
   *   `{ commit, linha, coluna }` for a commit message; a string is a path alone; null
   *   is the repository as a whole.
   * @param {string} texto what is there, for a person, without the place
   * @param {string} [frase] how the rule's own sentence spells it, when it is not the
   *   place, a space and `texto`
   */
  constructor(lugar, texto, frase) {
    const onde = typeof lugar === 'string' ? { caminho: lugar } : (lugar ?? {})
    this.caminho = onde.caminho ?? null
    // The secret scanner says line 0 of a file it judges by its name.
    this.linha = onde.linha || null
    this.coluna = onde.coluna || null
    this.commit = onde.commit ?? null
    this.falta = onde.falta === true
    this.texto = texto
    this.#frase = frase
  }

  toString() {
    if (this.#frase !== undefined) return this.#frase
    return this.caminho === null ? this.texto : `${escreverLugar(this)} ${this.texto}`
  }
}

export const achado = (lugar, texto, frase) => new Achado(lugar, texto, frase)

/** The two weights a finding has inside a rule: what fails it, and what it only shows. */
export const FALHA = 'falha'
export const AVISO = 'aviso'

/**
 * Records findings for the report. `itens` are Achados, or plain strings for a fact
 * with no place. `frase` replaces the headline of the rule when what failed is not what
 * the rule usually finds: a manifest that cannot be read is no missing formatter. A
 * no-op when nobody asked, so an engine calls it unconditionally.
 */
export function relatar(r, peso, itens, { frase = null } = {}) {
  if (!r || typeof r !== 'object' || !Array.isArray(r.achados)) return
  for (const item of itens) {
    const a = item instanceof Achado ? item : new Achado(null, String(item))
    r.achados.push({ peso, frase, achado: a })
  }
}

/** Line and column, both from 1, of a UTF-16 offset. The column counts code points. */
export function posicaoEm(texto, indice) {
  const antes = texto.slice(0, indice)
  const linha = antes.split('\n').length
  return { linha, coluna: [...antes.slice(antes.lastIndexOf('\n') + 1)].length + 1 }
}

/** How many copies of a match are tried before the first one is taken as it is. */
const TENTATIVAS = 20

/**
 * Where a match is in the file, when the rule matched a text without its comments.
 *
 * Stripping a block comment drops its lines, so an index in what was judged is no index
 * in the file. The copies of `trecho` in the raw text are tried in order, and the one
 * that survives the same stripping, given everything before it, is the one judged. A
 * match the stripping itself put together is in no line: the file alone is returned.
 */
export function lugarNoBruto(caminho, bruto, trecho, limpar) {
  let k = bruto.indexOf(trecho)
  if (k === -1 || !trecho) return { caminho }
  const primeiro = k
  for (let n = 0; k !== -1 && n < TENTATIVAS; n++) {
    if (limpar(bruto.slice(0, k + trecho.length)).endsWith(trecho))
      return { caminho, ...posicaoEm(bruto, k) }
    k = bruto.indexOf(trecho, k + 1)
  }
  return { caminho, ...posicaoEm(bruto, primeiro) }
}
