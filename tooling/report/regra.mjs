// regra — one rule's result, in the words the report uses.
//
// Apart from modelo.mjs because the browser result (tooling/security/web/) starts here too,
// and a whole evaluation is about a folder, which a browser does not have.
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
export function modelarRegra(x, regra, heuristicasBarram) {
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
