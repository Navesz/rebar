// terminal — the report a person reads.
//
// The order is the design. What failed comes first, then what is worth one look, and
// the verdict last, because the last line is where the eye is when a command ends. The table of every rule is `--all`: printed
// always, it buried 3 failures of `anthropics/claude-code-action` in 17 rows.
//
// THREE THINGS IT HOLDS TO.
//   - A place is alone at the start of its line, whole, so a terminal or an editor
//     opens it on a click. Text wraps; a path never does.
//   - Colour repeats what a word or a mark already says. `NO_COLOR` loses nothing.
//   - Everything from the repository goes through `escaparSaida`. A tracked name with
//     a line break would otherwise write a verdict of its own.
import { styleText } from 'node:util'

import { escaparSaida } from '../security/texto-seguro.mjs'
import { escreverLugar } from './achado.mjs'

/** How many places one rule shows before it says how many it left out. */
export const LIMITE_POR_REGRA = 5

const LARGURA_MINIMA = 60
const LARGURA_MAXIMA = 100

/**
 * NO_COLOR and FORCE_COLOR before the terminal, the way Node reads them. A GitHub log
 * draws colour and is no terminal: `action.yml` sets FORCE_COLOR for it.
 */
export function querCor(env = process.env, saida = process.stdout) {
  if (env.NO_COLOR) return false
  if (env.FORCE_COLOR !== undefined) return env.FORCE_COLOR !== '0'
  return Boolean(saida.isTTY)
}

/** The columns to write in: the terminal, else COLUMNS, else 100; never over 100. */
export function larguraDaSaida(env = process.env, saida = process.stdout) {
  const pedida = saida.isTTY ? saida.columns : Number(env.COLUMNS)
  const largura = Number.isInteger(pedida) && pedida > 0 ? pedida : LARGURA_MAXIMA
  return Math.min(LARGURA_MAXIMA, Math.max(LARGURA_MINIMA, largura))
}

const TINTAS = {
  forte: 'bold',
  fraco: 'dim',
  verde: 'green',
  vermelho: 'red',
  amarelo: 'yellow',
  faixaVerde: ['bold', 'black', 'bgGreen'],
  faixaVermelha: ['bold', 'white', 'bgRed'],
  faixaAmarela: ['bold', 'black', 'bgYellow'],
  faixaNeutra: ['bold', 'inverse'],
}

/** A painter per ink. Without colour every one of them hands the text back. */
export function tintas(cor) {
  // `validateStream: false` because the decision was taken by whoever passed `cor`.
  // Node before 22.13 ignores the option and always paints, which is the same thing.
  const pintar = (formato) => (s) => (cor ? styleText(formato, s, { validateStream: false }) : s)
  return Object.fromEntries(Object.entries(TINTAS).map(([nome, f]) => [nome, pintar(f)]))
}

/** East Asian wide forms and emoji take two columns; a path in Japanese is honest. */
const DUPLO =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Emoji_Presentation}/u
const medir = (s) => [...s].reduce((n, ch) => n + (DUPLO.test(ch) ? 2 : 1), 0)
const encher = (s, largura) => s + ' '.repeat(Math.max(0, largura - medir(s)))

/** Words into lines of at most `largura`. A word longer than the line is never cut. */
export function quebrar(texto, largura) {
  const linhas = []
  let atual = ''
  for (const palavra of texto.split(/\s+/).filter(Boolean)) {
    if (atual && medir(atual) + 1 + medir(palavra) > largura) {
      linhas.push(atual)
      atual = palavra
    } else atual = atual ? `${atual} ${palavra}` : palavra
  }
  if (atual) linhas.push(atual)
  return linhas.length ? linhas : ['']
}

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`

/** `58 credentials in tracked files`, or the bare sentence for a thing that is missing. */
function contar(frase, n) {
  return Array.isArray(frase) ? plural(n, frase[0], frase[1]) : frase
}

const LIMITE_DO_TEXTO = 1200
const limpo = (s, limite = LIMITE_DO_TEXTO) => escaparSaida(s, { limite })

/**
 * Where a finding is, for a person. '' when it is about the repository as a whole.
 * `base` is the audited folder seen from the one the command ran in, so the path opens
 * from there.
 */
function lugarDe(a, base = '') {
  if (a.commit) return `commit ${a.commit.slice(0, 12)}`
  if (a.caminho === null) return ''
  const s = escreverLugar({ ...a, caminho: base + a.caminho })
  // GitHub runs a log line that opens with two colons as a command, and the
  // repository chose this name. `./` names the same file and starts with a dot.
  return s.startsWith(':') ? `./${s}` : s
}

/**
 * The findings of one rule. When every text fits beside its place they make two
 * columns; when one does not, the text goes under its place, so the places still line
 * up on the left and nothing is cut.
 */
function desenharAchados(achados, { t, largura, tudo, base }) {
  // A file that should exist has no line to open, and the sentence of the rule
  // already names it.
  const visiveis = achados.filter((a) => !a.falta)
  const mostrados = tudo ? visiveis : visiveis.slice(0, LIMITE_POR_REGRA)
  const pares = mostrados.map((a) => [lugarDe(a, base), limpo(a.texto)])
  const coluna = Math.max(0, ...pares.map(([lugar]) => medir(lugar)))
  const cabe = pares.every(([, texto]) => 2 + coluna + 2 + medir(texto) <= largura)
  const linhas = []
  pares.forEach(([lugar, texto], i) => {
    if (!lugar) for (const l of quebrar(texto, largura - 2)) linhas.push(`  ${l}`)
    else if (cabe) linhas.push(`  ${encher(lugar, coluna)}  ${t.fraco(texto)}`.trimEnd())
    else {
      // One sentence under all the places it is true of, not once under each.
      linhas.push(`  ${lugar}`)
      if (pares[i + 1]?.[0] && pares[i + 1][1] === texto) return
      for (const l of quebrar(texto, largura - 4)) linhas.push(`    ${t.fraco(l)}`)
    }
  })
  const resto = visiveis.length - mostrados.length
  if (resto) linhas.push(t.fraco(`  and ${resto} more, listed by --all`))
  return linhas
}

function rotulado(rotulo, texto, { t, largura }) {
  return quebrar(texto, largura - 7).map((l, i) => `  ${t.fraco(i === 0 ? rotulo : '   ')}  ${l}`)
}

/** One rule that has something to say: what, where, why it matters, what to do. */
function bloco(x, { marca, frase, achados, ensina }, opcoes) {
  const { t, coluna, largura } = opcoes
  const titulo = quebrar(frase, Math.max(24, largura - coluna - 4))
  const linhas = [`${marca} ${t.forte(encher(x.id, coluna))}  ${titulo[0]}`]
  for (const l of titulo.slice(1)) linhas.push(`${' '.repeat(coluna + 4)}${l}`)
  linhas.push(...desenharAchados(achados, opcoes))
  if (ensina && x.porque) linhas.push(...rotulado('why', x.porque, opcoes))
  if (ensina && x.conserto) linhas.push(...rotulado('fix', x.conserto, opcoes))
  return linhas
}

const FAIXAS = {
  falhou: ['FAIL', 'faixaVermelha'],
  quebrou: ['BROKE', 'faixaAmarela'],
  passou: ['PASS', 'faixaVerde'],
  vazio: ['NOTHING TO JUDGE', 'faixaNeutra'],
  erro: ['NOT A REPOSITORY', 'faixaAmarela'],
}

/**
 * The sentence beside the verdict word: where every rule went, so the numbers add up to
 * the rules that exist. "Does not apply" is said and never counted as a pass. A security
 * pass says what it found and never "safe".
 */
function fraseDoVeredito(m, passe) {
  if (m.veredito === 'erro') return limpo(m.erro, 200)
  if (m.veredito === 'quebrou')
    return `${plural(m.quebraram, 'rule', 'rules')} did not finish, so there is no verdict`
  return [
    m.veredito === 'passou' && passe,
    m.falharam && `${m.falharam} failed`,
    m.avisaram && `${m.avisaram} to look at`,
    m.passaram && `${m.passaram} passed`,
    m.na && `${m.na} ${m.na === 1 ? 'does' : 'do'} not apply`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * The verdict: a band of colour the width of the report. Without colour, the same
 * line between two heavy rules, which is what still reads from a distance.
 */
export function faixa(m, { t, cor, largura, passe }) {
  const [palavra, tinta] = FAIXAS[m.veredito]
  const esquerda = ` ${palavra}  ${fraseDoVeredito(m, passe)}`
  const direita = `exit ${m.codigo} `
  const falta = largura - medir(esquerda) - medir(direita)
  const linha =
    falta >= 2
      ? esquerda + ' '.repeat(falta) + direita
      : encher(quebrar(esquerda, largura - 1).join(' '), largura)
  if (cor) return [t[tinta](linha)]
  const barra = '━'.repeat(largura)
  return [barra, linha.trimEnd(), barra]
}

/** Every rule that said nothing. Only `--all` lists them; the verdict counts them. */
function resto(m, { t, tudo, coluna, largura }) {
  if (!tudo) return []
  const passaram = m.regras.filter((x) => x.desfecho === 'passou')
  const fora = m.regras.filter((x) => x.desfecho === 'na')
  const linha = (marca, x, texto) =>
    quebrar(limpo(texto), Math.max(24, largura - coluna - 4)).map((l, i) =>
      i === 0
        ? `${marca} ${encher(x.id, coluna)}  ${t.fraco(l)}`
        : `${' '.repeat(coluna + 4)}${t.fraco(l)}`,
    )
  return [
    ...passaram.flatMap((x) => linha(t.verde('✓'), x, x.titulo)),
    ...fora.flatMap((x) => linha(t.fraco('–'), x, `does not apply: ${x.motivo}`)),
  ]
}

/**
 * What left the evaluation before any rule ran. A gate that was opened is a `⚠` line in
 * every view, with its list: `verify.config.mjs` reads that mark on a step that PASSED,
 * and a count without the names cannot be checked. What is only bookkeeping folds.
 */
function exclusoes(ig, { t, tudo, largura }) {
  if (!ig) return []
  const linhas = []
  const avisar = (texto, lista = []) => {
    const [primeira, ...outras] = quebrar(texto, largura - 2)
    linhas.push(`${t.amarelo('⚠')} ${primeira}`, ...outras.map((l) => `  ${l}`))
    for (const item of lista) linhas.push(`  ${limpo(item, 200)}`)
  }
  const recusados = ig.marcadoresRecusados ?? []
  if (recusados.length)
    avisar(
      `${plural(recusados.length, 'caso.json', 'caso.json files')} refused as a proof marker`,
      recusados,
    )
  const modelosRecusados = ig.modelosRecusados ?? []
  if (modelosRecusados.length)
    avisar(
      `${plural(modelosRecusados.length, 'modelo.json', 'modelo.json files')} refused as a template marker`,
      modelosRecusados,
    )
  if (ig.rebarignoreClandestino)
    avisar('.rebarignore is on disk and git does not track it, so it hides nothing')
  if (ig.rebarignore)
    avisar(`${plural(ig.rebarignore, 'file', 'files')} hidden from the rules by .rebarignore`)

  const foraDaConta = [
    [ig.testes, 'test file', 'test files', ig.amostraTestes],
    [ig.provas, 'proof case file', 'proof case files', ig.raizesDeProva],
    [ig.modelos, 'template file', 'template files', ig.raizesDeModelo],
    [ig.doRebar?.length, 'file rebar wrote', 'files rebar wrote', ig.doRebar],
  ].filter(([n]) => n)
  if (!tudo) {
    const contas = foraDaConta.map(([n, um, varios]) => plural(n, um, varios)).join(', ')
    const texto = contas ? `not judged as product code: ${contas}` : ''
    if (texto) linhas.push(...quebrar(texto, largura).map((l) => t.fraco(l)))
    return linhas
  }
  for (const [n, um, varios, nomes = []] of foraDaConta) {
    const alguns = nomes.slice(0, 3).map((x) => limpo(x, 120))
    const mais = n > alguns.length && alguns.length ? ', …' : ''
    const texto = `not judged as product code: ${plural(n, um, varios)} (${alguns.join(', ')}${mais})`
    linhas.push(...quebrar(texto, largura).map((l) => t.fraco(l)))
  }
  return linhas
}

/**
 * The whole report of one repository, as lines.
 *
 * @param {object} m the model from `modelar`
 * @param {{ cor?: boolean, largura?: number, tudo?: boolean, passe?: string, base?: string }} opcoes
 *   `passe` is what a pass of this program means, when it is not only a score; `base`
 *   goes before every path.
 */
export function desenhar(
  m,
  { cor = false, largura = LARGURA_MAXIMA, tudo = false, passe, base = '' } = {},
) {
  const t = tintas(cor)
  // One rule asked for by name is shown whole: there is nothing to fold it under.
  const inteiro = tudo || m.regras.length === 1
  const falantes = m.regras.filter((x) => !['passou', 'na'].includes(x.desfecho))
  const noTitulo = inteiro ? m.regras : falantes
  const coluna = Math.max(0, ...noTitulo.map((x) => medir(x.id)))
  const opcoes = { t, cor, largura, tudo: inteiro, coluna, passe, base }
  const partes = [[`${t.forte(m.programa)} ${t.fraco('·')} ${t.forte(limpo(m.nome, 200))}`]]

  for (const x of falantes.filter((y) => y.desfecho === 'quebrou')) {
    partes.push(
      bloco(
        x,
        {
          marca: t.amarelo('⚠'),
          frase: `BROKE: ${limpo(x.motivo)}`,
          achados: [],
          ensina: false,
        },
        opcoes,
      ),
    )
  }
  for (const x of falantes.filter((y) => y.desfecho === 'falhou')) {
    partes.push(
      bloco(
        x,
        {
          marca: t.vermelho('✗'),
          frase: contar(x.falha, x.falhas.length),
          achados: x.falhas,
          ensina: true,
        },
        opcoes,
      ),
    )
  }
  // A rule that failed can carry warnings too. They are named, never counted: "+1 more
  // to review" beside a failure was once the only trace of a hook that ran a script.
  for (const x of falantes.filter((y) => y.desfecho === 'avisou' || y.avisos.length)) {
    const heuristica = x.desfecho === 'avisou' && x.falhas.length > 0
    partes.push(
      bloco(
        x,
        {
          marca: t.amarelo('⚠'),
          frase: heuristica ? contar(x.falha, x.falhas.length) : contar(x.aviso, x.avisos.length),
          achados: heuristica ? [...x.falhas, ...x.avisos] : x.avisos,
          ensina: heuristica,
        },
        opcoes,
      ),
    )
  }
  partes.push(resto(m, opcoes))
  partes.push(exclusoes(m.ignorados, { ...opcoes, tudo }))
  partes.push(faixa(m, opcoes))

  const linhas = []
  for (const parte of partes) {
    if (!parte.length) continue
    if (linhas.length) linhas.push('')
    linhas.push(...parte)
  }
  return linhas
}

/** Several repositories: one line each, and the bar has a fixed width on purpose. */
export function desenharResumo(modelos, { cor = false, largura = LARGURA_MAXIMA } = {}) {
  const t = tintas(cor)
  const nomes = modelos.map((m) => limpo(m.nome, 60))
  const coluna = Math.max(...nomes.map(medir))
  const linhas = [t.forte('summary')]
  modelos.forEach((m, i) => {
    const nome = encher(nomes[i], coluna)
    const palavra = FAIXAS[m.veredito][0]
    const tinta = { passou: 'verde', falhou: 'vermelho', vazio: 'fraco' }[m.veredito] ?? 'amarelo'
    if (m.veredito === 'erro' || m.veredito === 'vazio' || m.veredito === 'quebrou') {
      const [primeira] = quebrar(fraseDoVeredito(m), Math.max(24, largura - coluna - 24))
      linhas.push(`  ${nome}  ${t[tinta](palavra.padEnd(6))}${t.fraco(`  ${primeira}`)}`)
      return
    }
    // With "does not apply" out of the denominator each repository has its own total,
    // and a bar as long as the total would make 2 of 6 look worse than 3 of 11.
    const boas = m.contam - m.falharam
    const cheias = Math.round((boas / m.contam) * 10)
    const barra = '█'.repeat(cheias) + '·'.repeat(10 - cheias)
    linhas.push(
      `  ${nome}  ${t[tinta](`${palavra.padEnd(6)}  ${barra}`)}  ${boas} of ${m.contam}` +
        (m.avisaram ? t.fraco(` · ${m.avisaram} to look at`) : ''),
    )
  })
  return linhas
}
