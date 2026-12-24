// reader — what the injection rules read, and how: the INDEX, never the disk.
//
// WHY ITS OWN READER. rebar-check's lerRepo was measured against the attacks
// these rules exist for, and lost on each one. It reads the disk
// (rebar-check/index.mjs:125), so an index that differs from the working copy
// goes through. It honors .rebarignore, and a two-line .rebarignore hid
// .github/workflows. It trims git output, which dropped a trailing U+FEFF from
// a commit message. And git's own defaults hide more: a directory symlink named
// `.claude` makes `.claude/settings.json` vanish from ls-files, `git replace`
// hands cat-file a clean substitute blob, and a UTF-32LE BOM read as UTF-16LE
// comes out as NUL-laced noise.
//
// So this file reads stage-0 index entries (ls-files -s -z + cat-file), with
// replace objects off, no optional locks, no fsmonitor and no path quoting,
// decodes by BOM (UTF-32 before UTF-16), resolves and mounts symlinks, and
// honors no exemption of any kind: no proof roots, no template roots, no
// .rebarignore. What it cannot read, it says, per entry.
//
// What it opens is judged in `leitura.mjs`, which knows nothing of git. Importing THIS
// file is what makes a path a target there: it installs itself as the reader of paths, and
// exports everything `leitura.mjs` does, so one import is enough on Node.

import { spawnSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { escaparSaida } from '../texto-seguro.mjs'
import { NUL, ehUtf8, textoUtf8 } from './bytes.mjs'
import {
  ATRIBUTOS_LIDOS,
  ATRIBUTOS_NEUTROS,
  LIMITE_DE_BLOB,
  anotarAtributo,
  aparar,
  decodificarBlob,
  indiceVazio,
  instalarLeitor,
  instalarRecursos,
  montarIndice,
} from './leitura.mjs'

export * from './leitura.mjs'

// ─────────────────────────────────────────────────────────────────────── git

const PREFIXO_GIT = ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false']
const ambienteGit = () => ({ ...process.env, GIT_NO_REPLACE_OBJECTS: '1', GIT_OPTIONAL_LOCKS: '0' })

/**
 * One git call with the target as cwd. stderr is captured and never inherited:
 * the proofs runner reads any byte on this process's stderr as "the checker
 * died". A non-zero exit throws, and the executor turns that into quebrou.
 */
function git(dir, argumentos, { entrada, aceitar = [0], ambiente } = {}) {
  const r = spawnSync('git', [...PREFIXO_GIT, ...argumentos], {
    cwd: dir,
    encoding: 'buffer',
    maxBuffer: 1 << 30,
    windowsHide: true,
    env: ambiente || ambienteGit(),
    // A string input would be encoded with `encoding`, and 'buffer' is not a
    // text encoding: Node throws ERR_UNKNOWN_ENCODING (measured).
    input: typeof entrada === 'string' ? Buffer.from(entrada, 'utf8') : entrada,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  if (r.error) throw new Error(`git ${argumentos[0]} did not run: ${r.error.message}`)
  if (!aceitar.includes(r.status)) {
    const linha = String(r.stderr || '')
      .split('\n')
      .find((l) => l.trim())
    throw new Error(
      `git ${argumentos.join(' ')} exited ${r.status}: ${escaparSaida((linha || '').trim(), { limite: 200 })}`,
    )
  }
  return r
}

/** Splits a buffer on NUL, keeping empty fields. */
function partirPorNul(buffer) {
  const partes = []
  let inicio = 0
  for (let k = buffer.indexOf(0); k !== -1; k = buffer.indexOf(0, inicio)) {
    partes.push(buffer.subarray(inicio, k))
    inicio = k + 1
  }
  partes.push(buffer.subarray(inicio))
  return partes
}

const MEMORIA_DE_REPOSITORIO = new Map()

/**
 * True only when `dir` is outside any work tree. The message is matched in the
 * C locale; "dubious ownership" and every other failure throw instead, so a
 * CI checkout that git refuses never reads as "nothing tracked".
 */
function foraDeRepositorio(dir) {
  if (MEMORIA_DE_REPOSITORIO.has(dir)) return MEMORIA_DE_REPOSITORIO.get(dir)
  const r = git(dir, ['rev-parse', '--is-inside-work-tree'], {
    aceitar: [0, 128],
    ambiente: { ...ambienteGit(), LC_ALL: 'C', LANGUAGE: 'C' },
  })
  let fora
  if (r.status === 0) fora = String(r.stdout).trim() !== 'true'
  else if (/not a git repository/i.test(String(r.stderr))) fora = true
  else {
    const linha = String(r.stderr).split('\n')[0].trim()
    throw new Error(`git rev-parse exited 128: ${escaparSaida(linha, { limite: 200 })}`)
  }
  MEMORIA_DE_REPOSITORIO.set(dir, fora)
  return fora
}

// ─────────────────────────────────────────────────────────────── the index

/** Bytes of blob content per `cat-file --batch` call. */
const LOTE_DE_BYTES = 64 * 1024 * 1024

const MEMORIA_DO_INDICE = new Map()

function indiceDoGit(dir, { semMemoria = false } = {}) {
  const chave = resolve(dir)
  if (!semMemoria && MEMORIA_DO_INDICE.has(chave)) return MEMORIA_DO_INDICE.get(chave)()
  if (semMemoria) MEMORIA_DE_REPOSITORIO.delete(chave)
  // A failure is kept as well: every rule asks, and reading it again would fail again.
  let responder
  try {
    const indice = lerDoGit(chave)
    responder = () => indice
  } catch (e) {
    responder = () => {
      throw e
    }
  }
  MEMORIA_DO_INDICE.set(chave, responder)
  return responder()
}

/** The index of git, raw: what it tracks, then every blob once. */
function lerDoGit(dir) {
  if (foraDeRepositorio(dir)) return indiceVazio(true)
  const registros = []
  const gitlinks = []
  for (const registro of partirPorNul(git(dir, ['ls-files', '-s', '-z']).stdout)) {
    if (registro.length === 0) continue
    const tab = registro.indexOf(0x09)
    if (tab === -1) throw new Error('git ls-files -s printed a record without a tab')
    const [modo, oid, estagio] = registro.toString('latin1', 0, tab).split(' ')
    const bytesDoCaminho = registro.subarray(tab + 1)
    const caminho = textoUtf8(bytesDoCaminho)
    if (estagio !== '0') {
      throw new Error(
        `unmerged index: ${escaparSaida(caminho)} is at stage ${estagio}; finish the merge before auditing`,
      )
    }
    if (modo === '160000') gitlinks.push({ caminho, oid })
    else registros.push({ caminho, modo, oid, nomeUtf8Invalido: !ehUtf8(bytesDoCaminho, caminho) })
  }
  return montarIndice({
    registros,
    gitlinks,
    blobs: lerBlobs(dir, [...new Set(registros.map((e) => e.oid))]),
    lerAtributos: (caminhos) => atributosDoGit(dir, caminhos),
  })
}

function lerBlobs(dir, oids) {
  const blobs = new Map()
  if (oids.length === 0) return blobs
  const verificacao = git(dir, ['cat-file', '--batch-check'], { entrada: `${oids.join('\n')}\n` })
  for (const linha of verificacao.stdout.toString('latin1').split('\n')) {
    if (!linha) continue
    const partes = linha.split(' ')
    if (partes[1] === 'missing') {
      blobs.set(partes[0], { tamanho: 0, bytes: null, ausente: true, truncado: false })
      continue
    }
    if (partes.length !== 3 || partes[1] !== 'blob') {
      throw new Error(
        `git cat-file --batch-check: an index entry is not a blob (${escaparSaida(linha)})`,
      )
    }
    blobs.set(partes[0], {
      tamanho: Number(partes[2]),
      bytes: null,
      ausente: false,
      truncado: false,
    })
  }

  let lote = []
  let bytesDoLote = 0
  const despejar = () => {
    if (lote.length === 0) return
    const saida = git(dir, ['cat-file', '--batch'], { entrada: `${lote.join('\n')}\n` }).stdout
    let p = 0
    while (p < saida.length) {
      const fimDoCabecalho = saida.indexOf(0x0a, p)
      if (fimDoCabecalho === -1) break
      const cabecalho = saida.toString('latin1', p, fimDoCabecalho).split(' ')
      p = fimDoCabecalho + 1
      const blob = blobs.get(cabecalho[0])
      if (!blob)
        throw new Error('git cat-file --batch answered for an object it was not asked about')
      if (cabecalho[1] === 'missing') {
        blob.ausente = true
        continue
      }
      const tamanho = Number(cabecalho[2])
      blob.bytes = saida.subarray(p, p + tamanho)
      p += tamanho + 1 // git closes each blob with one extra LF
    }
    for (const oid of lote) {
      const blob = blobs.get(oid)
      if (!blob.ausente && blob.bytes === null)
        throw new Error(`git cat-file --batch did not return ${oid}`)
    }
    lote = []
    bytesDoLote = 0
  }

  for (const [oid, blob] of blobs) {
    if (blob.ausente) continue
    if (blob.tamanho > LIMITE_DE_BLOB) {
      blob.bytes = lerTruncado(dir, oid)
      blob.truncado = true
      continue
    }
    if (bytesDoLote + blob.tamanho > LOTE_DE_BYTES) despejar()
    lote.push(oid)
    bytesDoLote += blob.tamanho
  }
  despejar()
  return blobs
}

/**
 * A blob over the ceiling is read on its own and cut. spawnSync with maxBuffer
 * blown kills git and still hands over what it read: scan-secret measured a
 * 1 MiB ceiling against a 5 MiB blob returning 1,114,112 bytes, beginning
 * intact. Memory stays bounded by the ceiling, not by the blob.
 */
function lerTruncado(dir, oid) {
  const r = spawnSync('git', [...PREFIXO_GIT, 'cat-file', 'blob', oid], {
    cwd: dir,
    encoding: 'buffer',
    maxBuffer: LIMITE_DE_BLOB,
    windowsHide: true,
    env: ambienteGit(),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const saida = Buffer.isBuffer(r.stdout) ? r.stdout : Buffer.alloc(0)
  if (saida.length < LIMITE_DE_BLOB) {
    throw new Error(`git cat-file blob ${oid} returned ${saida.length} bytes of a blob over 8 MiB`)
  }
  return aparar(saida)
}

/**
 * What `.gitattributes` says of each path, from the INDEX.
 *
 * Asked twice, as a case-sensitive and as a case-insensitive checkout, and
 * united. git matches .gitattributes patterns ignoring case when
 * core.ignorecase is true, which clone sets on Windows and macOS and leaves
 * false on Linux, and the target's own config decided which one this read.
 * Measured: `agents.md working-tree-encoding=UTF-16LE` over a tracked
 * AGENTS.md passed every rule on a Linux-style clone, while a Windows
 * checkout wrote the ASCII line that starts an agent CLI with approval off.
 * A command-line -c overrides the repository config for check-attr.
 */
function atributosDoGit(dir, caminhos) {
  const saida = new Map()
  const entrada = Buffer.from(caminhos.map((c) => c + NUL).join(''), 'utf8')
  for (const ignorarCaixa of ['false', 'true']) {
    const opcoes = [
      '-c',
      `core.ignorecase=${ignorarCaixa}`,
      'check-attr',
      '-z',
      '--cached',
      '--stdin',
    ]
    const campos = partirPorNul(git(dir, [...opcoes, ...ATRIBUTOS_LIDOS], { entrada }).stdout).map(
      textoUtf8,
    )
    for (let k = 0; k + 2 < campos.length; k += 3) {
      const [caminho, atributo, info] = [campos[k], campos[k + 1], campos[k + 2]]
      if (!saida.has(caminho)) saida.set(caminho, ATRIBUTOS_NEUTROS())
      anotarAtributo(saida.get(caminho), atributo, info)
    }
  }
  return saida
}

// ────────────────────────────────────────────────────────────── the remote

/**
 * The `owner/name` a clone's origin remote names, or null: the value GitHub
 * gives `github.repository` when this clone is where the workflow runs.
 * actions/checkout sets origin to the repository the run belongs to, and a fork
 * or a copy has its own. Read from the local config, not the index: nothing a
 * commit carries can set it. Any git failure is null (unknown), never a throw.
 */
function origemDoGit(dir) {
  let r
  try {
    r = git(dir, ['config', '--get', 'remote.origin.url'], { aceitar: [0, 1] })
  } catch {
    return null
  }
  if (r.status !== 0) return null
  const url = String(r.stdout)
    .trim()
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '')
  const m = /[/:]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(url)
  return m ? `${m[1]}/${m[2]}` : null
}

// ─────────────────────────────────────────────────────────────────── commits

const MEMORIA_DE_COMMITS = new Map()

function commitsDoGit(dir, { semMemoria = false } = {}) {
  const chave = resolve(dir)
  if (!semMemoria && MEMORIA_DE_COMMITS.has(chave)) return MEMORIA_DE_COMMITS.get(chave)
  if (semMemoria) MEMORIA_DE_REPOSITORIO.delete(chave)
  let commits = []
  if (!foraDeRepositorio(chave)) {
    const cabeca = git(chave, ['rev-parse', '--verify', '-q', 'HEAD'], { aceitar: [0, 1] })
    if (cabeca.status === 0) {
      // Raw: no trim anywhere. JS trim removes U+FEFF, which is how rebar-check
      // lost a trailing one (measured). `tformat` ends every record with LF,
      // so each id after the first starts with exactly that one LF.
      const saida = git(chave, [
        '-c',
        'i18n.logOutputEncoding=UTF-8',
        'log',
        '--no-show-signature',
        '--format=%H%x00%B%x00',
        'HEAD',
      ]).stdout
      const partes = partirPorNul(saida)
      for (let k = 0; k + 1 < partes.length; k += 2) {
        let id = partes[k].toString('latin1')
        if (id.startsWith('\n')) id = id.slice(1)
        if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id)) {
          throw new Error('git log printed a record that does not start with a commit id')
        }
        const bytes = partes[k + 1]
        commits.push({
          id,
          mensagem: textoUtf8(bytes),
          codificacao: ehUtf8(bytes) ? 'utf-8' : 'utf-8-invalido',
        })
      }
    }
  }
  MEMORIA_DE_COMMITS.set(chave, commits)
  return commits
}

// ─────────────────────────────────────────────────────────── the parent commit

const MEMORIA_DO_PAI = new Map()

/**
 * The first parent of HEAD, read like the index: blob entries of
 * `git ls-tree -r -z HEAD^1` whose path passes `filtro`, their bytes from the
 * same batched cat-file, decoded by BOM. The paths are relative to `dir`, the
 * frame ls-files uses, so a path means the same file in both reads.
 *
 * WHY THE FIRST PARENT AND NOT A RANGE. rebar-security takes no range input, and
 * on a pull request actions/checkout checks out the merge commit, whose first
 * parent is the base branch, so HEAD^1 -> index is the diff of the pull request.
 * Measured: `rev-parse --verify -q HEAD^1^{commit}` exits 1 on an unborn branch
 * and on a root commit, and 0 on a child. A shallow clone cut at HEAD has no
 * parent object either, and gets null too: the half of a rule that needs the
 * parent is then not evaluated, which the security README lists as a limit.
 *
 * Only the listing is memoized per resolved dir; blobs are read per call, for
 * the paths that call asks about.
 */
function paiDoGit(dir, filtro, { semMemoria = false } = {}) {
  const chave = resolve(dir)
  if (semMemoria) {
    MEMORIA_DO_PAI.delete(chave)
    MEMORIA_DE_REPOSITORIO.delete(chave)
  }
  let listagem = MEMORIA_DO_PAI.get(chave)
  if (listagem === undefined) {
    listagem = null
    if (!foraDeRepositorio(chave)) {
      const pai = git(chave, ['rev-parse', '--verify', '-q', 'HEAD^1^{commit}'], {
        aceitar: [0, 1],
      })
      if (pai.status === 0) {
        const id = String(pai.stdout).trim()
        listagem = []
        for (const registro of partirPorNul(git(chave, ['ls-tree', '-r', '-z', id]).stdout)) {
          if (registro.length === 0) continue
          const tab = registro.indexOf(0x09)
          if (tab === -1) throw new Error('git ls-tree printed a record without a tab')
          const [modo, tipo, oid] = registro.toString('latin1', 0, tab).split(' ')
          if (tipo !== 'blob' || modo === '120000') continue
          listagem.push({ caminho: textoUtf8(registro.subarray(tab + 1)), oid })
        }
      }
    }
    MEMORIA_DO_PAI.set(chave, listagem)
  }
  if (listagem === null) return null
  const escolhidos = listagem.filter((x) => filtro(x.caminho))
  const blobs = lerBlobs(chave, [...new Set(escolhidos.map((x) => x.oid))])
  const saida = new Map()
  for (const { caminho, oid } of escolhidos) {
    const blob = blobs.get(oid)
    if (!blob || blob.ausente || blob.bytes === null) {
      saida.set(caminho, { oid, texto: null, codificacao: 'utf-8' })
      continue
    }
    const d = decodificarBlob(blob.bytes)
    saida.set(caminho, { oid, texto: d.texto, codificacao: d.codificacao })
  }
  return saida
}

// ─────────────────────────────────────────────────────────────── installed

const REBAR = new URL('../../../', import.meta.url)

instalarRecursos((nome) => readFileSync(nome instanceof URL ? nome : new URL(nome, REBAR), 'utf8'))
instalarLeitor({
  lerIndice: indiceDoGit,
  lerCommits: commitsDoGit,
  lerDoPai: paiDoGit,
  repositorioDeOrigem: origemDoGit,
  existeNoDisco(dir, nome) {
    try {
      return Boolean(lstatSync(join(resolve(dir), nome), { throwIfNoEntry: false }))
    } catch {
      return false
    }
  },
})
