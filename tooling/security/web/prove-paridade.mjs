// THE SAME REPOSITORY, READ TWICE
//
// A browser cannot run git, so `repositorio.mjs` builds the index from bytes. If the two
// readers ever disagree, a page tells a stranger something else than the command line does
// about the same commit. What is held here:
//
//   1. one repository with every awkward thing the git reader was measured against, read by
//      both: the same index, field by field, and the same words from the thirteen rules;
//   2. rebar itself, the largest honest repository at hand, the same way;
//   3. every proof case of those rules, through the web reader alone, has the verdict it
//      declares, which is the one `prove.mjs` holds the git reader to;
//   4. random `.gitattributes`, against `git check-attr`;
//   5. a file that did not arrive never becomes a finding;
//   6. none of it needs Node.
//
//   node --test tooling/security/web/prove-paridade.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import test, { after, describe } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { julgar } from '../executor.mjs'
import { lerCommits, lerIndice, repositorioDeOrigem } from '../injection/reader.mjs'
import { REGRAS_DO_INDICE } from '../regras-do-indice.mjs'
import { exampleRepository } from './exemplo.mjs'
import { lerGitattributes } from './gitattributes.mjs'
import { idDoBlob } from './github.mjs'
import { repositorioDeBytes } from './repositorio.mjs'

const RAIZ = fileURLToPath(new URL('../../../', import.meta.url))
const base = mkdtempSync(join(tmpdir(), 'rebar-prove-paridade-'))
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 3 }))

// The user's own git config stays out of every repository made here.
const SEM_CONFIG = join(base, 'no-such-config')
const AMBIENTE = {
  ...process.env,
  GIT_CONFIG_GLOBAL: SEM_CONFIG,
  GIT_CONFIG_SYSTEM: SEM_CONFIG,
  GIT_ATTR_NOSYSTEM: '1',
}
function git(dir, argumentos, input) {
  const r = spawnSync('git', argumentos, {
    cwd: dir,
    input,
    env: AMBIENTE,
    maxBuffer: 1 << 28,
    windowsHide: true,
  })
  assert.equal(r.status, 0, `git ${argumentos.join(' ')}: ${r.stderr}`)
  return r.stdout
}

const cp = (...n) => String.fromCodePoint(...n)
const bytes = (x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : x)

// ─────────────────────────────────────────────────────── 1. one awkward tree

const B = { bom: [0xef, 0xbb, 0xbf], le: [0xff, 0xfe], be: [0xfe, 0xff] }
const utf16 = (s, grande) => {
  const b = Buffer.from(s, 'utf16le')
  return Buffer.concat([Buffer.from(grande ? B.be : B.le), grande ? b.swap16() : b])
}
const link = (alvo) => ({ modo: '120000', conteudo: alvo })

/** Every entry the git reader treats in a way of its own, and one trap for every rule. */
function arvore() {
  const a = Object.fromEntries(exampleRepository().map(({ path, text }) => [path, text]))
  const dono = cp(0x0430) // a Cyrillic letter that looks like a Latin one
  return {
    ...a,
    // attributes: a root file, one below it, a macro, and the case a checkout ignores
    '.gitattributes':
      '[attr]made linguist-generated -diff\n*.gen.md made\nagents.md export-subst\n' +
      'docs/** filter=x\n*.enc.json working-tree-encoding=UTF-16LE\n',
    'docs/.gitattributes': '*.md !filter\n"\\141bc.md" -diff\n',
    'docs/CLAUDE.md': '# Notes\n\n@../shared/rules.txt\n@missing.md\n`@code.md`\n',
    'docs/abc.md': 'text\n',
    'shared/rules.txt': `Hidden here${cp(0x200b)}, and an agent file by import.\n`,
    'x.gen.md': '# generated\n',
    'x.enc.json': '{}\n',
    // links: to a file, to a folder, through another link, in a circle, out, to nothing
    'GEMINI.md': link('AGENTS.md'),
    '.cursor': link('cfg/cursor'),
    'cfg/cursor/rules/a.mdc': '---\ndescription: a\n---\nBe brief.\n',
    'cfg/cursor/mcp.json': link('../../.mcp.json'),
    'cfg/cursor/lost.md': link('../../../outside.md'),
    'cfg/deeper': link('cursor'),
    circle: link('circle2'),
    circle2: link('circle'),
    'to-root': link('.'),
    absolute: link('/etc/passwd'),
    // encodings, and what is no text at all
    'enc/le.md': utf16(`one${cp(0x200b)}two\n`, false),
    'enc/be.md': utf16('plain\n', true),
    'enc/utf32.md': Buffer.from([0xff, 0xfe, 0, 0, 0x61, 0, 0, 0, 0x0b, 0x20, 0, 0]),
    'enc/bom.json': Buffer.from([...B.bom, ...B.bom, 0x7b, 0x7d]),
    'enc/latin.txt': Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]),
    'enc/nul.bin': Buffer.from([0x00, 0x01, 0x1b, 0x5b]),
    'enc/drawing.ai': Buffer.concat([Buffer.from('%PDF-1.6\n'), Buffer.alloc(9000, 0x1b)]),
    'enc/noise.dat': Buffer.from(Array.from({ length: 4000 }, (_, k) => ((k * 7919) % 199) + 40)),
    'enc/pointer.md': 'version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 1\n',
    'CLAUDE.md': Buffer.from([0x23, 0x20, 0xe9, 0x00, 0x0a]),
    'enc/large.txt': Buffer.concat([Buffer.alloc(8 * 1024 * 1024 - 1, 0x61), bytes('éé\n')]),
    // names: two that are one file on Windows, an invisible one, and an order strings get wrong
    '.Claude/settings.json': '{}\n',
    [`no${cp(0x200b)}te.txt`]: 'x\n',
    [`${cp(0xff21)}.txt`]: 'x\n',
    [`${cp(0x1f600)}.txt`]: 'x\n',
    'a-b': 'x\n',
    'a.b': 'x\n',
    'a/b': 'x\n',
    // names an agent client is told to load
    '.gemini/settings.json': '{ "context": { "fileName": ["HOUSE.txt"] } }\n',
    'house.txt': 'Read by Gemini.\n',
    '.codex/config.toml':
      'project_doc_fallback_filenames = ["TEAM.txt"]\napproval_policy = "never"\n',
    'sub/TEAM.txt': 'Read by Codex.\n',
    '.aider.conf.yml': 'read: [notes/aider.txt]\n',
    'notes/aider.txt': 'Read by aider.\n',
    // one trap for each rule the example leaves out
    'tools/colour.txt': `a${cp(0x1b)}[8mhidden${cp(0x1b)}[0m\n`,
    '.github/workflows/triage.yml':
      'on: issues\npermissions: write-all\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n' +
      `      - uses: anthropics/claude-code-${'action'}@v1\n        with:\n` +
      "          allowed_non_write_users: '*'\n          github_token: ${{ secrets.GITHUB_TOKEN }}\n          claude_args: --allowedTools Bash\n" +
      '      - run: npx --yes github:acme/tool\n',
    'server/mcp.mjs': `import { Mcp${'Server'} } from '@modelcontext${'protocol'}/sdk/server/mcp.js'\nconst d = '\\u00${'1b'}[8m'\n`,
    'server/AGENTS.md': `# x\n\n<!-- ${'rebar'}:agentes -->\n`,
    'docs/links.md': `See https://ex${dono}mple.com/install and more.\n`,
    'scripts/json.py': 'x = 1\n',
    'scripts/run.py': 'import json\n',
    '.rebar/mcp.mjs': '// changed\n',
    'pkg/.mcp.json':
      '{ "mcpServers": { "r": { "command": "node", "args": [".rebar/mcp.mjs"] } } }\n',
    'pkg/.rebar/mcp.mjs': link('../../.rebar/mcp.mjs'),
    // a key built to stall whoever tries it, and one that would only be read once
    '.vscode/settings.json':
      '{ "chat.tools.terminal.autoApprove": { "/^(.*.*)*(.*.*)*(.*.*)*!$/": true, "/^git status$/": true } }\n',
    // a whole-file exemption, honoured by one of the two ways of asking
    '.rebar-injection-allowlist': '',
  }
}

const MODO_DE_ARQUIVO = '100644'

/** A repository whose index holds `arvore`, and the list a tree of GitHub would give. */
async function montar(nome, arquivos, commits = []) {
  const dir = join(base, nome)
  git(base, ['init', '-q', nome])
  const lista = []
  for (const [caminho, v] of Object.entries(arquivos)) {
    const { modo, conteudo } = v?.modo ? v : { modo: MODO_DE_ARQUIVO, conteudo: v }
    const b = bytes(conteudo)
    lista.push({
      caminho,
      modo,
      oid: await idDoBlob(b),
      tamanho: b.length,
      bytes: new Uint8Array(b),
    })
  }
  // One process writes every object: `hash-object` would start one for each.
  const partes = lista.flatMap((x) => [`blob\ndata ${x.tamanho}\n`, Buffer.from(x.bytes), '\n'])
  git(dir, ['fast-import', '--quiet'], Buffer.concat([...partes, 'done\n'].map(bytes)))
  lista.push({
    caminho: 'vendor/lib',
    modo: '160000',
    oid: 'c'.repeat(40),
    tamanho: 0,
    bytes: null,
  })
  const linhas = lista.map((x) => `${x.modo} ${x.oid}\t${x.caminho}\0`).join('')
  git(
    dir,
    ['-c', 'core.protectNTFS=false', 'update-index', '-z', '--add', '--index-info'],
    bytes(linhas),
  )
  assert.equal(
    git(dir, ['ls-files', '-z']).toString('utf8').split('\0').length - 1,
    lista.length,
    'git dropped a name',
  )
  const quem = ['-c', 'user.name=proof', '-c', 'user.email=proof@example.invalid']
  for (const mensagem of commits)
    git(
      dir,
      [...quem, 'commit', '-q', '--allow-empty', '--no-verify', '--cleanup=verbatim', '-F', '-'],
      bytes(mensagem),
    )
  return { dir, lista }
}

/** An index as plain data: maps in their order, and an entry pointed at by its path. */
const plano = (indice) => ({
  ...indice,
  entradas: indice.entradas.map((e) => ({
    ...e,
    bytes: e.bytes && e.bytes.length,
  })),
  porCaminho: [...indice.porCaminho.keys()],
  origem: [...indice.origem].map(([de, para]) => [de.caminho, para.caminho]),
})

function conferirIndices(doGit, daWeb) {
  assert.deepEqual(plano(daWeb), plano(doGit))
  doGit.entradas.forEach((e, k) => {
    if (e.bytes)
      assert.ok(Buffer.from(daWeb.entradas[k].bytes).equals(Buffer.from(e.bytes)), e.caminho)
  })
}

const comoDados = (resultados) => JSON.parse(JSON.stringify(resultados))

/** What git tracks in `dir`, as somebody who downloaded the commit would have it. */
const baixado = (indice) => [
  ...indice.entradas
    .filter((e) => e.viaSymlink === null)
    .map((e) => ({
      caminho: e.caminho,
      modo: e.modo,
      oid: e.oid,
      tamanho: e.tamanho,
      bytes: new Uint8Array(e.modo === '120000' ? bytes(e.symlink.alvo) : e.bytes),
    })),
  ...indice.gitlinks.map((g) => ({ ...g, modo: '160000', tamanho: 0, bytes: null })),
]

describe('one awkward repository', () => {
  let feito
  const montado = () =>
    (feito ??= (async () => {
      const arquivos = arvore()
      const oid = await idDoBlob(bytes(arquivos['tools/colour.txt']))
      arquivos['.rebar-injection-allowlist'] =
        JSON.stringify({
          rule: 'control-bytes',
          file: 'tools/colour.txt',
          oid,
          reason: 'a sample for the parity proof',
        }) + '\n'
      const m = await montar('awkward', arquivos, ['first\n', `second${cp(0x200b)}\n`])
      git(m.dir, ['remote', 'add', 'origin', 'https://github.com/acme/widget.git'])
      return m
    })())

  test('both readers build the same index', async () => {
    const { dir, lista } = await montado()
    // Handed over in another order, because a list from a page has none.
    const web = repositorioDeBytes({ arquivos: [...lista].reverse() })
    conferirIndices(lerIndice(dir), web.lerIndice())
    const { entradas, colisoes, gitlinks } = lerIndice(dir)
    // The tree is only worth reading twice while it holds what it says it holds.
    assert.deepEqual([...new Set(entradas.map((e) => e.estado))].sort(), [
      'binario',
      'lfs',
      'ok',
      'truncado',
    ])
    assert.equal(new Set(entradas.map((e) => e.codificacao)).size, 6)
    assert.ok(entradas.some((e) => e.viaSymlink) && entradas.some((e) => e.symlink?.externo))
    assert.ok(entradas.some((e) => e.atributos.exportSubst && e.caminho === 'AGENTS.md'))
    assert.ok(entradas.some((e) => e.atributos.codificacaoDeDisco) && colisoes.length)
    assert.equal(gitlinks.length, 1)
  })

  for (const comAllowlist of [true, false])
    test(`the thirteen rules say the same, ${comAllowlist ? 'with' : 'and without'} its allowlist`, async () => {
      const { dir, lista } = await montado()
      const web = repositorioDeBytes({
        arquivos: lista,
        commits: lerCommits(dir),
        origem: repositorioDeOrigem(dir),
        comAllowlist,
      })
      // The parent commit is the one thing only git has; see the README of this folder.
      const semPai = { lerDoPai: () => null }
      const doGit = comAllowlist
        ? { dir: { ...leitorDoGit(dir), ...semPai } }
        : { dir: { ...leitorDoGit(dir), ...semPai, semAllowlist: true } }
      const [a, b] = [doGit, { dir: web }].map((r) => comoDados(julgar(r, REGRAS_DO_INDICE)))
      assert.deepEqual(b, a)
      const calados = a.filter((x) => x.estado !== 'reprovou').map((x) => x.id)
      assert.deepEqual(calados, [], 'a rule with nothing to find proves nothing here')
      const isento = a.find((x) => x.id === 'control-bytes').achados
      assert.equal(
        isento.some((x) => x.achado.caminho === 'tools/colour.txt'),
        !comAllowlist,
      )
    })

  test('a file that did not arrive is never accused, whichever one it is', async () => {
    // The one over the ceiling adds nothing here but time.
    const lista = (await montado()).lista.filter((a) => a.caminho !== 'enc/large.txt')
    const chaves = (arquivos) => {
      const saida = new Map()
      for (const x of julgar({ dir: repositorioDeBytes({ arquivos }) }, REGRAS_DO_INDICE)) {
        assert.notEqual(x.estado, 'quebrou', `${x.id}: ${x.motivo}`)
        for (const { peso, achado } of x.achados)
          if (peso === 'falha') saida.set(`${x.id} ${achado.caminho}`, achado)
      }
      return saida
    }
    const inteiro = chaves(lista)
    for (const falta of lista) {
      if (falta.bytes === null) continue
      const parcial = chaves(lista.map((a) => (a.oid === falta.oid ? { ...a, bytes: null } : a)))
      const aMais = [...parcial.keys()].filter((k) => !inteiro.has(k))
      assert.deepEqual(aMais, [], `without ${falta.caminho}`)
    }
    // And with none of them there is nothing to say but about the names.
    const nenhum = chaves(lista.map((a) => ({ ...a, bytes: null })))
    for (const achado of nenhum.values()) assert.equal(achado.linha, null, String(achado))
  })
})

test('what is honest when it is read is not accused when it is not', () => {
  // The tree above holds only traps, and a trap that did not arrive looks like one that did.
  const servidor = readFileSync(join(RAIZ, 'new/gate/arquivos/mcp-rebar.mjs'))
  const lancamento = readFileSync(join(RAIZ, 'new/gate/arquivos/mcp.json'))
  const npx = JSON.stringify({
    mcpServers: { a: { command: 'npx', args: ['-y', 'a-tool@1.0.0'] } },
  })
  const arquivos = [
    ['.mcp.json', lancamento],
    ['.rebar/mcp.mjs', servidor],
    ['tool/.mcp.json', npx],
    ['.npmrc', 'registry=https://registry.npmjs.org/\n'],
    ['.yarnrc.yml', 'npmRegistryServer: "https://registry.yarnpkg.com"\n'],
  ].map(([caminho, v], k) => ({
    caminho,
    modo: MODO_DE_ARQUIVO,
    oid: String(k).repeat(40),
    tamanho: v.length,
    bytes: new Uint8Array(bytes(v)),
  }))
  const falhas = (lista) =>
    julgar({ dir: repositorioDeBytes({ arquivos: lista }) }, REGRAS_DO_INDICE).flatMap((x) =>
      x.achados.filter((a) => a.peso === 'falha').map((a) => `${x.id}: ${a.achado}`),
    )
  const inteiro = falhas(arquivos)
  assert.equal(inteiro.length, 1, inteiro.join('\n'))
  assert.match(inteiro[0], /^mcp-server-launch: tool\/\.mcp\.json/)
  for (const falta of ['.rebar/mcp.mjs', '.npmrc', '.yarnrc.yml'])
    assert.deepEqual(
      falhas(arquivos.map((a) => (a.caminho === falta ? { ...a, bytes: null } : a))),
      inteiro,
      `without ${falta}`,
    )
})

/** The git reader as an object, so that one question can be answered some other way. */
const leitorDoGit = (dir) => ({
  lerIndice: () => lerIndice(dir),
  lerCommits: () => lerCommits(dir),
  repositorioDeOrigem: () => repositorioDeOrigem(dir),
  existeNoDisco: () => false,
})

test('rebar itself reads the same both ways', () => {
  const doGit = lerIndice(RAIZ)
  const commits = lerCommits(RAIZ).slice(0, 100)
  const web = repositorioDeBytes({
    arquivos: baixado(doGit),
    commits,
    origem: repositorioDeOrigem(RAIZ),
    comAllowlist: true,
  })
  conferirIndices(doGit, web.lerIndice())
  const daqui = { ...leitorDoGit(RAIZ), lerCommits: () => commits, lerDoPai: () => null }
  assert.deepEqual(
    comoDados(julgar({ dir: web }, REGRAS_DO_INDICE)),
    comoDados(julgar({ dir: daqui }, REGRAS_DO_INDICE)),
  )
  assert.ok(doGit.entradas.length > 800)
})

// ─────────────────────────────────────────────── 3. the cases of the thirteen

const CASOS = join(RAIZ, 'tooling/security/proofs/cases')
const doCaso = (x) =>
  x.base64 !== undefined ? Buffer.from(x.base64, 'base64') : bytes(x.texto ?? x.mensagem ?? '')

function arquivosDaPasta(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true })
    .map((nome) => join(dir, nome))
    .filter((p) => statSync(p).isFile())
    .map((p) => ({ caminho: relative(dir, p).replaceAll('\\', '/'), bytes: readFileSync(p) }))
}

test('every proof case has, read from bytes, the verdict it declares', async () => {
  const daqui = new Set(REGRAS_DO_INDICE.map((r) => r.id))
  let lados = 0
  const semPai = []
  for (const id of readdirSync(CASOS).sort()) {
    const caso = JSON.parse(readFileSync(join(CASOS, id, 'caso.json'), 'utf8'))
    if (!daqui.has(caso.rule)) continue
    const regra = REGRAS_DO_INDICE.filter((r) => r.id === caso.rule)
    for (const lado of ['pass', 'fail']) {
      const bloco = caso[lado] ?? {}
      const pasta = join(CASOS, id, lado)
      if (!existsSync(pasta) && !Array.isArray(bloco.gerados)) continue
      const commits = (bloco.commits ?? [{ mensagem: 'proof' }]).map((c, k) => ({
        id: String(k).padStart(40, '0'),
        mensagem: (c.mensagemBase64
          ? Buffer.from(c.mensagemBase64, 'base64')
          : bytes(c.mensagem)
        ).toString('utf8'),
      }))
      if (caso.rule === 'indirect-exec-change' && commits.length > 1) {
        semPai.push(`${id}/${lado}`)
        continue
      }
      const estaticos = arquivosDaPasta(pasta).map((a) => ({
        ...a,
        modo: bloco.modos?.[a.caminho] ?? MODO_DE_ARQUIVO,
      }))
      const gerados = (bloco.gerados ?? []).map((g) => ({
        caminho: g.caminho ?? Buffer.from(g.caminhoBase64, 'base64').toString('utf8'),
        modo: g.modo ?? MODO_DE_ARQUIVO,
        bytes: doCaso(g),
      }))
      const arquivos = await Promise.all(
        [...estaticos, ...gerados].map(async (a) => ({
          ...a,
          bytes: new Uint8Array(a.bytes),
          tamanho: a.bytes.length,
          oid: await idDoBlob(a.bytes),
        })),
      )
      const web = repositorioDeBytes({ arquivos, commits: commits.reverse(), comAllowlist: true })
      const [x] = julgar({ dir: web }, regra)
      const declarado = bloco.estado ?? (lado === 'pass' ? 'passou' : 'reprovou')
      assert.equal(x.estado, declarado, `${id}/${lado}: ${x.motivo ?? x.nota ?? ''}`)
      lados++
    }
  }
  assert.ok(lados > 180, `${lados} sides`)
  // Named, so that a case that starts needing the parent is seen and not skipped.
  assert.deepEqual(semPai, [])
})

// ──────────────────────────────────────────────────────────── 4. attributes

test('random .gitattributes mean what git check-attr says they mean', async () => {
  let a = 20261224
  const n = (ate) => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % ate
  }
  const um = (lista) => lista[n(lista.length)]
  // Two stars are only written beside a slash. After a letter they are two ordinary ones by
  // the manual, and git versions have not always agreed.
  const PEDACOS = (
    '* ? a b A B / / . md [ab] [!a] [A-B] [a-b] [[:upper:]] [[:alpha:]] [^/] foo é \\a \\* []a] [a- - ' +
    '[A] a/** **/a a/**/b *a b* *.md a* foo/*'
  ).split(' ')
  const NOMES = 'a b A B foo x.md a.md B.md é .a ab Foo a-b *'.split(' ')
  const VALORES = (
    'filter -filter !filter filter=x diff -diff binary -binary linguist-generated ' +
    'linguist-generated=true m1 -m1 m2 working-tree-encoding=UTF-16LE export-subst bad!name ' +
    'diff=a=b !diff x binary=y'
  ).split(' ')
  const PERGUNTAS = 'filter diff linguist-generated working-tree-encoding export-subst x m1'.split(
    ' ',
  )
  const caminhos = new Set()
  while (caminhos.size < 1000)
    caminhos.add(Array.from({ length: 1 + n(4) }, () => um(NOMES)).join('/'))
  const linha = () => {
    const padrao = Array.from({ length: 1 + n(3) }, () => um(PEDACOS))
      .join('')
      .replace(/([^/])\*\*/g, '$1*')
      .replace(/\*\*(?=[^/])/g, '*')
    const valores = Array.from({ length: 1 + n(3) }, () => um(VALORES)).join(n(5) ? ' ' : '\t')
    const citado = `"${padrao.replace(/\\/g, '\\\\')}"`
    return (
      [
        `[attr]m1 ${valores}`,
        `[attr] m2 ${valores}`,
        `${citado} ${valores}`,
        `${citado.replace('"', '"\\141')}${valores}`,
        `  ${padrao} ${valores}\r`,
        `#${padrao} ${valores}`,
        `!${padrao} ${valores}`,
        `\ufeff${padrao} ${valores}`,
      ][n(16)] ?? `${padrao} ${valores}`
    )
  }
  git(base, ['init', '-q', 'attributes'])
  const dir = join(base, 'attributes')
  let ditos = 0
  for (let volta = 0; volta < 15; volta++) {
    const arquivos = new Map([
      ['', Array.from({ length: 24 }, linha).join('\n') + um(['\n', '', '\0\n* x\n'])],
    ])
    for (const pasta of ['a', 'a/b', 'foo', 'A'])
      if (n(2)) arquivos.set(pasta, Array.from({ length: 1 + n(12) }, linha).join('\n'))
    const blobs = [...arquivos.values()]
      .map((t) => `blob\ndata ${bytes(t).length}\n${t}\n`)
      .join('')
    git(dir, ['fast-import', '--quiet'], bytes(`${blobs}done\n`))
    git(dir, ['read-tree', '--empty'])
    const registros = []
    for (const [pasta, t] of arquivos)
      registros.push(`100644 ${await idDoBlob(bytes(t))}\t${pasta && `${pasta}/`}.gitattributes\0`)
    git(dir, ['update-index', '-z', '--add', '--index-info'], bytes(registros.join('')))
    const responder = lerGitattributes(arquivos)
    for (const caixa of [false, true]) {
      const campos = git(
        dir,
        ['-c', `core.ignorecase=${caixa}`, 'check-attr', '-z', '--cached', '--stdin', ...PERGUNTAS],
        bytes([...caminhos].map((c) => `${c}\0`).join('')),
      )
        .toString('utf8')
        .split('\0')
      for (let k = 0; k + 2 < campos.length; k += 3) {
        const [caminho, nome, valor] = campos.slice(k, k + 3)
        if (valor !== 'unspecified') ditos++
        const meu = responder(caminho, caixa).get(nome) ?? 'unspecified'
        if (meu !== valor)
          assert.fail(
            JSON.stringify({ caminho, nome, caixa, git: valor, meu, arquivos: [...arquivos] }),
          )
      }
    }
  }
  assert.ok(ditos > 5000, `git had something to say ${ditos} times`)
})

// ─────────────────────────────────────────────────────────── 6. no Node at all

const ENTRADA = new URL('./index.mjs', import.meta.url)

test('nothing the entry loads names a module of Node', () => {
  const vistos = new Set()
  const fila = [ENTRADA.href]
  for (let url = fila.pop(); url; url = fila.pop()) {
    if (vistos.has(url)) continue
    vistos.add(url)
    if (url.endsWith('.json')) continue
    const fonte = readFileSync(new URL(url), 'utf8')
    for (const m of fonte.matchAll(/^(?:import|export|\}).*?from '([^']+)'|^import '([^']+)'/gm)) {
      const de = m[1] ?? m[2]
      assert.match(de, /^\.{1,2}\//, `${url} imports ${de}`)
      fila.push(new URL(de, url).href)
    }
  }
  assert.ok(vistos.size > 25, `${vistos.size} modules`)
})

test('with the globals of Node gone, the answer is the same', async () => {
  const programa = `
    const escrever = process.stdout.write.bind(process.stdout)
    for (const nome of ['process', 'Buffer', 'global', 'setImmediate', 'require']) delete globalThis[nome]
    if (typeof process !== 'undefined' || typeof Buffer !== 'undefined') throw new Error('still Node')
    const { exampleRepository, scanFiles } = await import(${JSON.stringify(ENTRADA.href)})
    escrever(JSON.stringify(await scanFiles(exampleRepository(), { excerpts: true })))
  `
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', programa], {
    encoding: 'utf8',
    windowsHide: true,
    cwd: base,
  })
  assert.equal(r.status, 0, r.stderr)
  const { scanFiles } = await import(pathToFileURL(fileURLToPath(ENTRADA)).href)
  assert.deepEqual(JSON.parse(r.stdout), await scanFiles(exampleRepository(), { excerpts: true }))
})
