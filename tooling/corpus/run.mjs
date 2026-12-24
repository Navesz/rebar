#!/usr/bin/env node
// corpus — the two rulers over 20 public repositories, each at one commit.
//
// WHY IT EXISTS. A proof case shows a rule doing what its author thought of. Every false
// alarm this project fixed in 2026 came from somewhere else: a repository somebody ran it
// on. Those repositories are here now, pinned, with the verdict each rule should give, so
// a change to a rule is measured against code nobody wrote for it.
//
// WHAT IS WRITTEN DOWN. `corpus.json` holds the outcome of every rule on every
// repository and, for each deterministic failure, whether a person who opened the file
// agrees with it. A wrong accusation stays in the table, labelled false: a corpus
// trimmed until it looks clean measures nothing.
//
//   node tooling/corpus/run.mjs                     clone what is missing, run, compare
//   node tooling/corpus/run.mjs --only=<owner/repo> one repository
//   node tooling/corpus/run.mjs --dir=<folder>      where the clones go (default: temp)
//   node tooling/corpus/run.mjs --record            write what the rulers say today
//   node tooling/corpus/run.mjs --table             rewrite the table in README.md
//   node tooling/corpus/run.mjs --check             the file and the table, no network
//
// It needs the network and about 300 MB, so the gate runs only `--check`. The `corpus`
// workflow runs the rest when a rule changes.
//
// Nothing in a cloned repository is executed: git writes the files, with hooks and
// filters off, and the rulers read them.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { REGRAS as DO_CHECK } from '../rebar-check/index.mjs'
import { PALAVRAS_DA_CASA } from '../report/proofs/portugues.mjs'
import { REGRAS as DA_SEGURANCA } from '../security/index.mjs'

const AQUI = dirname(fileURLToPath(import.meta.url))
const ARQUIVO = join(AQUI, 'corpus.json')
const LEIAME = join(AQUI, 'README.md')
const REGUAS = {
  'rebar-check': { programa: join(AQUI, '..', 'rebar-check', 'index.mjs'), regras: DO_CHECK },
  'rebar-security': { programa: join(AQUI, '..', 'security', 'index.mjs'), regras: DA_SEGURANCA },
}
const DESFECHOS = ['passed', 'warned', 'failed', 'not-applicable', 'broke']
const ROTULOS = ['true', 'false']

export const lerCorpus = () => JSON.parse(readFileSync(ARQUIVO, 'utf8'))

// ─────────────────────────────────────────────────────────────── the clones

function git(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true })
  if (r.error || r.status !== 0)
    throw new Error(
      `git ${args[0]}: ${(r.stderr || r.error?.message || '').trim().split('\n').pop()}`,
    )
  return r.stdout.trim()
}

/**
 * The repository at its commit, with its parent and no other history: two rules read the
 * parent, and a verdict must not depend on how much history a machine happened to fetch.
 * Line endings and links are pinned for the same reason.
 */
function clonar({ repo, commit }, base, profundidade) {
  const dir = join(base, repo.replace('/', '__'))
  if (existsSync(join(dir, '.git')) && ondeEsta(dir) === commit) return dir
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q')
  for (const [chave, valor] of [
    ['core.autocrlf', 'false'],
    ['core.symlinks', 'false'],
    ['core.longpaths', 'true'],
    ['core.hooksPath', '/dev/null'],
    ['remote.origin.url', `https://github.com/${repo}.git`],
  ])
    git(dir, 'config', chave, valor)
  git(dir, 'fetch', '-q', '--no-tags', `--depth=${profundidade}`, 'origin', commit)
  git(dir, 'checkout', '-q', '--force', '--detach', commit)
  return dir
}

function ondeEsta(dir) {
  try {
    return git(dir, 'rev-parse', '--verify', 'HEAD')
  } catch {
    return null
  }
}

// ─────────────────────────────────────────────────────────────── one repository

/** What each rule did, and how many places it failed in. */
function medir(dir, regua) {
  const r = spawnSync(process.execPath, [REGUAS[regua].programa, '--json=v2', dir], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, GITHUB_ACTIONS: '' },
  })
  if (r.error || ![0, 1, 127].includes(r.status))
    throw new Error(`${regua}: ${(r.stderr || r.error?.message || `exit ${r.status}`).trim()}`)
  const [repositorio] = JSON.parse(r.stdout).repositories
  const desfechos = {}
  const falhas = []
  for (const x of repositorio.rules) {
    const graves = x.findings.filter((a) => a.severity === 'error')
    desfechos[x.id] =
      x.state === 'failed'
        ? graves.length
          ? 'failed'
          : 'warned'
        : x.state === 'passed' && x.findings.length
          ? 'warned'
          : x.state
    if (graves.length)
      falhas.push({
        ruler: regua,
        rule: x.id,
        places: graves.length,
        sample: graves.slice(0, 5).map(lugar),
      })
  }
  return { desfechos, falhas }
}

/**
 * The report itself, on the three repositories it was designed against. A layout test
 * holds a sample; this holds what a stranger sees: English, no line wider than the report
 * unless it is a place, a place or a file to write under every failure, and on ky, the
 * shortest of them, one screen.
 */
const ROSTO = { 'sindresorhus/ky': 40, 'simonw/llm': 60, 'anthropics/claude-code-action': 100 }

function defeitosDoRosto(repo, dir) {
  if (!ROSTO[repo]) return []
  const saida = []
  for (const regua of Object.keys(REGUAS)) {
    const { stdout } = spawnSync(process.execPath, [REGUAS[regua].programa, '.'], {
      cwd: dir,
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, GITHUB_ACTIONS: '', NO_COLOR: '1', COLUMNS: '100' },
    })
    const linhas = stdout.trimEnd().split('\n')
    const diz = (s) => saida.push(`${regua} report: ${s}`)
    if (linhas.length > ROSTO[repo]) diz(`${linhas.length} lines, over ${ROSTO[repo]}`)
    for (const l of linhas) {
      const nossa = PALAVRAS_DA_CASA.exec(l)
      if (nossa) diz(`"${nossa[0]}" in: ${l}`)
      if ([...l].length > 100 && !/^ {2}\S+$/.test(l)) diz(`wider than 100 columns: ${l}`)
    }
    for (const bloco of stdout.split('\n\n').filter((b) => b.startsWith('✗ ')))
      if (!/^ {2}\S+:\d+/m.test(bloco) && !/^✗ \S+ +no /.test(bloco))
        diz(`a failure with no place: ${bloco.split('\n')[0]}`)
  }
  return saida
}

const lugar = (a) =>
  a.path === null
    ? a.commit
      ? `commit ${a.commit.slice(0, 12)}`
      : 'the repository'
    : `${a.path}${a.line ? `:${a.line}` : ''}`

/** The outcomes grouped, so the file reads as "these passed, these did not apply". */
function agrupar(desfechos) {
  const saida = {}
  for (const d of DESFECHOS) {
    const ids = Object.keys(desfechos).filter((id) => desfechos[id] === d)
    if (ids.length) saida[d] = ids
  }
  return saida
}

const desagrupar = (grupos) =>
  Object.fromEntries(Object.entries(grupos).flatMap(([d, ids]) => ids.map((id) => [id, d])))

/** The lines that say how a measurement differs from what is written down. */
export function comparar(entrada, medido) {
  const linhas = []
  for (const [regua, { desfechos, falhas }] of Object.entries(medido)) {
    const esperado = desagrupar(entrada.expected?.[regua] ?? {})
    for (const id of new Set([...Object.keys(esperado), ...Object.keys(desfechos)])) {
      if (esperado[id] !== desfechos[id])
        linhas.push(
          `${regua} ${id}: expected ${esperado[id] ?? 'nothing'}, got ${desfechos[id] ?? 'nothing'}`,
        )
    }
    for (const f of falhas) {
      const antes = lugaresDe(entrada, regua, f.rule)
      if (esperado[f.rule] === 'failed' && antes !== f.places)
        linhas.push(
          `${regua} ${f.rule}: expected ${antes} place(s), got ${f.places} — ${f.sample.join(', ')}`,
        )
    }
  }
  return linhas
}

const lugaresDe = (entrada, regua, regra) =>
  (entrada.failures ?? [])
    .filter((f) => f.ruler === regua && f.rule === regra)
    .reduce((n, f) => n + f.places, 0)

// ─────────────────────────────────────────────────────────────── the table

/** Per rule: how many repositories and places it failed, and what a person made of them. */
export function contas(corpus) {
  const linhas = new Map()
  for (const r of corpus.repositories)
    for (const f of r.failures ?? []) {
      const chave = `${f.ruler} ${f.rule}`
      const l = linhas.get(chave) ?? {
        regua: f.ruler,
        regra: f.rule,
        todos: new Set(),
        errados: new Set(),
        deProposito: new Set(),
      }
      l.todos.add(r.repo)
      if (f.label === 'false') l.errados.add(r.repo)
      else if (f.onPurpose) l.deProposito.add(r.repo)
      linhas.set(chave, l)
    }
  return [...linhas.values()].sort(
    (a, b) =>
      b.regua.localeCompare(a.regua) ||
      b.errados.size - a.errados.size ||
      a.regra.localeCompare(b.regra),
  )
}

const INICIO = '<!-- corpus:begin — generated by `node tooling/corpus/run.mjs --table` -->'
const FIM = '<!-- corpus:end -->'
const soma = (lista, f) => lista.reduce((n, x) => n + f(x), 0)

/** The generated part of README.md: the totals, a row per rule, and the wrong ones named. */
export function tabela(corpus) {
  const linhas = contas(corpus)
  const doTipo = (x) => x.classe === 'determinística'
  const vereditos = soma(corpus.repositories, (r) =>
    soma(Object.entries(REGUAS), ([regua, { regras }]) => {
      const esperado = desagrupar(r.expected[regua])
      return regras.filter((x) => doTipo(x) && esperado[x.id] !== 'not-applicable').length
    }),
  )
  const saemEmZero = corpus.repositories.filter((r) => !r.expected['rebar-security'].failed).length
  const saida = [
    INICIO,
    '',
    `Over ${corpus.repositories.length} repositories the deterministic rules gave ${vereditos} verdicts and ` +
      `failed ${soma(linhas, (l) => l.todos.size)} times. ${soma(linhas, (l) => l.errados.size)} of those were wrong, ` +
      `and ${soma(linhas, (l) => l.deProposito.size)} were right about something the repository put there on ` +
      `purpose, such as a test fixture. \`rebar-security\` exits 0 on ${saemEmZero} of the ${corpus.repositories.length}.`,
    '',
    '| Ruler | Rule | Failed | On purpose | Wrong |',
    '|---|---|---:|---:|---:|',
    ...linhas.map(
      (l) =>
        `| \`${l.regua}\` | \`${l.regra}\` | ${l.todos.size} | ${l.deProposito.size || ''} | ${l.errados.size || ''} |`,
    ),
    '',
    'The numbers are repositories. A deterministic rule with no row failed none of them. A failure',
    'counts as wrong when any place in it is.',
    '',
    '**The wrong ones**',
    '',
  ]
  for (const r of corpus.repositories)
    for (const f of (r.failures ?? []).filter((x) => x.label === 'false'))
      saida.push(
        `- \`${f.rule}\` on ${r.repo}, ${f.places} ${f.places === 1 ? 'place' : 'places'}. ${f.note}`,
      )
  saida.push(
    '',
    '**The repositories**',
    '',
    '| Repository | Commit | Why it is here |',
    '|---|---|---|',
  )
  for (const r of corpus.repositories)
    saida.push(
      `| [${r.repo}](https://github.com/${r.repo}/tree/${r.commit}) | \`${r.commit.slice(0, 7)}\` | ${r.why} |`,
    )
  saida.push('', 'Every judgment, with what was read, is in [corpus.json](corpus.json).', '', FIM)
  return saida.join('\n')
}

/** README.md with its generated part replaced. */
export function comTabela(leiame, corpus) {
  const i = leiame.indexOf(INICIO)
  const j = leiame.indexOf(FIM)
  if (i === -1 || j < i) throw new Error('README.md lost the markers of the generated part')
  return leiame.slice(0, i) + tabela(corpus) + leiame.slice(j + FIM.length)
}

/** What is wrong with the corpus file by itself, without running anything. */
export function defeitos(corpus) {
  const achados = []
  const vistos = new Set()
  for (const r of corpus.repositories) {
    const diz = (s) => achados.push(`${r.repo}: ${s}`)
    if (vistos.has(r.repo)) diz('listed twice')
    vistos.add(r.repo)
    if (!/^[\w.-]+\/[\w.-]+$/.test(r.repo)) diz('not an owner/name')
    if (!/^[0-9a-f]{40}$/.test(r.commit)) diz('not pinned to a full commit')
    if (!r.why) diz('no reason to be here')
    for (const [regua, { regras }] of Object.entries(REGUAS)) {
      const esperado = desagrupar(r.expected?.[regua] ?? {})
      for (const x of regras)
        if (!DESFECHOS.includes(esperado[x.id])) diz(`${regua} ${x.id} has no expected outcome`)
      for (const id of Object.keys(esperado)) {
        if (!regras.some((x) => x.id === id)) diz(`${regua} has no rule ${id}`)
        const rotulos = (r.failures ?? []).filter((f) => f.ruler === regua && f.rule === id)
        if (esperado[id] === 'failed' && !rotulos.length)
          diz(`${regua} ${id} failed and nobody judged it`)
        if (esperado[id] !== 'failed' && rotulos.length)
          diz(`${regua} ${id} is judged and did not fail`)
      }
    }
    for (const f of r.failures ?? []) {
      if (!ROTULOS.includes(f.label)) diz(`${f.rule}: the label is neither true nor false`)
      if (!Number.isInteger(f.places) || f.places < 1) diz(`${f.rule}: no number of places`)
      if (!f.note) diz(`${f.rule}: no note saying what was read`)
      if (f.label === 'false' && f.onPurpose) diz(`${f.rule}: wrong and on purpose at once`)
    }
  }
  return achados
}

// ─────────────────────────────────────────────────────────────── main

function principal(args) {
  const valor = (nome) => args.find((a) => a.startsWith(`--${nome}=`))?.slice(nome.length + 3)
  const conhecidas = /^--(?:record|table|check|only=.+|dir=.+)$/
  if (args.some((a) => !conhecidas.test(a))) {
    console.error(
      'usage: node tooling/corpus/run.mjs [--only=<owner/repo>] [--dir=<folder>] [--record | --table | --check]',
    )
    return 2
  }
  const corpus = lerCorpus()

  if (args.includes('--check') || args.includes('--table')) {
    const ruins = defeitos(corpus)
    for (const d of ruins) console.error(`✗ ${d}`)
    if (ruins.length) return 1
    const antes = readFileSync(LEIAME, 'utf8').replace(/\r\n/g, '\n')
    const depois = comTabela(antes, corpus)
    if (antes === depois) {
      console.log(
        `corpus: ${corpus.repositories.length} repositories, every failure judged, the table is up to date`,
      )
      return 0
    }
    if (args.includes('--check')) {
      console.error('✗ the table in tooling/corpus/README.md no longer matches corpus.json')
      return 1
    }
    writeFileSync(LEIAME, depois)
    console.log('corpus: wrote the table in tooling/corpus/README.md')
    return 0
  }

  const base = valor('dir') ?? join(tmpdir(), 'rebar-corpus')
  const alvos = corpus.repositories.filter((r) => !valor('only') || r.repo === valor('only'))
  if (!alvos.length) {
    console.error(`corpus: ${valor('only')} is not in corpus.json`)
    return 2
  }
  let diferentes = 0
  let quebrados = 0
  for (const entrada of alvos) {
    const inicio = Date.now()
    let medido
    let rosto
    try {
      const dir = clonar(entrada, base, corpus.depth)
      medido = Object.fromEntries(Object.keys(REGUAS).map((regua) => [regua, medir(dir, regua)]))
      rosto = defeitosDoRosto(entrada.repo, dir)
    } catch (e) {
      quebrados++
      console.log(`! ${entrada.repo}: ${e.message}`)
      continue
    }
    const gravando = args.includes('--record')
    const linhas = gravando ? [] : [...comparar(entrada, medido), ...rosto]
    if (gravando) {
      entrada.expected = Object.fromEntries(
        Object.entries(medido).map(([k, v]) => [k, agrupar(v.desfechos)]),
      )
      for (const [regua, { falhas }] of Object.entries(medido))
        for (const f of falhas)
          if (lugaresDe(entrada, regua, f.rule) !== f.places)
            console.log(
              `  to judge: ${regua} ${f.rule}, ${f.places} place(s): ${f.sample.join(', ')}`,
            )
      entrada.failures = (entrada.failures ?? []).filter((f) =>
        medido[f.ruler].falhas.some((x) => x.rule === f.rule),
      )
    } else if (linhas.length) diferentes++
    console.log(
      `${linhas.length ? '✗' : '✓'} ${entrada.repo.padEnd(48)} ${((Date.now() - inicio) / 1000).toFixed(1)} s`,
    )
    for (const l of linhas) console.log(`    ${l}`)
  }
  if (args.includes('--record')) writeFileSync(ARQUIVO, `${JSON.stringify(corpus, null, 2)}\n`)
  return quebrados ? 127 : diferentes ? 1 : 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  process.exitCode = principal(process.argv.slice(2))
