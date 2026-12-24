// opcoes — the options of the two rulers, as one table.
//
// The help and the parser read the same rows, so an option cannot exist in one and be
// forgotten in the other. The pattern this replaces accepted `--jsonx` as `--json`.

/** The options both rulers take. `valor` is how the help spells a value. */
export const COMUNS = [
  { nome: 'rule', valor: '<id>', ajuda: 'run one rule' },
  { nome: 'all', ajuda: 'show every rule and every place, with nothing folded' },
  { nome: 'heuristics', ajuda: 'a heuristic that fires also exits 1' },
  { nome: 'json', valores: ['v2'], ajuda: 'the result as data; --json=v2 names it in English' },
  {
    nome: 'format',
    valor: 'sarif',
    valores: ['sarif'],
    ajuda: 'SARIF 2.1.0, for GitHub code scanning',
  },
  { nome: 'sarif-file', valor: '<file>', ajuda: 'print the report and write the SARIF to a file' },
]

/** The three every program answers without reading a repository. */
export const PERGUNTAS = [
  { nome: 'list-rules', ajuda: 'every rule, with its class and level' },
  { nome: 'version', curta: '-v', ajuda: 'print the version' },
  { nome: 'help', curta: '-h', ajuda: 'print this' },
]

const escrita = ({ nome, curta, valor }) =>
  `${curta ? `${curta}, ` : ''}--${nome}${valor ? `=${valor}` : ''}`

/** The `Options` block of a help text. */
export function ajudaDasOpcoes(opcoes) {
  const visiveis = [...opcoes, ...PERGUNTAS].filter((o) => o.ajuda)
  const largura = Math.max(...visiveis.map((o) => escrita(o).length))
  return visiveis.map((o) => `  ${escrita(o).padEnd(largura)}  ${o.ajuda}`).join('\n')
}

/**
 * Reads a command line. A bare `--` option that takes only fixed values (`--json`) is
 * `true`; one that needs a value and has none is an error, and so is a value nobody
 * listed: `--format=sariff` must not quietly print text.
 *
 * @returns {{ valores: Record<string, string|true>, alvos: string[], erro: string|null }}
 */
export function lerArgumentos(args, opcoes) {
  const doNome = new Map(opcoes.map((o) => [o.nome, o]))
  const valores = {}
  const alvos = []
  const desconhecidas = []
  for (const a of args) {
    if (!a.startsWith('-')) {
      alvos.push(a)
      continue
    }
    const [, nome, valor] = /^--([a-z-]+)(?:=(.*))?$/s.exec(a) ?? []
    const o = doNome.get(nome)
    const cabe =
      o &&
      (valor === undefined
        ? !o.valor
        : valor !== '' && (o.valores ? o.valores.includes(valor) : Boolean(o.valor)))
    if (!cabe) desconhecidas.push(a)
    else if (!(nome in valores)) valores[nome] = valor ?? true
  }
  return {
    valores,
    alvos,
    erro: desconhecidas.length ? `unknown option: ${desconhecidas.join(', ')}` : null,
  }
}
