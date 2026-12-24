#!/usr/bin/env node
// build — the package that goes to npm, built from a commit.
//
// TWO WAYS TO INSTALL, AND ONE LIST. `files` in package.json is the list of what runs.
// `npx github:Navesz/rebar` installs it as it is. This script builds the npm package from
// the same list and changes three things:
//
//   the name     `rebar` on npm is somebody else's Sass framework.
//   the commit   goes in as `gitHead`. A registry install leaves no trace of where the
//                code came from, and `rebar new` pins the project it writes to the commit
//                that wrote it (new/identidade.mjs).
//   the comments go out of the rulers. They are most of the weight, and they are for
//                whoever changes a rule. Every line keeps its number, so an error points
//                at the same line on GitHub, and each file ends with the address of the
//                original. What `rebar new` copies into a project goes byte for byte.
//
// THE COMMENTS ARE CUT BY A PARSER AND CHECKED BY IT. Prettier, the one dependency here,
// carries a JavaScript parser. It says where each comment is, the code without them is
// parsed again, and a tree that differs in anything but position stops the build.
//
//   node tooling/package/build.mjs                  builds into a new folder under temp
//   node tooling/package/build.mjs --dir=<folder>   builds there; it must not exist
//   node tooling/package/build.mjs --pack           and makes the .tgz beside it
//   node tooling/package/build.mjs --release=v1.2.3 refuses unless HEAD is that tag, on
//                                                   origin/main, with the version in it
//
// It publishes nothing. `.github/workflows/publish.yml` does, when a person starts it.
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const REPOSITORIO = 'https://github.com/Navesz/rebar'

/** The name on npm. Free on 2026-12-24; whoever owns the npm account has the last word. */
export const NOME_NO_NPM = 'rebar-check'

/** Read by a person changing a rule, and shipped without comments. */
const SEM_COMENTARIO = /^tooling\/(?:rebar-check|report|security)\/.+\.mjs$/

/** npm adds every README it finds. The package has one language, the registry's. */
const FORA = /^README\.[\w-]+\.md$/

/**
 * npm as `node npm-cli.js`: on Windows `npm` is a batch file, and starting one takes a
 * shell. npm sits next to Node there and under ../lib on Linux and macOS.
 */
export function npm(argumentos, opcoes = {}) {
  const dirNode = dirname(process.execPath)
  const cli = [
    process.env.npm_execpath,
    join(dirNode, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dirNode, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ].find((p) => p && /npm-cli\.js$/.test(p) && existsSync(p))
  if (!cli) throw new Error('npm-cli.js is neither next to this node nor in ../lib')
  const r = spawnSync(process.execPath, [cli, ...argumentos], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    ...opcoes,
  })
  if (r.error || r.status !== 0)
    throw new Error(`npm ${argumentos[0]}: ${(r.stderr || r.error?.message || '').trim()}`)
  return r.stdout
}

/** What npm would put in the package of a folder: `[{ path, size }]`, `size`, `unpackedSize`. */
export function listar(dir) {
  // npm 10 answers an array of packages and npm 11 an object by name.
  const saida = JSON.parse(npm(['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: dir }))
  return Array.isArray(saida) ? saida[0] : Object.values(saida)[0]
}

/** The .tgz of a built package, beside its folder: inside, the next pack would carry it. */
export function empacotar(dir) {
  const fora = dirname(dir)
  const saida = npm(['pack', '--ignore-scripts', '--pack-destination', fora], { cwd: dir })
  return join(fora, saida.trim().split('\n').pop())
}

const git = (...args) => gitEm(RAIZ, ...args)
function gitEm(raiz, ...args) {
  const r = spawnSync('git', ['-C', raiz, ...args], { encoding: 'utf8', windowsHide: true })
  if (r.status !== 0) throw new Error(`git ${args[0]}: ${r.stderr.trim()}`)
  return r.stdout.trim()
}

/**
 * The commit a tree IS, or null when a tracked file differs from it. The stamp says the
 * code is that commit, so a tree with changes goes without one, and `rebar new` from it
 * writes the marker that fails loudly instead of a wrong pin.
 */
export function commitDaArvore(raiz = RAIZ) {
  if (gitEm(raiz, 'status', '--porcelain', '--untracked-files=no')) return null
  return gitEm(raiz, 'rev-parse', '--verify', 'HEAD^{commit}')
}

// ─────────────────────────────────────────────────────────── the comments

let analisador = null
async function analisar(texto) {
  analisador ??= (await import('prettier/plugins/babel')).parsers.babel
  return analisador.parse(texto, { filepath: 'a.mjs' })
}

/** The tree without what moves when a comment leaves. */
function forma(no) {
  if (Array.isArray(no)) return no.map(forma)
  if (no === null || typeof no !== 'object') return typeof no === 'bigint' ? `${no}n` : no
  if (no instanceof RegExp) return String(no)
  const saida = {}
  for (const [k, v] of Object.entries(no)) {
    if (/^(?:start|end|loc|range|comments|tokens|errors|\w*Comments)$/.test(k)) continue
    if (k === 'extra') {
      // `raw` is how a literal is written, and it has to survive. The rest are positions.
      saida.raw = v?.raw
      continue
    }
    saida[k] = forma(v)
  }
  return saida
}

/**
 * The code without its comments, one line for every line. A comment alone on its lines
 * leaves them empty; one beside code leaves the code. Throws when the result is not the
 * same program.
 */
export async function semComentarios(texto, origem) {
  const arvore = await analisar(texto)
  let saida = ''
  let desde = 0
  for (const c of arvore.comments) {
    // The shebang is a comment to the parser and the reason the file runs at all.
    if (c.start === 0 && texto.startsWith('#!')) continue
    saida += texto.slice(desde, c.start)
    // A space where the comment was: `a/* */b` is two names.
    saida += ` ${texto.slice(c.start, c.end).replace(/[^\n]/g, '')}`
    desde = c.end
  }
  saida += texto.slice(desde)
  // Only spaces that end a line, and only on lines outside a template: the tree below
  // holds the text of every template, so a cut inside one stops the build.
  const limpa = saida.replace(/[ \t]+$/gm, '')
  const antes = JSON.stringify(forma(arvore.program))
  if (antes !== JSON.stringify(forma((await analisar(limpa)).program)))
    throw new Error(`${origem}: the code changed when its comments left`)
  if (limpa.split('\n').length !== texto.split('\n').length)
    throw new Error(`${origem}: a line moved when its comments left`)
  return limpa
}

// ─────────────────────────────────────────────────────────── the package

function manifesto(commit) {
  const { version, type, engines, bin, exports } = JSON.parse(
    readFileSync(join(RAIZ, 'package.json'), 'utf8'),
  )
  return {
    name: NOME_NO_NPM,
    version,
    description:
      'Checks what a repository would do to an AI agent that opens it, and that its engineering basics are enforced. No dependencies, no network.',
    keywords: [
      'security',
      'prompt-injection',
      'ai-agents',
      'mcp',
      'claude-code',
      'cursor',
      'sarif',
      'linter',
      'ci',
    ],
    homepage: 'https://navesz.github.io/rebar-site/',
    bugs: `${REPOSITORIO}/issues`,
    repository: { type: 'git', url: `git+${REPOSITORIO}.git` },
    license: 'Apache-2.0',
    author: 'Navesz (https://github.com/Navesz)',
    type,
    engines,
    // npx runs the bin named like the package.
    bin: { [NOME_NO_NPM]: bin.rebar, ...bin },
    exports,
    ...(commit && { gitHead: commit }),
  }
}

/**
 * Builds the package into `destino`, which must not exist.
 * @returns {Promise<{ destino: string, commit: string|null, arquivos: string[] }>}
 */
export async function construir(destino) {
  if (existsSync(destino)) throw new Error(`${destino} already exists`)
  const commit = commitDaArvore()
  const arquivos = listar(RAIZ)
    .files.map((f) => f.path)
    .filter((p) => p !== 'package.json' && !FORA.test(p))
  const rastreados = new Set(git('ls-files', '-z').split('\0'))
  const soltos = arquivos.filter((p) => !rastreados.has(p))
  if (soltos.length) throw new Error(`not tracked by git: ${soltos.join(', ')}`)
  for (const p of arquivos) {
    const [de, para] = [join(RAIZ, p), join(destino, p)]
    mkdirSync(dirname(para), { recursive: true })
    if (!SEM_COMENTARIO.test(p)) {
      copyFileSync(de, para)
      continue
    }
    const codigo = await semComentarios(readFileSync(de, 'utf8').replace(/\r\n/g, '\n'), p)
    const original = commit ? `// With its comments: ${REPOSITORIO}/blob/${commit}/${p}\n` : ''
    writeFileSync(para, codigo + original)
  }
  writeFileSync(join(destino, 'package.json'), `${JSON.stringify(manifesto(commit), null, 2)}\n`)
  return { destino, commit, arquivos: [...arquivos, 'package.json'].sort() }
}

/** Why this tree is not the release it is asked to be, or null. */
function porqueNaoLanca(tag) {
  const { version } = JSON.parse(readFileSync(join(RAIZ, 'package.json'), 'utf8'))
  if (tag !== `v${version}`) return `the tag is ${tag} and package.json says ${version}`
  if (git('status', '--porcelain', '--untracked-files=no')) return 'the tree has changes'
  const cabeca = git('rev-parse', 'HEAD')
  let daTag
  try {
    daTag = git('rev-parse', '--verify', `refs/tags/${tag}^{commit}`)
  } catch {
    return `there is no tag ${tag} here`
  }
  if (daTag !== cabeca) return `${tag} is ${daTag.slice(0, 7)} and this is ${cabeca.slice(0, 7)}`
  if (
    !git('branch', '-r', '--contains', cabeca)
      .split('\n')
      .some((l) => l.trim() === 'origin/main')
  )
    return 'the commit is not on origin/main, so the projects `rebar new` writes could not fetch it'
  return null
}

async function principal(args) {
  const valor = (nome) => args.find((a) => a.startsWith(`--${nome}=`))?.slice(nome.length + 3)
  if (args.some((a) => !/^--(?:pack|dir=.+|release=.+)$/.test(a))) {
    console.error(
      'usage: node tooling/package/build.mjs [--dir=<folder>] [--pack] [--release=<tag>]',
    )
    return 2
  }
  if (valor('release')) {
    const porque = porqueNaoLanca(valor('release'))
    if (porque) {
      console.error(`package: not a release, ${porque}`)
      return 1
    }
  }
  const destino = valor('dir')
    ? resolve(valor('dir'))
    : join(mkdtempSync(join(tmpdir(), 'rebar-package-')), 'package')
  const { arquivos, commit } = await construir(destino)
  const { size, unpackedSize, name, version } = listar(destino)
  console.log(
    `${name}@${version} from ${commit?.slice(0, 7) ?? 'a tree with changes, so unstamped'}: ${arquivos.length} files, ` +
      `${Math.round(size / 1000)} kB packed, ${Math.round(unpackedSize / 1000)} kB on disk`,
  )
  console.log(destino)
  if (args.includes('--pack')) console.log(empacotar(destino))
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await principal(process.argv.slice(2))
  } catch (e) {
    console.error(`package: ${e.message}`)
    process.exitCode = 1
  }
}
