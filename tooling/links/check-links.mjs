#!/usr/bin/env node
// Checks that every relative link and picture in the Markdown of this repository resolves.
//
// In a repository whose product is the manual, a broken link is the equivalent of
// a broken import: the AI follows the reference, does not find it, and rebuilds
// from scratch what was already written — paying context for information that
// already existed.
//
// What it reads: `[text](target)`, `![alt](picture)`, a badge with a link around it, and
// the `src`, `srcset` and `href` of HTML, which is how a README hands a phone a picture of
// its own. Pictures were left out until 2026-12-24, and so was the link around a badge:
// the badge that pointed at ESTADO.md would have outlived the move of that file in silence.
//
// An anchor into Markdown has to be a heading there. The first page now sends readers to a
// rule by its name, and a heading that is renamed leaves them at the top of a long document.
//
// And a translation has to be made of the same things as its original. `X.pt-BR.md` beside
// `X.md` is held to its headings, list items, table rows, code fences and link targets,
// section by section. It does not read the sentences: a bullet that was added in one language
// and forgotten in two is what it sees.
//
// Zero dependencies. Usage: node tooling/links/check-links.mjs [root]

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, resolve } from 'node:path'

const raiz = resolve(process.argv[2] ?? process.cwd())

// Only what Git tracks: an ignored file is not part of the product.
// `-z` is mandatory: without it a document with an accent in its name comes back
// C-quoted, the read fails, and the step says it checked the links of a file it
// never opened. See HOLE 7 in tooling/secret/scan-secret.mjs.
//
// No `.trim()` either: with `-z` there is no line break to trim, and trimming
// would erase a space that is part of the name.
const arquivos = execFileSync('git', ['ls-files', '-z', '*.md'], {
  cwd: raiz,
  encoding: 'utf8',
})
  .split('\0')
  .filter(Boolean)

/** The end of a link or a picture, `](target)`, so a badge gives its picture and its link. */
const ALVO = /\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
const HTML = /<(?:a|img|source)\b[^>]*>/g
const ATRIBUTO = /\b(src|href|srcset)="([^"]*)"/g
/** What a backtick holds is shown and not followed. */
const semCodigo = (linha) => linha.replace(/(`+)(?!`).*?[^`]\1(?!`)/g, '')

function* destinosDe(linha) {
  const limpa = semCodigo(linha)
  for (const m of limpa.matchAll(ALVO)) yield m[1]
  for (const [tag] of limpa.matchAll(HTML))
    for (const [, nome, valor] of tag.matchAll(ATRIBUTO)) {
      if (nome !== 'srcset') yield valor
      else for (const parte of valor.split(',')) yield parte.trim().split(/\s+/)[0]
    }
}

/** The lines outside a code fence, with their numbers. */
function* linhasDeProsa(texto) {
  let dentroDeBloco = false
  for (const [i, linha] of texto.split(/\r?\n/).entries()) {
    if (/^\s*```/.test(linha)) dentroDeBloco = !dentroDeBloco
    else if (!dentroDeBloco) yield [i + 1, linha]
  }
}

/**
 * The anchors GitHub gives the headings of a document: lower case, only letters, digits,
 * `_`, `-` and blanks, each blank a hyphen, and a number after a name that came before.
 */
const lidas = new Map()
function ancorasDe(absoluto) {
  if (lidas.has(absoluto)) return lidas.get(absoluto)
  const ancoras = new Set()
  for (const [, linha] of linhasDeProsa(readFileSync(absoluto, 'utf8'))) {
    for (const [, id] of linha.matchAll(/<a\b[^>]*\b(?:id|name)="([^"]+)"/g)) ancoras.add(id)
    const m = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(linha)
    if (!m) continue
    const base = m[1]
      .replace(/<!--.*?-->/g, '')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
      .replace(/ /g, '-')
    let ancora = base
    for (let n = 1; ancoras.has(ancora); n++) ancora = `${base}-${n}`
    ancoras.add(ancora)
  }
  lidas.set(absoluto, ancoras)
  return ancoras
}

const quebrados = []

for (const relativo of arquivos) {
  const absoluto = join(raiz, relativo)
  for (const [linha, texto] of linhasDeProsa(readFileSync(absoluto, 'utf8'))) {
    for (const destino of destinosDe(texto)) {
      if (/^[a-z][a-z\d+.-]*:/i.test(destino)) continue
      const [caminho, ancora] = destino.split('#').map(decodeURIComponent)
      const alvo = caminho ? normalize(join(dirname(absoluto), caminho)) : absoluto
      const defeito = !existsSync(alvo)
        ? 'target does not exist'
        : ancora && /\.md$/i.test(alvo) && !ancorasDe(alvo).has(ancora)
          ? 'no heading has this anchor'
          : null
      if (defeito) quebrados.push({ arquivo: relativo, linha, destino, defeito })
    }
  }
}

const TRADUCAO = /\.([a-z]{2}(?:-[A-Z]{2})?)\.md$/

/** A target as every language writes it: no language in a name, and the badge text left out. */
const semIdioma = (destino) =>
  destino
    .replace(/^#.*/, '#')
    .replace(/^(https:\/\/img\.shields\.io\/)badge\/.*/, '$1badge')
    .replace(/\.[a-z]{2}(?:-[A-Z]{2})?\.(md|svg)\b/, '.$1')

/** What each section holds, in no order: a sentence may name its two links the other way. */
function secoesDe(relativo) {
  const secoes = [{ linha: 1, itens: ['start'] }]
  let cerca = false
  for (const [i, linha] of readFileSync(join(raiz, relativo), 'utf8').split(/\r?\n/).entries()) {
    const atual = () => secoes.at(-1).itens
    if (/^\s*```/.test(linha)) {
      if (!cerca) atual().push(`fence ${linha.trim().slice(3)}`)
      cerca = !cerca
      continue
    }
    if (cerca) continue
    const nivel = /^(#{1,6})\s/.exec(linha)?.[1].length
    if (nivel) secoes.push({ linha: i + 1, itens: [`heading of level ${nivel}`] })
    if (/^\s*[-*] /.test(linha)) atual().push('list item')
    if (/^\|/.test(linha)) atual().push('table row')
    for (const d of destinosDe(linha)) atual().push(`link to ${semIdioma(d)}`)
  }
  return secoes
}

/** The items of `a` that `b` has fewer of. */
function faltam(a, b) {
  const resto = [...b]
  return a.filter((x) => {
    const k = resto.indexOf(x)
    if (k !== -1) resto.splice(k, 1)
    return k === -1
  })
}

const tortos = []
for (const relativo of arquivos.filter((a) => TRADUCAO.test(a))) {
  const original = relativo.replace(TRADUCAO, '.md')
  if (!arquivos.includes(original)) continue
  const [la, ca] = [secoesDe(original), secoesDe(relativo)]
  const k = la.findIndex(
    ({ itens }, i) =>
      !ca[i] || faltam(itens, ca[i].itens).length > 0 || faltam(ca[i].itens, itens).length > 0,
  )
  if (k === -1 && la.length === ca.length) continue
  const [de, para] = k === -1 ? [undefined, ca[la.length]] : [la[k], ca[k]]
  const partes = [
    [`only in ${original}`, faltam(de?.itens ?? [], para?.itens ?? [])],
    ['only here', faltam(para?.itens ?? [], de?.itens ?? [])],
  ]
  tortos.push({
    arquivo: relativo,
    linha: para?.linha ?? ca.at(-1).linha,
    defeito: `this section is not the one of ${original}${de ? `:${de.linha}` : ''}`,
    destino: partes
      .filter(([, itens]) => itens.length)
      .map(([onde, itens]) => `${onde}, ${itens.join(', ')}`)
      .join('; '),
  })
}

if (quebrados.length === 0 && tortos.length === 0) {
  console.log(
    `[links] ${arquivos.length} files, no broken relative link, anchor or picture, ` +
      'and every translation is made of the same parts.',
  )
  process.exit(0)
}

console.error(
  `\n[links] ${quebrados.length} broken link(s), ${tortos.length} uneven translation(s):\n`,
)
for (const q of [...quebrados, ...tortos]) {
  console.error(`  error  ${q.arquivo}:${q.linha}  ${q.defeito}: ${q.destino}`)
}
console.error('')
process.exit(1)
