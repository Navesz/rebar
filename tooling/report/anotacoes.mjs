// anotacoes — the findings as GitHub workflow commands, so they land on the diff.
//
// GitHub shows ten errors and ten warnings per step and throws the rest away without a
// word. So the ten are chosen here: one per rule first, then a second round. Fifty-eight
// credentials would otherwise take every place from the one hidden instruction.
//
// A workflow command is a line the runner EXECUTES, and the path and the text in it were
// chosen by the repository being judged. Both escapes GitHub documents are applied after
// `escaparSaida` has already taken every line break and control character out.
import { lugarEmTexto, mensagemDe } from './sarif.mjs'

export const LIMITE_DO_GITHUB = 10

const dado = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
const propriedade = (s) => dado(s).replace(/:/g, '%3A').replace(/,/g, '%2C')

/** Round robin over the rules: the first finding of each, then the second of each. */
function repartir(listas, limite) {
  const saida = []
  for (let k = 0; saida.length < limite && listas.some((l) => l.length > k); k++) {
    for (const l of listas) if (l.length > k && saida.length < limite) saida.push(l[k])
  }
  return saida
}

function comando(nome, m, x, a, raiz) {
  const campos = [`title=${propriedade(`${m.programa} ${x.id}`)}`]
  if (raiz !== null && a.caminho !== null && !a.falta) {
    campos.unshift(`file=${propriedade(raiz + m.prefixo + a.caminho)}`)
    if (a.linha) campos.splice(1, 0, `line=${a.linha}`)
    if (a.linha && a.coluna) campos.splice(2, 0, `col=${a.coluna}`)
  }
  const conserto = x.conserto ? ` ${x.conserto}` : ''
  // A place GitHub cannot open still has to be said.
  const onde = raiz === null && !a.falta ? lugarEmTexto(a) : ''
  const texto = `${mensagemDe(x, a)}${onde && ` (${onde})`}.${conserto}`
  return `::${nome} ${campos.join(',')}::${dado(texto)}`
}

/**
 * The commands for one repository.
 * @param {object} m the model
 * @param {{ raiz?: string|null }} opcoes the repository root relative to the workspace,
 *   with its trailing slash: a workflow can check out into a subfolder. null when it is
 *   outside, and then no annotation names a file
 */
export function anotar(m, { raiz = '' } = {}) {
  const de = (desfecho, lista) =>
    m.regras
      .filter((x) => x.desfecho === desfecho)
      .map((x) => lista(x).map((a) => [x, a]))
      .filter((l) => l.length)
  const erros = repartir(
    de('falhou', (x) => x.falhas),
    LIMITE_DO_GITHUB,
  )
  const avisos = repartir(
    [...de('avisou', (x) => [...x.falhas, ...x.avisos]), ...de('falhou', (x) => x.avisos)],
    LIMITE_DO_GITHUB,
  )
  return [
    ...erros.map(([x, a]) => comando('error', m, x, a, raiz)),
    ...avisos.map(([x, a]) => comando('warning', m, x, a, raiz)),
  ]
}
