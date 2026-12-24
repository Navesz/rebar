// resultado — what the scan says, as plain data a page can show or send between threads.
//
// IT NEVER SAYS THE REPOSITORY IS FINE. The signatures are public and an attacker reads
// them first, so the best this can say is that nothing it knows is in what it read. What it
// read, what it left out and which rules did not run are part of every answer, and a file
// that matters and was not read makes the answer `incomplete`.
//
// Every string that came from the repository leaves here with its invisible characters
// spelled out. The excerpts are the repository's own words: show them to a person, as text.
import { achadoV2 } from '../../report/json-v2.mjs'
import { modelarRegra } from '../../report/regra.mjs'
import { CONTROLES, ESCAPAR_TAMBEM, IGNORAVEIS, escaparSaida, naFaixa } from '../texto-seguro.mjs'

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`
const caminhoSeguro = (c) => escaparSaida(c, { limite: 4096 })

/** What a page has to show beside any answer, whatever it is. */
const RESSALVA =
  'These rules know a public list of signatures, and whoever writes an attack can read it first. ' +
  'Finding nothing is not a promise about this repository.'

const ESTADO = {
  falhou: 'found',
  avisou: 'look',
  passou: 'nothing-known',
  na: 'not-applicable',
  quebrou: 'broke',
}

// ───────────────────────────────────────────────────────────────── excerpts

const LIMITE_DO_TRECHO = 400
const LINHAS_DO_TRECHO = 10
const [TAG_DE, TAG_ATE] = [0xe0020, 0xe007e]

const invisivel = (cp) =>
  cp !== 0x09 &&
  cp !== 0x0a &&
  (naFaixa(cp, IGNORAVEIS) || naFaixa(cp, CONTROLES) || naFaixa(cp, ESCAPAR_TAMBEM))

/** The line of a finding and, when it opens a bracket, the ones until it closes. */
function linhasDe(texto, linha) {
  const linhas = texto.split('\n').slice(linha - 1, linha - 1 + LINHAS_DO_TRECHO)
  if (!linhas.length || !/[[{]\s*$/.test(linhas[0])) return linhas[0] ?? ''
  let abertos = 0
  const fim = linhas.findIndex((l) => {
    abertos += (l.match(/[[{]/g) ?? []).length - (l.match(/[\]}]/g) ?? []).length
    return abertos <= 0
  })
  return linhas.slice(0, fim === -1 ? undefined : fim + 1).join('\n')
}

/**
 * The text at a place, in pieces: what a screen draws, and what only a model reads. Tag
 * characters spell ASCII one for one, so theirs is the sentence they hide; every other
 * invisible character is its label. The indentation all the lines share is left out.
 */
function trecho(texto, linha, coluna) {
  const cru = linhasDe(texto, linha)
  const recuo = Math.min(...cru.split('\n').map((l) => /^[ \t]*/.exec(l)[0].length))
  const pontos = [...cru.replace(new RegExp(`^[ \\t]{${recuo}}`, 'gm'), '')]
  const inicio = pontos.length > LIMITE_DO_TRECHO ? Math.max(0, (coluna ?? 1) - recuo - 81) : 0
  const fim = Math.min(pontos.length, inicio + LIMITE_DO_TRECHO)
  const partes = []
  for (const ch of pontos.slice(inicio, fim)) {
    const cp = ch.codePointAt(0)
    if (ch === '\r') continue
    const hidden = invisivel(cp)
    const text = !hidden
      ? ch
      : cp >= TAG_DE && cp <= TAG_ATE
        ? String.fromCharCode(cp - 0xe0000)
        : escaparSaida(ch)
    const ultima = partes[partes.length - 1]
    if (ultima?.hidden === hidden) ultima.text += text
    else partes.push({ text, hidden })
  }
  return { parts: partes, cutBefore: inicio > 0, cutAfter: fim < pontos.length }
}

// ──────────────────────────────────────────────────────────── what was left out

const arquivos = (n) => plural(n, 'file', 'files')
const emMB = (n) => `${+(n / 1024 / 1024).toFixed(1)} MB`

const DEIXADOS = {
  limit: (n, l) => `${arquivos(n)} past the limit of ${l.files} files and ${emMB(l.bytes)} a scan`,
  'too-large': (n, l) => `${arquivos(n)} larger than ${emMB(l.fileBytes)}`,
  'not-text': (n) =>
    `${plural(n, 'file that is', 'files that are')} not text by name, such as a picture or an archive`,
  failed: (n) => `${arquivos(n)} GitHub did not hand over`,
  mismatch: (n) =>
    `${plural(n, 'file whose bytes are', 'files whose bytes are')} not the ones this commit holds`,
  'no-content': (n) =>
    `${plural(n, 'file that came', 'files that came')} with a name and no content`,
}
const NOMES_POR_LINHA = 200

function naoLidos({ lista, motivos, importa, limites, submodulos, listaCortada, historia, pai }) {
  const grupos = new Map()
  for (const caminho of lista) {
    const motivo = motivos.get(caminho) ?? 'no-content'
    if (!grupos.has(motivo)) grupos.set(motivo, [])
    grupos.get(motivo).push(caminho)
  }
  const saida = [...grupos].map(([reason, caminhos]) => {
    // The ones that matter come first: a page that shows three shows those.
    const ordenados = [...caminhos].sort((a, b) => importa.has(b) - importa.has(a))
    return {
      reason,
      count: caminhos.length,
      matters: caminhos.some((c) => importa.has(c)),
      sentence: DEIXADOS[reason](caminhos.length, limites),
      paths: ordenados.slice(0, NOMES_POR_LINHA).map(caminhoSeguro),
    }
  })
  saida.sort((a, b) => b.matters - a.matters || b.count - a.count)
  const outro = (reason, count, matters, sentence, paths = []) =>
    saida.push({ reason, count, matters, sentence, paths })
  if (listaCortada)
    outro(
      'list-cut',
      null,
      true,
      'GitHub cut the list of files short, so there are files nobody listed',
    )
  if (submodulos.length)
    outro(
      'submodule',
      submodulos.length,
      false,
      `${plural(submodulos.length, 'submodule, which is', 'submodules, which are')} another repository`,
      submodulos.slice(0, NOMES_POR_LINHA).map(caminhoSeguro),
    )
  if (historia) outro('commit-messages', null, false, historia)
  if (pai)
    outro(
      'parent-commit',
      null,
      false,
      'the commit before this one, so a script that changed just now is not compared with what it was',
    )
  return saida
}

// ───────────────────────────────────────────────────────────────── the answer

const frase = (f, n) => (Array.isArray(f) ? plural(n, f[0], f[1]) : f)

function daRegra(x, regra, textoDe) {
  const m = modelarRegra(x, regra, false)
  const falhou = m.desfecho === 'falhou'
  const comTrecho = (a, peso) => {
    const v = achadoV2(a, peso)
    const texto = textoDe && a.linha && a.caminho !== null ? textoDe(a.caminho) : null
    return { ...v, excerpt: texto ? trecho(texto, a.linha, a.coluna) : null }
  }
  const [principais, frases] = m.falhas.length ? [m.falhas, m.falha] : [m.avisos, m.aviso]
  return {
    id: m.id,
    title: m.titulo,
    class: m.classe === 'determinística' ? 'deterministic' : 'heuristic',
    state: ESTADO[m.desfecho],
    headline: ['falhou', 'avisou'].includes(m.desfecho) ? frase(frases, principais.length) : null,
    reason:
      m.motivo !== null && ['na', 'quebrou'].includes(m.desfecho)
        ? escaparSaida(m.motivo, { limite: 1200 })
        : null,
    why: m.porque,
    fix: m.conserto,
    findings: [
      ...m.falhas.map((a) => comTrecho(a, falhou ? 'error' : 'warning')),
      ...m.avisos.map((a) => comTrecho(a, 'note')),
    ],
  }
}

function frasear(outcome, { rules, read, importantes }) {
  const lidos = `${read.files} of ${arquivos(read.tracked)} ${read.tracked === 1 ? 'was' : 'were'} read.`
  if (outcome === 'broke') return 'A rule of rebar broke, so this is not an answer.'
  if (outcome === 'incomplete')
    return importantes
      ? `No known trap found, but ${plural(importantes, 'file', 'files')} an agent or an editor would load could not be read. ${lidos}`
      : `No known trap found, but not every file of this repository was listed. ${lidos}`
  if (outcome === 'nothing-known') return `No known trap found. ${lidos}`
  const contar = (estado, vale) =>
    rules
      .filter((r) => r.state === estado)
      .reduce((s, r) => s + r.findings.filter((f) => vale(f.severity)).length, 0)
  if (outcome === 'found')
    return `${plural(
      contar('found', (s) => s === 'error'),
      'thing',
      'things',
    )} to look at before you open it. ${lidos}`
  const n = contar('look', () => true)
  return `No known trap found, and ${plural(n, 'thing is', 'things are')} worth one look. ${lidos}`
}

/**
 * @param {object} feito
 * @param {object[]} feito.resultados from \`julgar\`
 * @param {object[]} feito.regras the rules that ran, in the same order
 * @param {object} feito.lido what the reader brought: see index.mjs
 */
export function montarResultado({ resultados, regras, naoRodam, lido, versao, comTrechos }) {
  const { indice, limites, importa } = lido
  const reais = indice.entradas.filter((e) => e.viaSymlink === null)
  const faltam = reais.filter((e) => e.estado === 'nao-lido')
  const lidos = reais.filter((e) => e.estado !== 'nao-lido')
  const textoDe = comTrechos ? (c) => indice.porCaminho.get(c)?.texto ?? null : null
  const rules = resultados.map((x, k) => daRegra(x, regras[k], textoDe))
  const read = {
    tracked: reais.length,
    files: lidos.length,
    bytes: lidos.reduce((s, e) => s + e.tamanho, 0),
    commitMessages: lido.commits.length,
    paths: lidos.map((e) => caminhoSeguro(e.caminho)),
  }
  const notRead = naoLidos({
    lista: faltam.map((e) => e.caminho),
    motivos: lido.motivos,
    importa: new Set([
      ...importa,
      ...faltam.filter((e) => e.tipo === 'agente').map((e) => e.caminho),
    ]),
    limites,
    submodulos: indice.gitlinks.map((g) => g.caminho),
    listaCortada: lido.listaCortada,
    historia: lido.historiaToda
      ? null
      : lido.commits.length
        ? `commit messages before the last ${lido.commits.length}`
        : 'commit messages',
    pai: true,
  })
  const ha = (estado) => rules.some((r) => r.state === estado)
  const outcome = ha('found')
    ? 'found'
    : ha('broke')
      ? 'broke'
      : notRead.some((g) => g.matters)
        ? 'incomplete'
        : ha('look')
          ? 'look'
          : 'nothing-known'
  const importantes = faltam.filter((e) => importa.has(e.caminho) || e.tipo === 'agente').length
  return {
    schema: 1,
    tool: 'rebar-security',
    version: versao,
    repository: lido.origem,
    commit: lido.commit,
    outcome,
    sentence: frasear(outcome, { rules, read, importantes }),
    caveat: RESSALVA,
    rules,
    rulesNotRun: naoRodam,
    read,
    notRead,
    ownExemptions: lido.isencoes,
  }
}
