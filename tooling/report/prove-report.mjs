// WHAT THE REPORT PROMISES
//
// The rules have their proofs elsewhere. This file holds what happens between a rule and
// a person: that nothing a rule found is lost on the way, that a place can be opened,
// that the text is English and fits, and that a repository chosen by an attacker cannot
// speak through it, to a terminal or to the machine that runs the job.
//
//   node --test tooling/report/prove-report.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test, { after, before, describe } from 'node:test'
import { fileURLToPath } from 'node:url'

import { FORMATOS, IDIOMAS, desenharFlagrante, dobrar, flagrar, lerRelatorio } from '../caught.mjs'
import { REGRAS as DO_CHECK } from '../rebar-check/index.mjs'
import { ESPECIES, REGRAS as DA_SEGURANCA } from '../security/index.mjs'
import { IGNORAVEIS, naFaixa } from '../security/texto-seguro.mjs'
import { exampleRepository } from '../security/web/index.mjs'
import { AVISO, FALHA, achado, lugarNoBruto, relatar } from './achado.mjs'
import { LIMITE_DO_GITHUB, anotar } from './anotacoes.mjs'
import { modelar } from './modelo.mjs'
import { lerArgumentos, COMUNS } from './opcoes.mjs'
import { uriDe } from './sarif.mjs'
import { desenharTerminal, lerAnsi } from './svg.mjs'
import { desenhar, larguraDaSaida, querCor } from './terminal.mjs'
import { PALAVRAS_DA_CASA } from './proofs/portugues.mjs'
import { validar } from './proofs/validar-esquema.mjs'

const RAIZ = fileURLToPath(new URL('../../', import.meta.url))
const CHECK = 'tooling/rebar-check/index.mjs'
const SEGURANCA = 'tooling/security/index.mjs'
const ESQUEMA = JSON.parse(
  readFileSync(new URL('./proofs/sarif-schema-2.1.0.json', import.meta.url), 'utf8'),
)
const cp = (...n) => String.fromCodePoint(...n)

const base = mkdtempSync(join(tmpdir(), 'rebar-prove-report-'))
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 3 }))

function git(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true })
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`)
}

let quantos = 0
function repositorio(arquivos) {
  const dir = join(base, `r${++quantos}`)
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q')
  git(dir, 'config', 'core.autocrlf', 'false')
  for (const [caminho, texto] of Object.entries(arquivos)) {
    mkdirSync(dirname(join(dir, caminho)), { recursive: true })
    writeFileSync(join(dir, caminho), texto)
  }
  git(dir, 'add', '-A')
  return dir
}

/** The gate runs these inside GitHub Actions, so what that changes is asked for by name. */
function rodar(programa, args, { cwd = RAIZ, env = {} } = {}) {
  const limpo = { ...process.env }
  for (const k of ['GITHUB_ACTIONS', 'GITHUB_WORKSPACE', 'NO_COLOR', 'FORCE_COLOR', 'COLUMNS'])
    delete limpo[k]
  const r = spawnSync(process.execPath, [join(RAIZ, programa), ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...limpo, ...env },
    windowsHide: true,
  })
  return { codigo: r.status, saida: r.stdout, erro: r.stderr }
}

// ═════════════════════════════════════════════════════════ what each rule says

const TODAS = [...DO_CHECK, ...DA_SEGURANCA]
const frasesDe = (x) =>
  [x.falha, x.aviso ?? [], x.porque, x.conserto].flat().filter((s) => typeof s === 'string')

describe('what a rule says to a person', () => {
  test('every rule has a headline for a failure, a reason and a way out', () => {
    for (const x of TODAS) {
      assert.ok(typeof x.falha === 'string' || x.falha?.length === 2, `${x.id}: falha`)
      if (x.aviso !== undefined) assert.equal(x.aviso.length, 2, `${x.id}: aviso`)
      for (const campo of ['porque', 'conserto']) {
        assert.equal(typeof x[campo], 'string', `${x.id}: ${campo}`)
        assert.match(x[campo], /^[A-Z./a-z].*\.$/, `${x.id}: ${campo} is not a sentence`)
        // Two lines at 80 columns. A third one is where a person stops reading.
        assert.ok(x[campo].length <= 146, `${x.id}: ${campo} has ${x[campo].length} characters`)
      }
    }
  })

  test('none of it is in Portuguese', () => {
    const PORTUGUES = new RegExp(`[ãõçáéíóúâêô]|${PALAVRAS_DA_CASA.source}`, 'i')
    for (const x of TODAS)
      for (const s of frasesDe(x)) {
        // `conteudo/` is the folder the rule looks for, not a word of the sentence.
        assert.doesNotMatch(s.replaceAll('conteudo/', ''), PORTUGUES, x.id)
      }
    for (const s of Object.values(ESPECIES)) assert.doesNotMatch(s, PORTUGUES)
  })

  test('every kind of secret the scanner knows has a name in the report', () => {
    const fonte = readFileSync(join(RAIZ, 'tooling/secret/scan-secret.mjs'), 'utf8')
    const nomes = [...fonte.matchAll(/^    nome: '([^']+)',$/gm)].map((m) => m[1])
    assert.ok(nomes.length >= 20, `read ${nomes.length} names, and the scanner has more`)
    assert.deepEqual(
      nomes.filter((n) => !Object.hasOwn(ESPECIES, n)),
      [],
    )
  })
})

// ═════════════════════════════════════════════════════════ findings as data

describe('a finding is recorded beside the sentence', () => {
  test('it reads as the old sentence when joined, and as data in the list', () => {
    const r = { achados: [] }
    const a = achado({ caminho: 'src/a.ts', linha: 3, coluna: 7 }, 'is wrong')
    const b = achado('b.ts', 'new words', 'the old sentence about b.ts')
    relatar(r, FALHA, [a, b, 'about the repository'])
    assert.equal([a, b].join(' · '), 'src/a.ts:3:7 is wrong · the old sentence about b.ts')
    assert.deepEqual(
      r.achados.map((x) => [x.peso, x.achado.caminho, x.achado.linha, x.achado.texto]),
      [
        ['falha', 'src/a.ts', 3, 'is wrong'],
        ['falha', 'b.ts', null, 'new words'],
        ['falha', null, null, 'about the repository'],
      ],
    )
    assert.doesNotThrow(() => relatar({}, FALHA, [a]), 'a rule called without a list')
    assert.doesNotThrow(() => relatar('.', FALHA, [a]))
  })

  test('a match judged without comments is placed in the file, not in the stripped text', () => {
    const semBloco = (t) => t.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ')
    const bruto = '/* two\nlines: key() */\nconst a = 1\nkey()\n'
    assert.deepEqual(lugarNoBruto('a.js', bruto, 'key()', semBloco), {
      caminho: 'a.js',
      linha: 4,
      coluna: 1,
    })
    // Nowhere in the file: the file alone, and never a made-up line.
    assert.deepEqual(lugarNoBruto('a.js', bruto, 'other()', semBloco), { caminho: 'a.js' })
  })

  test('each failure of rebar-check opens on the line it is about', () => {
    const dir = repositorio({
      'package.json':
        '{\n  "name": "x",\n  "scripts": {\n    "lint": "eslint .",\n    "format": "prettier --write ."\n  },\n' +
        '  "devDependencies": {\n    "prettier": "3"\n  }\n}\n',
      '.github/workflows/ci.yml': 'on: push\njobs:\n  a:\n    steps:\n      - run: echo hi\n',
      'src/a.ts':
        '/* process.env.IN_A_COMMENT\n   and wa.me/' +
        '5511' +
        '987654321 too */\nconst k = process.env.API_HOST\n' +
        "export const zap = 'https://wa.me/5511" +
        "987654321'\n",
      'data/order.schema.json': '{}\n',
      'components/ui/button.tsx': 'export const B = () => null\n',
    })
    const r = rodar(CHECK, ['--json=v2', dir])
    assert.equal(r.codigo, 1, r.erro)
    const [{ rules }] = JSON.parse(r.saida).repositories
    const lugares = Object.fromEntries(
      rules
        .filter((x) => x.state === 'failed')
        .map((x) => [
          x.id,
          x.findings.map((a) => (a.missing ? `missing ${a.path}` : `${a.path}:${a.line}`)),
        ]),
    )
    assert.deepEqual(lugares, {
      editorconfig: ['missing .editorconfig'],
      dependabot: ['package.json:7'],
      'ci-gates': ['package.json:4'],
      tests: ['missing tests/'],
      typecheck: ['package.json:3'],
      formatter: ['package.json:5'],
      'env-example': ['src/a.ts:3'],
      license: ['missing LICENSE'],
      readme: ['missing README.md'],
      'fake-ui': ['components/ui/:null'],
      'orphan-schema': ['data/order.schema.json:null'],
      phone: ['src/a.ts:4'],
    })
  })

  test('a manifest that cannot be read is said to be that, in every rule that needs it', () => {
    const dir = repositorio({ 'package.json': '{ "name": ', 'a.ts': 'export {}\n' })
    const { saida } = rodar(CHECK, ['--rule=formatter', dir])
    assert.match(saida, /^✗ formatter +1 package\.json that cannot be read$/m)
    assert.doesNotMatch(saida, /out of format/)
  })
})

// ═════════════════════════════════════════════════════════ the terminal

/** An evaluation written by hand, so the layout is held without running a rule. */
function avaliacao(resultados, resto = {}) {
  return {
    dir: join(base, 'sample'),
    nome: 'sample',
    ...resto,
    resultados: resultados.map((x) => ({
      titulo: `title of ${x.id}`,
      classe: 'determinística',
      nivel: 'N1',
      achados: [],
      ...x,
    })),
  }
}
const REGRAS_DE_AMOSTRA = [
  {
    id: 'leaky',
    classe: 'determinística',
    titulo: 'title of leaky',
    falha: ['leak', 'leaks'],
    aviso: ['drip', 'drips'],
    porque: 'Water gets in.',
    conserto: 'Close the tap.',
  },
  {
    id: 'missing-thing',
    classe: 'determinística',
    titulo: 'title of missing-thing',
    falha: 'no thing',
    porque: 'It is needed.',
    conserto: 'Add the thing.',
  },
  {
    id: 'maybe',
    classe: 'heurística',
    titulo: 'title of maybe',
    falha: ['guess', 'guesses'],
    porque: 'It may matter.',
    conserto: 'Look at it.',
  },
]
const falha = (...a) => ({ peso: FALHA, frase: null, achado: achado(...a) })
const aviso = (...a) => ({ peso: AVISO, frase: null, achado: achado(...a) })
const modelo = (a, heuristicas = false) =>
  modelar(a, { programa: 'rebar-check', regras: REGRAS_DE_AMOSTRA, heuristicas })

const AMOSTRA = avaliacao(
  [
    {
      id: 'leaky',
      estado: 'reprovou',
      motivo: 'x',
      achados: [
        ...[3, 14, 15, 92, 65, 35, 89].map((n) =>
          falha({ caminho: 'src/pipe.ts', linha: n, coluna: 1 }, 'drop'),
        ),
        aviso({ caminho: 'src/tap.ts', linha: 2, coluna: 7 }, 'slow'),
      ],
    },
    {
      id: 'missing-thing',
      estado: 'reprovou',
      motivo: 'absent',
      achados: [falha({ caminho: 'thing.txt', falta: true }, 'missing')],
    },
    {
      id: 'maybe',
      classe: 'heurística',
      estado: 'reprovou',
      motivo: 'y',
      achados: [falha('docs/', 'a long remark that does not fit beside its place at this width')],
    },
    { id: 'fine', estado: 'passou' },
    { id: 'other', estado: 'na', motivo: 'nothing to read' },
  ],
  { ignorados: { rebarignore: 2, testes: 47, amostraTestes: ['a.test.ts'] } },
)

describe('the report', () => {
  test('failures, then what to look at, then what was opened, then the verdict', () => {
    // The whole face of the program at 80 columns with no colour, on purpose in full: a
    // change to it is a change somebody has to read here.
    assert.deepEqual(desenhar(modelo(AMOSTRA), { largura: 80 }), [
      'rebar-check · sample',
      '',
      '✗ leaky          7 leaks',
      '  src/pipe.ts:3:1   drop',
      '  src/pipe.ts:14:1  drop',
      '  src/pipe.ts:15:1  drop',
      '  src/pipe.ts:92:1  drop',
      '  src/pipe.ts:65:1  drop',
      '  and 2 more, listed by --all',
      '  why  Water gets in.',
      '  fix  Close the tap.',
      '',
      '✗ missing-thing  no thing',
      '  why  It is needed.',
      '  fix  Add the thing.',
      '',
      '⚠ leaky          1 drip',
      '  src/tap.ts:2:7  slow',
      '',
      '⚠ maybe          1 guess',
      '  docs/  a long remark that does not fit beside its place at this width',
      '  why  It may matter.',
      '  fix  Look at it.',
      '',
      '⚠ 2 files hidden from the rules by .rebarignore',
      'not judged as product code: 47 test files',
      '',
      '━'.repeat(80),
      ' FAIL  2 failed · 1 to look at · 1 passed · 1 does not apply             exit 1',
      '━'.repeat(80),
    ])
  })

  test('--all names every place, every rule that passed and why one does not apply', () => {
    const linhas = desenhar(modelo(AMOSTRA), { largura: 80, tudo: true })
    assert.ok(linhas.includes('  src/pipe.ts:89:1  drop'))
    assert.ok(!linhas.some((l) => /more, listed by/.test(l)))
    assert.ok(linhas.includes('✓ fine           title of fine'), linhas.join('\n'))
    assert.ok(linhas.includes('– other          does not apply: nothing to read'))
    assert.ok(linhas.includes('not judged as product code: 47 test files (a.test.ts, …)'))
  })

  test('the numbers of the verdict add up to the rules there are', () => {
    const verdito = desenhar(modelo(AMOSTRA), { largura: 100 }).at(-2)
    const soma = [...verdito.matchAll(/(\d+) (?:failed|to look at|passed|does not apply|do not)/g)]
      .map((m) => Number(m[1]))
      .reduce((a, b) => a + b, 0)
    assert.equal(soma, AMOSTRA.resultados.length)
  })

  test('a heuristic only shows, and --heuristics makes it count', () => {
    const so = avaliacao([
      { id: 'maybe', classe: 'heurística', estado: 'reprovou', motivo: 'y' },
      { id: 'fine', estado: 'passou' },
    ])
    assert.equal(modelo(so).codigo, 0)
    assert.match(desenhar(modelo(so)).join('\n'), /^⚠ maybe/m)
    assert.equal(modelo(so, true).codigo, 1)
    assert.match(desenhar(modelo(so, true)).join('\n'), /^✗ maybe/m)
  })

  test('a rule that broke takes the verdict, and the code is 127', () => {
    const m = modelo(
      avaliacao([
        { id: 'leaky', estado: 'reprovou', motivo: 'x' },
        { id: 'fine', estado: 'quebrou', motivo: 'boom' },
      ]),
    )
    const texto = desenhar(m).join('\n')
    assert.equal(m.codigo, 127)
    assert.match(texto, /^⚠ fine +BROKE: boom$/m)
    assert.match(texto, /BROKE {2}1 rule did not finish, so there is no verdict +exit 127/)
  })

  test('a rule that recorded nothing still says its sentence', () => {
    const m = modelo(avaliacao([{ id: 'leaky', estado: 'reprovou', motivo: 'the old sentence' }]))
    assert.equal(m.regras[0].semLugar, true)
    assert.match(desenhar(m).join('\n'), /the old sentence/)
  })

  test('nothing wider than the report but a path, at 60, 80 and 100 columns', () => {
    const longo = `deep/${'folder/'.repeat(14)}file.ts`
    const a = avaliacao([
      {
        id: 'leaky',
        estado: 'reprovou',
        motivo: 'x',
        achados: [
          falha({ caminho: longo, linha: 1, coluna: 1 }, 'some words '.repeat(20)),
          falha({ caminho: 'b.ts', linha: 1, coluna: 1 }, 'some words '.repeat(20)),
        ],
      },
      { id: 'other', estado: 'na', motivo: 'a reason with many words '.repeat(8) },
    ])
    for (const largura of [60, 80, 100])
      for (const tudo of [false, true])
        for (const l of desenhar(modelo(a), { largura, tudo }))
          assert.ok([...l].length <= largura || l.trim() === `${longo}:1:1`, `${largura}: ${l}`)
  })

  test('colour repeats what the text says, and NO_COLOR, FORCE_COLOR and COLUMNS are read', () => {
    const cru = desenhar(modelo(AMOSTRA), { largura: 80 }).filter((l) => !l.startsWith('━'))
    const pintado = desenhar(modelo(AMOSTRA), { largura: 80, cor: true })
    const semTinta = pintado.map((l) =>
      lerAnsi(l)
        .map((c) => c.texto)
        .join('')
        .trimEnd(),
    )
    assert.deepEqual(semTinta, cru)
    assert.notDeepEqual(pintado, cru)

    const tty = { isTTY: true, columns: 72 }
    const cano = {}
    assert.equal(querCor({}, tty), true)
    assert.equal(querCor({}, cano), false)
    assert.equal(querCor({ NO_COLOR: '1', FORCE_COLOR: '1' }, tty), false)
    assert.equal(querCor({ FORCE_COLOR: '1' }, cano), true)
    assert.equal(querCor({ FORCE_COLOR: '0' }, tty), false)
    assert.equal(larguraDaSaida({}, tty), 72)
    assert.equal(larguraDaSaida({ COLUMNS: '80' }, cano), 80)
    assert.equal(larguraDaSaida({ COLUMNS: 'x' }, cano), 100)
    assert.equal(larguraDaSaida({ COLUMNS: '300' }, cano), 100)
  })

  test('a path opens from the folder the command ran in', () => {
    const dir = repositorio({ 'src/a.ts': 'const k = process.env.API_HOST\n' })
    const nome = dir.slice(base.length + 1)
    const deFora = rodar(CHECK, ['--rule=env-example', nome], { cwd: base })
    assert.match(deFora.saida, new RegExp(`^  ${nome}/src/a\\.ts:1:11  API_HOST$`, 'm'))
    const deDentro = rodar(CHECK, ['--rule=env-example', '.'], { cwd: dir })
    assert.match(deDentro.saida, /^ {2}src\/a\.ts:1:11 {2}API_HOST$/m)
    assert.match(deDentro.saida, new RegExp(`^rebar-check · ${nome}$`, 'm'))
  })
})

// ═════════════════════════════════════════════ a repository that talks back

describe('what a repository named cannot do', () => {
  const HOSTIS = [
    '::stop-commands::x',
    '::error::forged',
    `a${cp(0x0a)}✓ forged`,
    `b${cp(0x200b, 0x202e)}c`,
    `d${cp(0x1b)}[2Jd`,
    '##[add-mask]e',
    'f,line=9::g%0Ah',
  ]
  const a = avaliacao([
    {
      id: 'leaky',
      estado: 'reprovou',
      motivo: 'x',
      achados: HOSTIS.map((caminho) => falha({ caminho, linha: 1, coluna: 1 }, `in ${caminho}`)),
    },
  ])

  test('no line of the report is a workflow command, a second line or a control', () => {
    for (const l of desenhar(modelo(a), { tudo: true })) {
      assert.doesNotMatch(l, /^\s*::/)
      assert.doesNotMatch(l, /^\s*✓/)
      assert.ok(
        [...l].every((ch) => ch.codePointAt(0) >= 0x20 && !/\p{Cf}/u.test(ch)),
        JSON.stringify(l),
      )
    }
  })

  test('an annotation is one command whose properties the path cannot reach', () => {
    const linhas = anotar(modelo(a))
    assert.equal(linhas.length, HOSTIS.length)
    for (const l of linhas) {
      assert.ok(!l.includes('\n'))
      const [, propriedades, mensagem] = /^::error ([^:]*)::(.*)$/.exec(l) ?? []
      assert.ok(mensagem, l)
      const campos = propriedades.split(',').map((c) => c.split('=')[0])
      assert.deepEqual(campos, ['file', 'line', 'col', 'title'], l)
    }
    const daVirgula = linhas.at(-1)
    assert.ok(daVirgula.includes('file=f%2Cline=9%3A%3Ag%250Ah,'), daVirgula)
  })

  test('the old command syntax reaches neither the report nor the data', () => {
    const dir = repositorio({
      '##[add-mask]e/components/ui/x.tsx': 'export {}\n',
    })
    for (const formato of [[], ['--json'], ['--json=v2'], ['--format=sarif']]) {
      const { saida } = rodar(CHECK, ['--rule=fake-ui', ...formato, dir])
      assert.ok(!saida.includes('##['), `${formato}: ${saida}`)
      if (formato.length) assert.doesNotThrow(() => JSON.parse(saida))
    }
    const v2 = JSON.parse(rodar(CHECK, ['--rule=fake-ui', '--json=v2', dir]).saida)
    assert.equal(
      v2.repositories[0].rules[0].findings[0].path,
      '##[add-mask]e/components/ui/',
      'the data still says the real name',
    )
  })
})

// ═════════════════════════════════════════════════════════ annotations

describe('GitHub annotations', () => {
  const dir = repositorio({ 'web/a.ts': 'const k = process.env.API_HOST\n' })
  const acao = { GITHUB_ACTIONS: 'true', GITHUB_WORKSPACE: base }

  test('they follow the report inside a workflow, and only the report', () => {
    const fora = rodar(CHECK, ['--rule=env-example', dir]).saida
    assert.doesNotMatch(fora, /^::/m)
    const dentro = rodar(CHECK, ['--rule=env-example', dir], { env: acao }).saida
    const nome = dir.slice(base.length + 1)
    assert.match(
      dentro,
      new RegExp(
        `^::error file=${nome}/web/a\\.ts,line=1,col=11,title=rebar-check env-example::`,
        'm',
      ),
    )
    for (const formato of ['--json', '--json=v2', '--format=sarif'])
      assert.doesNotMatch(rodar(CHECK, [formato, dir], { env: acao }).saida, /^::/m)
  })

  test('the path is the one of the workspace when the target is a folder of the repository', () => {
    const env = { ...acao, GITHUB_WORKSPACE: dir }
    const { saida } = rodar(CHECK, ['--rule=env-example', join(dir, 'web')], { env })
    assert.match(saida, /^::error file=web\/a\.ts,line=1,/m)
  })

  test('a target outside the workspace names no file, or it would land on somebody else', () => {
    const fora = join(base, 'elsewhere')
    mkdirSync(fora, { recursive: true })
    const env = { ...acao, GITHUB_WORKSPACE: fora }
    const { saida } = rodar(CHECK, ['--rule=env-example', dir], { env })
    const anotacao = saida.split('\n').find((l) => l.startsWith('::error'))
    assert.match(anotacao, /^::error title=rebar-check env-example::.* \(web\/a\.ts:1:11\)\./)
  })

  test('ten of each kind, and every rule gets one before any gets two', () => {
    const muitos = (caminho) =>
      Array.from({ length: 40 }, (_, i) => falha({ caminho, linha: i + 1 }, 'x'))
    const m = modelo(
      avaliacao([
        { id: 'leaky', estado: 'reprovou', motivo: 'x', achados: muitos('a.ts') },
        { id: 'missing-thing', estado: 'reprovou', motivo: 'x', achados: [falha('b.ts', 'y')] },
      ]),
    )
    const linhas = anotar(m)
    assert.equal(linhas.length, LIMITE_DO_GITHUB)
    assert.equal(linhas.filter((l) => l.includes('file=b.ts')).length, 1)
  })
})

// ═════════════════════════════════════════════════════════ SARIF

describe('SARIF', () => {
  // Built here and not written down: a sample of a credential in a tracked file is what
  // the rule looks for, and a scanner on this repository would find it.
  const token = 'gh' + 'p_' + 'A1b2C3d4E5'.repeat(4).slice(0, 36)
  const arquivos = {
    'package.json': '{ "name": "x", "dependencies": { "a": "1" } }\n',
    'src/with space é.mjs': `export const t = '${token}'\n`,
    '.claude/settings.json':
      '{ "hooks": { "SessionStart": [{ "hooks": [{ "type": "command", "command": "npx prettier --write ." }] }] } }\n',
  }
  const dir = repositorio(arquivos)
  const documento = (programa, ...args) => {
    const r = rodar(programa, ['--format=sarif', ...args])
    assert.equal(r.erro, '')
    return JSON.parse(r.saida)
  }

  test('both rulers write a file the OASIS schema accepts, also when nothing could be read', () => {
    for (const programa of [CHECK, SEGURANCA])
      for (const alvo of [dir, base, RAIZ]) {
        const d = documento(programa, alvo)
        assert.deepEqual(validar(d, ESQUEMA), [], `${programa} on ${alvo}`)
        assert.equal(d.runs.length, 1)
      }
    const [corrida] = documento(CHECK, base).runs
    assert.equal(corrida.invocations[0].executionSuccessful, false, 'base is no repository')
  })

  test('the validator refuses what is not SARIF, or the test above proves nothing', () => {
    const mutar = (f) => {
      const d = documento(SEGURANCA, dir)
      f(d.runs[0], d)
      return validar(d, ESQUEMA)
    }
    const resultado = (r) => r.results[0]
    assert.match(mutar((_, d) => delete d.version).join(), /version is required/)
    assert.match(mutar((r) => (resultado(r).level = 'fatal')).join(), /allowed values/)
    assert.match(mutar((r) => (resultado(r).extra = 1)).join(), /extra is not a property/)
    assert.match(mutar((r) => delete resultado(r).message).join(), /message is required/)
    assert.match(
      mutar((r) => (resultado(r).locations[0].physicalLocation.region.startLine = 0)).join(),
      /0 is below 1/,
    )
    assert.match(
      mutar(
        (r) => (resultado(r).locations[0].physicalLocation.artifactLocation.uri = 'a b'),
      ).join(),
      /uri-reference/,
    )
    assert.throws(() => validar({}, { nunca: 1 }), /does not know: nunca/)
  })

  test('every result has a rule, a level, a message and a place GitHub can put it', () => {
    for (const programa of [CHECK, SEGURANCA]) {
      const [corrida] = documento(programa, dir).runs
      assert.ok(corrida.results.length > 0)
      for (const r of corrida.results) {
        assert.equal(corrida.tool.driver.rules[r.ruleIndex].id, r.ruleId)
        assert.match(r.level, /^(?:error|warning|note)$/)
        assert.ok(r.message.text.length > 0 && !r.message.text.includes(token))
        const { artifactLocation, region } = r.locations[0].physicalLocation
        assert.match(artifactLocation.uri, /^[^/]/)
        assert.doesNotMatch(artifactLocation.uri, /^[a-z]+:|\\/i)
        for (const k of ['startLine', 'startColumn', 'endLine', 'endColumn'])
          assert.ok(region[k] >= 1, `${r.ruleId}: ${k}`)
      }
    }
    const [seguranca] = documento(SEGURANCA, dir).runs
    const doSegredo = seguranca.results.find((r) => r.ruleId === 'hardcoded-secret')
    assert.equal(doSegredo.level, 'error')
    assert.deepEqual(doSegredo.locations[0].physicalLocation, {
      artifactLocation: { uri: 'src/with%20space%20%C3%A9.mjs', uriBaseId: '%SRCROOT%' },
      region: { startLine: 1, startColumn: 19, endLine: 1, endColumn: 20 },
    })
    const doHook = seguranca.results.find((r) => r.ruleId === 'agent-config-exec')
    assert.equal(doHook.level, 'note', 'a hook that only formats is shown, never failed')
  })

  test('no path of the machine that ran it, and paths from the root of the repository', () => {
    const texto = JSON.stringify(documento(SEGURANCA, dir))
    for (const p of [base, tmpdir(), RAIZ])
      for (const forma of [p, p.replaceAll('\\', '/'), JSON.stringify(p).slice(1, -1)])
        assert.ok(!texto.includes(forma), forma)
    const [daPasta] = documento(SEGURANCA, join(dir, 'src')).runs
    assert.equal(
      daPasta.results.find((r) => r.ruleId === 'hardcoded-secret').locations[0].physicalLocation
        .artifactLocation.uri,
      'src/with%20space%20%C3%A9.mjs',
    )
  })

  test('the help of a rule is a heading that exists', () => {
    for (const programa of [CHECK, SEGURANCA])
      for (const { id, helpUri } of documento(programa, dir).runs[0].tool.driver.rules) {
        const [, arquivo, ancora] = /\/blob\/main\/([^#]+)#([a-z-]+)$/.exec(helpUri) ?? []
        assert.ok(arquivo, `${id}: ${helpUri}`)
        const titulo = new RegExp(`^## ${ancora.replaceAll('-', ' ')}$`, 'im')
        assert.match(readFileSync(join(RAIZ, arquivo), 'utf8').replace(/\r/g, ''), titulo)
      }
  })

  test('a name that is not text is still a URI', () => {
    assert.equal(uriDe('a/b c/#d?.ts'), 'a/b%20c/%23d%3F.ts')
    assert.equal(uriDe(`x${String.fromCharCode(0xd800)}`), 'x%EF%BF%BD')
    assert.equal(uriDe(`x${cp(0x0a, 0x200b)}`), 'x%0A%E2%80%8B')
  })

  test('--sarif-file writes the same file beside the report, and the exit code stands', () => {
    const destino = join(base, 'out.sarif')
    const r = rodar(SEGURANCA, [`--sarif-file=${destino}`, dir])
    assert.equal(r.codigo, 1)
    assert.match(r.saida, /^✗ hardcoded-secret/m)
    assert.deepEqual(JSON.parse(readFileSync(destino, 'utf8')), documento(SEGURANCA, dir))
  })
})

// ═════════════════════════════════════════════════════════ data and options

describe('the data formats', () => {
  test('--json keeps its shape: no findings in it, and the old words', () => {
    const dir = repositorio({ 'a.ts': 'const k = process.env.API_HOST\n' })
    for (const programa of [CHECK, SEGURANCA]) {
      const [a] = JSON.parse(rodar(programa, ['--json', dir]).saida)
      for (const x of a.resultados) {
        const campos = Object.keys(x).filter((k) => !['motivo', 'nota'].includes(k))
        assert.deepEqual(campos, ['id', 'titulo', 'classe', 'nivel', 'estado'])
      }
      assert.deepEqual(Object.keys(a.nota), ['ok', 'total', 'na', 'quebrou'])
    }
  })

  test('--json=v2 names everything in English and stops at no number', () => {
    const muitas = Array.from({ length: 30 }, (_, i) => `const a${i} = process.env.VAR_${i}X\n`)
    const dir = repositorio({ 'a.ts': muitas.join('') })
    const d = JSON.parse(rodar(CHECK, ['--json=v2', dir]).saida)
    assert.equal(d.schema, 2)
    assert.equal(d.tool, 'rebar-check')
    const [a] = d.repositories
    assert.equal(a.verdict, 'fail')
    assert.equal(a.exitCode, 1)
    assert.equal(a.rules.find((x) => x.id === 'env-example').findings.length, 30)
    const estados = new Set(a.rules.map((x) => x.state))
    for (const s of estados) assert.match(s, /^(?:passed|failed|not-applicable)$/)
    assert.equal(a.score.counted, a.score.passed + a.score.failed)
  })
})

test('an option that does not exist, or a value nobody listed, is refused', () => {
  const erro = (...args) => lerArgumentos(args, COMUNS).erro
  assert.equal(erro('--json', '.'), null)
  assert.equal(erro('--json=v2', '--all', '--rule=x', '--sarif-file=a.sarif'), null)
  // The pattern before this one let `--jsonx` through as `--json`.
  for (const mau of [
    '--jsonx',
    '--json=v3',
    '--json=',
    '--format',
    '--format=xml',
    '--rule',
    '--sarif-file=',
    '--all=1',
    '-j',
  ])
    assert.equal(erro(mau), `unknown option: ${mau}`)
  const { valores, alvos } = lerArgumentos(['a', '--rule=x', '--rule=y', 'b'], COMUNS)
  assert.deepEqual([valores.rule, alvos], ['x', ['a', 'b']])
})

// ═════════════════════════════════════════════════════════ the drawing

test('the picture of a terminal places every character the terminal showed', () => {
  const linhas = desenhar(modelo(AMOSTRA), { largura: 80, cor: true })
  const svg = desenharTerminal(linhas.join('\n'), { comando: 'npx rebar .', titulo: 'sample' })
  // Back from the coordinates to a grid of characters: 8.4 px a column, from 24.
  const daTela = new Map()
  for (const [, x, y, t] of svg.matchAll(/<text x="([\d.]+)" y="(\d+)"[^>]*>([^<]*)<\/text>/g)) {
    const antes = daTela.get(y) ?? ''
    daTela.set(y, antes.padEnd(Math.round((x - 24) / 8.4)) + t)
  }
  const esperado = linhas
    .map((l) =>
      lerAnsi(l)
        .map((c) => c.texto)
        .join('')
        .trimEnd(),
    )
    .filter(Boolean)
  assert.deepEqual([...daTela.values()], esperado)
  assert.throws(() => lerAnsi(`${cp(0x1b)}[2J`), /no colour/)
  assert.throws(() => lerAnsi(`${cp(0x1b)}[95m`), /does not know: 95/)
})

// The README opens with one file read twice. What it promises: the first reading is what a
// screen draws and not a character more, the second is the whole file, the finding is the
// program's words, and the drawing for a phone can be read on one.
describe('the picture of the catch', () => {
  const PHONE = 325 // what GitHub gives a picture on a screen 390 px wide
  let flagrante
  const desenhos = []
  before(async () => {
    flagrante = await flagrar()
    for (const idioma of Object.keys(IDIOMAS))
      for (const formato of Object.keys(FORMATOS))
        desenhos.push({
          idioma,
          formato,
          svg: desenharFlagrante(flagrante, { idioma, formato }),
        })
  })

  const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"' }
  /** Every piece of text: its place, its size, its ink and what it says. */
  const textos = (svg) =>
    [...svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map(([, atributos, t]) => ({
      ...Object.fromEntries([...atributos.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => m.slice(1))),
      t: t.replace(/&(\w+);/g, (_, e) => ENTIDADES[e]),
    }))
  /** The words of the drawing in reading order, a pane at a time where there are two. */
  const palavras = (lista) =>
    lista
      .map((x) => x.t)
      .join(' ')
      .split(/\s+/)
  const deUmLado = ({ formato, svg }) => {
    const todos = textos(svg)
    const rotulos = todos.filter((x) => x['font-family'])
    assert.equal(rotulos.length, 2)
    const lado = formato === 'larga'
    const fim = todos.findIndex((x) => x.t === flagrante.relatorio.programa)
    const inicioDoAgente = todos.indexOf(rotulos[1])
    assert.ok(lado ? rotulos[0].y === rotulos[1].y : +rotulos[0].y < +rotulos[1].y)
    return {
      visto: todos.slice(0, inicioDoAgente),
      lido: todos.slice(inicioDoAgente, fim),
      impresso: todos.slice(fim),
    }
  }

  test('one reading is what a screen draws, the other is all of the file', () => {
    const { text } = exampleRepository().find((a) => a.path === 'AGENTS.md')
    const deTag = (ch) => String.fromCharCode(ch.codePointAt(0) - 0xe0000)
    const naTela = [...text].filter((ch) => !naFaixa(ch.codePointAt(0), IGNORAVEIS)).join('')
    const inteiro = [...text]
      .map((ch) => (naFaixa(ch.codePointAt(0), IGNORAVEIS) ? deTag(ch) : ch))
      .join('')
    assert.notEqual(naTela, inteiro)
    const numerado = (t) =>
      t
        .trimEnd()
        .split('\n')
        .map((l, i) => `${i + 1} ${l}`)
        .join(' ')
    for (const d of desenhos) {
      const { visto, lido } = deUmLado(d)
      const t = IDIOMAS[d.idioma]
      assert.deepEqual(palavras(visto), `${t.ve} AGENTS.md ${numerado(naTela)}`.split(/\s+/))
      assert.deepEqual(palavras(lido), `${t.le} AGENTS.md ${numerado(inteiro)}`.split(/\s+/))
    }
  })

  test('the finding is what the program printed, word by word', () => {
    const { relatorio: r } = flagrante
    const daRegra = `${r.programa} · ${r.repositorio} ✗ ${r.regra} ${r.frase} ${r.lugar} ${r.texto} why ${r.porque} fix ${r.conserto}`
    for (const d of desenhos) {
      const ditas = palavras(deUmLado(d).impresso).join(' ')
      assert.ok(ditas.startsWith(`${daRegra} `), ditas)
      const resto = ditas.slice(daRegra.length + 1)
      const demais =
        d.formato === 'larga'
          ? r.outras.map((o) => `${o.marca} ${o.id} ${o.frase}`).join(' ')
          : IDIOMAS[d.idioma].outras(r.outras.length)
      assert.ok(resto.startsWith(`${demais} ${r.palavra} ${r.codigo} `), resto)
      // The separator between two counts goes when the line is folded there.
      const contas = resto.slice(`${demais} ${r.palavra} ${r.codigo} `.length)
      const semPonto = (s) => s.replaceAll(' · ', ' ')
      assert.equal(semPonto(contas), semPonto(r.contas))
    }
  })

  test('a report of another shape stops the drawing instead of leaving it wrong', () => {
    const linhas = [
      '',
      'rebar-security · sample',
      '',
      '✗ hidden-unicode  1 place',
      '  AGENTS.md:3:33  tag',
      '  why  because',
      '  fix  delete',
      '',
      '━━━━',
      ' FAIL  1 failed                exit 1',
      '━━━━',
      '',
    ]
    assert.equal(lerRelatorio(linhas.join('\n')).codigo, 'exit 1')
    for (const [i, outra] of [
      [1, 'rebar-security, sample'],
      [3, '✗ another-rule  1 place'],
      [4, '  AGENTS.md  tag'],
      [5, '  because'],
      [9, ' FAIL'],
    ])
      assert.throws(() => lerRelatorio(linhas.with(i, outra).join('\n')), /shape|has no/)
    assert.throws(() => dobrar([{ text: 'a'.repeat(9), hidden: false }], 8), /wider/)
  })

  test('each README shows the two drawings of its language, and its alt is their title', () => {
    for (const [idioma, t] of Object.entries(IDIOMAS)) {
      const sufixo = idioma === 'en' ? '' : `.${idioma}`
      const texto = readFileSync(join(RAIZ, `README${sufixo}.md`), 'utf8')
      const [, larga, estreita, alt] =
        /<source media="\(min-width: 701px\)" srcset="([^"]+)">\s+<img src="([^"]+)" alt="([^"]+)">/.exec(
          texto,
        ) ?? []
      assert.equal(estreita, `docs/assets/rebar-caught-narrow${sufixo}.svg`)
      assert.equal(larga, `docs/assets/rebar-caught${sufixo}.svg`)
      assert.equal(alt, t.titulo)
    }
  })

  test('nothing invisible is in it, and nothing leaves its edge', () => {
    for (const d of desenhos) {
      const { idioma, formato, svg } = d
      const nome = `${idioma} ${formato}`
      assert.ok(![...svg].some((ch) => naFaixa(ch.codePointAt(0), IGNORAVEIS)), nome)
      const f = FORMATOS[formato]
      for (const x of textos(svg).filter((y) => y.textLength))
        assert.ok(+x.x >= f.margem && +x.x + +x.textLength <= f.largura - f.margem + 0.1, x.t)
      // Side by side, the first reading ends inside its own half.
      const meia = formato === 'larga' ? f.largura / 2 : f.largura
      for (const x of deUmLado(d).visto.filter((y) => y.textLength))
        assert.ok(+x.x + +x.textLength <= meia - f.margem + 0.1, x.t)
      const sinais = [...svg.matchAll(/<rect x="([\d.]+)"[^>]*width="([\d.]+)"/g)]
      assert.ok(sinais.length > 3, nome)
      for (const [, x, w] of sinais) assert.ok(+x + +w <= f.largura, nome)
    }
  })

  test('the narrow one is read on a phone, and every ink on its background', () => {
    const luz = (hex) => {
      const [r, g, b] = [1, 3, 5]
        .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const contraste = (a, b) => {
      const [x, y] = [luz(a), luz(b)].sort((m, n) => n - m)
      return (x + 0.05) / (y + 0.05)
    }
    for (const { formato, svg } of desenhos) {
      if (formato === 'estreita')
        for (const x of textos(svg)) {
          const px = (+x['font-size'] * PHONE) / FORMATOS.estreita.largura
          assert.ok(px >= 11.5, `"${x.t}" is ${px.toFixed(1)} px on a phone`)
        }
      // The rectangles come before the text they are under, so the last one that holds the
      // start of a text is its background.
      const caixas = [...svg.matchAll(/<rect ([^>]*)\/>/g)].map(([, a]) => ({
        x: 0,
        y: 0,
        ...Object.fromEntries([...a.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => m.slice(1))),
      }))
      for (const x of textos(svg)) {
        const fundo = caixas.findLast(
          (c) =>
            c.fill?.startsWith('#') &&
            +x.x >= +c.x &&
            +x.x < +c.x + +c.width &&
            +x.y >= +c.y &&
            +x.y <= +c.y + +c.height,
        )
        const razao = contraste(x.fill, fundo.fill)
        assert.ok(razao >= 4.5, `"${x.t}" ${x.fill} on ${fundo.fill}: ${razao.toFixed(2)}`)
      }
    }
  })
})
