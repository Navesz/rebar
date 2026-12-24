// json-v2 — the evaluation as data, with names in English.
//
// `--json` stays what it was: CI jobs and the MCP server compare `estado` with
// `reprovou` and `classe` with `determinística`, and those words are a contract. This is
// the same evaluation for whoever starts now, with every finding on its own instead of
// one sentence that stops at twelve.
import { escaparSaida } from '../security/texto-seguro.mjs'

const ESTADO = { passou: 'passed', reprovou: 'failed', na: 'not-applicable', quebrou: 'broke' }
const VEREDITO = {
  passou: 'pass',
  falhou: 'fail',
  quebrou: 'broke',
  vazio: 'nothing-to-judge',
  erro: 'invalid-target',
}
const texto = (s, limite = 4000) => (s === null ? null : escaparSaida(s, { limite }))

/** One finding as data. The browser result writes its findings with it too. */
export const achadoV2 = (a, peso) => ({
  severity: peso,
  path: a.caminho === null ? null : texto(a.caminho, 4096),
  line: a.linha,
  column: a.coluna,
  commit: a.commit,
  missing: a.falta,
  message: texto(a.texto),
})

function regraV2(x) {
  const peso = x.desfecho === 'falhou' ? 'error' : 'warning'
  return {
    id: x.id,
    title: x.titulo,
    class: x.classe === 'determinística' ? 'deterministic' : 'heuristic',
    level: x.nivel,
    state: ESTADO[x.estado],
    reason: x.estado === 'na' || x.estado === 'quebrou' ? texto(x.motivo) : null,
    findings: [
      ...x.falhas.map((a) => achadoV2(a, peso)),
      ...x.avisos.map((a) => achadoV2(a, 'note')),
    ],
    why: x.porque,
    fix: x.conserto,
  }
}

/** @param {object[]} modelos the models of every target, from `modelar` */
export const emV2 = (modelos, { programa, versao }) => ({
  schema: 2,
  tool: programa,
  version: versao,
  repositories: modelos.map((m) => ({
    path: m.dir,
    name: texto(m.nome, 200),
    verdict: VEREDITO[m.veredito],
    exitCode: m.codigo,
    error: texto(m.erro),
    score: m.erro
      ? null
      : {
          passed: m.contam - m.falharam,
          counted: m.contam,
          failed: m.falharam,
          warned: m.avisaram,
          notApplicable: m.na,
          broke: m.quebraram,
        },
    rules: m.regras.map(regraV2),
  })),
})
