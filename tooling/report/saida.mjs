// saida — turns evaluations into what was asked for: a report, data or SARIF.
//
// Both rulers end here, so an option means the same in both and a new format is written
// once. The old `--json` is the one thing each ruler still prints by itself, because its
// shape is a contract they already had apart.
import { spawnSync } from 'node:child_process'
import { existsSync, realpathSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

import { anotar } from './anotacoes.mjs'
import { emV2 } from './json-v2.mjs'
import { modelar } from './modelo.mjs'
import { corrida, documento } from './sarif.mjs'
import { desenhar, desenharResumo, larguraDaSaida, querCor } from './terminal.mjs'

/**
 * JSON for a log. The GitHub runner still obeys its first command syntax, two hashes and
 * a bracket ANYWHERE in a line, and a tracked file can be named that. The bracket goes
 * out as its JSON escape: any parser reads the same string back.
 */
export const jsonParaLog = (valor) => JSON.stringify(valor, null, 2).replaceAll('##[', '##\\u005b')

/** Text for a log, against the same syntax. The label is the one of `escaparSaida`. */
const textoParaLog = (linha) => linha.replaceAll('##[', '##<U+005B>')

const comBarra = (p) => (p === '' ? '' : `${p.replaceAll('\\', '/').replace(/\/+$/, '')}/`)

const real = (p) => {
  try {
    return realpathSync.native(resolve(p))
  } catch {
    return resolve(p)
  }
}

function gitEm(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true })
  return r.status === 0 ? r.stdout.trim() : null
}

/**
 * The file a finding with no place is pinned to: the first of these the repository has.
 */
const ancoraDe = (dir) =>
  ['package.json', 'pyproject.toml', 'README.md', 'README'].find((f) => existsSync(join(dir, f))) ??
  'README.md'

/**
 * The repository root relative to the workflow's workspace, or null outside of it: GitHub
 * would place a path from there on the file of the same name in the repository the job
 * belongs to. `realpath` on both, because a runner reaches its temp folder by a link.
 */
function raizNoWorkspace(dir, workspace) {
  const topo = gitEm(dir, 'rev-parse', '--show-toplevel')
  if (!topo || !workspace) return null
  const rel = relative(real(workspace), real(topo))
  return rel.startsWith('..') || isAbsolute(rel) ? null : comBarra(rel)
}

/** The audited folder seen from here, when it is inside here; paths then open on a click. */
function vistaDaqui(dir) {
  const rel = relative(process.cwd(), resolve(dir))
  return rel.startsWith('..') || isAbsolute(rel) ? '' : comBarra(rel)
}

/**
 * @param {object[]} avaliacoes what the ruler's `avaliar` returned, with `achados`
 * @param {object} opcoes
 * @param {string} opcoes.programa the name of the ruler
 * @param {object[]} opcoes.regras every rule, whether or not it ran
 * @param {string} opcoes.versao
 * @param {Record<string, string|true>} opcoes.valores from `lerArgumentos`
 * @param {string} [opcoes.passe] what a pass of this ruler means
 * @param {() => unknown} opcoes.jsonAntigo the shape `--json` has always had
 */
export function emitir(avaliacoes, { programa, regras, versao, valores, passe, jsonAntigo }) {
  const env = process.env
  const heuristicas = valores.heuristics === true
  const noActions = env.GITHUB_ACTIONS === 'true'
  const querSarif = valores.format === 'sarif' || valores['sarif-file'] !== undefined

  // Paths leave relative to the ROOT of the repository only where a machine places them
  // on the diff. A person ran the command in a folder and reads paths from there.
  const modelos = avaliacoes.map((a) => {
    const m = modelar(a, { programa, regras, heuristicas })
    if (!m.erro && (querSarif || noActions))
      m.prefixo = gitEm(a.dir, 'rev-parse', '--show-prefix') ?? ''
    return m
  })

  const sarif = () =>
    documento(modelos.map((m) => corrida(m, { regras, versao, ancora: ancoraDe(m.dir) })))
  if (valores['sarif-file'] !== undefined)
    writeFileSync(valores['sarif-file'], `${JSON.stringify(sarif(), null, 2)}\n`)

  if (valores.format === 'sarif') console.log(jsonParaLog(sarif()))
  else if (valores.json === 'v2') console.log(jsonParaLog(emV2(modelos, { programa, versao })))
  else if (valores.json) console.log(jsonParaLog(jsonAntigo()))
  else {
    const opcoes = {
      cor: querCor(),
      largura: larguraDaSaida(),
      tudo: valores.all === true,
      passe,
    }
    const linhas = modelos.flatMap((m) => [
      '',
      ...desenhar(m, { ...opcoes, base: vistaDaqui(m.dir) }),
    ])
    if (modelos.length > 1) linhas.push('', ...desenharResumo(modelos, opcoes))
    console.log(linhas.map(textoParaLog).join('\n'))
    // After the report, and only with it: a job that asked for data gets only data.
    if (noActions)
      for (const m of modelos)
        for (const c of anotar(m, { raiz: raizNoWorkspace(m.dir, env.GITHUB_WORKSPACE) }))
          console.log(c)
  }
}
