// rebar/web — the prompt-injection rules of rebar-security, for a page with no server.
//
//   import { scanGitHub } from 'rebar/web'
//   const answer = await scanGitHub('owner/name')
//
// The thirteen rules that read what git tracks run here as they run in the command line,
// from the same files, over what was downloaded instead of over a clone. Nothing of the
// repository is ever executed. README.md, in this folder, has the shape of the answer.
//
// RUN IT IN A WORKER, and end the worker when it takes too long. The text it judges is
// written by whoever wrote the repository, and a page that froze on it would be the first
// thing an attacker tries.
import pacote from '../../../package.json' with { type: 'json' }
import { julgar } from '../executor.mjs'
import { allowlistDoIndice } from '../injection/leitura.mjs'
import { REGRAS_DO_INDICE } from '../regras-do-indice.mjs'
import { LIMITES, ScanError, idDoBlob, lerDoGitHub } from './github.mjs'
import './recursos.mjs'
import { repositorioDeBytes } from './repositorio.mjs'
import { montarResultado } from './resultado.mjs'
import { bytesUtf8 } from '../injection/bytes.mjs'

export { exampleRepository } from './exemplo.mjs'
export { LIMITES as LIMITS, ScanError }

/** The rules of rebar-security that stay in the command line, and why. */
const NAO_RODAM = [
  {
    id: 'env-committed',
    title: 'no .env tracked by git',
    reason: 'It is about the secrets of the project, and not about whoever opens it.',
  },
  {
    id: 'disabled-defense',
    title: 'no framework protection turned off by a literal',
    reason: 'It reads all the code of the project, for whoever maintains it.',
  },
  {
    id: 'password-without-kdf',
    title: 'password never compared in plain text nor by a fast hash',
    reason: 'It reads all the code of the project, for whoever maintains it.',
  },
  {
    id: 'hardcoded-secret',
    title: 'no credential written into a file git tracks',
    reason: 'It is about the secrets of the project, and not about whoever opens it.',
  },
]

/** Every rule of rebar-security, and whether it runs here. */
export const RULES = Object.freeze([
  ...NAO_RODAM.map((r) => ({ ...r, runs: false })),
  ...REGRAS_DO_INDICE.map((r) => ({
    id: r.id,
    title: r.titulo,
    class: r.classe === 'determinística' ? 'deterministic' : 'heuristic',
    why: r.porque,
    fix: r.conserto,
    runs: true,
  })),
])

const repositorioDe = (lido, comAllowlist) =>
  repositorioDeBytes({
    arquivos: lido.arquivos,
    commits: lido.commits,
    origem: lido.origem,
    comAllowlist,
  })

/** Builds the index before any rule asks: with none there is no answer to give. */
function abrir(lido, comAllowlist) {
  const repositorio = repositorioDe(lido, comAllowlist)
  try {
    repositorio.lerIndice()
  } catch (e) {
    throw new ScanError('unreadable', `It could not be judged: ${e.message}.`)
  }
  return repositorio
}

/** The paths the rules looked for and did not find read, and the agent files among them. */
function perguntar(lido, comAllowlist) {
  const repositorio = abrir(lido, comAllowlist)
  julgar({ dir: repositorio }, REGRAS_DO_INDICE)
  const deAgente = repositorio
    .lerIndice()
    .entradas.filter((e) => e.viaSymlink === null && e.estado === 'nao-lido' && e.tipo === 'agente')
  return [...new Set([...repositorio.pedidos(), ...deAgente.map((e) => e.caminho)])]
}

function responder(lido, { allowlist, excerpts, limites }) {
  const repositorio = abrir(lido, allowlist)
  const resultados = julgar({ dir: repositorio }, REGRAS_DO_INDICE)
  const indice = repositorio.lerIndice()
  return montarResultado({
    resultados,
    regras: REGRAS_DO_INDICE,
    naoRodam: NAO_RODAM,
    versao: pacote.version,
    comTrechos: excerpts,
    lido: {
      ...lido,
      indice,
      limites,
      importa: new Set([...lido.importa, ...repositorio.pedidos()]),
      isencoes: allowlist ? 0 : allowlistDoIndice(indice).entradas.length,
    },
  })
}

/**
 * Downloads a public GitHub repository and judges it.
 *
 * @param {string} repository `owner/name`, or any address of it on github.com
 * @param {object} [options]
 * @param {(progress: { phase: 'listing'|'reading'|'judging', done: number, total: number }) => void} [options.onProgress]
 * @param {AbortSignal} [options.signal]
 * @param {Partial<typeof LIMITES>} [options.limits]
 * @param {boolean} [options.excerpts] the text at each finding, for a person to read
 * @param {boolean} [options.allowlist] let the repository accept findings of its own
 * @param {typeof fetch} [options.fetch]
 * @returns {Promise<object>} the answer; throws a ScanError when there is none
 */
export async function scanGitHub(repository, options = {}) {
  const { onProgress, signal, limits, excerpts = false, allowlist = false } = options
  const limites = { ...LIMITES, ...limits }
  const lido = await lerDoGitHub(repository, {
    // Called bare: `fetch` refuses to run as a method of anything but the global.
    fetch: options.fetch ?? ((...a) => fetch(...a)),
    signal,
    limites,
    aoAndar: onProgress ?? (() => {}),
    perguntar: (parte) => perguntar(parte, allowlist),
  })
  return responder(lido, { allowlist, excerpts, limites })
}

/**
 * Judges files somebody already has, such as a folder dropped on the page or an example
 * that comes with it.
 *
 * @param {Array<{ path: string, text?: string, bytes?: Uint8Array, mode?: string, oid?: string, size?: number }>} files
 *   everything the repository tracks. One with neither `text` nor `bytes` is told as not
 *   read. `mode` is the one git gives, '100644' when left out; '120000' is a symbolic link,
 *   whose content is where it points.
 * @param {object} [options] `excerpts` and `allowlist` as in scanGitHub
 * @param {string} [options.repository] `owner/name`, which some workflow conditions name
 * @param {string} [options.commit]
 * @param {Array<{ id: string, message: string }>} [options.commits] newest first
 */
export async function scanFiles(files, options = {}) {
  const { repository = null, commit = null, commits, excerpts = false, allowlist = false } = options
  const arquivos = await Promise.all(
    files.map(async ({ path, text, bytes, mode = '100644', oid, size }) => {
      const conteudo = bytes ?? (text === undefined ? null : bytesUtf8(text))
      return {
        caminho: path,
        modo: mode,
        // Two paths with one id are one content, so a file with neither gets an id no
        // content can have.
        oid: oid ?? (conteudo ? await idDoBlob(conteudo) : `no content: ${path}`),
        tamanho: conteudo?.length ?? size ?? 0,
        bytes: conteudo,
      }
    }),
  )
  const lido = {
    origem: repository,
    commit,
    arquivos,
    commits: (commits ?? []).map(({ id, message }) => ({ id, mensagem: message })),
    historiaToda: false,
    listaCortada: false,
    motivos: new Map(),
    importa: new Set(),
  }
  return responder(lido, { allowlist, excerpts, limites: LIMITES })
}
