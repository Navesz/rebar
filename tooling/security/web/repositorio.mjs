// repositorio — a repository made of a list of paths and whatever bytes arrived.
//
// This is the second reader. `../injection/reader.mjs` asks git; this one is handed what git
// would have answered: the path, mode and blob id of everything the commit tracks, and the
// content of the files somebody downloaded. Both end in `montarIndice`, so links, encodings,
// agent files and collisions are worked out by the same lines, and a rule cannot tell which
// of the two it is reading.
//
// What it cannot do like git, it does not pretend to. A file with no bytes is `nao-lido`, a
// state no rule makes a finding of, and there is no parent commit to compare with.
import { bytesUtf8, textoUtf8 } from '../injection/bytes.mjs'
import { posix } from '../injection/caminho.mjs'
import {
  ATRIBUTOS_LIDOS,
  ATRIBUTOS_NEUTROS,
  LIMITE_DE_BLOB,
  anotarAtributo,
  aparar,
  montarIndice,
} from '../injection/leitura.mjs'
import { lerGitattributes } from './gitattributes.mjs'

const MODO_DE_LINK = '120000'
const MODO_DE_SUBMODULO = '160000'

/** The order of `git ls-files`: by the bytes of the path, which is not how strings compare. */
function porBytes(a, b) {
  const n = Math.min(a.chave.length, b.chave.length)
  for (let k = 0; k < n; k++) if (a.chave[k] !== b.chave[k]) return a.chave[k] - b.chave[k]
  return a.chave.length - b.chave.length
}

/** A Map that remembers which files a rule looked for by name and did not find read. */
class PorCaminho extends Map {
  pedidos = new Set()
  get(caminho) {
    const e = super.get(caminho)
    if (e?.estado === 'nao-lido') this.pedidos.add(e)
    return e
  }
  has(caminho) {
    return this.get(caminho) !== undefined
  }
}

/**
 * @typedef {object} Rastreado
 * @property {string} caminho
 * @property {string} modo   as in a git tree: '100644', '100755', '120000', '160000'
 * @property {string} oid    the blob id
 * @property {number} tamanho
 * @property {Uint8Array|null} bytes null when the content did not arrive
 *
 * @param {object} lido
 * @param {Rastreado[]} lido.arquivos everything the commit tracks
 * @param {Array<{ id: string, mensagem: string }>} [lido.commits] newest first
 * @param {string|null} [lido.origem] `owner/name`
 * @param {boolean} [lido.comAllowlist] whether the repository's own allowlist counts
 * @returns a target for `r.dir`: it carries the functions `leitura.mjs` asks a reader for,
 *   and `pedidos()`, the files the rules asked for by name and could not read
 */
export function repositorioDeBytes({
  arquivos,
  commits = [],
  origem = null,
  comAllowlist = false,
}) {
  const ordenados = arquivos.map((a) => ({ ...a, chave: bytesUtf8(a.caminho) })).sort(porBytes)
  const blobs = new Map()
  for (const { oid, tamanho, bytes } of ordenados) {
    if (blobs.get(oid)?.bytes) continue
    const grande = bytes !== null && bytes.length > LIMITE_DE_BLOB
    blobs.set(oid, {
      tamanho: bytes?.length ?? tamanho,
      bytes: grande ? aparar(bytes) : bytes,
      ausente: false,
      truncado: grande,
      naoLido: bytes === null,
    })
  }
  // git reads the attributes of a folder from this blob, whatever its mode says it is.
  const atributos = new Map()
  // Below a file of these that did not arrive nothing is known: the closest one has the last
  // word, and it may take back what the one above says.
  const semResposta = []
  for (const { caminho, oid } of ordenados) {
    if (posix.basename(caminho) !== '.gitattributes') continue
    const pasta = posix.dirname(caminho) === '.' ? '' : posix.dirname(caminho)
    if (blobs.get(oid).bytes) atributos.set(pasta, textoUtf8(blobs.get(oid).bytes))
    else semResposta.push(pasta === '' ? '' : `${pasta}/`)
  }
  const atributosDe = lerGitattributes(atributos)

  const lerAtributos = (caminhos) => {
    const saida = new Map()
    if (!atributos.size) return saida
    for (const caminho of caminhos) {
      if (semResposta.some((pasta) => caminho.startsWith(pasta))) continue
      const a = ATRIBUTOS_NEUTROS()
      // As a checkout that tells case apart and as one that does not, like the git reader.
      for (const ignorarCaixa of [false, true]) {
        const ditos = atributosDe(caminho, ignorarCaixa)
        for (const nome of ATRIBUTOS_LIDOS)
          anotarAtributo(a, nome, ditos.get(nome) ?? 'unspecified')
      }
      saida.set(caminho, a)
    }
    return saida
  }

  let indice = null
  const mensagens = commits.map(({ id, mensagem }) => ({ id, mensagem, codificacao: 'utf-8' }))
  return {
    semAllowlist: !comAllowlist,
    lerIndice() {
      if (indice) return indice
      const submodulos = ordenados.filter((a) => a.modo === MODO_DE_SUBMODULO)
      indice = montarIndice({
        registros: ordenados
          .filter((a) => a.modo !== MODO_DE_SUBMODULO)
          .map(({ caminho, modo, oid }) => ({ caminho, modo, oid, nomeUtf8Invalido: false })),
        gitlinks: submodulos.map(({ caminho, oid }) => ({ caminho, oid })),
        blobs,
        lerAtributos,
      })
      indice.porCaminho = new PorCaminho(indice.porCaminho)
      return indice
    },
    lerCommits: () => mensagens,
    lerDoPai: () => null,
    repositorioDeOrigem: () => origem,
    existeNoDisco: () => false,
    pedidos() {
      const { porCaminho, origem: reais } = this.lerIndice()
      // Behind a linked folder a rule asks for the path of the link; the bytes are the target's.
      return [...porCaminho.pedidos].map((e) => (reais.get(e) ?? e).caminho)
    },
  }
}
