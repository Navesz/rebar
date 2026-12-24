// modelo — one evaluation, in the words and the order the report uses.
//
// Terminal, `--json=v2`, SARIF and the GitHub annotations are four drawings of the
// same thing. Each one deciding by itself what counts as a failure would be four
// answers to one question, so the question is answered here, once, for both rulers.
import { basename, resolve } from 'node:path'

import { modelarRegra } from './regra.mjs'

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
