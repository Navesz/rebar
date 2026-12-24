// modelo — one evaluation, in the words and the order the report uses.
//
// Terminal, `--json=v2`, SARIF and the GitHub annotations are four drawings of the
// same thing. Each one deciding by itself what counts as a failure would be four
// answers to one question, so the question is answered here, once, for both rulers.
import { basename, resolve } from 'node:path'

import { AVISO, Achado, FALHA } from './achado.mjs'

/**
 * What a rule amounted to:
 *   quebrou  it threw, and that is a defect of rebar
 *   falhou   it takes the exit code to 1
 *   avisou   it has something to show and leaves the exit code alone
 *   passou · na
 *
 * A heuristic that fired is `avisou` unless `--heuristics` made it count. The security
 * ruler used to print it with the same mark as a rule that fails the job.
 */
function desfecho(x, heuristicasBarram) {
  if (x.estado === 'quebrou') return 'quebrou'
  if (x.estado === 'na') return 'na'
  if (x.estado === 'reprovou')
    return x.classe === 'determinística' || heuristicasBarram ? 'falhou' : 'avisou'
  return x.nota ? 'avisou' : 'passou'
}

/**
 * One rule with its findings split by weight. A rule that failed or left a note and
 * recorded no finding keeps its own sentence as the only one: nothing a rule said may
 * be lost because its engine forgot this channel. `prove-report.mjs` holds that no
 * rule needs it.
 */
function modelarRegra(x, regra, heuristicasBarram) {
  const gravados = x.achados ?? []
  const de = (peso) => gravados.filter((a) => a.peso === peso).map((a) => a.achado)
  const falhas = de(FALHA)
  const frases = new Set(gravados.filter((a) => a.peso === FALHA).map((a) => a.frase))
  const [propria] = frases.size === 1 ? frases : [null]
  const avisos = de(AVISO)
  let semLugar = false
  if (x.estado === 'reprovou' && !falhas.length) {
    falhas.push(new Achado(null, x.motivo))
    semLugar = true
  }
  if (x.nota && !avisos.length) {
    avisos.push(new Achado(null, x.nota))
    semLugar = true
  }
  return {
    id: x.id,
    titulo: x.titulo,
    classe: x.classe,
    nivel: x.nivel,
    estado: x.estado,
    motivo: x.motivo ?? null,
    nota: x.nota ?? null,
    desfecho: desfecho(x, heuristicasBarram),
    falha: propria ?? regra?.falha ?? x.titulo,
    aviso: regra?.aviso ?? ['thing to look at', 'things to look at'],
    porque: regra?.porque ?? null,
    conserto: regra?.conserto ?? null,
    falhas,
    avisos,
    semLugar,
  }
}

/**
 * @param {object} a the evaluation, with `achados` on each result
 * @param {{ programa: string, regras: object[], heuristicas?: boolean }} opcoes
 */
export function modelar(a, { programa, regras, heuristicas = false }) {
  // `.` is what most people type and names nothing. `--json` keeps it, as given.
  const nome = basename(resolve(a.dir)) || a.nome
  const base = { programa, dir: a.dir, nome, prefixo: '' }
  if (a.erro) return { ...base, erro: a.erro, regras: [], veredito: 'erro', codigo: 2 }
  const doId = new Map(regras.map((x) => [x.id, x]))
  const modeladas = a.resultados.map((x) => modelarRegra(x, doId.get(x.id), heuristicas))
  const conta = (d) => modeladas.filter((x) => x.desfecho === d).length
  // A heuristic that warned was evaluated and is not in the score: the score is made
  // of what can take the exit code down.
  const naConta = modeladas.filter(
    (x) =>
      (x.classe === 'determinística' || heuristicas) && !['na', 'quebrou'].includes(x.desfecho),
  )
  const quebraram = conta('quebrou')
  const falharam = conta('falhou')
  return {
    ...base,
    erro: null,
    regras: modeladas,
    ignorados: a.ignorados ?? null,
    contam: naConta.length,
    quebraram,
    falharam,
    avisaram: conta('avisou'),
    passaram: conta('passou'),
    na: conta('na'),
    veredito: quebraram ? 'quebrou' : falharam ? 'falhou' : naConta.length ? 'passou' : 'vazio',
    codigo: quebraram ? 127 : falharam ? 1 : 0,
  }
}
