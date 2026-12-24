// sarif — the evaluation as SARIF 2.1.0, the format a pull request can show.
//
// What decides the shape is what GitHub code scanning does with it, read in its docs on
// 2026-12-24: a result with no location is not shown, a path has to be relative to the
// root of the repository, and the region wants its four numbers. The schema asks for
// less, and a file that only satisfies the schema can still show nothing.
//
// Two things never go in. No absolute path: it would carry the user name of whoever ran
// it. And no text of a finding that `escaparSaida` has not seen.
import { escaparSaida } from '../security/texto-seguro.mjs'
import { escreverLugar } from './achado.mjs'

export const ESQUEMA = 'https://json.schemastore.org/sarif-2.1.0.json'
const CASA = 'https://github.com/Navesz/rebar'
/** Where the rules of each ruler are explained. */
const AJUDA = {
  'rebar-check': 'docs/HOW-IT-WORKS.md#what-it-checks',
  'rebar-security': 'tooling/security/README.md#the-rules',
}

/** What a person reads about one finding, on one line, for a place with no headline. */
export function mensagemDe(x, a) {
  const titulo = Array.isArray(x.falha) ? x.falha[0] : x.falha
  const aviso = Array.isArray(x.aviso) ? x.aviso[0] : x.aviso
  const frase = x.falhas.includes(a) ? titulo : aviso
  const texto = escaparSaida(a.texto, { limite: 1000 })
  return a.falta || !texto ? maiuscula(frase) : `${maiuscula(frase)}: ${texto}`
}
const maiuscula = (s) => s.charAt(0).toUpperCase() + s.slice(1)

/** A repository path as a relative URI reference. Every byte that is not plain is a %XX. */
export function uriDe(caminho) {
  const segmentos = caminho.split('/').map((s) =>
    // `encodeURIComponent` throws on a lone surrogate, which git can hand out when a
    // name is not UTF-8. The replacement character is what every reader shows for it.
    encodeURIComponent(s.toWellFormed()),
  )
  const uri = segmentos.join('/')
  return uri === '' ? '.' : uri
}

/**
 * Where a result goes. A finding about the repository as a whole points at the file the
 * rule talks about when there is one, and otherwise at the root manifest or the README:
 * GitHub drops a result with no file, and a dropped finding is a pass nobody gave.
 */
function localDe(a, m, ancora) {
  const caminho = a.commit ? null : a.caminho
  const uri = uriDe(m.prefixo + (caminho ?? ancora))
  const linha = caminho && a.linha ? a.linha : 1
  const coluna = caminho && a.coluna ? a.coluna : 1
  return {
    physicalLocation: {
      artifactLocation: { uri, uriBaseId: '%SRCROOT%' },
      region: { startLine: linha, startColumn: coluna, endLine: linha, endColumn: coluna + 1 },
    },
  }
}

function resultado(x, a, nivel, m, ancora, indice) {
  const r = {
    ruleId: x.id,
    ruleIndex: indice,
    level: nivel,
    message: { text: mensagemDe(x, a) },
    locations: [localDe(a, m, ancora)],
  }
  if (a.commit) r.message.text += ` (commit ${a.commit.slice(0, 12)})`
  // The rule gave a sentence and no finding: see `modelarRegra`. The proofs of every rule
  // look for this, so it should never leave this repository.
  if (x.semLugar) r.properties = { recorded: false }
  return r
}

/** One run per repository and program. `m` comes from `modelar`. */
export function corrida(m, { regras, versao, ancora = 'README.md' }) {
  const indice = new Map(regras.map((x, i) => [x.id, i]))
  const resultados = []
  const quebras = []
  for (const x of m.regras) {
    if (x.desfecho === 'quebrou') {
      quebras.push({
        level: 'error',
        message: { text: `${x.id} did not finish: ${escaparSaida(x.motivo, { limite: 1000 })}` },
        associatedRule: { id: x.id, index: indice.get(x.id) },
      })
      continue
    }
    const nivel = x.desfecho === 'falhou' ? 'error' : 'warning'
    for (const a of x.falhas) resultados.push(resultado(x, a, nivel, m, ancora, indice.get(x.id)))
    for (const a of x.avisos) resultados.push(resultado(x, a, 'note', m, ancora, indice.get(x.id)))
  }
  if (m.erro) quebras.push({ level: 'error', message: { text: escaparSaida(m.erro) } })
  return {
    tool: {
      driver: {
        name: m.programa,
        semanticVersion: versao,
        informationUri: CASA,
        rules: regras.map((x) => ({
          id: x.id,
          shortDescription: { text: maiuscula(x.titulo) },
          fullDescription: { text: x.porque },
          help: {
            text: `${x.porque}\n\n${x.conserto}`,
            markdown: `${x.porque}\n\n**Fix.** ${x.conserto}`,
          },
          helpUri: `${CASA}/blob/main/${AJUDA[m.programa]}`,
          defaultConfiguration: { level: x.classe === 'determinística' ? 'error' : 'warning' },
        })),
      },
    },
    automationDetails: { id: `${m.programa}/` },
    columnKind: 'unicodeCodePoints',
    invocations: [
      {
        executionSuccessful: quebras.length === 0,
        exitCode: m.codigo,
        ...(quebras.length && { toolExecutionNotifications: quebras }),
      },
    ],
    results: resultados,
  }
}

export const documento = (corridas) => ({ $schema: ESQUEMA, version: '2.1.0', runs: corridas })

/** The place of a finding in words, for the outputs that have no location field. */
export const lugarEmTexto = (a) =>
  a.commit ? `commit ${a.commit.slice(0, 12)}` : a.caminho === null ? '' : escreverLugar(a)
