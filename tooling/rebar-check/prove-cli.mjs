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
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'

import { REGRAS as DO_CHECK } from './index.mjs'
import { REGRAS as DA_SEGURANCA } from '../security/index.mjs'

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
  // The options are read back from the refusal pattern of each command line, so an
  // option added there and forgotten in the help fails here.
  for (const programa of [CHECK, SEGURANCA]) {
    const fonte = readFileSync(join(RAIZ, programa[0]), 'utf8')
    const aceitas = /startsWith\('-'\) && !\/\^--\(([^)]*)\)\//.exec(fonte)
    assert.ok(aceitas, `${programa[0]} no longer refuses unknown options the way this reads it`)
    const ajuda = rodar(programa, '--help').saida
    for (const opcao of aceitas[1].replaceAll('$', '').split('|')) {
      assert.ok(ajuda.includes(`--${opcao}`), `${programa[0]} takes --${opcao} and does not say it`)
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
