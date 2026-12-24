// WHAT EACH PROGRAM ANSWERS WITHOUT A REPOSITORY
//
// `--help` was an error in both rulers until 2026-12-24: "unknown option: --help",
// exit 2, the code of a wrong invocation. It is the first thing a stranger types,
// and the only way left to learn a rule's name was to misspell one.
//
// Everything runs in an empty folder that is not a git repository, because that is
// the claim: these answers read none.
//
//   node --test tooling/rebar-check/prove-cli.mjs

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'

import { COMUNS } from '../report/opcoes.mjs'
import { OPCOES as DA_LINHA, REGRAS as DA_SEGURANCA } from '../security/index.mjs'
import { REGRAS as DO_CHECK } from './index.mjs'

const RAIZ = fileURLToPath(new URL('../../', import.meta.url))
const VERSAO = JSON.parse(readFileSync(join(RAIZ, 'package.json'), 'utf8')).version
const CHECK = ['tooling/rebar-check/index.mjs']
const SEGURANCA = ['tooling/security/index.mjs']
const NEW = [...CHECK, 'new']

const vazia = mkdtempSync(join(tmpdir(), 'rebar-prove-cli-'))
after(() => rmSync(vazia, { recursive: true, force: true, maxRetries: 3 }))

function rodar([programa, ...antes], ...args) {
  const r = spawnSync(process.execPath, [join(RAIZ, programa), ...antes, ...args], {
    cwd: vazia,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
    windowsHide: true,
  })
  return { codigo: r.status, saida: r.stdout, erro: r.stderr }
}

test('--help and -h print the usage on stdout and exit 0, in the three programs', () => {
  for (const [programa, marca] of [
    [CHECK, /^rebar: checks/],
    [SEGURANCA, /^rebar-security: known/],
    [NEW, /rebar new: generates/],
  ]) {
    for (const opcao of ['--help', '-h']) {
      const r = rodar(programa, opcao)
      assert.equal(r.codigo, 0, `${programa.join(' ')} ${opcao}: ${r.erro}`)
      assert.match(r.saida, marca)
      assert.match(r.saida, /^Usage$/m)
      assert.equal(r.erro, '', 'help is an answer, not an error')
    }
  }
})

test('the help names every option the program takes', () => {
  // Both rulers read their command line with the table the help is written from. The one
  // option with no line of help is the first name of --suggest-allowlist, kept because
  // it is in the scripts of whoever wrote it down.
  for (const [programa, opcoes] of [
    [CHECK, COMUNS],
    [SEGURANCA, DA_LINHA],
  ]) {
    const ajuda = rodar(programa, '--help').saida
    for (const { nome, ajuda: texto } of opcoes) {
      assert.equal(rodar(programa, `--${nome}=`).codigo, 2, `--${nome}= is not a value`)
      if (nome === 'sugerir-allowlist') continue
      assert.match(ajuda, new RegExp(`^  --${nome}\\b`, 'm'), `${programa[0]} --${nome}`)
      assert.ok(texto && ajuda.includes(texto), nome)
    }
  }
})

test('--version prints the version of package.json and nothing else', () => {
  for (const programa of [CHECK, SEGURANCA]) {
    for (const opcao of ['--version', '-v']) {
      assert.deepEqual(rodar(programa, opcao), { codigo: 0, saida: `${VERSAO}\n`, erro: '' })
    }
  }
  const novo = rodar(NEW, '--version')
  assert.equal(novo.codigo, 0)
  assert.match(novo.saida, new RegExp(`^${VERSAO.replaceAll('.', '\\.')}$`, 'm'))
})

test('--list-rules prints every rule once, under what its failure costs', () => {
  for (const [programa, regras] of [
    [CHECK, DO_CHECK],
    [SEGURANCA, DA_SEGURANCA],
  ]) {
    const r = rodar(programa, '--list-rules')
    assert.equal(r.codigo, 0, r.erro)
    const [deterministicas, heuristicas] = r.saida.split(/^heuristic: .*$/m)
    for (const { id, classe, titulo } of regras) {
      const linha = new RegExp(`^  ${id} +N\\d  `, 'm')
      const [aqui, la] =
        classe === 'determinística'
          ? [deterministicas, heuristicas]
          : [heuristicas, deterministicas]
      assert.match(aqui, linha)
      assert.doesNotMatch(la, linha)
      assert.ok(aqui.includes(titulo), titulo)
    }
  }
})

test('a wrong option is still exit 2, one dash or two, and points at the help', () => {
  for (const programa of [CHECK, SEGURANCA]) {
    for (const opcao of ['--helo', '-x']) {
      const r = rodar(programa, opcao)
      assert.equal(r.codigo, 2, r.saida)
      assert.match(r.erro, new RegExp(`unknown option: ${opcao}`))
      assert.match(r.erro, /--help lists what it takes/)
    }
  }
})

test(
  'a git.exe committed to the repository is never the git that runs',
  { skip: process.platform !== 'win32' && 'only Windows looks in the current folder first' },
  () => {
    const dir = join(vazia, 'planted')
    mkdirSync(dir)
    writeFileSync(join(dir, 'README.md'), '# sample\n')
    for (const args of [
      ['init', '-q'],
      ['add', '-A'],
    ])
      assert.equal(spawnSync('git', ['-C', dir, ...args], { windowsHide: true }).status, 0)
    // An inert program: it refuses what git is asked, so a ruler that started it would say
    // that this is no repository, exit 2.
    copyFileSync(
      join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'whoami.exe'),
      join(dir, 'git.exe'),
    )
    // The shell of whoever runs this may have the switch on, and then nothing is proved.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !/^NoDefaultCurrentDirectoryInExePath$/i.test(k)),
    )
    const semProtecao = spawnSync(
      process.execPath,
      [
        '-e',
        "process.stdout.write(require('child_process').spawnSync('git', ['--version'], { cwd: process.argv[1], encoding: 'utf8' }).stdout)",
        dir,
      ],
      { encoding: 'utf8', env, windowsHide: true },
    )
    assert.doesNotMatch(semProtecao.stdout, /^git version/, 'the planted program did not bite')
    for (const [programa] of [CHECK, SEGURANCA])
      for (const [alvo, cwd] of [
        [dir, vazia],
        ['.', dir],
      ]) {
        const r = spawnSync(process.execPath, [join(RAIZ, programa), '--json', alvo], {
          cwd,
          encoding: 'utf8',
          env,
          windowsHide: true,
        })
        assert.ok([0, 1].includes(r.status), `${programa} ${alvo}: exit ${r.status}, ${r.stdout}`)
      }
  },
)
