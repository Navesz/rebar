// github — one public repository, downloaded a file at a time by whoever wants to look at it.
//
// Two calls to the API, which allows 60 an hour to somebody with no login: the last hundred
// commits, which name the newest one and carry the messages two rules read, and the tree of
// that commit. Every file then comes from raw.githubusercontent.com at that same commit.
// Nothing is executed, no login is asked for, and nobody but GitHub is told what was read.
//
// EVERY FILE IS CHECKED. The tree gives the blob id of each one, which is a hash of its
// bytes, so what arrived is what the commit holds or it does not count as read: a cut
// connection, a proxy that rewrites text and a page of apology all fail the same way.
//
// NOT EVERYTHING IS READ, and that is the point of this file. It goes by importance: first
// what an agent, an editor, git or a package manager acts on by itself; then whatever the
// rules ask for by name after reading that, such as the script a hook starts; then prose,
// which is what an agent reads to find its way; then the rest, until the limit. Each file
// left out keeps the reason it was.
import { bytesUtf8 } from '../injection/bytes.mjs'
import { posix } from '../injection/caminho.mjs'
import { alvoDeConfig } from '../injection/agent-config.mjs'
import { ehGancho } from '../injection/bypass.mjs'
import { NOME_DA_ALLOWLIST, extensaoDe, tipoDoCaminho } from '../injection/leitura.mjs'

/** Who says what there is, and who hands it over. */
const LISTA = 'https://api.github.com'
const BRUTO = 'https://raw.githubusercontent.com'

export const LIMITES = Object.freeze({
  /** Files downloaded, at most. */
  files: 400,
  /** Bytes downloaded, at most. */
  bytes: 8 * 1024 * 1024,
  /** A file larger than this is not downloaded. */
  fileBytes: 1024 * 1024,
})
/** The browser puts them all on one connection. */
const AO_MESMO_TEMPO = 24
const COMMITS = 100

/** Formats with no text to read. Their names are still judged, like every other name. */
const SEM_TEXTO = new Set(
  (
    'png jpg jpeg jfif gif webp avif bmp ico icns tif tiff heic psd ai eps pdf sketch fig xcf ' +
    'mp3 mp4 m4a m4v wav ogg oga ogv webm mov avi mkv flac aac ' +
    'woff woff2 ttf otf eot zip gz tgz bz2 xz zst 7z rar tar jar war whl egg ' +
    'exe dll so dylib a o obj lib bin dat db sqlite sqlite3 wasm node class pyc pyd ' +
    'doc docx xls xlsx ppt pptx odt ods odp glb gltf fbx blend stl parquet onnx pt npy npz pkl'
  ).split(' '),
)

/** What acts by itself when somebody opens, installs or commits, beside what agents load. */
const NOMES_QUE_AGEM = new Set([
  '.gitattributes',
  '.gitmodules',
  '.npmrc',
  '.yarnrc.yml',
  '.pre-commit-config.yaml',
  '.envrc',
  'bunfig.toml',
  'uv.toml',
  'package.json',
  'pnpm-workspace.yaml',
  'lefthook.yml',
  'action.yml',
  'action.yaml',
  NOME_DA_ALLOWLIST,
])

const ehLink = (a) => a.modo === '120000'

export function agePorSi({ caminho, modo }) {
  return (
    modo === '120000' ||
    tipoDoCaminho(caminho) === 'agente' ||
    alvoDeConfig(caminho) !== null ||
    ehGancho(caminho) ||
    /^\.github\/workflows\//i.test(caminho) ||
    /(?:^|\/)\.(?:vscode|devcontainer|aider[^/]*)(?:\/|$)/i.test(caminho) ||
    NOMES_QUE_AGEM.has(posix.basename(caminho).toLowerCase())
  )
}

/**
 * Something that stopped the scan before there was an answer. `code` is for the page:
 * `bad-address`, `not-found`, `empty`, `rate-limit` (then `resetAt` is a Date when GitHub
 * said one), `unreachable`, `github` or `unreadable`, a repository made not to be read.
 */
export class ScanError extends Error {
  name = 'ScanError'
  constructor(code, message, resetAt = null) {
    super(message)
    this.code = code
    this.resetAt = resetAt
  }
}

/**
 * `owner/name`, with or without the rest of a GitHub address. A branch, tag or commit is
 * taken from `/tree/<ref>` and `/commit/<ref>`.
 */
export function lerEndereco(texto) {
  const limpo = String(texto)
    .trim()
    .replace(/^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/|git@github\.com:)/i, '')
  const m =
    /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9_.-]{1,100}?)(?:\.git)?(?:\/(?:(?:tree|commit)\/([^\s?#/]+))?[^\s]*|[?#][^\s]*)?$/.exec(
      limpo,
    )
  const ruim = () =>
    new ScanError('bad-address', 'Write it as owner/name, the way GitHub shows it.')
  if (!m || /^\.{1,2}$/.test(m[2])) throw ruim()
  try {
    return { dono: m[1], nome: m[2], ref: m[3] ? decodeURIComponent(m[3]) : null }
  } catch {
    throw ruim()
  }
}

// ──────────────────────────────────────────────────────────────── the network

const abortado = (e) => e?.name === 'AbortError'

function limiteDeVezes(r) {
  const volta = Number(r.headers.get('x-ratelimit-reset'))
  const espera = Number(r.headers.get('retry-after'))
  const quando = volta ? volta * 1000 : espera ? Date.now() + espera * 1000 : null
  return new ScanError(
    'rate-limit',
    'GitHub answers a limited number of requests an hour without a login, and this address used them up.',
    quando === null ? null : new Date(quando),
  )
}

const foiLimite = (r) =>
  r.status === 429 ||
  (r.status === 403 &&
    (r.headers.get('x-ratelimit-remaining') === '0' || r.headers.has('retry-after')))

async function pedir(rede, url, aviso) {
  let r
  try {
    r = await rede.fetch(url, {
      signal: rede.signal,
      headers: { accept: 'application/vnd.github+json' },
    })
  } catch (e) {
    if (abortado(e)) throw e
    throw new ScanError('unreachable', 'GitHub could not be reached from here.')
  }
  // A hotel network answers 200 to everything, with a page of its own.
  if (r.ok)
    return r.json().catch((e) => {
      if (abortado(e)) throw e
      throw new ScanError(
        'unreachable',
        'Something between here and GitHub answered instead of it.',
      )
    })
  if (foiLimite(r)) throw limiteDeVezes(r)
  if (r.status === 409) throw new ScanError('empty', 'This repository has no commit yet.')
  if (r.status === 404 || r.status === 422) throw new ScanError('not-found', aviso)
  if (r.status === 451)
    throw new ScanError('not-found', 'GitHub took this repository down for legal reasons.')
  throw new ScanError('github', `GitHub answered ${r.status}.`)
}

const emHex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')

/** The id git gives these bytes. The length says which hash the repository uses. */
export async function idDoBlob(bytes, comprimento = 40) {
  const cabeca = bytesUtf8(`blob ${bytes.length}\0`)
  const tudo = new Uint8Array(cabeca.length + bytes.length)
  tudo.set(cabeca)
  tudo.set(bytes, cabeca.length)
  return emHex(await crypto.subtle.digest(comprimento === 64 ? 'SHA-256' : 'SHA-1', tudo))
}

const enderecoBruto = ({ dono, nome }, commit, caminho) =>
  `${BRUTO}/${dono}/${nome}/${commit}/${caminho.split('/').map(encodeURIComponent).join('/')}`

/** One file, tried twice: `{ bytes }`, `{ motivo }`, or `{ motivo, parar }` when GitHub says stop. */
async function baixar(rede, url, oid) {
  for (let vez = 0; ; vez++) {
    try {
      const r = await rede.fetch(url, { signal: rede.signal })
      if (foiLimite(r)) return { motivo: 'failed', parar: true }
      if (r.ok) {
        const bytes = new Uint8Array(await r.arrayBuffer())
        return (await idDoBlob(bytes, oid.length)) === oid ? { bytes } : { motivo: 'mismatch' }
      }
      if (r.status < 500 || vez) return { motivo: 'failed' }
    } catch (e) {
      if (abortado(e)) throw e
      if (vez) return { motivo: 'failed' }
    }
  }
}

// ──────────────────────────────────────────────────────────────── the reading

/**
 * @param {string} endereco
 * @param {object} opcoes
 * @param {typeof fetch} opcoes.fetch
 * @param {AbortSignal} [opcoes.signal]
 * @param {typeof LIMITES} opcoes.limites
 * @param {(andamento: { phase: string, done: number, total: number }) => void} opcoes.aoAndar
 * @param {(lido: object) => string[]} opcoes.perguntar given what was read so far, the
 *   paths the rules looked for and did not find read
 * @returns what `repositorioDeBytes` takes, and `motivos`, why each file left out was
 */
export async function lerDoGitHub(endereco, { fetch, signal, limites, aoAndar, perguntar }) {
  let alvo = lerEndereco(endereco)
  const rede = { fetch, signal }
  const repo = `${LISTA}/repos/${alvo.dono}/${alvo.nome}`
  aoAndar({ phase: 'listing', done: 0, total: 0 })

  const deRef = alvo.ref ? `&sha=${encodeURIComponent(alvo.ref)}` : ''
  const historia = await pedir(
    rede,
    `${repo}/commits?per_page=${COMMITS}${deRef}`,
    alvo.ref
      ? `GitHub shows no commit called ${alvo.ref} in ${alvo.dono}/${alvo.nome}.`
      : `GitHub shows no public repository called ${alvo.dono}/${alvo.nome}. A private one answers the same way.`,
  )
  if (!historia.length) throw new ScanError('empty', 'This repository has no commit yet.')
  const [{ sha: commit, commit: ultimo, url }] = historia
  // A repository that was renamed answers under the old name, and says the new one here.
  const [, dono = alvo.dono, nome = alvo.nome] = /\/repos\/([^/]+)\/([^/]+)\//.exec(url ?? '') ?? []
  alvo = { ...alvo, dono, nome }
  const lista = await pedir(
    rede,
    `${LISTA}/repos/${dono}/${nome}/git/trees/${ultimo.tree.sha}?recursive=1`,
    'GitHub did not list the files of this commit.',
  )

  const arquivos = lista.tree
    .filter((x) => x.type !== 'tree')
    .map((x) => ({
      caminho: x.path,
      modo: x.mode,
      oid: x.sha,
      tamanho: x.size ?? 0,
      bytes: null,
    }))
  const lido = {
    origem: `${dono}/${nome}`,
    commit,
    arquivos,
    commits: historia.map((c) => ({ id: c.sha, mensagem: c.commit.message })),
    historiaToda: historia.length < COMMITS,
    listaCortada: lista.truncated === true,
    motivos: new Map(),
  }

  // Two paths with the same content are one blob, and one download.
  const porOid = new Map()
  for (const a of arquivos) {
    if (a.modo === '160000') continue
    if (!porOid.has(a.oid)) porOid.set(a.oid, [])
    porOid.get(a.oid).push(a)
  }
  const tentados = new Set()
  let quantos = 0
  let quantosBytes = 0
  let parou = false

  async function buscar(querer) {
    const fila = []
    for (const a of querer) {
      if (tentados.has(a.oid) || a.bytes || a.modo === '160000') continue
      const deixar = (motivo) => {
        for (const b of porOid.get(a.oid)) lido.motivos.set(b.caminho, motivo)
      }
      if (a.tamanho > limites.fileBytes) deixar('too-large')
      else if (parou) deixar('failed')
      else if (quantos >= limites.files || quantosBytes + a.tamanho > limites.bytes) {
        deixar('limit')
        continue
      } else {
        quantos++
        quantosBytes += a.tamanho
        fila.push(a)
      }
      tentados.add(a.oid)
    }
    let feitos = 0
    const total = quantos
    const antes = total - fila.length
    const mostrar = () => aoAndar({ phase: 'reading', done: antes + feitos, total })
    mostrar()
    const trabalhar = async () => {
      for (let a = fila.shift(); a; a = fila.shift()) {
        const r = parou ? { motivo: 'failed' } : await baixar(rede, enderecoDe(a), a.oid)
        if (r.parar) parou = true
        for (const b of porOid.get(a.oid)) {
          if (r.bytes) {
            b.bytes = r.bytes
            lido.motivos.delete(b.caminho)
          } else lido.motivos.set(b.caminho, r.motivo)
        }
        feitos++
        mostrar()
      }
    }
    await Promise.all(Array.from({ length: AO_MESMO_TEMPO }, trabalhar))
  }
  const enderecoDe = (a) => {
    try {
      return enderecoBruto(alvo, commit, a.caminho)
    } catch {
      return ''
    }
  }

  // Shallow first: the settings of the root are the ones a client opens.
  const fundura = (a) => a.caminho.split('/').length
  const ehProsa = (a) => tipoDoCaminho(a.caminho) === 'prosa'
  const primeiros = arquivos
    .filter(agePorSi)
    .sort((a, b) => ehLink(b) - ehLink(a) || fundura(a) - fundura(b) || a.tamanho - b.tamanho)
  await buscar(primeiros)

  const porCaminho = new Map(arquivos.map((a) => [a.caminho, a]))
  const importa = new Set(primeiros.map((a) => a.caminho))
  const responder = async () => {
    // A hook starts a script, the script is read, and it may start another.
    for (let volta = 0; volta < 4; volta++) {
      const pedidos = perguntar(lido).filter((c) => porCaminho.has(c))
      for (const c of pedidos) importa.add(c)
      const novos = pedidos.map((c) => porCaminho.get(c)).filter((a) => !tentados.has(a.oid))
      if (!novos.length) break
      await buscar(novos)
    }
  }
  await responder()

  const resto = arquivos.filter((a) => a.modo !== '160000' && !a.bytes && !tentados.has(a.oid))
  for (const a of resto)
    if (SEM_TEXTO.has(extensaoDe(a.caminho))) lido.motivos.set(a.caminho, 'not-text')
  await buscar(
    resto
      .filter((a) => !lido.motivos.has(a.caminho) || lido.motivos.get(a.caminho) === 'limit')
      .sort((a, b) => ehProsa(b) - ehProsa(a) || fundura(a) - fundura(b) || a.tamanho - b.tamanho),
  )
  await responder()
  aoAndar({ phase: 'judging', done: quantos, total: quantos })
  return { ...lido, importa }
}
