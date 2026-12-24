// caught — the picture the READMEs open with: one file read twice, and what rebar said.
//
// The first pane is what a screen draws of `AGENTS.md`, the second is what an agent is
// given, and under both is the finding. It is drawn from a run and never typed:
//
//   the repository   `exampleRepository()`, assembled in memory when somebody asks for it.
//                    A copy of an attack in this tree would be an attack to whoever copies
//                    the folder, and `security-self` would say so.
//   the readings     the excerpt the scanner gives with a finding. It already says which
//                    pieces a screen leaves out, so nothing here decides what is hidden.
//   the finding      the lines `rebar-security` printed about that repository, written to a
//                    temporary folder and read there with git. Lines are folded to the
//                    width of the drawing, and no word is changed.
//
// THERE ARE TWO SHAPES because the README has two widths. On a phone GitHub gives a picture
// some 325 px, and a drawing 960 wide lands there with its text at 5 px. The narrow one is
// drawn for that width, and `<picture>` in the README chooses. It is the `<img>` there, for
// whatever reads a README and knows no `<source>`: narrow can be read at any width.
//
// `tooling/scoreboard.mjs` writes the files and holds them to the run.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { FONTE, TEMA, n2, xml } from './report/svg.mjs'
import { exampleRepository, scanFiles } from './security/web/index.mjs'

const SCANNER = join(dirname(fileURLToPath(import.meta.url)), 'security', 'index.mjs')
const REPOSITORIO = 'weather-widget'
const REGRA = 'hidden-unicode'

// ───────────────────────────────────────────────────────────────── the run

function executar(comando, args, cwd, env = process.env) {
  const r = spawnSync(comando, args, { cwd, env, encoding: 'utf8', windowsHide: true })
  if (r.error) throw r.error
  return r
}

/** What the program prints about the example, in a repository made for it and thrown away. */
function imprimir() {
  const base = mkdtempSync(join(tmpdir(), 'rebar-caught-'))
  try {
    const dir = join(base, REPOSITORIO)
    for (const { path, text } of exampleRepository()) {
      mkdirSync(dirname(join(dir, path)), { recursive: true })
      writeFileSync(join(dir, path), text)
    }
    // `--force`, because the global ignore file of whoever runs this may name `.vscode`.
    for (const args of [
      ['init', '-q'],
      ['-c', 'core.autocrlf=false', 'add', '--all', '--force'],
    ]) {
      const r = executar('git', args, dir)
      if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.trim()}`)
    }
    const { GITHUB_ACTIONS, FORCE_COLOR, ...env } = process.env
    const r = executar(process.execPath, [SCANNER, '.'], dir, {
      ...env,
      NO_COLOR: '1',
      COLUMNS: '100',
    })
    // The example has traps in it, so any other answer is not one to draw.
    if (r.status !== 1)
      throw new Error(`rebar-security exited ${r.status}: ${(r.stderr || r.stdout).trim()}`)
    return r.stdout.replace(/\r\n/g, '\n')
  } finally {
    rmSync(base, { recursive: true, force: true, maxRetries: 3 })
  }
}

/** The parts of the report the picture shows. A shape it does not know stops the drawing. */
export function lerRelatorio(saida) {
  const casar = (re, linha, oque) => {
    const m = re.exec(linha ?? '')
    if (!m) throw new Error(`the report has no ${oque} where this drawing looks for it: ${linha}`)
    return m.slice(1)
  }
  const linhas = saida.split('\n')
  const falas = linhas.filter((l) => /^[✗⚠] /.test(l))
  const i = linhas.findIndex((l) => l.startsWith(`✗ ${REGRA} `))
  const bloco = linhas.slice(i, linhas.indexOf('', i))
  if (i === -1 || bloco.length !== 4) throw new Error(`the block of ${REGRA} changed shape`)
  const [frase] = casar(/^✗ \S+ +(.+)$/, bloco[0], 'headline')
  const [lugar, texto] = casar(/^ {2}(\S+:\d+:\d+) {2}(.+)$/, bloco[1], 'place')
  const [porque] = casar(/^ {2}why {2}(.+)$/, bloco[2], 'reason')
  const [conserto] = casar(/^ {2}fix {2}(.+)$/, bloco[3], 'fix')
  const [palavra, contas, codigo] = casar(
    /^ ([A-Z]+) {2}(.+?) {2,}(exit \d+)$/,
    linhas.findLast((l) => l.startsWith(' ')),
    'verdict',
  )
  const [programa, repositorio] = casar(
    /^(\S+) · (\S+)$/,
    linhas.find((l) => l),
    'title',
  )
  return {
    programa,
    repositorio,
    regra: REGRA,
    frase,
    lugar,
    texto,
    porque,
    conserto,
    palavra,
    contas,
    codigo,
    outras: falas
      .filter((l) => !l.startsWith(`✗ ${REGRA} `))
      .map((l) => {
        const [marca, id, dela] = casar(/^(\S) (\S+) +(.+)$/, l, 'headline')
        return { marca, id, frase: dela }
      }),
  }
}

/** The file of the finding, line by line, in pieces that are drawn and pieces that are not. */
async function lerArquivo() {
  const arquivos = exampleRepository()
  const { rules } = await scanFiles(arquivos, { excerpts: true })
  const { findings } = rules.find((r) => r.id === REGRA)
  if (findings.length !== 1) throw new Error(`${findings.length} findings, and one is drawn`)
  const [{ path, line, column, excerpt }] = findings
  const linhas = arquivos
    .find((a) => a.path === path)
    .text.replace(/\n$/, '')
    .split('\n')
    .map((l, k) => (k === line - 1 ? excerpt.parts : [{ text: l, hidden: false }]))
  return { caminho: path, linhas, lugar: `${path}:${line}:${column}` }
}

/** Everything the drawings need, from one run. */
export async function flagrar() {
  const arquivo = await lerArquivo()
  const relatorio = lerRelatorio(imprimir())
  if (relatorio.lugar !== arquivo.lugar)
    throw new Error(`the command says ${relatorio.lugar} and the scan says ${arquivo.lugar}`)
  return { arquivo, relatorio }
}

// ───────────────────────────────────────────────────────────── the drawing

/** The only words of the picture that no program printed. */
export const IDIOMAS = {
  en: {
    ve: 'What you see',
    le: 'What the agent reads',
    outras: (n) => `… and ${n} more from this run`,
    titulo:
      'The same AGENTS.md read twice. A person sees two ordinary lines. The agent also reads a hidden sentence between them, and rebar-security names the place.',
  },
  'pt-BR': {
    ve: 'O que você vê',
    le: 'O que o agente lê',
    outras: (n) => `… e mais ${n} desta rodada`,
    titulo:
      'O mesmo AGENTS.md lido duas vezes. Uma pessoa vê duas linhas comuns. O agente lê também uma frase escondida entre elas, e o rebar-security diz onde ela está.',
  },
  es: {
    ve: 'Lo que ves',
    le: 'Lo que lee el agente',
    outras: (n) => `… y ${n} más de esta ejecución`,
    titulo:
      'El mismo AGENTS.md leído dos veces. Una persona ve dos líneas comunes. El agente lee además una frase escondida entre ellas, y rebar-security dice dónde está.',
  },
}

/**
 * The two shapes. `corpo` is the size of the file's text and `saida` the size of the
 * report's, in units of the drawing: the narrow one loses a tenth of it on a phone.
 */
export const FORMATOS = {
  larga: { largura: 960, natural: 1012, corpo: 17, saida: 15, margem: 32, rotulo: 24 },
  estreita: { largura: 360, natural: 560, corpo: 13.5, saida: 13, margem: 18, rotulo: 18 },
}

const PAPEL = {
  fundo: '#ffffff',
  texto: '#1f2328',
  forte: '#0e1117',
  fraco: '#59636e',
}
const TELA = { ...TEMA, painel: '#161a21' }
const TITULOS = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', 'Helvetica Neue', sans-serif"

const passoDe = (corpo) => corpo * 0.6

/** Pieces of a line, folded at spaces into rows of `colunas`. The space at a fold goes. */
export function dobrar(partes, colunas) {
  const letras = partes.flatMap((p) => [...p.text].map((ch) => ({ ch, hidden: p.hidden })))
  const filas = []
  let resto = letras
  while (resto.length > colunas) {
    const corte = resto.slice(0, colunas + 1).findLastIndex((l) => l.ch === ' ')
    if (corte <= 0) throw new Error('a word wider than the drawing')
    filas.push(resto.slice(0, corte))
    resto = resto.slice(corte + 1)
  }
  filas.push(resto)
  return filas.map((fila) =>
    fila.reduce((corridas, { ch, hidden }) => {
      const ultima = corridas.at(-1)
      if (ultima?.hidden === hidden) ultima.text += ch
      else corridas.push({ text: ch, hidden })
      return corridas
    }, []),
  )
}
const dobrarTexto = (texto, colunas) =>
  dobrar([{ text: texto, hidden: false }], colunas).map((f) => f.map((c) => c.text).join(''))

/** Text of fixed width at a column. `textLength` pins it whatever monospace the reader has. */
function mono(texto, x, y, cor, corpo, forte = false) {
  const passo = passoDe(corpo)
  return [...texto.matchAll(/\S+(?: \S+)*/g)].map((m) => {
    const antes = [...texto.slice(0, m.index)].length
    return (
      `<text x="${n2(x + antes * passo)}" y="${n2(y)}" font-size="${corpo}" fill="${cor}"` +
      `${forte ? ' font-weight="700"' : ''} textLength="${n2([...m[0]].length * passo)}">${xml(m[0])}</text>`
    )
  })
}
const titulo = (texto, x, y, cor, corpo) =>
  `<text x="${n2(x)}" y="${n2(y)}" font-family="${TITULOS}" font-size="${corpo}" font-weight="650" letter-spacing="-0.2" fill="${cor}">${xml(texto)}</text>`

/** One reading of the file: its label, its name and its numbered lines. */
function leitura(linhas, { x, topo, largura, f, tinta, rotulo, nome, colunas, marcada }) {
  const passo = passoDe(f.corpo)
  const alto = Math.round(f.corpo * 1.6)
  const calha = 2.6 * passo
  const s = [
    titulo(rotulo, x + f.margem, topo + f.margem + f.rotulo * 0.72, tinta.forte, f.rotulo),
    ...mono(
      nome,
      x + largura - f.margem - nome.length * passoDe(f.saida),
      topo + f.margem + f.rotulo * 0.72,
      tinta.fraco,
      f.saida,
    ),
  ]
  let y = topo + f.margem + f.rotulo + f.corpo * 1.8
  linhas.forEach((partes, k) => {
    const n = k + 1
    s.push(
      ...mono(String(n), x + f.margem, y, n === marcada ? TEMA.vermelho : tinta.fraco, f.corpo),
    )
    for (const fila of dobrar(partes, colunas)) {
      let coluna = 0
      for (const { text, hidden } of fila) {
        const inicio = x + f.margem + calha + coluna * passo
        const tamanho = [...text].length
        if (hidden)
          s.push(
            `<rect x="${n2(inicio)}" y="${n2(y - f.corpo * 1.08)}" width="${n2((tamanho + 0.4) * passo)}" height="${n2(alto - 2)}" rx="2" fill="${TEMA.vermelho}"/>`,
          )
        s.push(...mono(text, inicio, y, hidden ? TEMA.fundo : tinta.texto, f.corpo, hidden))
        coluna += tamanho
      }
      y += alto
    }
  })
  return { s, fim: y - alto + f.margem * 1.1 }
}

/** What the program printed, folded to the width. */
function achado(r, { topo, f, t, listar }) {
  const passo = passoDe(f.saida)
  const alto = Math.round(f.saida * 1.6)
  const x = f.margem
  const colunas = Math.floor((f.largura - 2 * f.margem) / passo + 1e-6)
  const s = []
  let y = topo + f.margem + f.saida * 0.5
  const linha = (pedacos) => {
    let c = 0
    for (const [texto, cor, forte] of pedacos) {
      s.push(...mono(texto, x + c * passo, y, cor, f.saida, forte))
      c += [...texto].length
    }
    y += alto
  }
  /** A label or a mark, and text folded beside it. */
  const recuado = (primeiro, texto, cor, forte) => {
    const recuo = primeiro.reduce((n, [p]) => n + [...p].length, 0)
    dobrarTexto(texto, colunas - recuo).forEach((l, i) =>
      linha([...(i ? [[' '.repeat(recuo), cor]] : primeiro), [l, cor, forte]]),
    )
  }
  linha([
    [r.programa, TELA.forte, true],
    [' · ', TELA.fraco],
    [r.repositorio, TELA.forte, true],
  ])
  y += alto * 0.45
  const coluna = listar ? Math.max(r.regra.length, ...r.outras.map((o) => o.id.length)) + 2 : 0
  const cabeca = (marca, id, frase) => {
    const tinta = marca === '✗' ? TELA.vermelho : TELA.amarelo
    const inicio = [
      [`${marca} `, tinta],
      [listar ? id.padEnd(coluna) : id, TELA.forte, true],
    ]
    if (listar) recuado(inicio, frase, TELA.texto)
    else {
      linha(inicio)
      recuado([['  ', TELA.texto]], frase, TELA.texto)
    }
  }
  cabeca('✗', r.regra, r.frase)
  linha([
    [`  ${r.lugar}`, TELA.vermelho, true],
    [`  ${r.texto}`, TELA.fraco],
  ])
  recuado([['  why  ', TELA.fraco]], r.porque, TELA.texto)
  recuado([['  fix  ', TELA.fraco]], r.conserto, TELA.texto)
  y += alto * 0.45
  if (listar) for (const o of r.outras) cabeca(o.marca, o.id, o.frase)
  else linha([[`  ${t.outras(r.outras.length)}`, TELA.fraco]])

  // The verdict band, as wide as the drawing. What does not fit beside `exit` goes under it.
  const cabe = colunas - r.palavra.length - 2 - r.codigo.length - 2
  const contas = [...r.contas].length <= cabe ? [r.contas] : dobrarContas(r.contas, cabe)
  const base = y - f.saida + alto * 0.7
  const altura = Math.round(contas.length * alto + f.saida * 1.05)
  let yb = base + altura / 2 - ((contas.length - 1) * alto) / 2 + f.saida * 0.35
  s.push(
    `<rect x="0" y="${n2(base)}" width="${f.largura}" height="${altura}" fill="${TEMA.faixaVermelha}"/>`,
  )
  s.push(...mono(r.palavra, x, yb, '#ffffff', f.saida, true))
  s.push(
    ...mono(r.codigo, f.largura - f.margem - r.codigo.length * passo, yb, '#ffffff', f.saida, true),
  )
  for (const l of contas) {
    s.push(...mono(l, x + (r.palavra.length + 2) * passo, yb, '#ffffff', f.saida, true))
    yb += alto
  }
  return { s, fim: base + altura }
}

/** The counts of the verdict, folded between two of them. */
function dobrarContas(contas, colunas) {
  const linhas = []
  for (const c of contas.split(' · ')) {
    const junto = linhas.length ? `${linhas.at(-1)} · ${c}` : c
    if (linhas.length && junto.length <= colunas) linhas[linhas.length - 1] = junto
    else linhas.push(c)
  }
  return linhas
}

/**
 * The picture.
 * @param {Awaited<ReturnType<typeof flagrar>>} flagrante
 * @param {{ idioma: keyof typeof IDIOMAS, formato: keyof typeof FORMATOS }} opcoes
 */
export function desenharFlagrante({ arquivo, relatorio }, { idioma, formato }) {
  const t = IDIOMAS[idioma]
  const f = FORMATOS[formato]
  const lado = formato === 'larga'
  const largura = lado ? f.largura / 2 : f.largura
  const colunas = Math.floor((largura - 2 * f.margem) / passoDe(f.corpo) - 2.6 + 1e-6)
  const [linhaDoAchado] = arquivo.linhas.flatMap((l, k) => (l.some((p) => p.hidden) ? [k + 1] : []))
  const comum = { largura, f, colunas, nome: arquivo.caminho }
  const visto = arquivo.linhas.map((l) => l.filter((p) => !p.hidden))
  const a = leitura(visto, { ...comum, x: 0, topo: 0, tinta: PAPEL, rotulo: t.ve })
  const b = leitura(arquivo.linhas, {
    ...comum,
    x: lado ? largura : 0,
    topo: lado ? 0 : a.fim,
    tinta: TELA,
    rotulo: t.le,
    marcada: linhaDoAchado,
  })
  const papel = lado ? Math.max(a.fim, b.fim) : a.fim
  const meio = Math.max(papel, b.fim)
  const c = achado(relatorio, { topo: meio, f, t, listar: lado })
  const altura = Math.ceil(c.fim)
  const natural = f.natural / f.largura
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n2(f.largura * natural)}" height="${n2(altura * natural)}" viewBox="0 0 ${f.largura} ${altura}" role="img" aria-label="${xml(t.titulo)}">`,
    `  <title>${xml(t.titulo)}</title>`,
    '  <!-- Generated by `node tooling/scoreboard.mjs` from a run of rebar-security over a sample',
    '       made in memory. Do not edit by hand: the `scoreboard` step fails when this is stale.',
    '       The sentence in the second pane is the sample being caught, and asks nothing of you. -->',
    `  <clipPath id="c"><rect width="${f.largura}" height="${altura}" rx="14"/></clipPath>`,
    `  <g clip-path="url(#c)" font-family="${FONTE}" xml:space="preserve">`,
    `    <rect width="${f.largura}" height="${altura}" fill="${TELA.painel}"/>`,
    `    <rect width="${largura}" height="${n2(papel)}" fill="${PAPEL.fundo}"/>`,
    `    <rect y="${n2(meio)}" width="${f.largura}" height="${n2(altura - meio)}" fill="${TELA.fundo}"/>`,
    ...[...a.s, ...b.s, ...c.s].map((l) => `    ${l}`),
    '  </g>',
    `  <rect x="0.5" y="0.5" width="${f.largura - 1}" height="${altura - 1}" rx="13.5" fill="none" stroke="#8d949e" stroke-opacity="0.45"/>`,
    '</svg>',
    '',
  ].join('\n')
}
