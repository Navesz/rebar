// svg — a terminal drawn from the bytes a program printed.
//
// The input is the output itself, colour codes included, and not the data behind it. A
// picture of the terminal that is laid out by a second program is a second program: the
// README image and what `npx` prints drifted apart once that way (tooling/scoreboard.mjs
// has the numbers). Here nothing decides what to show. It only places characters.
//
// Every run of text is pinned to its column with `x` and `textLength`, because the font
// is whichever monospace the reader has, and a coloured band has to end where its text
// ends in all of them.

/** The site's dark background, and the inks that hold AA contrast on it. */
export const TEMA = {
  fundo: '#0e1117',
  borda: '#2f343c',
  texto: '#d7dbe0',
  forte: '#f5f7f9',
  fraco: '#8d949e',
  vermelho: '#ff6b6f',
  verde: '#57c274',
  amarelo: '#e3a44a',
  faixaVermelha: '#c92a36',
  faixaVerde: '#2f9e57',
  faixaAmarela: '#d18a1f',
}
const FRENTES = {
  30: '#0e1117',
  31: TEMA.vermelho,
  32: TEMA.verde,
  33: TEMA.amarelo,
  37: '#ffffff',
}
const FUNDOS = { 41: TEMA.faixaVermelha, 42: TEMA.faixaVerde, 43: TEMA.faixaAmarela }

export const FONTE =
  "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace"
const CORPO = 14
const PASSO = 8.4
const LINHA = 21
const MARGEM = 24
const TOPO = 44

export const xml = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
export const n2 = (n) => String(Math.round(n * 100) / 100)

/**
 * One printed line as runs of `{ texto, frente, fundo, forte, fraco }`. Only the codes
 * `node:util` writes for the inks in terminal.mjs are known, and any other throws: a
 * colour this drawing ignored would be a difference from the terminal.
 */
export function lerAnsi(linha) {
  const ESC = String.fromCharCode(27)
  const partes = linha.split(ESC)
  const corridas = []
  let e = { frente: null, fundo: null, forte: false, fraco: false, inverso: false }
  const por = (texto) => texto && corridas.push({ texto, ...e })
  por(partes[0])
  for (const p of partes.slice(1)) {
    const m = /^\[([\d;]*)m/.exec(p)
    if (!m) throw new Error('an escape sequence that is no colour')
    for (const c of m[1].split(';').map(Number)) {
      if (c === 0) e = { frente: null, fundo: null, forte: false, fraco: false, inverso: false }
      else if (c === 1) e = { ...e, forte: true }
      else if (c === 2) e = { ...e, fraco: true }
      else if (c === 22) e = { ...e, forte: false, fraco: false }
      else if (c === 7 || c === 27) e = { ...e, inverso: c === 7 }
      else if (c === 39) e = { ...e, frente: null }
      else if (c === 49) e = { ...e, fundo: null }
      else if (FRENTES[c]) e = { ...e, frente: FRENTES[c] }
      else if (FUNDOS[c]) e = { ...e, fundo: FUNDOS[c] }
      else throw new Error(`a colour code this drawing does not know: ${c}`)
    }
    por(p.slice(m[0].length))
  }
  return corridas
}

/**
 * The drawing.
 * @param {string} saida what the program printed
 * @param {{ comando: string, titulo: string, nota?: string }} opcoes `comando` goes in
 *   the title bar, `titulo` is the accessible name, `nota` a comment in the file
 */
export function desenharTerminal(saida, { comando, titulo, nota = '' }) {
  const linhas = saida
    .replace(/\r\n/g, '\n')
    .replace(/^\n+|\n+$/g, '')
    .split('\n')
    .map(lerAnsi)
  const colunas = Math.max(
    comando.length + 9,
    ...linhas.map((l) => l.reduce((n, c) => n + [...c.texto].length, 0)),
  )
  const largura = Math.ceil(MARGEM * 2 + colunas * PASSO)
  const altura = TOPO + 16 + linhas.length * LINHA + 14
  const corpo = []
  linhas.forEach((corridas, i) => {
    const topo = TOPO + 16 + i * LINHA
    let coluna = 0
    for (const c of corridas) {
      const tamanho = [...c.texto].length
      const x = MARGEM + coluna * PASSO
      const fundo = c.inverso ? TEMA.texto : c.fundo
      if (fundo)
        corpo.push(
          `<rect x="${n2(x)}" y="${n2(topo)}" width="${n2(tamanho * PASSO)}" height="${LINHA}" fill="${fundo}"/>`,
        )
      // Two blanks or more are a jump, not text: renderers disagree on what
      // `textLength` does to them, and some collapse them.
      for (const m of c.texto.matchAll(/\S+(?: \S+)*/g)) {
        const texto = m[0]
        const inicio = [...c.texto.slice(0, m.index)].length
        const cor = c.inverso
          ? TEMA.fundo
          : (c.frente ?? (c.forte ? TEMA.forte : c.fraco ? TEMA.fraco : TEMA.texto))
        corpo.push(
          `<text x="${n2(x + inicio * PASSO)}" y="${n2(topo + 15)}" fill="${cor}"` +
            `${c.forte ? ' font-weight="700"' : ''} textLength="${n2([...texto].length * PASSO)}">${xml(texto)}</text>`,
        )
      }
      coluna += tamanho
    }
  })
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${largura}" height="${altura}" viewBox="0 0 ${largura} ${altura}" role="img" aria-label="${xml(titulo)}">`,
    `  <title>${xml(titulo)}</title>`,
    ...(nota ? [`  <!-- ${nota} -->`] : []),
    `  <rect x="0.75" y="0.75" width="${largura - 1.5}" height="${altura - 1.5}" rx="12" fill="${TEMA.fundo}" stroke="${TEMA.borda}" stroke-width="1.5"/>`,
    `  <path d="M1 ${TOPO - 0.5}H${largura - 1}" stroke="${TEMA.borda}"/>`,
    `  <g font-family="${FONTE}" font-size="${CORPO}" xml:space="preserve">`,
    `    <text x="${MARGEM}" y="28" fill="${TEMA.fraco}">$ <tspan fill="${TEMA.forte}">${xml(comando)}</tspan></text>`,
    ...corpo.map((l) => `    ${l}`),
    '  </g>',
    '</svg>',
    '',
  ].join('\n')
}
