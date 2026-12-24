#!/usr/bin/env node
// rebar-check — runs against ANY repository and prints a scoreboard.
//
// Why this exists before the generator: the previous project did not scale. The
// old version of this comment said it "died because enforcement never touched a
// project", and that was MEASURED and is FALSE — its tooling gates the CI of a
// real repository, `prumo/.github/workflows/ci.yml` line 113. It touched 2 of
// 19. What was missing was scale, not contact.
// Checking is retroactive and works on the repositories that already exist;
// generating only serves the next one. The right inversion is not
// generator-first, it is CONSUMER-first.
//
// Zero dependencies: Node built-ins only. What checks the build cannot depend
// on the build, and so `npx github:Navesz/rebar` works without installing
// — the `bin` field of package.json is what makes npx resolve this, and the
// promise stayed false from the first commit until that field existed.
//
// Never writes anything. Reads the repository and exits.
//
// Usage:
//   node index.mjs [path...]           report per repository: what failed, then the verdict
//   node index.mjs --all [path]        every rule and every place
//   node index.mjs --json [path]       output for CI; --json=v2 has English names
//   node index.mjs --format=sarif [d]  SARIF on stdout; --sarif-file=<f> beside the report
//   node index.mjs --rule=<id> [dir]  one rule only (this is what the proofs use)
//   node index.mjs --heuristics         heuristics also drop the exit code
//   node index.mjs --list-rules        every rule, with its class and level
//   node index.mjs --help | --version  neither one reads a repository
//   node index.mjs novo <name> [dom]   dispatches to the GENERATOR, new/index.mjs
//   node index.mjs --mcp               hands stdio to the MCP SERVER, mcp/src/
//
// The `new` subcommand lives here, and not in a second `bin`, for a reason of
// npx mechanics: `npx github:Navesz/rebar new meu-site` resolves the bin that
// has the PACKAGE NAME — `rebar`, this file — and passes "new" as the first
// argument. Without the dispatch, the checker treated "new" as a path to audit
// and exited 2 saying "path does not exist". An extra `bin` does not fix that:
// it is only reachable through `npx -p github:Navesz/rebar rebar-new …`, which
// nobody types. It exists anyway, as an unambiguous form — see the package.json.
//
// To audit a folder literally named `new`, use `./novo`.
//
// Códigos de saída — three different things, three different codes:
//   0    everything applicable passed
//   1    FAILED: real violation
//   2    invalid target (not a git repository) or wrong invocation
//   127  BROKE: a rule threw. Defect of rebar-check, not of the target.
//
// That heading stays in Portuguese: `mcp/generate.mjs` locates this block with
// the literal regex `// Códigos de saída` to publish the exit codes in the MCP
// artifact. Translating it makes the generator fail.
//
// The 1 against the 127 is §8.2 of the plan ("verificar.mjs:124 → distinguir
// reprovou de quebrou") [verificar.mjs:124 → distinguish failed from broke].
// Without it the checker's own bug enters the score as if it were a defect of
// the audited repository.

import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join, basename, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { FALHA, achado, lugarNoBruto, posicaoEm, relatar } from '../report/achado.mjs'
import { COMUNS, ajudaDasOpcoes, lerArgumentos } from '../report/opcoes.mjs'
import { emitir } from '../report/saida.mjs'

// ───────────────────────────────────────────────────────────────── utilities

/**
 * "Not applicable" is a THIRD state, and creating it was the most expensive fix
 * in this file. Before, a rule with no object to check returned `null` — the
 * same as "passed". Measured consequence: an EMPTY folder with an empty `.git/`
 * scored 8 of 14, tying with rebar itself and scoring DOUBLE the prior-standard.
 * Nothing does not conform; nothing does not apply. N/A leaves the DENOMINATOR.
 */
const na = (motivo) => ({ na: motivo })

/**
 * Runs git. Distinguishes the two things that used to be one:
 *   { ok: true,  saida }  — ran, may have come out empty (repo with no commit is valid)
 *   { ok: false, erro }   — git failed or does not exist
 * The old `catch { return '' }` swallowed "fatal: not a git repository" and
 * returned an empty string, so `coautoria-ia` and `identidade-git` passed a
 * directory that was not even a repository. A crash became a pass.
 */
function git(dir, args) {
  try {
    const saida = execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { ok: true, saida: saida.trim() }
  } catch (e) {
    return { ok: false, erro: (e.stderr || e.message || '').toString().trim().split('\n')[0] }
  }
}

/**
 * A read with THREE states, for the same reason `na()` exists: two boxes are
 * not enough for three things.
 *
 *   { estado: 'ok', texto }       read it
 *   { estado: 'ausente' }         does not exist — legitimate N/A
 *   { estado: 'ilegivel', erro }  EXISTS and I could not read it
 *
 * The old `catch { return null }` merged "absent" with "unreadable", and
 * `pkg === null` became `na('not an npm project')` — which LEAVES THE
 * DENOMINATOR. Measured in the attack: a repository at 9 of 10 (90%) with a
 * syntactically broken package.json becomes 6 of 6 (100%) — four rules
 * (dependabot, ci-gateia, typecheck, formatter) vanish from the score and the
 * repository starts scoring MAXIMUM. Breaking the file improved the score. It
 * is the same class of "a crash became a pass" that `git()` already fixed, now
 * on disk.
 *
 * `rastreado` closes the second door of the same attack: `rm package.json`
 * without committing leaves the file in the git index and off the disk. For
 * anything that came from the `git ls-files` list the index is the truth about
 * existing, so ENOENT there is "exists and I could not read it", not "does not
 * exist".
 */
/**
 * CRLF becomes LF at the READ, once, for every rule.
 *
 * Measured on 2026-09-16: `expressjs/cors`, cloned on Windows with
 * `core.autocrlf=true` (the Git for Windows default), was accused of "the CI
 * does not reach: lint, test" while its `.github/workflows/ci.yml` runs
 * `npm run lint` and `npm run test-ci`. The checkout writes CRLF, and
 * `comandosDoCi` matches each line with `(.*)$`: in JavaScript `.` does not
 * match `\r`, so not one `run:` line matched and the extractor returned NOTHING.
 * The same repository cloned with LF passes, and `ci-gates` was the only one of
 * its 18 rules whose verdict changed.
 *
 * Why at the read and not in that regex: every line pattern anchored at `$` in
 * this file has the same hole, and fixing the one that got caught leaves the
 * others waiting for the next checkout. rebar never saw it on itself because
 * its own `.gitattributes` forces `eol=lf` — the Windows leg of the CI matrix
 * was green over a tree that could not reproduce the defect. The proof case
 * `ci-gates__crlf` keeps its workflow as `-text` for the same reason.
 *
 * Only `\r\n`: a lone `\r` is not a line ending anyone writes today, and
 * rewriting it would be deciding for the target what its bytes mean.
 */
const semCr = (texto) => texto.replace(/\r\n/g, '\n')

function lerArquivo(dir, rel, rastreado = false) {
  try {
    return { estado: 'ok', texto: semCr(readFileSync(join(dir, rel), 'utf8')) }
  } catch (e) {
    const some = e.code === 'ENOENT' || e.code === 'ENOTDIR'
    if (some && !rastreado) return { estado: 'ausente' }
    const erro = some ? 'tracked by git and absent from disk' : e.code || e.message
    return { estado: 'ilegivel', erro }
  }
}

function lerJsonRastreado(dir, rel) {
  const bruto = lerArquivo(dir, rel, true)
  if (bruto.estado !== 'ok') return bruto
  let valor
  try {
    valor = JSON.parse(bruto.texto)
  } catch (e) {
    return { estado: 'ilegivel', erro: `invalid JSON: ${e.message.split('\n')[0]}` }
  }
  // `null`, a list and a number are valid JSON and are not a manifest. Without
  // this sieve, a `package.json` whose content is `null` would pass as "read"
  // and `valor.scripts` would throw over in the rule — exit 127, accusing
  // rebar-check of a defect that belongs to the target.
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) {
    return { estado: 'ilegivel', erro: 'valid JSON but not an object' }
  }
  return { estado: 'ok', valor }
}

function ler(dir, rel) {
  try {
    return semCr(readFileSync(join(dir, rel), 'utf8'))
  } catch {
    return null
  }
}

function existe(dir, rel) {
  try {
    return existsSync(join(dir, rel))
  } catch {
    return false
  }
}

const CODIGO = /\.(ts|tsx|js|jsx|mjs|cjs|svelte|vue|astro)$/i
const IGNORAR = /(^|\/)(node_modules|dist|build|\.next|out|coverage|vendor)\//

/**
 * Variables the ENVIRONMENT supplies, not the project. They leave the
 * `env-example` score because `.env.example` documents what a person has to
 * FILL IN, and nobody fills in NO_COLOR in an example file.
 *
 * Measured on 2026-08-30 across the 11 repositories: `NO_COLOR` was the ONLY
 * variable of the prior-standard (which thereby became "reads 1 environment
 * variable(s) and has no .env.example") and the ONLY one charged against prumo,
 * which has a .env.example with PRUMO_KEK and DATABASE_URL documented. Two of
 * six accusations were this. `CI` inflated openkartline from 4 to 5 — there the
 * accusation still stands, because the other four are real.
 *
 * The list is short on purpose, and each name is here because it is produced by
 * whoever RUNS the program (terminal, CI runner, toolchain) and not by whoever
 * configures it. Platform names stayed out while they appeared in none of the 11 — a
 * list larger than the measurement is guesswork — and the ones that got in later say
 * below where they were measured.
 */
const ENV_DO_AMBIENTE = new Set([
  'CI',
  'NO_COLOR',
  'FORCE_COLOR',
  'NODE_ENV',
  // The operating system and the desktop. Measured on `anthropics/claude-code-action`,
  // and `PATH` on every project `rebar new` writes.
  'HOME',
  'PATH',
  'XDG_CONFIG_HOME',
  // What a GitHub runner sets by itself: the names in GitHub's list of default variables,
  // and not the prefix, because `GITHUB_ID`, `GITHUB_SECRET` and `GITHUB_TOKEN` are
  // what a person fills in. The list above stayed without them while no repository
  // measured had read one; on 2026-12-24 four of the 20 in tooling/corpus did.
  ...(
    'ACTION ACTION_PATH ACTION_REPOSITORY ACTIONS ACTOR ACTOR_ID API_URL BASE_REF ENV EVENT_NAME ' +
    'EVENT_PATH GRAPHQL_URL HEAD_REF JOB OUTPUT PATH REF REF_NAME REF_PROTECTED REF_TYPE ' +
    'REPOSITORY REPOSITORY_ID REPOSITORY_OWNER REPOSITORY_OWNER_ID RETENTION_DAYS RUN_ATTEMPT ' +
    'RUN_ID RUN_NUMBER SERVER_URL SHA STEP_SUMMARY TRIGGERING_ACTOR WORKFLOW WORKFLOW_REF ' +
    'WORKFLOW_SHA WORKSPACE'
  )
    .split(' ')
    .map((nome) => `GITHUB_${nome}`),
  ...'ARCH DEBUG ENVIRONMENT NAME OS TEMP TOOL_CACHE'.split(' ').map((nome) => `RUNNER_${nome}`),
])

/**
 * Constants the BUNDLER writes, not variables the environment gives — and only
 * on the `import.meta.env` side.
 *
 * Reported in issue #28 with three measured cases: a Vite + TypeScript
 * repository reading `import.meta.env.DEV`, `MODE` and `BASE_URL` was told
 * "not documented: DEV, MODE, BASE_URL". They cannot be documented: Vite
 * replaces `import.meta.env.DEV` with a literal at build time, and writing
 * `DEV=` into `.env.example` to satisfy the rule would put something false into
 * the one document the rule exists to keep true.
 *
 * The exclusion is per NAMESPACE, not per name. `process.env.MODE` is an
 * ordinary read from the environment in a Node program and keeps being charged
 * — the proof case `env-example__bundler-builtins` fails exactly there. The
 * stricter reading (on `import.meta.env`, count only `VITE_`/`PUBLIC_`/
 * `NEXT_PUBLIC_`) would also close the report, but it would go blind to a
 * bundler with another prefix; a short list of what is known to be injected is
 * the side that cannot hide a real variable.
 */
const BUILTIN_DO_BUNDLER = new Set(['DEV', 'PROD', 'MODE', 'SSR', 'BASE_URL'])

/**
 * A file is a test if a SEGMENT of the path is a test folder, or if the NAME is
 * a test name. By segment, not by substring: "pass/" contains "provar" and is
 * not a test folder.
 *
 * The Portuguese enters here because the previous version was blind to it.
 * Measured in the prior-standard: 43 tracked files with "prova" in the name, and the
 * rule saw ZERO — a checker written in Portuguese that does not recognize a
 * test named in Portuguese. It was one of the two proven deterministic false
 * positives. DO NOT TRANSLATE the Portuguese entries below: they are folder and
 * file names inside the Brazilian repositories this ruler audits, and
 * translating them blinds the rule exactly where it exists to work.
 *
 * `_test.` and `test_` enter for the SAME reason, one language down: the Python
 * and Go convention writes `vectra_kw82_test.py`, and the previous pattern only
 * knew the dot (`.test.`). Measured on 2026-08-30 across the 12 repositories:
 * repo-v was accused of "zero test files" while having THREE tracked
 * `*_test.py` scripts. Recognizing the convention adds exactly 3 files across 12
 * repositories and ZERO evaluable code files — no content rule loses text
 * because of this, and the arithmetic is in the report.
 *
 * The loose prefix (`TESTE-1-cabo-KKL.md`) stays out on purpose: a `-`
 * separator with no dot is a document name, and accepting it would turn a `.md`
 * of notes into proof that the repository tests.
 */
const PASTA_TESTE = new Set([
  'test',
  'tests',
  '__tests__',
  'spec',
  'specs',
  'teste',
  'testes',
  'prova',
  'provas',
  'proof',
  'proofs',
])
// `prove` and `proof` next to `provar`, and the omission was measured: the
// SEVEN `prove-*.mjs` files of this repository -- which are its whole suite --
// were invisible to `ehTeste`. The pattern learned `provar-` in Portuguese and
// the translation to English never brought the pair over. Same family as the
// `novo`/`new` dispatch: a leftover of the rename that the gate does not catch,
// because nothing executes the consequence.
//
// `proven-x.mjs` does NOT match: the separator `[-.]` is required, so the word
// has to end there.
const NOME_TESTE = /(\.|^|_)(test|spec|teste|prova)\.|^(provar|testar|prove|proof)[-.]|^test_/i

/**
 * What CANNOT be a test, by extension.
 *
 * It is a NEGATIVE, and the choice matters. The temptation is to list the
 * extensions that COUNT as a test — `.mjs .ts .py .go` — and that list would
 * fail `.dart`, `.R`, `.jl`, `.hs` and `.bats`: languages whose test file has a
 * test name and an extension nobody remembers to add. A false positive in an
 * automatic rule costs more than a missing rule, and here the false positive
 * would be saying "zero test files" to someone who wrote tests.
 *
 * So the list is of what is prose, spreadsheet, image, media or package. An
 * unknown extension still counts as a test, which is the safe side of this choice.
 */
const EXTENSAO_DE_DOCUMENTO = new Set([
  // prose
  'md',
  'markdown',
  'mdx',
  'txt',
  'rst',
  'adoc',
  'asciidoc',
  'org',
  'tex',
  'pdf',
  'doc',
  'docx',
  'odt',
  'rtf',
  'epub',
  // spreadsheet and presentation
  'xls',
  'xlsx',
  'ods',
  'ppt',
  'pptx',
  'odp',
  // image, media, font
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
  'bmp',
  'ico',
  'svg',
  'mp3',
  'wav',
  'ogg',
  'mp4',
  'mov',
  'webm',
  'woff',
  'woff2',
  'ttf',
  'otf',
  'eot',
  // package and log
  'zip',
  'tar',
  'gz',
  'tgz',
  'bz2',
  'xz',
  '7z',
  'rar',
  'log',
])

/**
 * A document is a document even with a test name.
 *
 * Without this, `provas/PLANO.md` satisfied the `tests` rule — the folder is in
 * `PASTA_TESTE` —, and so did `docs/PLANO.teste.md`, through `NOME_TESTE`. A
 * repository with zero tests and a planning document came out PASSED, which is
 * the wrong direction to be wrong in.
 *
 * The `tests__python-name` case had already recorded that `TESTE-1-cabo-KKL.md`
 * does not count, but attributed that to the `-` separator instead of the
 * extension: renaming it to `TESTE.1.cabo.md` brought the hole back.
 */
function ehDocumento(rel) {
  const nome = rel.split('/').pop() ?? ''
  const ponto = nome.lastIndexOf('.')
  // No extension means not a document: hooks and shell scripts live like that,
  // and a `tests/rodar` is a test.
  if (ponto <= 0) return false
  return EXTENSAO_DE_DOCUMENTO.has(nome.slice(ponto + 1).toLowerCase())
}

function ehTeste(rel) {
  if (ehDocumento(rel)) return false
  const partes = rel.split('/')
  if (partes.slice(0, -1).some((p) => PASTA_TESTE.has(p.toLowerCase()))) return true
  return NOME_TESTE.test(partes[partes.length - 1])
}

/**
 * Tracked production code — the sieve `fontes()` applies BEFORE removing tests.
 * Extracted so the COUNT of what leaves for being a test uses exactly the same
 * sieve as the exclusion: a count computed by a similar but different sieve is
 * worse than no count at all, because it looks like it checks.
 */
const ehCodigoAvaliavel = (a) => CODIGO.test(a) && !IGNORAR.test(a)

/**
 * Where a `caso.json` has the meaning of a marker. Outside here it is an
 * ordinary file.
 *
 * The comment that used to be in this file claimed the marker "is no generic
 * bypass". The audit proved the opposite with three bytes:
 *
 *     echo "{}" > domains/caso.json && git add domains/caso.json
 *
 * The whole `domains/` tree left the evaluation. No content validation — `{}`
 * was enough — and the only signal was the fixture count going from 63 to 70,
 * in dim grey and WITH NO warning symbol.
 *
 * A literal prefix, and not "any folder ending in proofs/cases/": the marker
 * holds in the place where THIS repository's proofs live and in no other.
 * Recognizing the path by shape would give back the generic bypass with one
 * extra `mkdir -p`.
 */
const RAIZES_DE_PROVA = [
  'tooling/rebar-check/proofs/cases/',
  // The security module has proofs of its own, and without this line its trees
  // entered rebar's own evaluation: the warning "3 caso.json IGNORED as proof
  // marker" came out on the module's first commit. They passed by luck — the
  // fixtures are small today —, and it is exactly the failure that broke nine
  // rules during the translation of this repository, when the 53 markers
  // stopped being recognized and rebar accused its own test material.
  //
  // A LIST, and not "any folder ending in proofs/cases/": recognizing by shape
  // would give back the generic bypass with one extra `mkdir -p`, which is why
  // the prefix has been literal from the start. A new root goes in here, by
  // hand, and whoever adds one writes down why.
  'tooling/security/proofs/cases/',
]

/**
 * A TEMPLATE IS NOT A PRODUCT — it is the same lesson as `caso.json`, one floor
 * up, and it came back the minute the generator entered the repository.
 *
 * `new/site/blocks/` and `new/gate/arquivos/` are FILES THAT ARE GOING TO BE
 * COPIED into another repository. Tracked in here, rebar started measuring
 * itself by them. Measured on 2026-08-31, with `new/` committed into a mirror
 * of the repository in os.tmpdir() (22 files):
 *
 *   typecheck    – no TypeScript        →  ✗ no tracked package.json has script
 *                                            typecheck, …
 *   score        11 of 11               →  11 of 13
 *
 * The five `.tsx`/`.ts` files of `new/site/blocks/app/` and `conteudo/` made
 * rebar look like a TypeScript project without a compiler. It is not: rebar has
 * not one line of TypeScript of its own, and those five files are only compiled
 * AFTER being copied, by the generated project's `tsc`.
 *
 * And there is the argument that authorizes the exclusion without loosening
 * anything: the template goes on being checked, only WHERE IT LANDS. Step 5 of
 * the generator runs this same ruler on the freshly created project, with the
 * template already in place, with the Next `tsconfig.json` and `package.json`
 * around it. Measuring the template in the wrong place is not extra rigor, it
 * is a measurement of something else.
 *
 * The lock is double and both halves are mandatory:
 *   1. the prefix has to be EXACTLY one of the literal roots below — not
 *      "starts with", not "any folder called blocks". Without this the marker
 *      would become the generic bypass `caso.json` already tried to be;
 *   2. there has to be a `modelo.json` with `for` and `why`, tracked and
 *      readable. A refused marker becomes a WARNING naming the file.
 * And the count is printed on the scoreboard, always, like the proofs' count.
 */
const RAIZES_DE_MODELO = ['new/gate/arquivos/', 'new/site/blocks/']

/**
 * Minimum schema of the marker: for `caso.json`, `rule` and `why`, the two
 * fields prove.mjs demands of every case; for `modelo.json`, `for` and `why`. A
 * marker without them is not a marker, it is a file with the right name — and
 * hiding a tree was exactly what a file with the right name got you.
 */
function marcadorInvalido(dir, rel, campos = ['rule', 'why']) {
  const lido = lerJsonRastreado(dir, rel)
  if (lido.estado !== 'ok') return lido.erro
  const falta = campos.filter((k) => typeof lido.valor[k] !== 'string' || !lido.valor[k].trim())
  return falta.length ? `missing ${falta.join(' and ')}` : null
}

/**
 * Takes out of the evaluation the trees that are PROOF MATERIAL, not product.
 *
 * This was born of a real failure, and it showed up the minute the proofs were
 * written: the `ui-falso` and `schema-orfao` cases are, by construction,
 * defective repositories in miniature. Tracked inside rebar, they made rebar
 * fail on `ui-falso`, `schema-orfao` and `typecheck` — accused by its own
 * proofs. A tool that cannot tell the product from the proof material measures
 * the proof material.
 *
 * Two exit doors, both VISIBLE in the output, and both with a lock:
 *
 *   caso.json     marks the root of a proof case. Only holds under
 *                 RAIZES_DE_PROVA and only with the minimum schema — see the
 *                 note above, which records the three-byte attack the previous
 *                 version accepted. A refused marker becomes a WARNING, naming
 *                 the file.
 *   .rebarignore  path prefixes, one per line, `#` comments. It exists for
 *                 vendor and generated material. It is a real bypass — which is
 *                 why the count of what it hid is printed on the scoreboard,
 *                 and why it has to be TRACKED. An open gate has to be a
 *                 checked fact, not an omission.
 */
/**
 * Mode of each file in the git INDEX, not on disk.
 *
 * The distinction decides the `hooks-executaveis` rule: the `chmod` an
 * installer does is local and does not travel in the clone; what travels is the
 * committed mode. In a Linux clone, a hook with mode 100644 is ignored by git
 * IN SILENCE — the installer prints "hooks installed" and nothing runs.
 */
function modosDoIndice(dir) {
  // `-z` for the same reason as `lerRepo`: with an accented name the path comes
  // back quoted and the file mode is lost -- the `hooks-executable` rule would
  // stop seeing precisely the hook whose name has an accent.
  const r = git(dir, ['ls-files', '--stage', '-z'])
  if (!r.ok || !r.saida) return new Map()
  const mapa = new Map()
  for (const linha of r.saida.split('\0')) {
    // "<mode> <sha> <stage>\t<path>"
    const tab = linha.indexOf('\t')
    if (tab === -1) continue
    mapa.set(linha.slice(tab + 1), linha.slice(0, linha.indexOf(' ')))
  }
  return mapa
}

function semFixtures(dir, todos) {
  const raizes = []
  const marcadoresRecusados = []
  for (const a of todos.filter((x) => basename(x) === 'caso.json')) {
    const prefixo = a.slice(0, -'caso.json'.length)
    // An empty root is the worst case of the attack: a `caso.json` at the ROOT
    // of the repository produces prefix '' and `''.startsWith` matches
    // EVERYTHING — the whole repository would vanish from the evaluation with a
    // three-byte file.
    if (!prefixo) {
      marcadoresRecusados.push(`${a} — at the repository root, it would hide the whole repository`)
      continue
    }
    // `prefixo === <raiz>` is the same trap one level down: a marker placed in
    // the folder that CONTAINS the cases would erase them all at once.
    const sobRaiz = RAIZES_DE_PROVA.some((raiz) => prefixo.startsWith(raiz) && prefixo !== raiz)
    if (!sobRaiz) {
      marcadoresRecusados.push(
        `${a} — outside ${RAIZES_DE_PROVA.map((r) => `${r}<case>/`).join(' and ')}`,
      )
      continue
    }
    const invalido = marcadorInvalido(dir, a)
    if (invalido) {
      marcadoresRecusados.push(`${a} — ${invalido}`)
      continue
    }
    raizes.push(prefixo)
  }

  // The generator's TEMPLATE tree — see RAIZES_DE_MODELO. Double lock: prefix
  // identical to a literal root AND a marker with a schema.
  const raizesDeModelo = []
  const modelosRecusados = []
  for (const a of todos.filter((x) => basename(x) === 'modelo.json')) {
    // A marker INSIDE a proof case is not a marker of this repository: it is
    // the case's content, and the whole case already left the evaluation one
    // loop above. Without this line, the three `modelo.json` files of the
    // `typecheck__modelo-*` cases came out as "3 modelo.json IGNORED" on
    // rebar's own scoreboard — a true warning about a file nobody was going to
    // read as a bypass.
    if (raizes.some((p) => a.startsWith(p))) continue
    const prefixo = a.slice(0, -'modelo.json'.length)
    if (!RAIZES_DE_MODELO.includes(prefixo)) {
      modelosRecusados.push(`${a} — not one of the template roots`)
      continue
    }
    const invalido = marcadorInvalido(dir, a, ['for', 'why'])
    if (invalido) {
      modelosRecusados.push(`${a} — ${invalido}`)
      continue
    }
    raizesDeModelo.push(prefixo)
  }

  // Read from GIT, not from disk. An untracked `.rebarignore` — including one
  // hidden behind `.git/info/exclude` — blinded the checker without existing
  // for git: it does not enter a diff, does not enter a review, does not show
  // up in `git status`. A bypass that is not under review is a back door, so
  // here it is ignored entirely and the fact becomes a warning.
  const ignoreRastreado = todos.includes('.rebarignore')
  const ignoreNoDisco = ler(dir, '.rebarignore')
  const ignoreClandestino = ignoreNoDisco !== null && !ignoreRastreado
  const prefixos = (ignoreRastreado ? ignoreNoDisco || '' : '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => (l.endsWith('/') ? l : l + '/'))

  const arquivos = []
  let provas = 0,
    modelos = 0,
    ignorados = 0
  for (const a of todos) {
    if (raizes.some((p) => a.startsWith(p))) {
      provas++
      continue
    }
    if (raizesDeModelo.some((p) => a.startsWith(p))) {
      modelos++
      continue
    }
    if (prefixos.some((p) => a.startsWith(p))) {
      ignorados++
      continue
    }
    arquivos.push(a)
  }
  return {
    arquivos,
    ignorados: {
      provas,
      raizesDeProva: raizes,
      marcadoresRecusados,
      modelos,
      raizesDeModelo,
      modelosRecusados,
      rebarignore: ignorados,
      rebarignoreClandestino: ignoreClandestino,
    },
  }
}

/**
 * Content of the tracked code files, with a size ceiling, split into the two
 * piles the rules actually want: `producao` and `teste`.
 *
 * The split comes out of here, and not of a second loop, because the sieve has
 * to be the SAME at both ends — the file above already records that a count
 * computed by a similar but different sieve is worse than no count at all.
 *
 * `teste` exists because almost every content rule wants to look at production
 * only, and ONE does not: `schema-orfao` asks whether anyone READS the schema,
 * and a contract test that imports it is the strongest possible proof that
 * someone reads it. Measured: `openkartline` was accused of two schemas
 * "defined and never read" with `apps/web/src/services/schemaContract.test.ts`
 * importing both.
 */
function fontes(dir, arquivos) {
  const producao = []
  const teste = []
  const doRebar = []
  for (const a of arquivos) {
    if (!ehCodigoAvaliavel(a)) continue
    if (RE_SERVIDOR_DO_REBAR.test(a) && ehServidorDoRebar(dir, a)) {
      doRebar.push(a)
      continue
    }
    try {
      if (statSync(join(dir, a)).size > 512 * 1024) continue
      ;(ehTeste(a) ? teste : producao).push([a, semCr(readFileSync(join(dir, a), 'utf8'))])
    } catch {
      /* the file vanished between the ls-files and the read */
    }
  }
  return { producao, teste, doRebar }
}

/**
 * THE FILE REBAR WRITES INTO A PROJECT, and only while it is the one rebar wrote.
 *
 * `rebar new` ships its MCP server as `.rebar/mcp.mjs`. Found on 2026-12-24 by running the
 * generator from the package, end to end: the project it had just made failed rebar's own
 * `phone` and `env-example`, over a sample number in that server and a variable it reads.
 * Whoever generated the project can fix neither, and `mcp-integrity` fails them if they try.
 *
 * BY ITS BYTES and never by its path: the versions rebar ever wrote are in the table
 * `mcp-integrity` judges with. One byte more and the file is somebody's code again.
 */
const RE_SERVIDOR_DO_REBAR = /(?:^|\/)\.rebar\/mcp\.mjs$/
const TABELA_DO_SERVIDOR = new URL('../security/injection/modelos-mcp.json', import.meta.url)

function ehServidorDoRebar(dir, rel) {
  try {
    const { versoes } = JSON.parse(readFileSync(TABELA_DO_SERVIDOR, 'utf8'))
    // The table holds the bytes git stores. A checkout with CRLF is the same file.
    const texto = semCr(readFileSync(join(dir, rel), 'utf8'))
    const h = createHash('sha256').update(texto, 'utf8').digest('hex')
    return versoes.some((v) => v.sha256 === h)
  } catch {
    return false
  }
}

// ──────────────────────────── defense looked for where the defect was found
//
// A whole class of false positive fixed here: DEFECT LOOKED FOR RECURSIVELY,
// DEFENSE LOOKED FOR ONLY AT THE ROOT. `ui-falso` swept `components/ui/` at any
// depth and checked `components.json` only in `r.dir`; `formatter`, `typecheck`
// and `shadcn-completo` read only the root package.json. Five of the twelve
// measured repositories are monorepos, and the accusation landed on exactly
// those. Measured: prumo, repo-d and repo-l accused of "components/ui/ imitating
// the convention, with no components.json in any directory above" while all
// three had the file tracked (apps/web/, apps/web/, web/); openkartline accused
// of "no prettier" with prettier declared in apps/web/package.json. Five
// findings, five false.

const RE_MANIFESTO = /(^|\/)package\.json$/
const RE_COMPONENTS_JSON = /(^|\/)components\.json$/
// A file's directory prefix, in git's format: '' at the root, 'apps/web/' with
// a trailing slash. Git ALWAYS returns a forward slash, including on Windows;
// `join`/`sep` here would produce 'apps\web\' and nothing would match anything.
const pastaDe = (rel) => rel.slice(0, rel.lastIndexOf('/') + 1)

/**
 * Every TRACKED package.json, read, with the state of the read preserved.
 * `arquivos` already came filtered by `semFixtures`, so the manifests of
 * rebar's own proof cases stay out — as they have to.
 */
function manifestosNpm(dir, arquivos) {
  return arquivos
    .filter((a) => RE_MANIFESTO.test(a) && !IGNORAR.test(a))
    .map((rel) => ({ rel, ...lerJsonRastreado(dir, rel) }))
}

/**
 * Single door for the rules that depend on a manifest: returns a FAIL string
 * when there is a tracked package.json that could not be read, and null when it
 * is possible to go on. A fail and not `na()`, because N/A leaves the
 * denominator and that was exactly where the attack got in; a fail and not an
 * exception, because a broken package.json is a defect of the TARGET, and the
 * 127 is reserved for a defect of rebar-check.
 */
function manifestoIlegivel(r, sePresta = () => true) {
  const maus = r.manifestos.filter((m) => m.estado !== 'ok' && sePresta(m))
  if (!maus.length) return null
  relatar(
    r,
    FALHA,
    maus.map((m) => achado(m.rel, m.erro)),
    { frase: ['package.json that cannot be read', 'package.json files that cannot be read'] },
  )
  const lista = maus.slice(0, 3).map((m) => `${m.rel} (${m.erro})`)
  return `package.json unreadable, impossible to evaluate: ${lista.join('; ')}`
}

/**
 * The guard restricted to the ROOT manifest, for the rules whose applicability
 * belongs to the repository and not to the package. It has to be restricted:
 * with the wide guard, an unreadable package in `web/` would make `dependabot`
 * FAIL a repository that has no package.json at the root at all — it would
 * trade a false negative for a false positive, which is the trade this whole
 * step exists not to make.
 */
const raizIlegivel = (r) => manifestoIlegivel(r, (m) => m.rel === 'package.json')

/**
 * Where a key is written in a tracked JSON file: `chaves` walks from the outside in,
 * each one looked for after the last. A text search and not a parse, because only the
 * report reads it: it says where to click, and no verdict depends on it.
 */
function lugarDaChave(r, rel, ...chaves) {
  const texto = ler(r.dir, rel) ?? ''
  let indice = 0
  for (const chave of chaves) {
    const re = new RegExp(
      `${JSON.stringify(chave).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:`,
      'g',
    )
    re.lastIndex = indice
    const m = re.exec(texto)
    if (!m) return { caminho: rel }
    indice = m.index
  }
  return { caminho: rel, ...posicaoEm(texto, indice) }
}

/** Where the scripts of the repository are written: the root manifest, else the first one. */
const lugarDosScripts = (r) =>
  lugarDaChave(
    r,
    (r.manifestos.find((m) => m.rel === 'package.json') ?? r.manifestos[0]).rel,
    'scripts',
  )

/** A file the repository should have and does not. */
const falta = (r, caminho) => relatar(r, FALHA, [achado({ caminho, falta: true }, 'missing')])

/** Where a match judged without comments is in the file. See `lugarNoBruto`. */
const noCodigo = (caminho, bruto, trecho) => lugarNoBruto(caminho, bruto, trecho, semComentario)

/**
 * Union of dependencies + devDependencies of ALL manifests.
 *
 * Here the raw union is the right match, and in `ui-falso` it is not — the
 * difference is what each defense defends. A formatter and a UI primitive are
 * resolved by the package manager of the WHOLE WORKSPACE (npm/pnpm/yarn hoist
 * to the root), so declaring prettier in one package formats the entire
 * repository. A `components.json`, on the other hand, configures the aliases of
 * ONE project and does not reach the neighboring package.
 */
function dependenciasDeTodos(r) {
  const d = {}
  for (const m of r.manifestos) {
    if (m.estado !== 'ok') continue
    Object.assign(d, m.valor.dependencies, m.valor.devDependencies)
  }
  return d
}

/**
 * Every `scripts` entry of every readable manifest, as `[name, body]` pairs.
 *
 * PAIRS, and not a `Map` keyed by name, for a reason `formatter` measured: two
 * packages of the same workspace may declare the SAME name with different
 * bodies — `format` rewriting at the root and checking inside the package — and
 * a map keyed by name would keep only the last one read. `typecheck` judges the
 * NAME and `formatter` judges the BODY; losing a body is losing the evidence.
 *
 * A body that is not a string becomes `''` on purpose: the name still counts
 * (it is what `typecheck` asks about) and no rule that reads the body has to
 * guard the type again.
 */
function scriptsDeTodos(r) {
  const pares = []
  for (const m of r.manifestos) {
    if (m.estado !== 'ok') continue
    const s = m.valor.scripts
    if (!s || typeof s !== 'object' || Array.isArray(s)) continue
    for (const [nome, corpo] of Object.entries(s)) {
      pares.push([nome, typeof corpo === 'string' ? corpo : ''])
    }
  }
  return pares
}

/** The names alone, for the rules that only ask whether a target exists. */
const nomesDeScripts = (r) => new Set(scriptsDeTodos(r).map(([nome]) => nome))

/**
 * The folder and every directory above it, up to the root: 'apps/web/src/'
 * becomes ['apps/web/src/', 'apps/web/', 'apps/', ''].
 *
 * It is `ui-falso`'s match-by-PROXIMITY rule. Going up is the only path that
 * reproduces how the real tool resolves: `components.json` lives at the root of
 * the PROJECT and its aliases point downward. That is why
 * `apps/web/components.json` defends `apps/web/src/components/ui/` (it is
 * above) and does NOT defend `packages/outro/components/ui/` (it is a sibling,
 * not an ancestor) — which was the risk of trading "only at the root" for
 * "exists anywhere", a trade of a false positive for a false negative.
 *
 * The climb goes to the root on purpose, without stopping at the package
 * boundary: a `components.json` at the root of a single-app monorepo is
 * legitimate configuration of the nested app, and the file does not say who it
 * points at. Between accusing someone who should not be accused and staying
 * quiet about someone who should, a deterministic rule chooses to stay quiet —
 * it is the same arithmetic that demoted the literal-color rule to a heuristic.
 */
function ancestrais(pasta) {
  const saida = [pasta]
  let p = pasta
  while (p) {
    p = p.slice(0, p.lastIndexOf('/', p.length - 2) + 1)
    saida.push(p)
  }
  return saida
}

/**
 * A runner called by a script: `node ci/verificar.mjs`, `tsx scripts/x.ts`.
 * Only the path, no `..` — the target has to be a file OF the repository, and
 * the final check is the `git ls-files` list, not this pattern.
 */
const RE_RUNNER =
  /(?:^|[\s;&|])(?:node|tsx|ts-node|bun)\s+(?:--?[\w-]+(?:=\S+)?\s+)*([\w./-]+\.[cm]?[jt]s)\b/g

/**
 * Expands what the CI actually executes. A workflow that runs `npm run
 * verificar` is running the body of `verificar` — and, if that body calls
 * another script, it is running that one too.
 *
 * Without this, `ci-gateia` looked for the literal words lint/typecheck/test in
 * the YAML and failed every repository that aggregates verification into a
 * single command. It was the second proven deterministic false positive.
 *
 * The second leg — following `node <file>` INTO the file — closes the same hole
 * one step further on, and it was measured: `repo-d` was accused of "the CI
 * does not reach: lint" with `.github/workflows/verificar.yml` running
 * `npm run verificar`, the `verificar` script being `node ci/verificar.mjs`, and
 * that file running `npm run --silent lint` on line 21. The real chain has three
 * links and the expansion walked only two; stopping at the `node` was declaring
 * that the CI does not reach the lint it reaches on every run.
 *
 * The expansion only ADDS text, so it can only turn a fail into a pass — never
 * invent an accusation. The ceiling is `profundidade` and each name and each
 * file enter only once, otherwise a script that calls itself would make the
 * loop grow forever.
 */
/**
 * Only what the workflow EXECUTES: the values of `run:`.
 *
 * P1 of an external audit, reproduced: with `scripts.test` defined and a
 * workflow that only does `echo ok`, the rule failed — and adding the line
 * `# TODO: run test later` flipped the verdict to PASSED. The base text was the
 * raw YAML, so any appearance of the word anywhere in the file satisfied the
 * rule.
 *
 * WHY EXTRACT INSTEAD OF SUBTRACT. Removing comments would fix only the
 * reported case, and the same report names two neighbors: job name and `echo`
 * message. Subtracting non-execution is a list that never closes — `name:`,
 * `echo`, `if:`, `env:`, job key, `with:`, the `on:`. Extracting execution is a
 * list of one item, and it is the definition of what the rule asks: the CI
 * REACHES the verification, and to reach is to run.
 *
 * What stays out of reach, and it is honest to say so: a `uses:` of a composite
 * action can run the script with no `run:` visible here. In that case the rule
 * fails a CI that does verify — a false positive, and the repository chooses
 * the false positive over the false negative when the subject is a gate.
 */
/**
 * The steps, IN ORDER, with the `uses:` beside the `run:`.
 *
 * `comandosDoCi` is this same walk with the order and the `uses:` thrown away,
 * and it stayed the shape every word-presence check wants. What needs the steps
 * apart and in order is `escreveEConfere`: "the formatter ran and after it
 * something failed on the dirty tree" is a claim about SEQUENCE, and a text
 * where every command is glued together cannot carry it.
 */
function passosDoCi(yml) {
  const linhas = yml.split('\n')
  const saida = []
  for (let i = 0; i < linhas.length; i++) {
    const m = linhas[i].match(/^(\s*)-?\s*run\s*:\s*(.*)$/)
    if (m) {
      const [, recuo, resto] = m
      // Block scalar: `run: |` or `run: >`, and the command comes indented below.
      if (/^[|>][-+]?\s*$/.test(resto)) {
        const base = recuo.length
        const corpo = []
        for (let j = i + 1; j < linhas.length; j++) {
          if (linhas[j].trim() === '') continue
          const r = linhas[j].match(/^(\s*)/)[1].length
          if (r <= base) break
          corpo.push(linhas[j])
          i = j
        }
        if (corpo.length) saida.push({ tipo: 'run', texto: corpo.join('\n') })
      } else if (resto) {
        saida.push({ tipo: 'run', texto: resto })
      }
      continue
    }
    const u = linhas[i].match(/^\s*-?\s*uses\s*:\s*['"]?([^\s'"]+)/)
    if (u) saida.push({ tipo: 'uses', texto: u[1] })
  }
  return saida
}

function comandosDoCi(yml) {
  return passosDoCi(yml)
    .filter((p) => p.tipo === 'run')
    .map((p) => p.texto)
    .join('\n')
}

/**
 * The workflow cut into its jobs, as raw YAML slices.
 *
 * Job-scoped and not file-scoped, because the claim `escreveEConfere` makes is
 * about one RUN: a `prettier --write` in the release job and a
 * `git diff --exit-code` in an unrelated job never meet, and reading the whole
 * file as one text would let two strangers vouch for each other.
 *
 * The cut is by the indentation of the FIRST child key of `jobs:`, and not by a
 * fixed two spaces: two is the convention, not the grammar. A file with no
 * `jobs:` comes back whole — being wrong about the shape must not silently
 * delete the content.
 */
function blocosDeJob(yml) {
  const linhas = yml.split('\n')
  const iJobs = linhas.findIndex((l) => /^jobs\s*:/.test(l))
  if (iJobs === -1) return [yml]
  const blocos = []
  let recuo = null
  let atual = null
  for (let i = iJobs + 1; i < linhas.length; i++) {
    const l = linhas[i]
    if (!l.trim() || /^\s*#/.test(l)) {
      if (atual) atual.push(l)
      continue
    }
    const r = l.match(/^(\s*)/)[1].length
    // Back to column zero: another top-level key, `jobs:` is over.
    if (r === 0) break
    if (recuo === null) recuo = r
    if (r === recuo && /^\s*[\w.-]+\s*:/.test(l)) {
      atual = []
      blocos.push(atual)
    }
    if (atual) atual.push(l)
  }
  return blocos.length ? blocos.map((b) => b.join('\n')) : [yml]
}

/**
 * Package-manager subcommands that are NOT a script by that name.
 *
 * `pnpm x` runs the script `x`, and that is the shorthand this list exists to
 * keep honest: a repository with a script called `ci` would have `npm ci` — the
 * clean install — read as running it, and the expansion would swear the CI
 * reaches whatever that script chains. Erring here is a FALSE NEGATIVE, which is
 * the cheap error, and it is the direction a gate rule chooses.
 */
const SUBCOMANDOS_DE_GESTOR = new Set([
  'install',
  'i',
  'ci',
  'add',
  'remove',
  'rm',
  'uninstall',
  'update',
  'up',
  'upgrade',
  'exec',
  'dlx',
  'x',
  'create',
  'init',
  'link',
  'unlink',
  'publish',
  'pack',
  'audit',
  'outdated',
  'list',
  'ls',
  'why',
  'dedupe',
  'prune',
  'rebuild',
  'config',
  'store',
  'licenses',
  'patch',
  'deploy',
  'fetch',
  'import',
  'root',
  'bin',
  'env',
  'node',
  'version',
  'login',
  'logout',
  'whoami',
  'cache',
  'setup',
  'workspace',
  'workspaces',
])

/**
 * A package manager invoking a script: the manager, any flags, an optional
 * `run`/`run-script`, and the name.
 *
 * THE WHITESPACE IS WHY THIS WAS REWRITTEN. The previous expression was
 * `(?:npm\s+run|pnpm\s+(?:run\s+)?|yarn\s+(?:run\s+)?|run-[sp])\s+<name>`: the
 * alternatives already ate the space after the manager, and the `\s+` outside
 * the group demanded ANOTHER one. Measured, on 2026-09-17:
 *
 *   `npm run lint`   → expanded      `pnpm check`     → DID NOT expand
 *   `run-s lint`     → expanded      `yarn lint`      → DID NOT expand
 *   `pnpm  check`    → expanded      `yarn run lint`  → DID NOT expand
 *   (two spaces)                     `npm test`       → DID NOT expand
 *
 * `pnpm run x` only worked by accident, through the `npm\s+run` alternative
 * matching the substring inside `pnpm run`. That is: of the four spellings the
 * expression names, only the npm ones ever worked, and every `pnpm`/`yarn`
 * script chain in every audited repository went unexpanded.
 */
const RE_GESTOR_DE_PACOTE =
  /(?:^|[\s;&|(])(npm|pnpm|yarn|bun)\s+(?:--?[\w-]+(?:=\S+)?\s+)*(run\s+|run-script\s+)?([\w@][\w:.\-/]*)/g

/**
 * npm's lifecycle shorthands: `npm test` IS `npm run test`, with no `run`.
 * It is the whole of what the CI of `motdotla/dotenv` executes — `npm test`,
 * whose body chains `npm run lint` — and the reason it was accused of "the CI
 * does not reach: lint" while the lint runs on every push.
 */
const ATALHOS_NPM = new Set(['test', 't', 'tst', 'start', 'stop', 'restart'])

/**
 * A task runner that takes a LIST of names: `turbo run fmt:check lint typecheck`,
 * `nx run-many -t lint test`, `run-s a b`, `npm-run-all a b`.
 *
 * It is what `browserbase/stagehand` runs — `pnpm check`, and `check` is
 * `turbo run fmt:check lint typecheck` — and the tail is taken up to the first
 * shell separator, because everything after it is another command.
 */
const RE_ORQUESTRADOR =
  /(?:^|[\s;&|(])(?:turbo\s+run|nx\s+run-many|nx\s+run|run-[sp]|npm-run-all)\s+([^\n;&|]*)/g

/**
 * Every script name a shell text invokes, in any of the spellings above.
 *
 * A name is only ever LOOKED UP here; whether it exists is the caller's
 * question, so a wrong guess costs nothing but a lookup that misses. That is
 * what lets the orchestrator branch offer both the whole token and its part
 * after the last colon: `fmt:check` is the script's own name under turbo, and
 * `projeto:build` under nx names the target `build`.
 */
function nomesInvocados(texto) {
  const nomes = new Set()
  for (const [, gestor, explicito, nome] of texto.matchAll(RE_GESTOR_DE_PACOTE)) {
    if (explicito) nomes.add(nome)
    else if (gestor === 'npm') {
      if (ATALHOS_NPM.has(nome)) nomes.add(nome)
    } else if (!SUBCOMANDOS_DE_GESTOR.has(nome)) nomes.add(nome)
  }
  for (const m of texto.matchAll(RE_ORQUESTRADOR)) {
    for (const bruto of m[1].split(/[\s,]+/)) {
      if (!bruto || bruto.startsWith('-')) continue
      nomes.add(bruto)
      const dois = bruto.lastIndexOf(':')
      if (dois > 0) nomes.add(bruto.slice(dois + 1))
    }
  }
  return nomes
}

function textoEfetivoDoCi(yml, scripts, r, profundidade = 3) {
  let texto = comandosDoCi(yml)
  const vistos = new Set()
  const lidos = new Set()
  for (let i = 0; i < profundidade; i++) {
    let cresceu = false
    const invocados = nomesInvocados(texto)
    for (const [nome, corpo] of Object.entries(scripts)) {
      if (vistos.has(nome)) continue
      if (invocados.has(nome)) {
        texto += '\n' + semComentario(corpo)
        vistos.add(nome)
        cresceu = true
      }
    }
    for (const m of [...texto.matchAll(RE_RUNNER)]) {
      // Normalized to a forward slash and without `./`: git returns
      // `ci/verificar.mjs` and the YAML may write `./ci/verificar.mjs`.
      const rel = m[1].replace(/\\/g, '/').replace(/^\.\//, '')
      if (lidos.has(rel) || !r.arquivos.includes(rel)) continue
      lidos.add(rel)
      const corpo = ler(r.dir, rel)
      if (corpo === null) continue
      texto += '\n' + semComentario(corpo)
      cresceu = true
    }
    if (!cresceu) break
  }
  return texto
}

// ──────────────────────────────────────────────────────────────── the rules
//
// classe: 'determinística' drops the exit code · 'heurística' only informs.
// (Both values stay in Portuguese: they are the discriminator this file, the
// MCP generator and the proofs all compare with `===`, not prose.)
// The distinction is not cosmetic: the literal-color rule, when measured on
// prior-app, gave SEVEN occurrences and ZERO true positives — five were comments
// documenting the rule itself. A wrong automatic rule costs more than a missing
// rule, and a heuristic that blocks teaches people to turn the whole output off.
//
// `checar` returns ONE of four things:
//   null            passed
//   'reason'        failed
//   na('reason')    not applicable — leaves the denominator
//   (throws)        broke — exit 127, defect of rebar-check

/**
 * A bot commits, and committing does not make it an inconsistent identity of
 * the owner.
 *
 * Without this list, the merge commit GitHub creates at `refs/pull/N/merge` —
 * authored by `GitHub <noreply@github.com>` — counts as a second person AND as
 * "personal e-mail exposed", two false positives at once. Measured: with that,
 * EVERY pull request was born failed, which made it physically impossible to
 * turn rebar on as a required merge check in any repository.
 */
const EH_BOT =
  /<[^>]*(noreply@github\.com|\[bot\]@|@bots\.|dependabot|renovate|github-actions)[^>]*>|\[bot\]\s*</i

// ──────────────────────────────── co-authorship: allowlist of humans

/**
 * Where the allowlist of human co-authors lives, at the root of the AUDITED
 * repository.
 *
 * A single path with no folder to create, because rebar-check runs against a
 * third party's repository: `tooling/` is rebar's layout, `.rebar-coauthors` is
 * a convention any repository can adopt with one file — same family as
 * `.rebarignore`.
 */
const ALLOWLIST_COAUTORES = '.rebar-coauthors'

/**
 * A HOUSE RULE IS A RULE OF THE HOUSE THAT ADOPTED IT.
 *
 * Until 2026-12-24 the two rules about WHO COMMITS judged every repository, with
 * or without that file, and charged them for a policy nobody there had chosen.
 * Measured on public repositories: `simonw/llm` failed over 13 of 50 commits with
 * a `Co-Authored-By` its maintainer writes on purpose, and again because one
 * contributor used two e-mails, with that person's name in the output;
 * `anthropics/claude-code-action` failed over 19 of 50. Both ended in exit 1.
 *
 * So the file is the adoption, the same shape as `conteudo/` for
 * `content-outside-code`: tracked, the rules judge; absent, they are not
 * applicable, with this reason. rebar tracks it, and so does every project
 * `rebar new` writes, so nothing got weaker where the policy exists.
 *
 * What went out with it is the ENUMERATION of agents, a regular expression of
 * forty names kept as a plan B for repositories with no allowlist. It was
 * documented as a lost race, and the only thing it still did was accuse
 * strangers.
 */
const naoAdotada = (r) =>
  r.arquivos.includes(ALLOWLIST_COAUTORES)
    ? null
    : na(`not adopted here: no ${ALLOWLIST_COAUTORES} tracked`)

/**
 * Automation that does NOT write code from a prompt: dependency bumper, image
 * formatter, release robot. It leaves the pot BEFORE classification, because
 * co-authorship by a maintenance robot is not co-authorship by AI.
 *
 * This exists because the list of agents this file used to carry ended in a loose
 * `\[bot\]`, and that wildcard asserted something false: that every GitHub App
 * that signs a trailer is an AI agent. Measured on 2026-08-30: `repo-d` was accused of "1 of 25
 * commits with AI co-authorship" and the ONLY trailer in the whole history is
 * `dependabot[bot]`. On `openkartline` the wildcard inflated the accusation
 * from 2 to 6 — 4 of the 6 were dependabot and only 2 were Claude, so the
 * printed number was triple the true one.
 *
 * It is the same judgment `EH_BOT` already makes one rule below, with the same
 * sentence: a bot commits, and committing does not make it an AI author. And it
 * is the opposite of what the wildcard did — enumerating who is NOT AI is safe
 * here because erring short leaves a robot outside the allowlist, which prints its
 * name, and never a silent pass.
 */
const AUTOMACAO_NAO_IA =
  /(dependabot|renovate|greenkeeper|snyk-bot|imgbot|allcontributors|pre-commit-ci|mergify|semantic-release|release-please|github-actions)/i

const emailDeCoautor = (valor) => {
  const m = /<([^<>]*)>/.exec(valor)
  const bruto = (m ? m[1] : valor).trim().toLowerCase()
  return bruto.includes('@') ? bruto : null
}

/**
 * The allowlist has to be TRACKED, not just exist on disk.
 *
 * It is the same door the clandestine `.rebarignore` already had, and here it
 * would be worse: a two-byte file dropped on disk would turn off the whole rule
 * for the audited repository without showing up in any diff. `r.arquivos` comes
 * from `git ls-files`, so what is not there does not exist for this rule.
 */
function lerAllowlistCoautores(r) {
  if (!r.arquivos.includes(ALLOWLIST_COAUTORES)) return { estado: 'ausente' }
  const bruto = lerArquivo(r.dir, ALLOWLIST_COAUTORES, true)
  if (bruto.estado !== 'ok') return { estado: 'ilegivel', erro: bruto.erro }
  const emails = new Set()
  for (const linha of bruto.texto.split(/\r?\n/)) {
    const l = linha.trim()
    if (!l || l.startsWith('#')) continue
    const e = emailDeCoautor(l)
    if (e) emails.add(e)
  }
  return { estado: 'ok', emails }
}

/** The failure of a rule whose list is tracked and cannot be read. */
function listaIlegivel(r, lista) {
  relatar(r, FALHA, [achado(ALLOWLIST_COAUTORES, lista.erro)], {
    frase: `${ALLOWLIST_COAUTORES} cannot be read`,
  })
  return `${ALLOWLIST_COAUTORES} is tracked and I could not read it: ${lista.erro}`
}

/**
 * The co-authorship trailers of the history, asked OF GIT.
 *
 * `%(trailers:key=Co-authored-by)` is the same parser that decides what is a
 * real trailer — it resolves line folding and does not mistake a loose line in
 * the middle of the body for a trailer. Reading `%B` and running a regex over
 * it was reimplementing that by hand, and by hand a `Co-authored-by:` smuggled
 * below the `git commit -v` scissors line has already got in once.
 *
 * Plan B exists for git older than 2.22, which does not know the placeholder
 * and returns it literally. When it runs, the printed reason says it ran: a
 * verdict read by a worse instrument has to show up as such.
 */
function coautoresDoHistorico(r) {
  const SEP_COMMIT = '\x00'
  const SEP_TRAILER = '\x1e'
  const log = git(r.dir, [
    'log',
    '--format=%(trailers:key=Co-authored-by,valueonly=true,separator=%x1e)%x00',
  ])
  const suportado = log.ok && !log.saida.includes('%(trailers')
  const coautores = []

  if (suportado) {
    const registros = log.saida.split(SEP_COMMIT)
    // The last chunk after the final %x00 is empty leftover, not a commit.
    for (const reg of registros.slice(0, -1)) {
      for (const v of reg.split(SEP_TRAILER)) {
        const valor = v.trim()
        if (valor) coautores.push({ valor, email: emailDeCoautor(valor) })
      }
    }
    return { coautores, total: r.commits.length, lidoDoTexto: null }
  }

  for (const m of r.commits.join('\n').matchAll(/^co-authored-by:[ \t]*(.+)$/gim)) {
    const valor = m[1].trim()
    if (valor) coautores.push({ valor, email: emailDeCoautor(valor) })
  }
  return {
    coautores,
    total: r.commits.length,
    lidoDoTexto: log.ok ? 'git without %(trailers)' : log.erro || 'git log failed',
  }
}

/**
 * What counts as "there is a type check that can be called on its own".
 *
 * Demanding the literal name `typecheck` charged the repository for the
 * VOCABULARY, not the practice — the same mistake the `testes` rule made with
 * file names in Portuguese. Measured: prumo (`"tipos": "tsc -b"`) and repo-d
 * (`"tipos"` at the root and `"typecheck"` in three packages) were accused of
 * having no typecheck while both had the script. `tipos` stays in Portuguese
 * below for that reason: it is a script name written inside the Brazilian
 * repositories this ruler audits, not prose.
 *
 * The list is of script NAMES, and that is deliberate: what the rule wants is a
 * target the CI can invoke. `navesz.github.io` has `tsc --noEmit` INSIDE the
 * `build` and still fails — correctly, because it is exactly the failure this
 * rule's proof describes, "the only contact with the compiler is the build".
 */
const NOMES_TYPECHECK = ['typecheck', 'type-check', 'check-types', 'tipos', 'tsc']

/**
 * A script that packages or serves, by the first word of its name. A compiler in
 * there is the one contact with the types this rule exists to refuse, and that did
 * not change: the base proof is a `build` with `tsc` in it and nothing else. The
 * Portuguese names are script names of the audited repositories, not prose.
 */
const SCRIPT_QUE_EMPACOTA =
  /^(?:pre|post)?(?:build|bundle|compile|pack|prepack|prepare|prepublish(?:only)?|publish|release|dev|start|serve|watch|construir|compilar|empacotar|publicar)(?:$|[:._-])/i

/**
 * Whether a shell text runs the compiler as a check: the CLI in one of its three
 * names, and not a mode that never ends or never checks.
 *
 * Measured on 2026-12-24 on `sindresorhus/ky`, a TypeScript library accused of
 * having no typecheck: its `test` script is
 * `xo && npm run build && tsc --project tsconfig.test.json && ava`, and its CI runs
 * it on every push. The practice was there under another name, which is the same
 * mistake as `tipos` above, one level up: the vocabulary of the SCRIPT NAME
 * instead of what the script does.
 */
const confereTipos = (texto) =>
  partirComandos(texto).some(
    (cmd) =>
      ['tsc', 'vue-tsc', 'tsgo'].some((cli) => invocaCli(cmd, cli)) &&
      !temFlag(cmd, '--watch', '-w', '--init', '--version', '-v', '--help', '--showConfig') &&
      !temFlag(cmd, '--noCheck'),
  )

// ───────────────────────────── a writer is not a checker (the `formatter` rule)
//
// MEASURED ON 2026-09-07, and it is the reason this whole section exists. The
// rule used to read DEPENDENCIES only: prettier declared, rule green. `assay`
// scored `formatter · has a formatter` while `prettier --check .` accused 32
// files in it, `navesz-portfolio` 10 and `rebar-site` 12. All three declare one
// script and it is `format: prettier --write "**/*.{ts,tsx}"` — a command that
// REWRITES on demand, never fails, and does not even reach the `.mjs` and
// `.json` where most of those files are. The presence of the tool was being
// taken as proof that the formatting is enforced, and nothing enforced it.
//
// It is the same defect this project already wrote down about `openparts`: a
// chained script that nobody ever ran. The rule now asks for an invocation that
// can FAIL — one that returns non-zero when a file is out of shape.
//
// WHAT IT MUST NOT BECOME: a rule that hardcodes one tool. That mistake has
// been paid for twice here — the shadcn rule that demanded `tailwind-merge` by
// name failed the project the generator itself emits, and the one that demanded
// `@radix-ui` failed the only one of six repositories that had got it right.
// Hence four families below, each with its own writing mode to reject, and
// hence the shape of the invocation is not fixed either: rebar's own script is
// `node node_modules/prettier/bin/prettier.cjs --check .`, which a rule
// matching a command that starts with `prettier` would have failed on its author.

/** npm names that put a formatter in the repository. */
const FERRAMENTAS_DE_FORMATO = ['prettier', '@biomejs/biome', 'dprint']

/**
 * Linters whose own rule set judges LAYOUT with nothing to configure: xo, and the
 * standard family. `xo` and `standard` with no flag come back non-zero over a
 * wrong indent or a stray semicolon; `--fix` rewrites.
 *
 * Measured on 2026-12-24: `sindresorhus/ky` runs `xo` first thing in its `test`
 * script and was told "no prettier, biome or dprint".
 *
 * The name has to be the PROGRAM of the command, unlike the other families:
 * "standard" is an ordinary word, and `eslint --config standard .` or
 * `commitlint --extends standard` run something else.
 */
const LINTERS_COM_LAYOUT = ['xo', 'standard', 'semistandard', 'ts-standard', 'standardx']
const RE_LINTER_COM_LAYOUT = new RegExp(
  `^\\s*(?:[A-Za-z_]+=\\S+\\s+)*(?:(?:npx|bunx|pnpx|npm\\s+exec|(?:pnpm|yarn)(?:\\s+exec|\\s+dlx)?)\\s+(?:--?\\S*\\s+)*)?(?:\\S*/)?(?:${LINTERS_COM_LAYOUT.join('|')})(?=\\s|$)`,
)

/**
 * Plugins that make `eslint` itself judge FORMATTING, and not only defects.
 *
 * Plain eslint says nothing about layout, and `eslint-config-next` — which the
 * three audited sites have — turns no formatting rule on. These do: `@stylistic`
 * is where the layout rules went when eslint dropped them from core, and
 * `eslint-plugin-prettier` runs prettier as a lint rule. Prefix and not exact
 * name because `@stylistic` ships as `@stylistic/eslint-plugin` and as the split
 * `-js` / `-ts` / `-jsx` packages, and charging for the exact spelling is
 * charging for vocabulary — the mistake `NOMES_TYPECHECK` above documents.
 */
const PREFIXOS_ESTILO_ESLINT = [
  '@stylistic/eslint-plugin',
  'eslint-plugin-prettier',
  'eslint-plugin-format',
]

/**
 * The layout rules eslint had in its core before `@stylistic`, and still runs. A config
 * that sets `indent` judges the shape of every file with no plugin declared.
 *
 * Measured on 2026-12-24: `expressjs/cors` sets `indent`, `quotes` and
 * `space-in-parens` in its `.eslintrc.yml`, runs eslint in CI, and was told it has no
 * formatter. `indent` alone decides, because it is the one that cannot be about anything
 * else, and a config that turns it OFF says the opposite.
 */
const RE_CONFIG_DO_ESLINT = /(?:^|\/)(?:\.eslintrc(?:\.[a-z]+)?|eslint\.config\.[cm]?[jt]s)$/
const RE_INDENT_LIGADO = /^\s*["']?indent["']?\s*:\s*(?!\[?\s*["']?(?:off|0)\b)\S/m

const temEstiloNoEslint = (r, d) =>
  Object.keys(d).some((n) => PREFIXOS_ESTILO_ESLINT.some((p) => n.startsWith(p))) ||
  r.arquivos.some(
    (a) => RE_CONFIG_DO_ESLINT.test(a) && RE_INDENT_LIGADO.test(semComentario(ler(r.dir, a) ?? '')),
  )

/**
 * One shell line broken into the commands it actually runs.
 *
 * `format: prettier --write . && prettier --check .` is two commands, and only
 * the second one gates. Judging the whole string would let a writer borrow the
 * flag of the checker standing next to it.
 */
const partirComandos = (texto) => texto.split(/&&|\|\||[;|\n]/)

/**
 * Whether a command invokes a given CLI, however it was spelled.
 *
 * The four spellings measured in this tree and in the audited ones: bare
 * (`prettier`), through the runner (`npx prettier`), through the bin folder
 * (`./node_modules/.bin/prettier`) and through the file (`node
 * node_modules/prettier/bin/prettier.cjs`, which is rebar's own).
 *
 * What the closing group buys, and it is not decoration: `prettier-plugin-
 * tailwindcss` is a DEPENDENCY, not the CLI, and it appears in the same
 * manifests. Requiring the name to end at the token keeps it out.
 */
const invocaCli = (comando, nome) =>
  new RegExp(`(^|[\\s"'/\\\\])${nome}(\\.[cm]?js)?($|[\\s"'])`).test(comando)

const temFlag = (comando, ...flags) =>
  new RegExp(`(^|\\s)(${flags.join('|')})(\\s|=|$)`).test(comando)

const temSubcomando = (comando, ...nomes) =>
  new RegExp(`(^|\\s)(${nomes.join('|')})(\\s|$)`).test(comando)

/**
 * Does this shell text contain a command that CHECKS the formatting — that is,
 * one that comes back non-zero when a file is out of shape?
 *
 * Per family, because each one spells its two modes differently:
 *
 *   prettier   `--check` / `-c` / `--list-different` / `-l` check;
 *              `--write` / `-w` rewrites.
 *   biome      `ci` is read-only by contract; `check` and `format` are read-only
 *              UNTIL a writing flag appears, and then they stop gating. `lint`
 *              is deliberately out: it judges defects, not layout.
 *   dprint     `check` checks, `fmt` rewrites.
 *   eslint     only counts when its config judges layout, see above, and only
 *              without `--fix` — with it, the layout is silently rewritten and
 *              the command comes back green.
 *   xo         and the standard family check unless `--fix` appears.
 *   ruff       `format` rewrites, and checks with `--check` or `--diff`; `black`
 *              the same. They are here because a repository with a package.json
 *              and Python in it is one repository, and rebar's own v0.1.0 notes
 *              listed `ruff format --check` as a false positive still open.
 *
 * A false negative here (a legitimate check this does not recognize) costs an
 * accusation on someone who is doing it right, which is the expensive error.
 * A false positive costs an accusation not made. That is why the acceptance
 * side is wide and the writing modes are named one by one.
 */
function confereFormato(texto, estiloNoEslint) {
  return partirComandos(texto).some((cmd) => {
    if (invocaCli(cmd, 'prettier')) {
      if (temFlag(cmd, '--write', '-w')) return false
      return temFlag(cmd, '--check', '-c', '--list-different', '-l')
    }
    if (invocaCli(cmd, 'biome')) {
      if (temFlag(cmd, '--write', '--apply', '--apply-unsafe', '--fix')) return false
      return temSubcomando(cmd, 'ci', 'check', 'format')
    }
    if (invocaCli(cmd, 'dprint')) return temSubcomando(cmd, 'check')
    if (invocaRustfmt(cmd)) return temFlag(cmd, '--check')
    if (invocaPython(cmd)) return temFlag(cmd, '--check', '--diff')
    if (invocaCli(cmd, 'eslint')) {
      if (temFlag(cmd, '--fix')) return false
      return estiloNoEslint
    }
    if (RE_LINTER_COM_LAYOUT.test(cmd)) return !temFlag(cmd, '--fix')
    return false
  })
}

/**
 * The fifth family, and it entered because of a measurement, like the other
 * four: `biomejs/biome` — an npm project, so the rule applies to it — gates its
 * formatting TWICE and rebar saw neither, because both are Rust. `main.yml`
 * runs `cargo fmt --all --verbose -- --check`, which is a check outright, and
 * `autofix.yml` runs `cargo fmt --all` followed by `autofix-ci/action`, which is
 * the write-then-verify shape below. Rejecting a repository for formatting it
 * enforces, because the enforcement is written in another language's tool, is
 * the vocabulary mistake this section already names twice.
 *
 * The check spelling is `--check` in both spellings of the invocation
 * (`cargo fmt -- --check` passes it through to rustfmt); the bare form REWRITES.
 * `fmt` is not matched through `invocaCli`, which would take `go fmt` and
 * `deno fmt` along with it — tools whose two modes are spelled differently and
 * which nobody measured here.
 */
const invocaRustfmt = (cmd) => /(^|[\s"'/\\])(cargo\s+fmt|rustfmt)([\s"']|$)/.test(cmd)

/** The Python pair: `ruff format` (never `ruff check`, which is a linter) and `black`. */
const invocaPython = (cmd) =>
  (invocaCli(cmd, 'ruff') && temSubcomando(cmd, 'format')) || invocaCli(cmd, 'black')

/** Whether a command calls a dedicated formatter at all, checking or not. */
const invocaFormatador = (texto) =>
  partirComandos(texto).some(
    (cmd) =>
      ['prettier', 'biome', 'dprint'].some((n) => invocaCli(cmd, n)) ||
      invocaRustfmt(cmd) ||
      invocaPython(cmd) ||
      RE_LINTER_COM_LAYOUT.test(cmd),
  )

/**
 * A step that FAILS when the tree came out dirty: `git diff --exit-code`,
 * `git diff --quiet`, a `git status --porcelain` read as a condition, or the
 * `autofix-ci/action` step, which fails the run when it had something to fix.
 *
 * `--porcelain` on its own is not a gate — it is a report, and it exits 0 with
 * the whole diff on stdout. It only counts beside what turns it into a verdict:
 * an `exit 1`, a `test -z`, or a `[ -z` / `[[ -n` around it.
 */
const RE_DIFF_QUE_FALHA = /git\s+diff\b[^\n]*--(?:exit-code|quiet)\b/
const RE_PORCELANA = /git\s+status\b[^\n]*--porcelain\b/
const RE_VIRA_VEREDITO = /\bexit\s+1\b|\btest\s+-z\b|\[\[?\s*-[zn]\b/
const ACAO_AUTOFIX = /^autofix-ci\/action(@|$)/

const ehPortaoDeArvore = (cmd) =>
  RE_DIFF_QUE_FALHA.test(cmd) || (RE_PORCELANA.test(cmd) && RE_VIRA_VEREDITO.test(cmd))

/**
 * WRITE, THEN VERIFY — the third shape of enforcing formatting, and the one
 * that was missing.
 *
 * Measured on 2026-09-17. `e2b-dev/e2b` was told `script format, format, format
 * only rewrites — nothing fails when a file is out of format`, and its
 * `.github/workflows/lint.yml` runs `pnpm run format` and then, in the same job,
 * a step that does `if [[ -n $(git status --porcelain) ]]; then … exit 1`. The
 * formatting IS enforced there: a badly formatted file turns the run red. What
 * the rule read was the script — a writer — and the enforcement is not in the
 * script, it is in the pair.
 *
 * Three locks, and each one is a way this could have become a bypass:
 *
 *   · BY JOB. Not by workflow and not by repository: the two steps have to be
 *     able to meet in the same run.
 *   · IN ORDER. A gate BEFORE the formatter proves nothing — that is the very
 *     common `git diff --exit-code` over generated code, which has nothing to do
 *     with formatting.
 *   · THE FORMATTER, resolved through the SCRIPT. `pnpm run format` is not a
 *     formatter invocation to read literally, and demanding the literal CLI in
 *     the YAML would miss every monorepo that aggregates it — which is e2b's
 *     case, where the four `format` scripts that call `prettier --write` live in
 *     the packages and the workflow only calls the root one.
 */
function escreveEConfere(r) {
  const formatadores = new Set(
    scriptsDeTodos(r)
      .filter(([, corpo]) => invocaFormatador(corpo))
      .map(([nome]) => nome),
  )
  const formata = (cmd) =>
    invocaFormatador(cmd) || [...nomesInvocados(cmd)].some((n) => formatadores.has(n))

  for (const w of r.workflows) {
    for (const bloco of blocosDeJob(ler(r.dir, w) || '')) {
      let escreveu = false
      for (const passo of passosDoCi(bloco)) {
        if (passo.tipo === 'uses') {
          if (escreveu && ACAO_AUTOFIX.test(passo.texto)) return true
          continue
        }
        const cmd = passo.texto.replace(/(^|\s)#[^\n]*/g, '$1')
        if (formata(cmd)) escreveu = true
        if (escreveu && ehPortaoDeArvore(cmd)) return true
      }
    }
  }
  return false
}

/**
 * The commands of the CI, with the shell comments taken out.
 *
 * `comandosDoCi` already drops YAML comments, because it reads only the value
 * of `run:`. What it cannot drop is a `#` INSIDE a block scalar, and that is
 * the whole lesson of the `ci-gates__comment-is-not-execution` case: a step
 * that mentions the command in a comment runs nothing. The `#` is required to
 * open at the start of a token so that a color literal in quotes survives.
 */
const comandosEfetivosDoCi = (r) =>
  r.workflows
    .map((w) => comandosDoCi(ler(r.dir, w) || '').replace(/(^|\s)#[^\n]*/g, '$1'))
    .join('\n')

// ───────────────────── where a .env.example lives, and who it has to document
//
// MEASURED ON 2026-09-17, on `Skyvern-AI/skyvern`: `not documented:
// VITE_MOCK_ANALYTICS, VITE_API_BASE_URL, VITE_ENABLE_LOG_ARTIFACTS,
// VITE_WSS_BASE_URL`. Three of the four are in `skyvern-frontend/.env.example`,
// which is WHERE THEY BELONG — Vite reads the env from the package directory,
// not from the repository root, and a `VITE_` variable written into a root file
// would not reach the build. The rule read `<root>/.env.example` and nothing
// else, so the monorepo that documented it in the right place was accused of not
// documenting it. It is the "defect looked for recursively, defense looked for
// only at the root" family, for the fourth time in this file.
//
// The climb is the same one `ui-falso` makes, and for the same reason: a file
// ABOVE the reader documents it, a file BESIDE it does not. `web/.env.example`
// does not answer for a variable read at the root, and `outro/.env.example` does
// not answer for one read in `web/`.

/** The tracked `.env.example` family, each with the folder it answers for. */
const RE_EXEMPLO_DE_ENV = /(^|\/)\.env\.(example|sample|template)$/i

function exemplosDeEnv(dir, arquivos) {
  const saida = []
  for (const rel of arquivos) {
    if (!RE_EXEMPLO_DE_ENV.test(rel) || IGNORAR.test(rel)) continue
    const texto = ler(dir, rel)
    if (texto !== null) saida.push({ pasta: pastaDe(rel), texto })
  }
  // The root file read from DISK, when it is not tracked. It is the only read of
  // this kind left here and it is deliberate: the rule already behaved this way,
  // and turning an untracked `.env.example` into an accusation is a change of
  // verdict that has nothing to do with the monorepo defect being fixed.
  if (!saida.some((e) => e.pasta === '')) {
    const raiz = ler(dir, '.env.example')
    if (raiz !== null) saida.push({ pasta: '', texto: raiz })
  }
  return saida
}

/** The first line of code that reads a variable. */
function lugarDaVariavel(r, nome) {
  for (const [a, bruto] of r.fontes) {
    const m = new RegExp(`(?:process|import\\.meta)\\.env\\.${nome}(?![A-Za-z0-9_])`).exec(
      semComentario(bruto),
    )
    if (m) return noCodigo(a, bruto, m[0])
  }
  return null
}

const documentaEm = (exemplo, nome) => new RegExp(`^${nome}\\s*=`, 'm').test(exemplo.texto)

/**
 * Documented for EVERY place that reads it: each reading folder needs an
 * `.env.example` at or above it that names the variable.
 *
 * Every and not any, and it costs nothing against what the rule did before: the
 * root is an ancestor of every folder, so whatever the root file documented goes
 * on documented. What changes is only that a nested file now answers for what is
 * below it.
 */
const documentadaPara = (r, nome, pastas) =>
  [...pastas].every((pasta) => {
    const acima = new Set(ancestrais(pasta))
    return r.envExemplos.some((e) => acima.has(e.pasta) && documentaEm(e, nome))
  })

// ───────────────────────── a variable the repository WRITES is not the user's
//
// MEASURED ON 2026-09-17, on `oraios/serena`: `not documented:
// SERENA_SOLIDITY_STATE_DIR`. The accusation is INVERTED. That variable is not
// read from the user's environment — serena WRITES it, in
// `src/solidlsp/language_servers/solidity_language_server.py`
// (`launch_env["SERENA_SOLIDITY_STATE_DIR"] = state_dir`), into the environment
// of a child process it launches itself, and the only thing that reads it is
// `solidity_homedir_preload.cjs`, the preload of that child. It is an internal
// channel between two processes of the same repository. Asking the person who
// clones it to fill that in in a `.env.example` is asking them to configure
// something that is not theirs, and it is worse than a missing rule: it is a
// wrong instruction.
//
// THE WRITE IS IN ANOTHER LANGUAGE, and that is the whole difficulty. The rule
// DISCOVERS variables in JavaScript only, because `process.env.X` is a
// JavaScript shape; the write can be anywhere. So the exculpation reads, beyond
// the sources already in memory, the tracked Python, Ruby and shell — the
// languages where the `<something>env["X"] = …` shape lives, and the ones
// measured here. It reads them only when there is already something to accuse,
// and it stops as soon as every accused name is accounted for.
//
// WRITTEN, not "written and never read": in serena the value IS read back, by
// the child. What decides is who SUPPLIES it, and the repository supplying it is
// what takes the variable out of the user's hands. Erring here is an accusation
// not made, which is the cheap error and the one this ruler chooses.
//
// A WRITE IN A TEST IS A STUB, NOT A SUPPLY, and this cost a measurement to
// learn. The first version of this scan read the test files too, and on
// `browserbase/stagehand` it silently dropped `HERMES_SESSION_PLATFORM` and
// `OPENCLAW_SHELL` from the accusation, because `packages/cli/tests/agent.test.ts`
// does `process.env.HERMES_SESSION_PLATFORM = "telegram"` to stage the case. In
// production those two come from OUTSIDE — from the agent whose presence they
// detect — and they are exactly what a `.env.example` exists to announce. A test
// stating what it wants the environment to look like is the opposite of the
// repository supplying it, and buying the exemption with a line in a test is the
// same hole the secret scanner refuses under the name "any line in a test file".
const EXT_ESCRITA_DE_ENV = /\.(py|pyi|rb|sh|bash|zsh|mjs|cjs|jsx?|tsx?)$/i

/**
 * `<something>env<something>` followed by the assignment of a NAME:
 * `process.env.X = `, `launch_env["X"] = `, `os.environ['X'] = `, `ENV["X"] = `.
 *
 * ONE expression that captures the name, and not one expression per name, and
 * that is a measurement and not a style: the first version built a RegExp per
 * accused variable and tested each against each source. On `mastra-ai/mastra`,
 * 561 accused variables against ~10,000 sources, the rule went from 7.4 s to
 * 3 min 47 s. Anchored on the literal `env`, with no `.*` before it, the scan is
 * one linear pass per file and a Set lookup per hit — and the leading `.*` is
 * also what could have made a minified line quadratic.
 *
 * `=(?![=>])` is the whole of the direction: `launch_env["X"] == y` is a
 * comparison and `… = launch_env["X"]` is a read. Neither is a supply.
 */
const RE_ESCRITA_DE_ENV =
  /[eE][nN][vV][A-Za-z0-9_]*(?:\.([A-Z][A-Z0-9_]*)|\[\s*["'`]([A-Z][A-Z0-9_]*)["'`]\s*\])\s*=(?![=>])/g

function escritasDeEnv(r, nomes) {
  const achadas = new Set()
  if (!nomes.length) return achadas
  const pendentes = new Set(nomes)

  const varrer = (texto) => {
    RE_ESCRITA_DE_ENV.lastIndex = 0
    for (const m of texto.matchAll(RE_ESCRITA_DE_ENV)) {
      const nome = m[1] || m[2]
      if (pendentes.has(nome)) achadas.add(nome)
    }
    return achadas.size === pendentes.size
  }

  // `r.fontes` is production only — `fontes()` already sent the tests to
  // `fontesTeste`, and they stay out here for the reason in the header.
  for (const [, texto] of r.fontes) if (varrer(texto)) return achadas
  // AN ACTION HANDS ITS CODE THE ENVIRONMENT. `action.yml` maps each input to the name
  // the code reads, so nobody fills those in. Measured on 2026-12-24 on
  // `anthropics/claude-code-action`: 101 accused names, most of them mapped there. Only
  // `action.yml` and never a workflow: a workflow that sets DATABASE_URL for its tests
  // says nothing about who sets it on a laptop.
  for (const rel of r.arquivos.filter((a) => /(?:^|\/)action\.ya?ml$/.test(a)))
    for (const [, nome] of (ler(r.dir, rel) ?? '').matchAll(/^\s+([A-Z][A-Z0-9_]*):(?:\s|$)/gm))
      if (pendentes.has(nome)) achadas.add(nome)
  if (achadas.size === pendentes.size) return achadas
  for (const rel of r.arquivos) {
    if (!EXT_ESCRITA_DE_ENV.test(rel) || IGNORAR.test(rel) || CODIGO.test(rel)) continue
    if (ehTeste(rel)) continue
    try {
      if (statSync(join(r.dir, rel)).size > 512 * 1024) continue
    } catch {
      continue
    }
    const texto = ler(r.dir, rel)
    if (texto !== null && varrer(texto)) return achadas
  }
  return achadas
}

// ──────────────── a hook git does not run is a hook that needs no execute bit
//
// MEASURED ON 2026-09-17, on `mastra-ai/mastra` (husky `^9.1.7`): rebar printed
// `hooks-executable ✗ … .husky/pre-commit — fix with: git update-index --chmod=+x`
// about a hook that runs on every commit there. The advice was wrong, and
// following it would have changed nothing.
//
// What husky 9 does, read from the published `husky@9.1.7` tarball and not from
// its documentation:
//
//   · `index.js` runs `git config core.hooksPath .husky/_`, so the directory git
//     executes is `.husky/_`, NOT the committed `.husky/`;
//   · it writes `.husky/_/<hook>` itself, with `mode: 0o755`, and copies its own
//     `husky` script to `.husky/_/h`;
//   · `.husky/_/.gitignore` is `*`, so none of that is committed — it is
//     rebuilt by `prepare` on every install;
//   · `.husky/_/h` ends with `sh -e "$s" "$@"`, where `$s` is the committed
//     `.husky/<hook>`. It is SOURCED THROUGH AN EXPLICIT INTERPRETER, so the
//     execute bit on the committed file decides nothing, and husky 9 hooks carry
//     no shebang by design.
//
// THE VERSION IS THE WHOLE OF THE DIFFERENCE, and this is why the exemption is
// not "the path starts with .husky/". husky 8 (`lib/index.js` of `husky@8.0.3`,
// read the same way) runs `git config core.hooksPath <dir>` with `<dir>` being
// `.husky` ITSELF — the committed directory. There git executes the committed
// file DIRECTLY, and a 100644 `.husky/pre-commit` is ignored on Linux exactly as
// this rule says. Accusing husky 8 is right; accusing husky 9 is not.
//
// Everything else stays accused, and rebar itself is the case the rule must keep
// catching: `tooling/hooks/pre-commit` has a shebang, `core.hooksPath` points at
// that COMMITTED directory, and git runs it directly.
//
// NESTED TOO. `cd .. && husky web/.husky` in the `prepare` of a package one folder
// down is the form the husky docs give for a repository whose package.json is not at
// the root, and it does the same thing to `web/.husky/_`. The v0.1.0 notes listed it
// as a false positive still open: the path was anchored at the root.
const RE_HOOK_HUSKY = /(?:^|\/)\.husky\/[^/]+$/

const PORQUE_HUSKY =
  '.husky/_/h sources them with `sh -e`, so git never executes the committed file'

/**
 * The declared husky major, when it is 9 or above, as it was written. Null when
 * husky is not declared, when the range does not name a major, or when that
 * major is 8 or below — in all of those the hook may be what git runs directly,
 * and a rule about a gate errs towards accusing, not towards the exemption.
 *
 * The version is read from the DECLARATION and not from `node_modules`, for the
 * same reason every other rule here reads git and not the disk: it is the
 * declaration that travels in the clone.
 */
function huskyV9(r) {
  const faixa = dependenciasDeTodos(r).husky
  if (typeof faixa !== 'string') return null
  const m = /(\d+)\s*\./.exec(faixa) || /(\d+)\s*$/.exec(faixa)
  if (!m) return null
  return Number(m[1]) >= 9 ? m[1] : null
}

// ────────── a hook that is COPIED into .git/hooks carries the bit it gets there
//
// MEASURED ON 2026-12-24, on `anthropics/claude-code-action`: the rule asked for
// `git update-index --chmod=+x base-action/scripts/pre-push scripts/pre-commit`.
// Next to each of the two there is an `install-hooks.sh` with
//
//     cp scripts/pre-commit .git/hooks/pre-commit
//     chmod +x .git/hooks/pre-commit
//
// Git runs the COPY, and the installer gives the copy its bit. The mode of the
// tracked file decides nothing, the same as in husky 9.
//
// BOTH HALVES, AND IN THE SAME FILE. A `cp` alone keeps 100644, so on Linux the
// copy is as mute as the original and the accusation stands; a symlink into
// .git/hooks runs the tracked file itself, so it stands there too.
const RE_INSTALADOR =
  /\.(?:sh|bash|zsh|[cm]?[jt]s|py|rb)$|(?:^|\/)(?:Makefile|[Jj]ustfile|package\.json|[^./]+)$/
const RE_COPIA = /\b(?:cp|install|copyFile(?:Sync)?|cpSync|shutil\.copy\w*)\b/
const RE_DA_BIT =
  /\bchmod\s+(?:[augo]*\+[rwx]*x|0?[0-7]*[1357][0-7]{0,2})\b|\bchmod(?:Sync)?\s*\(.*0o?7|\binstall\s.*-m\s*0?7/

/** The tracked file that copies this hook into .git/hooks and makes it executable. */
function instaladorDoHook(r, hook) {
  for (const rel of r.arquivos) {
    if (rel === hook || !RE_INSTALADOR.test(rel) || IGNORAR.test(rel)) continue
    try {
      if (statSync(join(r.dir, rel)).size > 128 * 1024) continue
    } catch {
      continue
    }
    const texto = ler(r.dir, rel)
    if (texto === null || !/\.git[/\\]hooks|hooksPath|git-path\s+hooks/.test(texto)) continue
    const linhas = texto.split('\n').map((l) => l.replace(/(^|\s)#.*$/, '$1'))
    // The source as written, from the root or from the installer's own package:
    // `scripts/pre-push` in base-action/scripts/install-hooks.sh.
    const ehEste = (palavra) => {
      const p = palavra.replace(/^(?:\.{1,2}\/)+/, '')
      if (p.endsWith('/*')) return `/${pastaDe(hook)}`.endsWith(`/${p.slice(0, -1)}`)
      return p.length > 0 && `/${hook}`.endsWith(`/${p}`)
    }
    const copia = linhas.some((l) => RE_COPIA.test(l) && l.split(/[\s"'(),;]+/).some(ehEste))
    if (copia && linhas.some((l) => RE_DA_BIT.test(l))) return rel
  }
  return null
}

// ───────────────────────────────── what is, and what is NOT, a content literal
//
// §12.3 of the plan settled that the content of the `site` preset lives in
// `conteudo/*.json` and that business identity — phone, price, address — is
// validated content, not code. The `conteudo-fora-do-codigo` rule enforces it.
//
// The hard part is not the assertion, it is the DEFINITION. A `className`
// string, an `import`, an `aria-label` and an object key are not content, and
// the wide version of this rule would accuse them all. So it recognizes only
// TWO shapes, both chosen for being impossible to confuse with the four above:
//
//   1. PRICE — `R$` followed by a digit. It does not exist in a class name, in
//      an import path, in an object key or in an accessibility label. Note the
//      requirement is the DIGIT: `` `R$ ${valor}` `` does not match, and that is
//      right — a currency formatter is code, a currency value is content.
//      `R$` stays as it is: it is the Brazilian currency marker the rule hunts
//      for inside audited repositories, not prose.
//
//   2. RENDERED SENTENCE — text between `>` and `<`, that is, a JSX text node.
//      By construction of JSX, className/import/aria-label/key live in an
//      ATTRIBUTE or outside the markup, and a text node is what the visitor reads.
//
// How much this catches: measured on 2026-08-30 across the 11 repositories,
// IGNORING the applicability gate, the definition finds 188 occurrences in 45
// files of 7 repositories — 147 in decima-edicoes alone, in 15 of its 25 files,
// then repo-d 13, client-b 12, repo-p 9, client-a 3, prumo 3
// and repo-l 1. None of the 188 is false; I opened the list and they are all
// content indeed, without a single className, import, aria-label or key string.
// What the table proves is something else — that EVERY hand-written site
// violates this assertion, and therefore the assertion cannot be charged to
// someone who never promised to keep it.
//
// Worth recording the inversion the same table showed, because it is a limit of
// the definition and not a compliment to it: client-a, which §12.3 cites as the
// worst case with the 623 lines of `menu.ts`, gives 3 — and what catches it
// there is the PRICE (`src/lib/menu.ts` line 590), not the sentence. A catalog
// in a `.ts` object literal stays invisible, and stays so on purpose: the
// pattern that caught it would catch every constant table of every project.
//
// That is where the gate comes from: the rule only applies to the repository
// that ADOPTED the convention, that is, that has `conteudo/*.json` tracked.
// Same shape as `notice` (only charges NOTICE to whoever chose Apache) and
// `ui-falso` (only charges components.json to whoever created components/ui/).
// With the gate, the 11 measured repositories come out N/A with the reason
// printed, and the generator's output — which is born with `conteudo/` — is
// charged in full.

const RE_CONTEUDO_JSON = /^((?:.*\/)?)conteudo\/[^/]+\.json$/
export const PRECO_BRL = /R\$\s?\d[\d.,]*/
export const RE_JSX = /\.(tsx|jsx)$/i

/**
 * Does a `/` open a regular expression, or divide? The last code character
 * before it decides — and for keywords the word decides, because `return /x/`
 * is a regex and `total / 2` is a division with `total` ending in a letter just
 * like `return`.
 */
const ABRE_REGEX = /[(,=:[!&|?{};+\-*%~^<>]$/
const PALAVRA_ANTES_DE_REGEX =
  /\b(return|typeof|instanceof|in|of|case|do|else|yield|await|new|delete|void|throw)$/

/**
 * Strips comments — and ONLY comments.
 *
 * It lives outside the content rule because six places depend on it for the
 * same reason, and the reason has been recorded in this file since the first
 * measurement: of the SEVEN occurrences the literal-color rule gave on prior-app,
 * FIVE were comments documenting the rule itself. A comment that trips the rule
 * it explains is the cheapest way to burn the tool — and it almost happened
 * again here: writing the client-a number out in full in the `telefone` note
 * made rebar accuse its own index.mjs, and writing `process` `.env.X` in the
 * `url-producao` note made `env-example` charge a `.env.example` for a variable
 * that does not exist.
 *
 * ── WHY IT IS NOT TWO REGEXES, which is what was here until 2026-09-06 ───────
 *
 *   t.replace(<block>, ' ').replace(<line>, '$1 ')
 *
 * where <block> matched from `/`+`*` to the next `*`+`/`, stopping at nothing,
 * and <line> matched from `//` to the end of the line as long as the preceding
 * character was not `:`. (Written that way, and not literally, because a
 * literal `*`+`/` in here would close this comment -- which is the same
 * blindness the text below describes, happening in this paragraph.)
 *
 * A regex does not know what a string is. A block opener INSIDE a string opened
 * a comment that only closed at the file's next block closer, and everything in
 * between was ERASED — with no line limit and leaving no trace. A `//` inside a
 * string ate the rest of the line.
 *
 * Erasing is the wrong outcome. The function exists to take out of the exam
 * what does not run; what it did was take out of the exam what does run, and
 * six rules judged the leftovers. One of them is the SECURITY rule:
 * `rejectUnauthorized: false` written after a string containing a block opener
 * left the audit in silence. A false negative shows up nowhere — it is the
 * worst thing a ruler does.
 *
 * ── THE PROPERTY THAT DECIDES THE DESIGN ─────────────────────────────────────
 *
 * ONLY THE COMMENT BRANCH ERASES. String, template and regular expression are
 * COPIED character by character; they exist here only so that the `//` and the
 * block opener inside them are not read as a comment. So getting string
 * detection wrong never erases code — at most it lets a comment through, which
 * is a false positive, and a false positive shows up in the face of whoever
 * runs it. The old way erred toward the other side.
 *
 * And a string ends at the line break, on purpose: an unclosed quote — or a
 * prose apostrophe, if this ever touches text — contaminates one line and never
 * the whole file. Same for the regular expression.
 *
 * The `:` before `//` is still protected, which is the usual `https://`; inside
 * a string it would already be protected now, but the body of the shell script
 * `ci-gates` assembles arrives here without quotes.
 */
// Exported for `prove-strip.mjs`: six rules judge what this function returns,
// and until 2026-09-06 nothing exercised it on its own.
export function semComentario(t) {
  return partirComentario(t).codigo
}

/**
 * The comments only, from the SAME machine.
 *
 * It exists because the `single-language` rule extracted comments with the same
 * naive `t.match(...)` pair that `semComentario` stopped being — written out here
 * rather than pasted, because a literal close-block inside this doc would end it.
 * Same reason as before: a regex does not know what a string is.
 * Measured in `new/gate/aplicar.mjs`: a block-opener inside a string literal
 * opened a bogus comment and dragged code into the text the rule was about to
 * judge.
 *
 * Two extractions of the same concept are two sources to diverge, and these did.
 * Now there is one.
 */
export function soComentario(t) {
  return partirComentario(t).comentarios
}

function partirComentario(t) {
  let saida = ''
  let notas = ''
  let anterior = '' // last code character emitted, ignoring whitespace
  let palavra = '' // and the last word, for `return /x/`
  // One item per open template. `chaves` is the depth of `${...}` inside it: 0
  // means we are in the body of the template, and not in the code.
  const templates = []
  let i = 0

  const codigo = (c) => {
    saida += c
    if (!/\s/.test(c)) {
      anterior = c
      palavra = /[\w$]/.test(c) ? palavra + c : ''
    }
  }

  while (i < t.length) {
    const topo = templates[templates.length - 1]
    const c = t[i]
    const d = t[i + 1] ?? ''

    // ── template body: only `\`, `${` and the backtick end it
    if (topo && topo.chaves === 0) {
      if (c === '\\') {
        saida += t.slice(i, i + 2)
        i += 2
        continue
      }
      if (c === '`') {
        templates.pop()
        codigo(c)
        i += 1
        continue
      }
      if (c === '$' && d === '{') {
        topo.chaves = 1
        saida += '${'
        i += 2
        continue
      }
      saida += c
      i += 1
      continue
    }

    // ── line comment. The `:` before it is the `https://`.
    if (c === '/' && d === '/' && anterior !== ':') {
      const de = i
      while (i < t.length && t[i] !== '\n') i += 1
      notas += `${t.slice(de, i)}\n`
      saida += ' '
      continue
    }

    // ── block comment. The line breaks stay: without them the text shrinks and
    //    every rule that counts lines starts pointing at the wrong one.
    if (c === '/' && d === '*') {
      const de = i
      i += 2
      while (i < t.length) {
        if (t[i] === '*' && t[i + 1] === '/') {
          i += 2
          break
        }
        if (t[i] === '\n') saida += '\n'
        i += 1
      }
      notas += `${t.slice(de, i)}\n`
      saida += ' '
      continue
    }

    // ── string. Copied whole; ends at the quote or at the line break.
    if (c === '"' || c === "'") {
      codigo(c)
      i += 1
      while (i < t.length) {
        if (t[i] === '\\') {
          saida += t.slice(i, i + 2)
          i += 2
          continue
        }
        if (t[i] === '\n') break
        const fechou = t[i] === c
        saida += t[i]
        i += 1
        if (fechou) break
      }
      continue
    }

    if (c === '`') {
      templates.push({ chaves: 0 })
      codigo(c)
      i += 1
      continue
    }

    // ── regular expression. Also copied, and also confined to one line.
    if (
      c === '/' &&
      (anterior === '' || ABRE_REGEX.test(anterior) || PALAVRA_ANTES_DE_REGEX.test(palavra))
    ) {
      codigo(c)
      i += 1
      let classe = false
      while (i < t.length) {
        if (t[i] === '\\') {
          saida += t.slice(i, i + 2)
          i += 2
          continue
        }
        if (t[i] === '\n') break
        if (t[i] === '[') classe = true
        else if (t[i] === ']') classe = false
        const fechou = t[i] === '/' && !classe
        saida += t[i]
        i += 1
        if (fechou) break
      }
      continue
    }

    // ── braces, which is what returns the template to its own body
    if (topo && c === '{') topo.chaves += 1
    if (topo && c === '}' && topo.chaves > 0) topo.chaves -= 1

    codigo(c)
    i += 1
  }

  return { codigo: saida, comentarios: notas }
}

/** No comments and no import lines: neither of the two is rendered. */
export function semComentarioNemImport(t) {
  return semComentario(t).replace(/^\s*import[^\n]*$/gm, ' ')
}

/**
 * ── THE DISCRIMINATOR: who OWNS the text node ────────────────────────────────
 *
 * Every quoted sample below is EVIDENCE copied verbatim out of the audited
 * repositories, which are Brazilian. It stays in Portuguese: translating a
 * measurement rewrites the measurement.
 *
 * The question that separates CONTENT from INTERFACE VOCABULARY is not one of
 * length. Measured across the 11 repositories: "Imprimir ou salvar em PDF" has
 * 5 words and 24 characters, "Nossa cozinha abre às 18h" has 5 and 25 — no
 * length threshold passes between the two. What does pass is the SEMANTICS OF
 * THE ELEMENT carrying the text: that "Imprimir ou salvar em PDF" lives inside
 * a `<button>` (`decima-edicoes/app/components/print-button.tsx:8`), and
 * `<button>` is not a prose element — it is a control, and the text of a
 * control is its NAME.
 *
 * Hence the rule only asserts about a text node whose OWNER is a prose element
 * (`PROSA` below). Three measured consequences, all against the 11:
 *
 *   · an action label leaves by construction — `<button>`, `<a>` and `<label>`
 *     are not in `PROSA`, and no verb has to be enumerated for that;
 *   · the exclusion is by the OWNER, not by the ancestor. Looking for `<a>` in
 *     the chain would remove ZERO accusations in this sample and would remove
 *     real content the moment a link-card appeared (`<a><h3>title</h3></a>`),
 *     where the title is content and the `<a>` is only the clickable area;
 *   · the gate costs 38 accusations out of the 300 and none of them is content:
 *     they are `<div>`, `<span>` and third-party components, where the checker
 *     DOES NOT KNOW what the element means. Same discipline as `na()`: what
 *     cannot be decided leaves, and leaves quietly.
 *
 * ── THE MATCH: a run of text, not a chunk between two `<` ────────────────────
 *
 * The previous match cut at the first `<`, so a sentence crossed by a
 * `<strong>` became two or three findings. Measured: 17 of the 185 sentences
 * started with a period, with a dash or in the middle of the clause — they were
 * FRAGMENTS, not literals. And the damage was more than cosmetic: a sentence
 * that breaks into pieces of fewer than 4 words VANISHES. `nosDeTexto()`
 * assembles the run across the inline elements and closes it at a block
 * boundary. Fragments measured after that: ZERO of 258.
 *
 * A `{…}` in child position becomes a BARRIER: its loose text is code and goes
 * away, the JSX opened in there is still read, and a marker stays in its place.
 * That is what makes `<p>Faltam {n} dias para o milhão</p>` visible — the old
 * match discarded the whole sentence because of the brace.
 *
 * ── THE TWO GUARDS THAT DIED, with the number that killed them ───────────────
 *
 * They are exactly two of the mutations the audit saw survive, and they
 * survived because the constants had no job:
 *
 *   MINIMUM OF 25 CHARACTERS — dead. Measured: it cost 13 TRUE accusations
 *     ("Este carro fala KW82.", "Esta edição não existe.", "Suas chaves de
 *     API") and bought none. What does that job is the minimum number of
 *     WORDS, and that one has a number: lowered from 4 to 1 the definition
 *     jumps from 262 to 481 findings, and the extra 219 are field labels
 *     ("Forma de pagamento", "Informe a rua"), section names ("Cardápio") and
 *     nodes made only of interpolation.
 *   SINAL_DE_CODIGO as a CHARACTER CLASS — dead in its old form. It existed to
 *     kill what crossed the `>` of an arrow or of a comparison; with the run
 *     assembled by `nosDeTexto()`, an expression is a barrier and that no
 *     longer reaches here. What was left of it was damage: 51 TRUE accusations
 *     fell only because the prose had a `;` or a `:`
 *     ("Madeira real continua se movendo. Plano, umidade e integridade
 *     precisam ser medidos no recebimento…"). The name stays and the body
 *     changes: the sign that it is not prose became the PROPORTION of letters.
 */
const PROSA = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'dd',
  'dt',
  'blockquote',
  'figcaption',
  'caption',
  'td',
  'th',
  'legend',
  'article',
  'address',
])

/** Inline elements: the run of text crosses them, they do not interrupt it. */
const INLINE = new Set([
  'strong',
  'b',
  'em',
  'i',
  'span',
  'code',
  'small',
  'mark',
  'u',
  's',
  'sub',
  'sup',
  'abbr',
  'time',
  'kbd',
  'var',
  'cite',
  'q',
  'dfn',
  'bdi',
  'bdo',
  'wbr',
  'br',
])

/** Childless elements: `<br/>` becomes a space, the rest is a block boundary. */
const VAZIO = new Set([
  'br',
  'hr',
  'img',
  'input',
  'meta',
  'link',
  'source',
  'track',
  'area',
  'col',
  'embed',
  'param',
])

/**
 * HTML element names the reader recognizes. It is the parser's LOCK: without
 * it, the `<b)` of an `if (a<b)` would become a tag. With it the tag still has
 * to close on a `>` with no `;` and no other `<` on the way.
 */
const HTML = new Set([
  ...PROSA,
  ...INLINE,
  ...VAZIO,
  'a',
  'aside',
  'audio',
  'body',
  'button',
  'canvas',
  'circle',
  'colgroup',
  'defs',
  'details',
  'dialog',
  'div',
  'dl',
  'ellipse',
  'fieldset',
  'footer',
  'form',
  'g',
  'head',
  'header',
  'html',
  'iframe',
  'label',
  'line',
  'main',
  'nav',
  'noscript',
  'ol',
  'optgroup',
  'option',
  'path',
  'picture',
  'polygon',
  'polyline',
  'pre',
  'rect',
  'script',
  'section',
  'select',
  'slot',
  'style',
  'summary',
  'svg',
  'table',
  'tbody',
  'template',
  'text',
  'textarea',
  'tfoot',
  'thead',
  'title',
  'tr',
  'tspan',
  'ul',
  'use',
  'video',
])

const MARCA_EXPR = String.fromCharCode(0)
const PALAVRA = /[\p{L}][\p{L}'’-]*/gu
const LETRA_OU_PONTUACAO = /[\p{L} ,.;:!?'’…·—–-]/gu

/**
 * The minimum that separates SENTENCE from LABEL, and the only length threshold
 * left. The number is in the block above: lowered from 4 to 1, the definition
 * goes from 262 to 481 findings across the 11 repositories, and the extra 219
 * are labels, not content.
 */
const MIN_PALAVRAS = 4

/** Below this the node is a table of numbers, not prose — see `sinalDeCodigo`. */
const MIN_LETRAS = 0.9

/** Skips a string or template starting from the quote at `i`. */
function pularAspas(t, i) {
  const aspa = t[i]
  i++
  while (i < t.length) {
    if (t[i] === '\\') i += 2
    else if (t[i] === aspa) return i + 1
    else i++
  }
  return i
}

/**
 * Assembles the RUNS of text of a JSX file: each one is the text an element
 * carries between two block boundaries, with the inline elements crossed.
 */
function nosDeTexto(fonte) {
  const saida = []
  const pilha = []
  let i = 0
  const topo = () => pilha[pilha.length - 1]

  function fecharCorrida(q) {
    if (!q) return
    // Expression and inline do not EMIT: the first because its loose text is
    // code, the second because its text belongs to the parent's run.
    if (q.expressao || q.inline) {
      q.partes = []
      return
    }
    const texto = q.partes.join('')
    q.partes = []
    if (texto.trim()) saida.push({ texto, dono: q.nome })
  }

  function fecharQuadro(q) {
    const pai = topo()
    if (q.inline && pai) {
      pai.partes.push(q.partes.join(''))
      return
    }
    fecharCorrida(q)
  }

  function fronteira() {
    const pai = topo()
    if (!pai) return
    if (!pai.inline) return fecharCorrida(pai)
    const avo = pilha[pilha.length - 2]
    if (avo) {
      avo.partes.push(pai.partes.join(''))
      pai.partes = []
    }
  }

  while (i < fonte.length) {
    const c = fonte[i]

    if (c === '<' && /[A-Za-z/]/.test(fonte[i + 1] || '')) {
      let j = i + 1
      const fechamento = fonte[j] === '/'
      if (fechamento) j++
      let nome = ''
      while (j < fonte.length && /[\w.:-]/.test(fonte[j])) nome += fonte[j++]
      // A component (uppercase) and `Namespace.Tag` count; lowercase only if HTML.
      if (!nome || !(/^[A-Z]/.test(nome) || nome.includes('.') || HTML.has(nome))) {
        i++
        continue
      }
      let k = j
      let chaves = 0
      let fechou = false
      while (k < fonte.length && k - i < 4000) {
        const d = fonte[k]
        if (d === '"' || d === "'" || d === '`') {
          k = pularAspas(fonte, k)
          continue
        }
        if (d === '{') {
          chaves++
          k++
          continue
        }
        if (d === '}') {
          chaves--
          k++
          continue
        }
        if (chaves === 0 && (d === '<' || d === ';')) break
        if (chaves === 0 && d === '>') {
          fechou = true
          break
        }
        k++
      }
      if (!fechou) {
        i++
        continue
      }
      const autoFecha = fonte[k - 1] === '/'
      i = k + 1

      if (fechamento) {
        const idx = pilha.map((x) => x.nome).lastIndexOf(nome)
        if (idx === -1) continue
        if (!INLINE.has(nome)) fronteira()
        while (pilha.length > idx) fecharQuadro(pilha.pop())
        if (!INLINE.has(nome)) fronteira()
        continue
      }
      if (autoFecha || VAZIO.has(nome)) {
        if (INLINE.has(nome)) {
          if (topo()) topo().partes.push(' ')
        } else fronteira()
        continue
      }
      if (!INLINE.has(nome)) fronteira()
      pilha.push({ nome, partes: [], inline: INLINE.has(nome), expressao: false })
      continue
    }

    // `{…}` in child position: barrier. See the note on the match above.
    if (c === '{' && pilha.length) {
      if (topo()) topo().partes.push(MARCA_EXPR)
      pilha.push({ nome: '{}', partes: [], inline: false, expressao: true })
      i++
      continue
    }
    if (c === '}' && pilha.length) {
      const idx = pilha.map((x) => x.expressao).lastIndexOf(true)
      if (idx !== -1) {
        while (pilha.length > idx) fecharQuadro(pilha.pop())
      } else if (topo()) topo().partes.push(c)
      i++
      continue
    }
    // Inside an expression a string is code: skipping it whole keeps a `<` or a
    // `{` written between quotes from tearing down the stack.
    if ((c === '"' || c === "'" || c === '`') && topo() && topo().expressao) {
      i = pularAspas(fonte, i)
      continue
    }

    if (topo()) topo().partes.push(c)
    i++
  }
  while (pilha.length) fecharQuadro(pilha.pop())
  return saida
}

/** What makes a node NOT prose: a letter ratio below MIN_LETRAS. */
function sinalDeCodigo(frase) {
  const letras = (frase.match(LETRA_OU_PONTUACAO) || []).length
  return letras / frase.length < MIN_LETRAS
}

/** The CONTENT sentences of a JSX file, by the definition in the block above. */
export function frasesDeConteudo(t) {
  const achadas = []
  for (const no of nosDeTexto(t)) {
    if (!PROSA.has(no.dono)) continue
    const frase = no.texto.split(MARCA_EXPR).join('…').replace(/\s+/g, ' ').trim()
    if (!frase) continue
    const palavras = frase.match(PALAVRA) || []
    if (palavras.length < MIN_PALAVRAS) continue
    if (sinalDeCodigo(frase)) continue
    achadas.push(frase)
  }
  return achadas
}

// EXPORTED for the MCP generator (`mcp/generate.mjs`), and that is the only
// reason for the `export` here: the artifact the MCP server reads is DERIVED
// from this list, never a copy of it. Without the export, the generator would
// have to guess `id`, `classe`, `nivel` and `titulo` by regex over the file's
// text — and a regex that errs makes the rule vanish in silence, which is
// exactly the defect the MCP exists not to repeat. With the export, the
// generator COMPARES what it read in the text with what the module hands over,
// and diverges loudly.
//
// The `EH_PROGRAMA` just below is what makes this safe: importing this file
// does not fire the CLI, because `process.argv[1]` is the other program.
export const REGRAS = [
  // ── deterministic ───────────────────────────────────────────────────────

  {
    id: 'editorconfig',
    classe: 'determinística',
    nivel: 'N1',
    // Portuguese on purpose: tooling/verify/prove-steps.mjs matches the line
    // below byte for byte — the `titulo` key plus this exact title — to plant
    // its sentinel and prove the MCP freshness gate. Translating it drops that
    // proof in silence, and repeating the literal up here would make the
    // proof's `replace` hit this comment instead of the title.
    titulo: 'has an .editorconfig',
    falha: 'no .editorconfig',
    porque:
      'Each editor picks its own indent and line ending, and diffs fill with changes nobody made.',
    conserto:
      'Add .editorconfig at the root, with charset, end_of_line, indent_style and indent_size.',
    checar: (r) => {
      if (existe(r.dir, '.editorconfig')) return null
      falta(r, '.editorconfig')
      return 'absent'
    },
  },

  {
    id: 'dependabot',
    classe: 'determinística',
    nivel: 'N4',
    titulo: 'automated dependency updates',
    falha: 'nothing updates the dependencies',
    porque: 'A dependency with a known hole stays until somebody remembers it.',
    conserto: 'Add .github/dependabot.yml with the npm ecosystem, or a renovate.json.',
    checar: (r) => {
      // A read guard only: applicability is still the ROOT package.json,
      // because dependabot and renovate are repository configuration and not
      // package configuration. Without the guard, breaking the package.json
      // took this rule out of the denominator along with the other three.
      const ilegivel = raizIlegivel(r)
      if (ilegivel) return ilegivel
      if (!r.pkg) return na('not an npm project')
      if (
        existe(r.dir, '.github/dependabot.yml') ||
        existe(r.dir, '.github/dependabot.yaml') ||
        existe(r.dir, 'renovate.json') ||
        existe(r.dir, '.github/renovate.json')
      )
        return null
      // The line to open is where the dependencies are declared. A manifest that
      // declares none has no such line, and what is left is the file to write.
      const secao = ['dependencies', 'devDependencies'].filter(
        (s) => Object.keys(r.pkg[s] ?? {}).length,
      )
      const quantas = secao.reduce((n, s) => n + Object.keys(r.pkg[s]).length, 0)
      if (!quantas) falta(r, '.github/dependabot.yml')
      else
        relatar(r, FALHA, [
          achado(
            lugarDaChave(r, 'package.json', secao[0]),
            `${quantas} declared here, and no dependabot or renovate file`,
          ),
        ])
      return 'no dependabot and no renovate'
    },
  },

  {
    id: 'ci',
    classe: 'determinística',
    nivel: 'N4',
    titulo: 'has CI',
    falha: 'no CI',
    porque: 'A check that runs only on a laptop runs only when somebody remembers.',
    conserto: 'Add a workflow in .github/workflows/ that runs the checks on every pull request.',
    checar: (r) => {
      if (r.workflows.length) return null
      falta(r, '.github/workflows/')
      return 'no workflow in .github/workflows/'
    },
  },

  {
    id: 'ci-gates',
    classe: 'determinística',
    nivel: 'N4',
    titulo: 'the CI reaches the verification the repository has',
    falha: ['script the CI never runs', 'scripts the CI never runs'],
    porque: 'The check exists, and a change that breaks it still merges.',
    conserto: 'Run it in a workflow step, or from a script the workflow already runs.',
    checar: (r) => {
      // Same read guard as the others: with a broken package.json,
      // `r.pkg?.scripts` became `{}`, `alvos` came out empty and the rule left
      // the denominator. Four rules vanishing is what turned 9 of 10 into 6 of 6.
      const ilegivel = raizIlegivel(r)
      if (ilegivel) return ilegivel
      if (!r.workflows.length) return na('no CI — the `ci` rule is the one that demands it')
      const scripts = r.pkg?.scripts || {}
      // Charges only what the repository HAS. Demanding `lint` of a repo with
      // no lint is demanding it adopt a tool — a decision of another level.
      //
      // THE GATE SCRIPTS ARE IN THE LIST, and leaving them out cost the rule its
      // own author: the rebar declares `verify` and not `lint`/`typecheck`/`test`,
      // so this rule — the one that is the whole point of the project — came out
      // NOT APPLICABLE on the rebar itself. It was exercised in the proofs and in
      // the generated project, never on the owner.
      //
      // `check` AND `validate` ARE DELIBERATELY OUT, and the measurement is why.
      // The first draft had them, and it failed on the first repository it was
      // tried against — this one: the rebar declares `check` as
      // `node tooling/rebar-check/index.mjs .`, and the CI runs that exact command
      // through the `self` step of the gate. The rule sees the NAME and cannot
      // read through `verify.config.mjs`, so it accused a repository that does run
      // the thing. False positive, on the author, on the first try.
      //
      // And the case that seemed to justify them does not need them: in the
      // forensics the `openparts` had a `check` chaining everything and nothing
      // ran it — but it had NO CI at all, so the `ci` rule already fails it and
      // this one correctly returns N/A pointing there. Widening recovered no lost
      // case; it only added false-positive surface. Automatic rule that is wrong
      // costs more than a missing rule.
      //
      // `verify`/`verificar` stay because they name THE GATE, unambiguously, and
      // bilingual for the same reason as `PASTA_TESTE`: the audited repositories
      // are Brazilian.
      const alvos = ['lint', 'typecheck', 'test', 'verify', 'verificar'].filter((g) => scripts[g])
      if (!alvos.length) return na('package.json has no lint, typecheck, test or gate script')
      const yml = r.workflows.map((w) => ler(r.dir, w) || '').join('\n')
      const efetivo = textoEfetivoDoCi(yml, scripts, r)
      const faltam = alvos.filter((g) => !new RegExp(`\\b${g}\\b`).test(efetivo))
      relatar(
        r,
        FALHA,
        faltam.map((g) => achado(lugarDaChave(r, 'package.json', 'scripts', g), g)),
      )
      return faltam.length ? `the CI does not reach: ${faltam.join(', ')}` : null
    },
  },

  {
    id: 'tests',
    classe: 'determinística',
    nivel: 'N3',
    titulo: 'has tests',
    falha: 'no test file',
    porque: 'Nothing fails when the behavior changes.',
    conserto:
      'Test the one thing the project must not break, in a file a runner finds, such as x.test.ts.',
    checar: (r) => {
      if (r.arquivos.some(ehTeste)) return null
      falta(r, 'tests/')
      return 'zero test files'
    },
  },

  {
    id: 'typecheck',
    classe: 'determinística',
    nivel: 'N0',
    titulo: 'something other than the build checks the types',
    falha: 'only the build checks the types',
    porque: 'A type error shows up on the way to production, not when it is written.',
    conserto: 'Add a script "typecheck": "tsc --noEmit" and run it in the CI.',
    checar: (r) => {
      const ilegivel = manifestoIlegivel(r)
      if (ilegivel) return ilegivel
      if (!r.manifestos.length) return na('not an npm project')
      const typescript = r.arquivos.filter((a) => /\.(ts|tsx)$/i.test(a))
      if (!typescript.length) return na('no TypeScript')
      // A DECLARATION IS NOT SOURCE. Measured on 2026-09-16: `sindresorhus/slugify`
      // 3.0.2 ships `index.js` with a hand-written `index.d.ts`, runs
      // `xo && ava`, and was accused of "no tracked package.json has script
      // typecheck". There is no TypeScript there to compile — the only `.ts`
      // file is the contract a JavaScript package publishes for its consumers.
      // What can go wrong with it, the declaration drifting from `index.js`, is
      // caught by a type TEST (`tsd`, `expect-type`), which is a decision of
      // another level; demanding a `typecheck` script charges the repository for
      // a practice it has no code for. One `.ts` or `.tsx` that is not a
      // declaration and the rule applies again.
      if (typescript.every((a) => /\.d\.ts$/i.test(a)))
        return na('only declaration files (.d.ts), no TypeScript source to check')
      const nomes = nomesDeScripts(r)
      if (NOMES_TYPECHECK.some((n) => nomes.has(n))) return null
      // Under another name, or straight in the workflow. See `confereTipos`.
      const outros = scriptsDeTodos(r).filter(([nome]) => !SCRIPT_QUE_EMPACOTA.test(nome))
      if (outros.some(([, corpo]) => confereTipos(corpo))) return null
      if (confereTipos(comandosEfetivosDoCi(r))) return null
      relatar(r, FALHA, [
        achado(
          lugarDosScripts(r),
          'no script here, and no CI step outside the build, runs tsc, vue-tsc or tsgo',
        ),
      ])
      return `no script named ${NOMES_TYPECHECK.join(', ')}, and no other script or CI step outside the build runs tsc, vue-tsc or tsgo`
    },
  },

  {
    id: 'formatter',
    classe: 'determinística',
    nivel: 'N1',
    // The title says CHECKED and not "has", because "has" was the defect. See
    // the section next to `NOMES_TYPECHECK` for the measurement that moved it.
    titulo: 'the formatting is checked, not only rewritten',
    falha: 'nothing fails when a file is out of format',
    porque: 'Every diff carries lines nobody meant to change.',
    conserto:
      'Run the form that checks, in a script or in the CI: prettier --check ., biome ci, dprint check.',
    checar: (r) => {
      const ilegivel = manifestoIlegivel(r)
      if (ilegivel) return ilegivel
      if (!r.manifestos.length) return na('not an npm project')
      const d = dependenciasDeTodos(r)
      const scripts = scriptsDeTodos(r)

      // The CI enters as a source alongside the scripts, and not instead of
      // them: a repository may gate the formatting with a bare
      // `- run: npx prettier --check .` and declare no script at all. Reading
      // only package.json would accuse that repository of what it is doing
      // right — the "defense looked for where the defect was found" family.
      const fontes = [...scripts.map(([, corpo]) => corpo), comandosEfetivosDoCi(r)]
      const estiloNoEslint = temEstiloNoEslint(r, d)
      if (fontes.some((t) => confereFormato(t, estiloNoEslint))) return null

      // WRITE, THEN VERIFY: the formatter ran and, after it and in the same job,
      // a step fails on the dirty tree. It is the third shape of enforcing the
      // formatting, and reading only the command was calling it a writer. See
      // `escreveEConfere` for the measurement and for the three locks.
      if (escreveEConfere(r)) return null

      // The dependency is checked ONLY on the failing path, and this order is
      // the point: the check is what the rule wants, the declaration is only
      // how it tells the two accusations apart. A repository that checks
      // through `npx` without declaring the package is already past, above.
      const escritores = scripts.filter(([, corpo]) => invocaFormatador(corpo)).map(([n]) => n)
      const declaradas = [...FERRAMENTAS_DE_FORMATO, ...LINTERS_COM_LAYOUT]
      if (!escritores.length && !declaradas.some((f) => d[f]) && !estiloNoEslint) {
        const motivo = 'no prettier, biome, dprint, xo or standard'
        relatar(r, FALHA, [achado(lugarDosScripts(r), motivo)])
        return motivo
      }
      const doEscritor = (nome) =>
        lugarDaChave(
          r,
          r.manifestos.find((m) => m.estado === 'ok' && m.valor.scripts?.[nome] !== undefined).rel,
          'scripts',
          nome,
        )
      relatar(
        r,
        FALHA,
        escritores.length
          ? [...new Set(escritores)].map((n) => achado(doEscritor(n), `"${n}" only rewrites`))
          : [
              achado(
                lugarDosScripts(r),
                'a formatter is declared, and no script or CI step runs it',
              ),
            ],
      )

      return escritores.length
        ? `script ${escritores.slice(0, 3).join(', ')} only rewrites — nothing fails when a file is out of format (prettier --check, biome ci, dprint check)`
        : 'formatter declared and never invoked: no script and no CI step runs it'
    },
  },

  {
    id: 'env-example',
    classe: 'determinística',
    nivel: 'N2',
    titulo: 'reads env and documents it in .env.example',
    falha: ['environment variable nobody documented', 'environment variables nobody documented'],
    porque: 'A new clone starts with a value missing, and the error does not say which one.',
    conserto: 'List each name in .env.example, with an empty or a made-up value.',
    checar: (r) => {
      // The reason names the languages it read. `simonw/llm` is Python, reads two
      // variables with `os.environ`, and was told it "does not read environment
      // variables": a rule that looked nowhere cannot say there is nothing.
      if (!r.varsEnv.size)
        return na('no JavaScript or TypeScript here reads an environment variable')
      const lidas = [...r.varsEnv.keys()]
      const semDoc = r.envExemplos.length
        ? lidas.filter((v) => !documentadaPara(r, v, r.varsEnv.get(v)))
        : lidas
      if (!semDoc.length) return null
      // Asked LAST, and only about what is about to be accused: the write scan
      // costs a read of the tracked Python, Ruby and shell, and nobody pays for
      // it on the green path. A variable the repository writes into an
      // environment itself is not documentation anyone owes — see
      // `escritasDeEnv` for the measurement on `oraios/serena`.
      const escritas = escritasDeEnv(r, semDoc)
      const faltando = semDoc.filter((v) => !escritas.has(v))
      if (!faltando.length) return null
      relatar(
        r,
        FALHA,
        faltando.map((v) => achado(lugarDaVariavel(r, v), v)),
      )
      if (!r.envExemplos.length)
        return `reads ${faltando.length} environment variable(s) and has no .env.example`
      return `not documented: ${faltando.slice(0, 4).join(', ')}`
    },
  },

  {
    id: 'license',
    classe: 'determinística',
    nivel: 'N7',
    titulo: 'has a LICENSE',
    falha: 'no LICENSE',
    porque: 'Without one, nobody else has permission to use the code.',
    conserto: 'Add a LICENSE file at the root.',
    checar: (r) => {
      if (r.arquivos.some((a) => /^LICEN[CS]E/i.test(a))) return null
      falta(r, 'LICENSE')
      return 'absent'
    },
  },

  {
    id: 'readme',
    classe: 'determinística',
    nivel: 'N7',
    titulo: 'has a README',
    falha: 'no README',
    porque: 'It is the first thing anyone sees in the repository.',
    conserto: 'Add README.md: what it does, how to run it, what it does not do.',
    // THIS RULE CATCHES ZERO TODAY, and that is written here on purpose.
    //
    // Measured on 31/08/2026 across the 12 repositories on this machine: ALL
    // have a README, from 25 to 282 useful lines, and NONE is framework
    // boilerplate (I searched for "bootstrapped with create-next-app", "npm
    // create vite", "Getting Started with Create React App" and the like — zero
    // occurrences).
    //
    // So why it exists. First: two hours before this line was written, rebar
    // itself was the only repository with no README, and it went public that
    // way — while docs/PLANO.md listed "README como entregável" [README as a
    // deliverable] TWICE as a hole this project exists to fill. The ruler could
    // not see the hole its own plan named.
    // Second: the generator is going to produce a new repository, and a new
    // repository is born without a README by default.
    //
    // PRESENCE only, with no size floor. A line limit would fail
    // `navesz.github.io` (25 lines) and `repo-v` (31), which are small
    // projects with a proportional README — and a wrong automatic rule costs
    // more than a missing rule.
    checar: (r) => {
      if (r.arquivos.some((a) => /^readme(\.[a-z]+)?$/i.test(a))) return null
      falta(r, 'README.md')
      return 'absent — it is the first thing anyone sees in a public repository'
    },
  },

  {
    id: 'notice',
    // A HEURISTIC, and it was deterministic until 2026-12-24 with a proof that
    // quoted section 4(d) of the license and stopped halfway: the section asks for
    // a readable copy of the attribution notices IF the Work includes a NOTICE file.
    // A repository that has none owes none. `simonw/llm` was failed over it. What is
    // left is a suggestion, worth one line and never an exit code: a project that
    // wants its attribution to travel with the copies writes the file.
    classe: 'heurística',
    nivel: 'N7',
    titulo: 'Apache-2.0 accompanied by a NOTICE',
    falha: 'Apache-2.0 with no NOTICE',
    porque: 'The license allows it. With one, your attribution travels with every copy.',
    conserto: 'Add a NOTICE file with the name of the project and the copyright line.',
    checar: (r) => {
      const lic = r.arquivos.find((a) => /^LICEN[CS]E/i.test(a))
      if (!lic) return na('no LICENSE — the `licenca` rule is the one that demands it')
      if (!/Apache License/i.test(ler(r.dir, lic) || '')) return na('the license is not Apache')
      if (r.arquivos.some((a) => /^NOTICE/i.test(a))) return null
      falta(r, 'NOTICE')
      return 'Apache license with no NOTICE: allowed, and with one the attribution travels with every copy'
    },
  },

  {
    id: 'hooks-executable',
    classe: 'determinística',
    nivel: 'N5',
    titulo: 'git hook committed with the execute bit',
    falha: ['git hook without the execute bit', 'git hooks without the execute bit'],
    porque: 'Git on Linux and macOS skips a hook it cannot execute.',
    conserto: 'git update-index --chmod=+x <file>, and commit.',
    // AUDIT FINDING, 31/08: mode 100755 was guaranteed ONCE, at creation, and
    // nothing kept it. A `git update-index --chmod=-x` — or a file created on
    // Windows, where the bit does not exist — returns the hook to 100644, and
    // on Linux git starts IGNORING IT in silence. The gate declares itself on
    // and does nothing, which is the worst possible state.
    //
    // The mode read is the INDEX's, not the disk's: a local `chmod` does not
    // travel in the clone, and it is the clone that lands on the user's machine.
    //
    // WHAT THE RULE ASKS IS NOT "be executable", IT IS "git can run you". The
    // two were the same thing until husky 9, and taking them for the same thing
    // accused `mastra-ai/mastra` — measured on 2026-09-17 — of a hook that runs
    // on every commit there. See `huskyV9` for the mechanism and for the
    // version, which is the whole of the difference.
    checar: (r) => {
      const nomes =
        /(^|\/)(pre-commit|commit-msg|pre-push|prepare-commit-msg|post-checkout|pre-rebase)$/
      const todos = r.arquivos.filter((a) => nomes.test(a))
      if (!todos.length) return na('no file with a git hook name')
      const husky = huskyV9(r)
      const hooks = husky ? todos.filter((h) => !RE_HOOK_HUSKY.test(h)) : todos
      if (!hooks.length) return na(`hooks managed by husky ${husky} — ${PORQUE_HUSKY}`)
      const modos = modosDoIndice(r.dir)
      const semBit = hooks.filter((h) => modos.get(h) !== '100755')
      const copiados = new Map(
        semBit.map((h) => [h, instaladorDoHook(r, h)]).filter(([, instalador]) => instalador),
      )
      if (copiados.size === hooks.length)
        return na(
          `copied into .git/hooks by ${[...new Set(copiados.values())].join(', ')}, which sets the bit there`,
        )
      const mudos = semBit.filter((h) => !copiados.has(h))
      relatar(
        r,
        FALHA,
        mudos.map((h) => achado(h, `mode ${modos.get(h)} in the index`)),
      )
      return mudos.length
        ? `no execute bit in the index, git ignores them on Linux: ${mudos.join(', ')}` +
            ` — fix with: git update-index --chmod=+x ${mudos.join(' ')}`
        : null
    },
  },

  {
    id: 'gate-with-placeholder',
    classe: 'determinística',
    nivel: 'N5',
    titulo: 'the gate was not left with an install placeholder',
    falha: ['install placeholder left behind', 'install placeholders left behind'],
    porque: 'The generator found no git identity, so these files name nobody.',
    conserto: 'Set git user.name and user.email, and replace the marker by hand.',
    // FINDING FROM USING THE GENERATOR FOR REAL, 02/09. The owner asked for a
    // real site, and generating one exposed this: the CONTENT placeholder is
    // inert and loud — the build fails while a `TROQUE-…` is left. The GATE
    // placeholder was inert and MUTE.
    //
    // The git identity on this machine is local to the rebar repository, not
    // global. The generator found none, wrote `DONO NÃO CONFIGURADO` in NOTICE,
    // README and `.rebar-coauthors`, and rebar-check gave 13 of 13, exit 0 on
    // top of that.
    //
    // The worst of the three is `.rebar-coauthors`: it becomes the allowlist of
    // who may sign a commit, with an `@exemplo.invalido` e-mail inside. Nobody
    // matches that e-mail, so the `coautoria-ia` rule starts failing every
    // commit — or, depending on how it is read, none. A gate installed with a
    // placeholder is a gate people learn to switch off in the first week.
    checar: (r) => {
      // The Portuguese in MARCA is a CONTRACT with the generator, not prose:
      // `new/index.mjs` writes `DONO NÃO CONFIGURADO` and
      // `configure-git-user-email@exemplo.invalido`, and the site templates
      // write `TROQUE-…`. Translating it makes the gate stop seeing them.
      const MARCA = /(NÃO|NAO) CONFIGURADO|@exemplo\.invalido|TROQUE-[A-Z-]{3,}/
      const ONDE = /^(NOTICE|README\.md|\.rebar-coauthors|LICENSE)$/i
      const alvos = r.arquivos.filter((a) => ONDE.test(a))
      if (!alvos.length) return na('no gate identity file')
      const sujos = alvos.filter((a) => MARCA.test(ler(r.dir, a) || ''))
      relatar(
        r,
        FALHA,
        sujos.map((a) => {
          const texto = ler(r.dir, a)
          const m = MARCA.exec(texto)
          return achado({ caminho: a, ...posicaoEm(texto, m.index) }, m[0])
        }),
      )
      return sujos.length
        ? `the generator found no identity and left a marker in ${sujos.join(', ')}` +
            ` — configure git and redo it, or fix it by hand`
        : null
    },
  },

  {
    id: 'ai-coauthorship',
    classe: 'determinística',
    nivel: 'N5',
    titulo: 'co-authorship only by humans from the allowlist',
    falha: ['co-author outside .rebar-coauthors', 'co-authors outside .rebar-coauthors'],
    porque: 'This repository chose to credit only the people on that list.',
    conserto:
      'Take the trailer out before the commit is published, or add the person to .rebar-coauthors.',
    checar: (r) => {
      if (!r.commits.length) return na('repository with no commit')

      const fora = naoAdotada(r)
      if (fora) return fora

      const { coautores: brutos, total, lidoDoTexto } = coautoresDoHistorico(r)
      // Maintenance automation leaves before any count, so that it appears
      // neither in the verdict nor in the printed NUMBER — see AUTOMACAO_NAO_IA.
      const coautores = brutos.filter((x) => !AUTOMACAO_NAO_IA.test(x.valor))
      if (!coautores.length) return null

      const lista = lerAllowlistCoautores(r)
      if (lista.estado === 'ilegivel') return listaIlegivel(r, lista)

      const forasteiros = coautores.filter((x) => !x.email || !lista.emails.has(x.email))
      if (!forasteiros.length) return null
      relatar(
        r,
        FALHA,
        forasteiros.map((x) => x.valor),
      )
      return (
        `${forasteiros.length} of ${total} commits with a co-author outside ${ALLOWLIST_COAUTORES}: ` +
        [...new Set(forasteiros.map((x) => x.valor))].slice(0, 3).join(' · ') +
        (lidoDoTexto ? ` (trailers read from the text: ${lidoDoTexto})` : '')
      )
    },
  },

  {
    id: 'git-identity',
    classe: 'determinística',
    nivel: 'N4',
    titulo: 'consistent author identity',
    falha: 'the author identity is not consistent',
    porque: 'One person counts as two, or a personal e-mail enters the public history.',
    conserto:
      'Set user.name and user.email in this repository, and list every author in .rebar-coauthors.',
    checar: (r) => {
      if (!r.autores.length) return na('repository with no commit')
      const fora = naoAdotada(r)
      if (fora) return fora
      const humanos = r.autores.filter((a) => !EH_BOT.test(a))
      if (!humanos.length) return na('only bot commits')
      const ids = new Set(humanos)
      if (ids.size <= 1) return null

      // COUNTING COMBINATIONS WAS THE DEFECT. Two humans in a repository are
      // two combinations, and the rule failed — a false positive against a
      // team, which is the thing this house avoids most: a wrong automatic rule
      // costs more than a missing rule. What follows separates what the ruler
      // PROVES from what it merely suspects.
      const partes = [...ids].map((i) => {
        const m = /^(.*?)\s*<([^<>]*)>\s*$/.exec(i)
        return {
          id: i,
          nome: (m ? m[1] : i).trim().toLowerCase(),
          email: (m ? m[2] : '').trim().toLowerCase(),
        }
      })

      /**
       * The GitHub login written INSIDE the address, or null.
       *
       * `<id>+<login>@users.noreply.github.com` is issued by the platform for
       * one account, so the login in it is not a nickname somebody chose to
       * type — it is the account's own identifier, in the address itself.
       */
      const loginNoEmail = (email) =>
        /^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/.exec(email)?.[1].toLowerCase() ?? null

      const agrupar = (chave, valor) => {
        const mapa = new Map()
        for (const p of partes) {
          if (!p[chave] || !p[valor]) continue
          // ONE ADDRESS, ITS DISPLAY NAME AND ITS OWN LOGIN, IS ONE PERSON — and
          // this was measured on this repository on 2026-09-08, caused by
          // GitHub's own squash button. Thirty-six commits say `Naves
          // <58537948+Navesz@users.noreply.github.com>`; the squash merge of a
          // pull request wrote `Navesz` in the name, because the platform
          // attributes a squash with the LOGIN and not with the display name.
          //
          // The old branch read that as one e-mail with two names and failed the
          // repository. It is not a drift anybody can fix: rewriting it means
          // force-pushing the default branch past a ruleset that blocks exactly
          // that, and the next squash writes it again. A rule that fails on the
          // merge button of the forge it audits is a rule people switch off —
          // and the reasoning that clears it is already in this file, three
          // paragraphs down: the login proves the account.
          //
          // What it does NOT clear: the same address with two names that are not
          // its login, which stays a failure. And it can never clear a personal
          // address, because only the noreply form carries a login at all.
          if (chave === 'email' && valor === 'nome' && p.nome === loginNoEmail(p.email)) continue
          if (!mapa.has(p[chave])) mapa.set(p[chave], new Set())
          mapa.get(p[chave]).add(p[valor])
        }
        return [...mapa].filter(([, s]) => s.size > 1)
      }

      // 1 · COLLISION — the deterministic core. One name with two e-mails, or
      //     one e-mail with two names, is not "two people": it is an
      //     inconsistent identity, which is the name of the rule. It is the
      //     case measured in the forensics — the same person now as
      //     `Ana Souza <…noreply>`, now as `ana
      //     <ana@empresa.com.br>`, and `git shortlog` counting two.
      const nomesComVariosEmails = agrupar('nome', 'email')
      const emailsComVariosNomes = agrupar('email', 'nome')
      if (nomesComVariosEmails.length || emailsComVariosNomes.length) {
        const partesDoTexto = [
          ...nomesComVariosEmails.map(
            ([nome, emails]) => `"${nome}" committed with ${emails.size} e-mails`,
          ),
          ...emailsComVariosNomes.map(
            ([email, nomes]) => `<${email}> committed with ${nomes.size} names`,
          ),
        ]
        const pessoal = partes.filter(
          (p) => p.email && !/@users\.noreply\.github\.com$/.test(p.email),
        )
        const extra = pessoal.length ? ` (personal e-mail exposed: ${pessoal.length})` : ''
        relatar(r, FALHA, partesDoTexto)
        return `${partesDoTexto.slice(0, 3).join('; ')}${extra}`
      }

      // 1b · THE GITHUB LOGIN SHOWING UP TWICE. This is the case collision does
      //      not catch and the forensics measured: `Ana Souza
      //      <12345+ana@users.noreply.github.com>` and `ana
      //      <ana@empresa.com.br>` are the same person, and name and
      //      e-mail differ in both.
      //
      //      The link is written in the address. The format is
      //      `<id>+<login>@users.noreply.github.com`, so the login is `ana` —
      //      a platform identifier, not an invented nickname. When it reappears
      //      as the NAME of another identity or as the local part of its
      //      e-mail, it is the same person with two identities, and the effect
      //      is what the rule exists to prevent: the personal e-mail enters the
      //      public history and `git shortlog` counts two people where there is one.
      const logins = new Map()
      for (const p of partes) {
        const m = /^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/.exec(p.email)
        if (m) logins.set(m[1].toLowerCase(), p)
      }
      const mesmaPessoa = []
      for (const p of partes) {
        const dono = logins.get(p.email.replace(/@.*$/, '')) ?? logins.get(p.nome)
        if (!dono || dono === p) continue
        // THE HARM IS THE SECOND ADDRESS, NOT THE SECOND NAME. What this branch
        // exists to catch is one person appearing under two ADDRESSES, one of
        // them personal, so the private e-mail lands in the public history and
        // `git shortlog` counts two people. When both identities carry the SAME
        // noreply address, none of that happened: nothing leaked, and the login
        // showing up as a display name is what GitHub's squash button writes.
        // Failing it here would be the same false positive the collision branch
        // above just stopped producing, arriving one branch later — and the
        // message would assert a personal e-mail that is demonstrably not there.
        if (dono.email === p.email) continue
        mesmaPessoa.push(p)
      }
      if (mesmaPessoa.length) {
        relatar(
          r,
          FALHA,
          mesmaPessoa.map(
            (p) =>
              `${p.id} and ${logins.get(logins.has(p.nome) ? p.nome : p.email.replace(/@.*$/, '')).id} are one person`,
          ),
        )
        return (
          `the GitHub login reappears in another identity: ` +
          `${mesmaPessoa
            .slice(0, 3)
            .map(
              (p) =>
                `${p.id} is the same "${logins.get(logins.has(p.nome) ? p.nome : p.email.replace(/@.*$/, '')).id}"`,
            )
            .join('; ')} (personal e-mail in the public history)`
        )
      }

      // 2 · NO COLLISION: THE REPOSITORY DECLARED WHO IS HUMAN. The list is the
      //     SAME one the co-authorship rule uses, on purpose: the question is the
      //     same — "who is human on this project?" — and two lists diverge. Its
      //     header already says that whoever answers for the commit is the owner of
      //     the e-mail.
      const lista = lerAllowlistCoautores(r)
      if (lista.estado !== 'ok') return listaIlegivel(r, lista)
      const forasteiros = partes.filter((p) => !p.email || !lista.emails.has(p.email))
      relatar(
        r,
        FALHA,
        forasteiros.map((p) => `${p.id} is not in ${ALLOWLIST_COAUTORES}`),
      )
      return forasteiros.length
        ? `${forasteiros.length} author(s) outside ${ALLOWLIST_COAUTORES}: ` +
            `${forasteiros
              .slice(0, 3)
              .map((p) => p.id)
              .join(', ')} — ` +
            `if they are people on the project, add the e-mail there`
        : null
    },
  },

  {
    id: 'fake-ui',
    classe: 'determinística',
    nivel: 'N1',
    titulo: 'components/ui/ accompanied by components.json',
    falha: [
      'components/ui/ folder with no components.json',
      'components/ui/ folders with no components.json',
    ],
    porque: 'The folder looks like shadcn, and the shadcn CLI cannot update it.',
    conserto: 'Run npx shadcn init, or keep these components in another folder.',
    checar: (r) => {
      // The BASE of a UI folder is the directory that contains `components/`:
      // `apps/web/src/components/ui/botao.tsx` has base `apps/web/src/`. That
      // is where the search for the defense climbs from.
      const bases = new Set()
      for (const a of r.arquivos) {
        const m = /^((?:.*?\/)?)components\/ui\//.exec(a)
        if (m) bases.add(m[1])
      }
      if (!bases.size) return na('no components/ui/ folder')
      const defesas = new Set(r.componentsJson.map(pastaDe))
      const orfas = [...bases].filter((b) => !ancestrais(b).some((p) => defesas.has(p)))
      relatar(
        r,
        FALHA,
        orfas.map((b) => achado(`${b}components/ui/`, 'no components.json here or above')),
      )
      return orfas.length
        ? `components/ui/ imitating the convention, with no components.json in any directory above: ` +
            orfas
              .slice(0, 3)
              .map((b) => `${b}components/ui/`)
              .join(', ')
        : null
    },
  },

  {
    id: 'orphan-schema',
    classe: 'determinística',
    nivel: 'N1',
    titulo: 'no orphan JSON Schema',
    falha: ['JSON Schema nothing reads', 'JSON Schemas nothing reads'],
    porque: 'It promises a validation that never happens.',
    conserto: 'Validate with it in the code or in a test, or delete it.',
    checar: (r) => {
      const schemas = r.arquivos.filter((a) => /\.schema\.json$/.test(a))
      if (!schemas.length) return na('no .schema.json in the repository')
      // A test COUNTS as a reader, and this is the only place in the file where
      // it counts.
      //
      // The other content rules ask what the product DOES, and a test is not
      // product. This question is another one: is there anyone who reads this
      // schema? A contract test that imports it answers YES in the strongest
      // form there is — if the schema changes, the test breaks. Measured:
      // `openkartline` was accused of two schemas "defined and never read" with
      // `apps/web/src/services/schemaContract.test.ts` importing both on lines
      // 2 and 3. It was this rule's only accusation across the 11 repositories,
      // and it was false.
      const todo = [...r.fontes, ...r.fontesTeste].map(([, t]) => t).join('\n')
      const orfaos = schemas.filter((s) => !todo.includes(basename(s)))
      relatar(
        r,
        FALHA,
        orfaos.map((s) => achado(s, 'no code and no test names this file')),
      )
      return orfaos.length ? `defined and never read: ${orfaos.slice(0, 3).join(', ')}` : null
    },
  },

  {
    id: 'content-outside-code',
    // STILL A HEURISTIC — and now with the number that REFUSES the promotion,
    // not with a list of pending items. Three of the four defects named in the
    // 31/08 audit are fixed and measured; the fourth did not give, and it is
    // the one holding the rule here.
    //
    // Every quoted sentence below is EVIDENCE copied verbatim out of the
    // audited Brazilian repositories, and stays in Portuguese for that reason.
    //
    // 1. FRAGMENT — FIXED. The match cut at the first `<`, and 18 of the 185
    //    sentences started with a period, a dash or in the middle of the
    //    clause. `nosDeTexto()` reassembles the run across the inline elements:
    //    ZERO of 262 now start away from the start of the clause. The 6 that
    //    start in lowercase were checked one by one in the source: four are
    //    `<li>` items of a "Nunca:" list, one is a caption written that way,
    //    and the sixth is debugging leftover (`esperado 0x… · recebido 0x…`) —
    //    none is a piece of a sentence.
    //
    // 2. ACTION LABEL — FIXED, and without enumerating verbs. The discriminator
    //    is the OWNER of the text node: `<button>`, `<a>` and `<label>` are not
    //    prose elements, and the text of a control is its NAME. See the `PROSA`
    //    block. Of the labels the audit named, four left:
    //    "Imprimir ou salvar em PDF" (`<button>`), "Arraste pela grade ou use
    //    ‹ › para percorrer." (`<span>`), "Não deu para abrir o cofre."
    //    (`<AlertTitle>`) and "Carregando o índice de preços…" (`<div>`).
    //
    // 3. DECORATIVE PROOF — FIXED. Of the nine mutations that survived in this
    //    rule, the three named were: erasing the digit from the price pattern,
    //    lowering the sentence minimum and turning off the code-signal filter.
    //    All three now DIVERGE, and the main case's `pass/` exists for that: it
    //    contains `R$` WITHOUT a digit, a three-word field label, a table row
    //    with fewer than 90% letters, a `<button>` with a four-word label and a
    //    state in a `<div>`. Each of them turns red if the corresponding guard
    //    is loosened.
    //
    // 4. INTERFACE VOCABULARY IN `<p>` — DID NOT GIVE, and it is what refuses
    //    the promotion. Measured before: 27 of 185 (14.6%). Measured after: 31
    //    of 262 (11.8%), and this number is RECOUNTABLE —
    //    `node measure-content.mjs <repos>` prints the table and the
    //    classification. The 14.1% this line published until 31/08 came from a
    //    hand count and did not reproduce; the instrument was written precisely
    //    because this repository has already published a wrong number four
    //    times, and it contradicted the first number it checked — the most
    //    expensive one in the file, the one that REFUSES this rule's promotion.
    //    The structure did not move the number because the ones that remain
    //    live in real prose elements: "Nenhuma proposta salva ainda." is a
    //    `<p>` under `history.length === 0` and "Clique para enviar a logo da
    //    empresa" is a `<p>` next to an `<input type="file">`. Separating them
    //    from "Nossa cozinha abre às 18h" would require ENUMERATING instruction
    //    verbs and state words — and enumeration here fails toward the wrong
    //    side: the incomplete list does not merely stop excluding, it ACCUSES.
    //    It is the exact inversion of the `coautoria-ia` argument: there
    //    enumeration proves presence and can therefore fail; here it would have
    //    to prove the ABSENCE of instruction in order not to accuse, and it
    //    does not. With ~12% noise, a deterministic rule blocks merges over a
    //    field label — and a rule that blocks merges over a field label teaches
    //    people to turn the whole output off.
    //
    // §12.3 of the plan stays open because of item 4, and not because of 1, 2
    // and 3. What is missing is not matching engineering: it is a discriminator
    // of VOICE — text that speaks of the business against text that speaks of
    // the program — and it does not come out of the element tree.
    classe: 'heurística',
    nivel: 'N1',
    titulo: 'content in conteudo/*.json, not inside src/ or app/',
    falha: ['text of the site written in the code', 'texts of the site written in the code'],
    porque: 'This repository keeps its content in conteudo/*.json, and this one escaped.',
    conserto: 'Move the text to conteudo/ and read it from there.',
    // The reason for the applicability gate is in the comment block above
    // `RE_CONTEUDO_JSON`; the definition of "content literal" and the number it
    // gives across the 11 repositories are in the `PROSA` block, just below it.
    checar: (r) => {
      // The base is the directory that contains `conteudo/`: in a monorepo,
      // `apps/site/conteudo/menu.json` has base `apps/site/`. The assertion
      // stays tied to that base, and not to the whole repository, for the same
      // reason `ui-falso` matches by proximity: a neighboring `apps/painel/`
      // that never promised anything cannot be accused by `apps/site/`'s promise.
      const bases = new Set()
      for (const a of r.arquivos) {
        const m = RE_CONTEUDO_JSON.exec(a)
        if (m) bases.add(m[1])
      }
      if (!bases.size) {
        return na('no conteudo/*.json tracked — the repository did not adopt the §12.3 convention')
      }
      const sob = (a) =>
        [...bases].some((b) => a.startsWith(`${b}src/`) || a.startsWith(`${b}app/`))
      const alvos = r.fontes.filter(([a]) => sob(a))
      if (!alvos.length) return na('there is conteudo/*.json and no code in src/ or app/ beside it')

      const achados = []
      for (const [a, bruto] of alvos) {
        const t = semComentarioNemImport(bruto)
        const preco = PRECO_BRL.exec(t)
        if (preco)
          achados.push(
            achado(
              noCodigo(a, bruto, preco[0]),
              `price ${JSON.stringify(preco[0])}`,
              `${a}: price ${JSON.stringify(preco[0])}`,
            ),
          )
        // Sentences only in files with JSX. In a plain `.ts` there is no text
        // node, and looking for markup there would read a comparison operator
        // as prose.
        if (!RE_JSX.test(a)) continue
        const frases = frasesDeConteudo(t)
        if (frases.length) {
          const frase = `sentence ${JSON.stringify(frases[0].slice(0, 60))}`
          // The sentence was put together across tags, so only its first words are
          // looked for in the file.
          const comeco = frases[0].split('…')[0].split(' ').slice(0, 3).join(' ')
          achados.push(achado(noCodigo(a, bruto, comeco), frase, `${a}: ${frase}`))
        }
      }
      relatar(r, FALHA, achados)
      return achados.length
        ? `${achados.length} content literal(s) outside conteudo/: ${achados.slice(0, 3).join(' · ')}`
        : null
    },
  },

  {
    id: 'phone',
    // PROMOTED FROM HEURISTIC TO DETERMINISTIC, and the number that decided it
    // is here.
    //
    // Measured on 2026-08-30 across the 11 repositories + rebar: 417 production
    // code files swept, ONE accusation — `client-a/src/lib/whatsapp.ts` line 7,
    // a `const WHATSAPP_NUMBER` with the pizzeria's mobile in thirteen digits
    // —, and it is true. One true, zero false, in 417 files. (The number is not
    // transcribed here on purpose: see the `semComentario` note, which holds
    // what happens when it is.)
    //
    // §12.3 of the plan settled the decision that gives this its teeth: phone,
    // CNPJ and address are validated CONTENT, not code and not an environment
    // variable. And the cost of the mistake is documented in client-a itself:
    // `client-a#1` tried to move the number into an env var and the owner
    // stopped the PR, because the build passes and the `wa.me` ships with no
    // recipient. Deterministic is what makes the decision hold.
    //
    // The pattern was TIGHTENED along with the promotion, and that is the
    // expensive half. The old `\(?\d{2}\)?\s?9\d{4}-?\d{4}` accepted ELEVEN
    // DIGITS IN A ROW with no punctuation at all, with a `9` in the third
    // place: a product EAN-13 (`7891234599999`) matched. Acceptable in a
    // heuristic that only informs; unacceptable in a rule that fails merges.
    // Now only what carries a MARK of a Brazilian phone counts — a `wa.me`
    // link, country code 55, or the DDD punctuation. The same client-a is still
    // caught (`55` + `24` + `9` + eight digits) and the other 416 files stay
    // clean: the tightening did not cost a single true positive.
    classe: 'determinística',
    nivel: 'N1',
    titulo: 'no Brazilian phone number in the code',
    falha: ['phone number in the code', 'phone numbers in the code'],
    porque: 'To change the number somebody has to change code, and a copy stays behind.',
    conserto: 'Keep it in one content file and read it from there.',
    checar: (r) => {
      // The patterns below describe the shape of a BRAZILIAN phone number — the
      // `wa.me` link, the 55 country code, the DDD in parentheses. They are the
      // subject of the rule, not prose, and there is nothing in them to
      // translate.
      const marcado =
        /wa\.me\/\d{8,}|\+?55\s?\(?\d{2}\)?\s?9\d{4}-?\d{4}|\(\d{2}\)\s?9\d{4}-?\d{4}|\b\d{2}\s9\d{4}-\d{4}\b/g
      // Comments out: see the `semComentario` note. What §12.3 forbids is the
      // number the program USES — the one that ships in the `wa.me` and in the
      // `tel:` —, and that one lives in executed code, not in a footnote.
      // ELEVEN RAW DIGITS count ONLY when the file assembles a `wa.me` or a
      // `tel:`. It is the fix for a regression the tightening above caused and
      // the audit caught: the SAME client-a mobile written without the country
      // code, in the same file, assembling the same link, passed clean. Context
      // is what separates a phone from a barcode: an EAN-13 does not become a
      // WhatsApp link, and that is why the raw digits only count accompanied.
      const cru = /\b\d{2}9\d{8}\b/g
      const usaContato = /wa\.me|tel:|whatsapp/i
      const hits = []
      for (const [a, bruto] of r.fontes) {
        const limpo = semComentario(bruto)
        const numeros = [
          ...(limpo.match(marcado) ?? []),
          ...(usaContato.test(limpo) ? (limpo.match(cru) ?? []) : []),
        ]
        if (!numeros.length) continue
        hits.push(a)
        relatar(r, FALHA, [achado(noCodigo(a, bruto, numeros[0]), '')])
      }
      return hits.length
        ? `a phone is content, not code (§12.3) — ${hits.length} file(s): ${hits.slice(0, 3).join(', ')}`
        : null
    },
  },

  // ── heuristics ──────────────────────────────────────────────────────────

  {
    id: 'shadcn-complete',
    classe: 'heurística',
    nivel: 'N1',
    titulo: 'shadcn with the apparatus, not just the folder',
    falha: ['piece of shadcn missing', 'pieces of shadcn missing'],
    porque: 'components.json is here, and what its components import is not.',
    conserto: 'Install what is listed, or run npx shadcn init again.',
    checar: (r) => {
      // Same fix as `ui-falso` and `formatter`: `components.json` looked for at
      // any depth, the apparatus looked for in every manifest. Before, no
      // monorepo ever got evaluated by this heuristic — prumo, repo-d and
      // repo-l left through `na('does not use shadcn')` while all three had the
      // file tracked in a subfolder.
      if (!r.componentsJson.length) return na('does not use shadcn')
      // The read guard comes AFTER the N/A: whoever does not use shadcn should
      // not earn a warning because of a broken package.json. Here that is safe
      // because a heuristic does not enter the denominator — there is no N/A to
      // launder.
      const ilegivel = manifestoIlegivel(r)
      if (ilegivel) return ilegivel
      const d = dependenciasDeTodos(r)
      // WATCH OUT: @radix-ui alone fails the one repo that got it right.
      // client-a uses shadcn correctly in the base-nova style, with
      // @base-ui/react and ZERO Radix.
      //
      // `radix-ui` without a slash is the unified package that replaced the
      // separate `@radix-ui/react-*`, and its absence here was a latent false
      // positive this step uncovered: once it started seeing
      // `apps/web/components.json`, the heuristic accused repo-d of
      // "components.json with no primitive" with `"radix-ui": "^1.6.7"`
      // declared and `import { Select as SelectPrimitive } from 'radix-ui'` in
      // eight components. A defense looked for by its old name is the same
      // class of error as a defense looked for only at the root.
      const primitiva = Object.keys(d).some(
        (k) => k.startsWith('@radix-ui/') || k === 'radix-ui' || k === '@base-ui/react',
      )
      const faltam = []
      if (!primitiva) faltam.push('a primitive (@radix-ui/*, radix-ui or @base-ui/react)')
      if (!d['class-variance-authority']) faltam.push('cva')
      // O MISTURADOR DE CLASSES, e nao uma implementacao dele.
      //
      // Cravar `tailwind-merge` reprovava o projeto que o PROPRIO gerador deste
      // repositorio emite: ele instala `cn`, que se declara no npm "drop-in
      // replacement for clsx + tailwind-merge" e faz o mesmo trabalho compilado.
      // Duas partes do mesmo projeto discordando, e a regra estava do lado
      // errado.
      //
      // E a MESMA licao que a linha da primitiva, tres linhas acima, ja tinha
      // aprendido: la a regra aceita `@radix-ui/*`, `radix-ui` E
      // `@base-ui/react`, porque cravar uma so reprovava o unico repositorio dos
      // seis que tinha acertado. O que a regra pergunta e se existe um
      // misturador, nao qual.
      const MISTURADORES = ['tailwind-merge', 'cn']
      if (!MISTURADORES.some((m) => d[m]))
        faltam.push(`a class merger (${MISTURADORES.join(' or ')})`)
      relatar(
        r,
        FALHA,
        faltam.map((x) => achado(r.componentsJson[0], `needs ${x}`)),
      )
      return faltam.length ? `components.json with no ${faltam.join(', ')}` : null
    },
  },

  {
    id: 'production-url',
    classe: 'heurística',
    // WHY IT STAYS A HEURISTIC, with the number in hand.
    //
    // After the two fixes below the rule went from 12 accused files in 7
    // repositories to 6 files in 5, and the 6 are literally true — none is a
    // false positive. Even so it does NOT get promoted to deterministic, and
    // the reason is its own name: 4 of the 6 are the address of a THIRD PARTY's
    // PUBLIC API (`viacep.com.br`, `api.bcb.gov.br`, `api.deepinfra.com`,
    // `api.replicate.com`) and only 2 are the production origin of the site
    // itself (`decima-edicoes/scripts/verify-static.mjs`,
    // `navesz.github.io/scripts/fetch-data.mjs`). Pinning the address of a
    // public API is normal engineering, not a defect; the defect is pinning
    // WHERE THIS site ships to. Separating the two requires knowing the deploy
    // origin, and the checker does not know it. Blocking merges at 2-of-6
    // precision on the defect the rule names is punishing correct behavior —
    // and a rule that punishes correct behavior teaches people to turn the
    // whole output off.
    nivel: 'N2',
    titulo: 'no production URL outside configuration',
    falha: ['production address in the code', 'production addresses in the code'],
    porque: 'Pointing another environment somewhere else takes a code change.',
    conserto: 'Read it from an environment variable, with this value as the default.',
    checar: (r) => {
      // FIX 1 — the env-fallback pattern, which is the RIGHT pattern.
      //
      // `process.env.X ?? 'https://…'` is exactly what you want a person to
      // write: an environment variable with a sensible default. Measured:
      // `decima-edicoes/app/lib/site.ts:5` accused over
      // `process.env.NEXT_PUBLIC_SITE_URL ?? 'https://navesz.github.io/decima-edicoes'`,
      // and `client-b` accused TWICE over the same shape
      // (`scripts/check-access.js:3` and `src/lib/accessControl.ts:6`). Three
      // of the twelve accusations were the ruler hitting whoever got it right.
      //
      // The fallback is erased from the text BEFORE the search, and not the
      // whole file: a file can have the right pattern on one line and the raw
      // address on another, and absolving the file because of the good line
      // would trade this false positive for a false negative.
      const ENV_FALLBACK =
        /(?:process|import\.meta)\.env(?:\.[A-Za-z_$][\w$]*|\[\s*['"][^'"]+['"]\s*\])\s*(?:\?\?|\|\|)\s*(['"`])[^'"`]*\1/g

      // FIX 2 — an address only counts when it is used AS an address.
      //
      // The literal has to OPEN a string and come right after a request call or
      // an address name. Measured, three accusations fell and none of the three
      // held up once the file was opened:
      //   openkartline/apps/web/src/App.tsx:521 — `href="https://github.com/…"`,
      //     a footer link to the repository itself. A link is a link.
      //   prumo/…/migrations/20260825_0003_credentials.ts — twenty
      //     `doc: 'https://docs.fal.ai'` fields, a documentation catalog seeded
      //     into a table. It is DATA, and a table is the right place for data.
      //   prumo/…/collectors/index.ts:76 — the address inside the `User-Agent`
      //     string. It opens no string, so it never even gets tested.
      const ABERTURA =
        /(['"`])(https?:\/\/(?!localhost|127\.0\.0\.1|www\.w3\.org|schema\.org|json-schema\.org|fonts\.(?:googleapis|gstatic)\.com|registry\.npmjs)[a-z0-9.-]+\.(?:com|com\.br|br|app|dev|io|net|site)[^'"`]*)/gi
      const CHAMADA = /(?:fetch|axios(?:\.\w+)?|request|createClient|connect|new\s+URL)\s*\(\s*$/i
      // Portuguese in the list for the same reason as `NOMES_TYPECHECK` and
      // `NOME_TESTE`, and it must NOT be translated: a ruler that only
      // recognizes English variable names is blind to the repository it exists
      // to measure. `origem`, `endereco` and `servidor` are what a project from
      // here writes where `decima-edicoes` wrote `origin`.
      const NOME_ENDERECO =
        /[A-Za-z0-9_$]*(?:url|uri|endpoint|origin|origem|host|base|site|api|endereco|endereço|servidor)\s*[:=]\s*$/i

      const hits = []
      const lugares = []
      for (const [a, bruto] of r.fontes) {
        if (/config|\.d\.ts$/i.test(a)) continue
        // Blanks of the same length, so an index here is an index in the file.
        const t = bruto.replace(ENV_FALLBACK, (s) => s.replace(/[^\n]/g, ' '))
        for (const m of t.matchAll(ABERTURA)) {
          // 60 characters are enough for the roomiest `const LONG_NAME =` and
          // keep a neighboring line from lending its verdict to the next one.
          const antes = t.slice(Math.max(0, m.index - 60), m.index)
          if (CHAMADA.test(antes) || NOME_ENDERECO.test(antes)) {
            hits.push(a)
            const [endereco] = /^https?:\/\/[^/\s]+/i.exec(m[2])
            lugares.push(achado({ caminho: a, ...posicaoEm(t, m.index) }, endereco))
            break
          }
        }
      }
      relatar(r, FALHA, lugares)
      return hits.length ? `${hits.length} file(s): ${hits.slice(0, 3).join(', ')}` : null
    },
  },

  {
    id: 'raw-hex',
    classe: 'heurística',
    nivel: 'N1',
    titulo: 'no hex duplicating a CSS token',
    falha: [
      'color written in the CSS and in the code',
      'colors written in the CSS and in the code',
    ],
    porque: 'The CSS token changes, and the copy in the code does not.',
    conserto: 'Use the CSS variable.',
    checar: (r) => {
      // Only accuses hex that ALREADY EXISTS as a token in the CSS. A loose hex
      // has too many legitimate contexts — three.js material, overlay veil —
      // and the naive version of this rule gave 100% false positives when
      // measured.
      const css = r.arquivos.filter((a) => /\.css$/.test(a))
      if (!css.length) return na('no .css in the repository')
      const noCss = new Set()
      for (const a of css)
        for (const m of (ler(r.dir, a) || '').matchAll(/#[0-9a-f]{6}/gi))
          noCss.add(m[0].toLowerCase())
      if (!noCss.size) return na('no hex color in the CSS')
      // COMMENTS OUT of the code side, for the same reason as in `phone` and in
      // the `.env.example` sweep: A HEX IN A COMMENT PAINTS NOTHING. What the
      // rule is after is the color the program EMITS from two places, because
      // that is the one that will diverge; a comment that names a color is a
      // note ABOUT the color, and a note does not drift from the token — it
      // does not render.
      //
      // Measured on 2026-09-08 on `assay`: `✗ raw-hex  1 color(s) defined in
      // both places: #9aa3ad`, and the only occurrence in code was
      // `ferramental/imagens.mjs:531`, inside the comment that says the palette
      // IS read from `app/globals.css` and not retyped, quoting the hex to name
      // WHICH color it is talking about. The rule was charging a file for the
      // note that documents this rule's own earlier finding. Not new either:
      // the `env-example__only-in-comment` case already writes the number down
      // — of the seven occurrences the literal-color rule turned up in prior-app,
      // FIVE were comments about the rule.
      //
      // The CSS side goes on being read RAW, and that is deliberate: a hex in a
      // CSS comment only makes the token table bigger, and the table on its own
      // accuses nobody — it takes an occurrence in code for an accusation to
      // exist. Running `semComentario` over CSS would buy nothing and would
      // bring in a risk of its own, because there `//` is not a comment: it is
      // the middle of a `url(//cdn…)`, and erasing the rest of that line would
      // take a real token out of the table.
      const dup = new Set()
      const lugares = []
      for (const [a, t] of r.fontes)
        for (const m of semComentario(t).matchAll(/#[0-9a-f]{6}/gi)) {
          const cor = m[0].toLowerCase()
          if (!noCss.has(cor) || dup.has(cor)) continue
          dup.add(cor)
          lugares.push(achado(noCodigo(a, t, m[0]), cor))
        }
      relatar(r, FALHA, lugares)
      return dup.size
        ? `${dup.size} color(s) defined in both places: ${[...dup].slice(0, 3).join(', ')}`
        : null
    },
  },

  {
    id: 'single-language',
    classe: 'heurística',
    nivel: 'N1',
    titulo: 'one language only in the repository',
    falha: 'comments in two languages',
    porque: 'Whoever reads one of them skips half the comments.',
    conserto: 'Pick one language for the comments.',
    checar: (r) => {
      // The Portuguese stopwords below are the DETECTOR, not prose. Translating
      // them makes the rule stop detecting Portuguese, which is the one thing
      // it exists to do. Leave both lists exactly as they are.
      const pt = /\b(não|para|então|função|usuário|configuração|arquivo)\b/i
      const en = /\b(the|this|should|configuration|file|user)\b/i
      let ptN = 0,
        enN = 0
      for (const [, t] of r.fontes) {
        // `soComentario` AND NOT A REGEX OF ITS OWN. Until 2026-09-07 this rule
        // pulled the comments out with the same naive pair that `semComentario`
        // stopped being — and it had the same defect, measured here: a
        // block-opener inside a string literal in `new/gate/aplicar.mjs` opened a
        // bogus comment and dragged `destino: 'preservado', porque:` into the
        // text about to be judged. Two extractions of one concept are two sources
        // to diverge, and these did.
        //
        // A span between backticks is CODE QUOTED, not prose, and leaves before
        // the language test. An identifier in English inside a Portuguese comment
        // is not a language switch, it is the name of the thing — nobody
        // translates `User-Agent`, `<input type="file">` or `cat-file --batch`.
        //
        // Measured on 2026-08-31 on the rebar mirror with `new/` tracked: the
        // `en` count fell from 3 to 0, and those 3 were exactly these three files,
        // all with Portuguese prose — `index.mjs`, `scan-secret.mjs` and
        // `new/index.mjs`. With min(pt,en) >= 3 as the floor, those three carried
        // the whole accusation.
        //
        // A span between QUOTES leaves for the same reason, and the reason is
        // stronger: quoted speech is not the writer's prose, and translating what
        // somebody said is rewriting it, not translating. This repository is full
        // of the owner's words kept verbatim with the English in brackets after
        // them, and of sample strings measured in Brazilian repositories — the
        // measurement IS the Portuguese. Measured on 2026-09-07, after the
        // translation: 9 of the 11 files the rule was accusing were quotation
        // only. Without this the rule fails on the very repository it is the
        // reference for, which is how the naive colour rule died.
        const txt = soComentario(t)
          .replace(/`[^`]*`/g, ' ')
          .replace(/["\u201C][^"\u201D]*["\u201D]/g, ' ')
        if (pt.test(txt)) ptN++
        if (en.test(txt)) enN++
      }

      const menor = Math.min(ptN, enN)
      if (menor >= 3) relatar(r, FALHA, [`${ptN} files in Portuguese, ${enN} in English`])
      return menor >= 3 ? `comments in pt (${ptN}) and en (${enN}) in the same repository` : null
    },
  },
]

// ─────────────────────────────────────────────────────── reading the repo

export function lerRepo(dir) {
  // A `.git/` existing is not enough: an EMPTY `.git/` folder passes existsSync
  // and makes every git command fail. Ask git, not the disk.
  const raiz = git(dir, ['rev-parse', '--git-dir'])
  if (!raiz.ok) return { erro: raiz.erro || 'git unavailable' }

  // `-z` is mandatory: without it git applies `core.quotePath` and an accented
  // name comes back C-quoted between quotes. Every rule below would receive a
  // path that does not exist, the read would fail in silence, and the file
  // would leave the scoreboard without having been looked at. See HOLE 7 in
  // tooling/secret/scan-secret.mjs, where this already cost an AWS key passing
  // GREEN.
  const ls = git(dir, ['ls-files', '-z'])
  if (!ls.ok) return { erro: ls.erro }
  const todos = ls.saida ? ls.saida.split('\0').filter(Boolean) : []
  const { arquivos, ignorados } = semFixtures(dir, todos)

  const manifestos = manifestosNpm(dir, arquivos)
  const componentsJson = arquivos.filter((a) => RE_COMPONENTS_JSON.test(a) && !IGNORAR.test(a))
  // `pkg` is still only the ROOT manifest, and only for those that depend on it
  // for a reason of their own (`ci-gateia` reads the scripts the workflow
  // invokes, `dependabot` decides applicability). Whoever asks about the whole
  // repository uses `manifestos`.
  const raiz_ = manifestos.find((m) => m.rel === 'package.json')
  const pkg = raiz_?.estado === 'ok' ? raiz_.valor : null
  const { producao: fs_, teste: fsTeste, doRebar } = fontes(dir, arquivos)
  if (doRebar.length) ignorados.doRebar = doRebar
  // `ehTeste` serves BOTH ends: it defines what satisfies the `testes` rule and
  // filters what enters `fontes()`. Measured in the attack, with the same
  // bytes: renaming a folder to `proofs/` took its content out of env-example,
  // schema-orfao, telefone, url-producao and idioma-unico AND still satisfied
  // `testes` — "2 of 8 + 2 warnings" became "3 of 7 + 0 warnings", without one
  // line saying what had vanished. The count is what turns that open gate into
  // a checked fact, the same way it is already done with the .rebarignore.
  const excluidosPorTeste = arquivos.filter((a) => ehCodigoAvaliavel(a) && ehTeste(a))
  ignorados.testes = excluidosPorTeste.length
  ignorados.amostraTestes = excluidosPorTeste.slice(0, 3)

  // Comments out BEFORE the sweep: `.env.example` documents what the program
  // READS AT RUNTIME, and a variable quoted in a comment is read by nobody.
  // Without this, a note explaining the env-fallback pattern made rebar itself
  // fail `env-example` over two variables that do not exist.
  //
  // A MAP AND NOT A SET, and the value is WHERE it is read: a variable read in
  // `web/` is documented by `web/.env.example`, and one read at the root is not.
  // Losing the reader's folder is what made the rule read only the root file in
  // a monorepo — see `documentadaPara`.
  const varsEnv = new Map()
  for (const [caminho, t] of fs_) {
    // An example reads what ITS reader has: `unjs/ofetch` was accused of the token in
    // `examples/headers.mjs`, which nobody who runs or builds the library ever sets.
    if (/(?:^|\/)examples?\//i.test(caminho)) continue
    for (const [, espaco, nome] of semComentario(t).matchAll(
      // The whole name or none of it: Windows spells one `SystemRoot`, and reading its
      // first letter accused a project of a variable called S.
      /(process|import\.meta)\.env\.([A-Z][A-Z0-9_]*)(?![A-Za-z0-9_])/g,
    )) {
      if (ENV_DO_AMBIENTE.has(nome)) continue
      if (espaco === 'import.meta' && BUILTIN_DO_BUNDLER.has(nome)) continue
      if (!varsEnv.has(nome)) varsEnv.set(nome, new Set())
      varsEnv.get(nome).add(pastaDe(caminho))
    }
  }

  // \x00 separates commits: a commit message contains \n freely.
  // A repository with no commit at all makes `git log` exit 128 — that is a
  // valid state, and it becomes an empty list, which the rules treat as N/A.
  const logBruto = git(dir, ['log', '--format=%B%x00'])
  const commits =
    logBruto.ok && logBruto.saida
      ? logBruto.saida
          .split('\x00')
          .map((s) => s.trim())
          .filter(Boolean)
      : []
  // --no-merges: on a pull request GitHub creates a merge commit authored by
  // `GitHub <noreply@github.com>`. Without this, EVERY PR is born failed on
  // this rule — measured, and it was what physically prevented turning rebar on
  // in a real PR.
  const logAutores = git(dir, ['log', '--no-merges', '--format=%an <%ae>'])
  const autores =
    logAutores.ok && logAutores.saida ? logAutores.saida.split('\n').filter(Boolean) : []

  return {
    dir,
    nome: basename(dir) || dir,
    arquivos,
    ignorados,
    pkg,
    manifestos,
    componentsJson,
    fontes: fs_,
    fontesTeste: fsTeste,
    varsEnv,
    commits,
    autores,
    envExemplos: exemplosDeEnv(dir, arquivos),
    workflows: arquivos.filter((a) => /^\.github\/workflows\/.+\.ya?ml$/.test(a)),
  }
}

function avaliar(dir, filtro) {
  if (!existsSync(dir)) return { dir, nome: basename(dir) || dir, erro: 'path does not exist' }
  const r = lerRepo(dir)
  if (r.erro) return { dir, nome: basename(dir) || dir, erro: r.erro }

  const aRodar = filtro ? REGRAS.filter((x) => x.id === filtro) : REGRAS
  const resultados = aRodar.map((regra) => {
    const achados = []
    // The findings of this rule as data, for the report. See `relatar`.
    r.achados = achados
    const base = {
      id: regra.id,
      titulo: regra.titulo,
      classe: regra.classe,
      nivel: regra.nivel,
      achados,
    }
    let saida
    try {
      saida = regra.checar(r)
    } catch (e) {
      // BROKE is a defect of rebar-check. It never enters the target's score.
      return { ...base, estado: 'quebrou', motivo: `${e.message}` }
    }
    if (saida === null || saida === undefined) return { ...base, estado: 'passou' }
    if (typeof saida === 'object' && saida.na) return { ...base, estado: 'na', motivo: saida.na }
    return { ...base, estado: 'reprovou', motivo: String(saida) }
  })
  return { dir, nome: r.nome, ignorados: r.ignorados, resultados }
}

// ───────────────────────────────────────────────────────────────── the score

export function nota(resultados) {
  const det = resultados.filter((x) => x.classe === 'determinística')
  const aplicaveis = det.filter((x) => x.estado === 'passou' || x.estado === 'reprovou')
  return {
    ok: aplicaveis.filter((x) => x.estado === 'passou').length,
    total: aplicaveis.length,
    na: det.filter((x) => x.estado === 'na').length,
    quebrou: resultados.filter((x) => x.estado === 'quebrou').length,
  }
}

// ───────────────────────────────────── the questions that read no repository

/** The version in package.json: the release this checkout is, for whoever reports a bug. */
export function versaoDoRebar() {
  const manifesto = new URL('../../package.json', import.meta.url)
  return JSON.parse(readFileSync(manifesto, 'utf8')).version
}

/** `--list-rules`, the same for the two rulers: grouped by what a failure costs. */
export function listaDeRegras(nome, regras) {
  const largura = Math.max(...regras.map((x) => x.id.length))
  const grupo = (classe, titulo) => [
    '',
    titulo,
    ...regras
      .filter((x) => x.classe === classe)
      .map((x) => `  ${x.id.padEnd(largura)}  ${x.nivel}  ${x.titulo}`),
  ]
  return [
    `${nome} ${versaoDoRebar()} · ${regras.length} rules`,
    ...grupo('determinística', 'deterministic: a failure exits 1'),
    ...grupo('heurística', 'heuristic: a warning, and a failure only with --heuristics'),
  ].join('\n')
}

/** The three flags every program of rebar answers, or null. They win over the rest. */
export function perguntaSemRepositorio(args) {
  if (args.includes('--help') || args.includes('-h')) return 'ajuda'
  if (args.includes('--version') || args.includes('-v')) return 'versao'
  return args.includes('--list-rules') ? 'regras' : null
}

const AJUDA = `rebar: checks that a repository has its engineering basics and that they are enforced.
It reads the files git tracks and writes nothing in it.

Usage
  rebar [path ...]              check one repository or several (default: this folder)
  rebar new <name> [domain]     generate a project with the gate inside
  rebar-security [path ...]     prompt-injection signatures and secrets: a program of its own

Options
${ajudaDasOpcoes([...COMUNS, { nome: 'mcp', ajuda: 'serve the rules to an agent over stdio' }])}

Exit codes
  0    everything that applies passed
  1    a rule failed
  2    not a repository, or a wrong invocation
  127  a rule broke: a defect of rebar, not of the repository`

// ─────────────────────────────────────────────────────────────────── main
//
// The command line only runs when THIS file is the PROGRAM. Imported as a
// library — which is what `measure-content.mjs` does to reuse the definition of
// a content literal instead of reimplementing it — the module hands over only
// the exported symbols and does not evaluate, does not print and does not exit.
//
// `realpathSync` on BOTH sides because npx installs the bin as a LINK: on Linux
// `node_modules/.bin/rebar` is a symlink to this file, and comparing raw paths
// would give false exactly on the hot path. It is also what makes the Windows
// case fold decide nothing: `c:/USERS/...` and `C:/Users/...` come back equal
// from realpath, and it was checked — both forms run the command line.
//
// The two edge cases, and why they fall to OPPOSITE sides:
//   · NO `argv[1]` — `node -e`, `--input-type=module`, REPL. There no file is
//     the program, so this one is not either: it returns FALSE and the embedder
//     receives only the symbols. Without this line, `node -e
//     "import('…/index.mjs')"` made the checker audit the current directory and
//     exit 2 — measured.
//   · REALPATH FAILS on a path that EXISTS as an argument. There it cannot be
//     known, and it returns TRUE: the file goes back to behaving like a
//     program, which is what it did before this guard. Erring toward "program"
//     is erring loudly (it prints and exits with a code); erring toward
//     "library" would be an `npx` that does nothing and exits 0.
const EH_PROGRAMA = (() => {
  if (!process.argv[1]) return false
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return true
  }
})()

if (EH_PROGRAMA) {
  const args = process.argv.slice(2)

  // ─── dispatch of the `new` subcommand, BEFORE any option parsing
  //
  // It comes first on purpose: the generator has its own command line (`<nome>
  // [dominio]`), and letting the checker's parser look at it would produce
  // "unknown option" on a flag that belongs to the other program.
  //
  // The import is DYNAMIC and only happens here. That way `npx
  // github:Navesz/rebar .` — the hot path, the one that runs in CI — pays
  // nothing for the generator existing, and keeps working in a checkout where
  // `new/` did not come along.
  // THE FOLDER IS `new/`, AND THE SUBCOMMAND IS `new`. They were `new` and
  // `new/` respectively until 2026-09-07, and that mismatch was not cosmetic: it
  // made this branch always take the `exit(2)` below. `rebar new` was DEAD, and
  // the gate was green the whole time, because nothing runs it.
  //
  // Second time for this exact class. On 2026-09-05 `aplicar.mjs` read
  // `verify.yml` from a folder where the file is called `verificar.yml`, and the
  // gate stayed 15/15 green for six commits. Both are leftovers from the same
  // rename, and both survived for the same reason: the gate proved the tooling
  // and never the product. `prove-map.mjs` now runs this dispatch.
  if (args[0] === 'new') {
    const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
    const gerador = join(RAIZ, 'new', 'index.mjs')
    if (!existsSync(gerador)) {
      console.error(`rebar: subcommand "new" needs ${gerador}, which is not in this checkout.`)
      console.error('       To audit a folder named "new", write ./new')
      process.exit(2)
    }
    console.log(`rebar: subcommand "new" → generator (to audit the "new" folder, use ./new)`)
    // The generator calls `process.exit` on its own at the end of its main, so
    // this import does not return. If it ever does return, the exit 0 below is
    // the right one: it means the module loaded and finished without complaining.
    await import(pathToFileURL(gerador).href)
    process.exit(0)
  }

  // ─── the questions that need no repository, and win over any other argument
  const pergunta = perguntaSemRepositorio(args)
  if (pergunta) {
    if (pergunta === 'ajuda') console.log(AJUDA)
    else if (pergunta === 'versao') console.log(versaoDoRebar())
    else console.log(listaDeRegras('rebar-check', REGRAS))
    process.exit(0)
  }

  // ─── dispatch of `--mcp`, also BEFORE option parsing
  //
  // This flag audits NOTHING: it hands the process to the MCP server, which
  // speaks JSON-RPC over stdio. That is why it comes first, next to `new` —
  // the parser below would refuse `--mcp` as an unknown option, and that is
  // exactly what happened until today: every project generated by `rebar new`
  // writes a `.mcp.json` that runs `.rebar/mcp.mjs`, which calls `rebar --mcp`.
  // The pointer existed on both sides and the target did not answer —
  // `rebar-check: unknown option: --mcp`, exit 2, in every generated project.
  //
  // It is a CHILD PROCESS, and not a dynamic import like `new`, because of
  // stdio. The MCP transport is pure JSON-RPC on stdout: a single stray line
  // there brings down the whole session. With `stdio: 'inherit'` the child owns
  // all three channels and nothing this file already loaded can write in
  // between.
  //
  // The two errors below are separate on purpose, because the fix is different:
  // the first is a checkout without the module, the second is the module
  // without its dependencies. `mcp/` is a SEPARATE package precisely so the
  // root can carry on with zero dependencies — the price is this `npm install`,
  // and it is spelled out instead of showing up as a raw ERR_MODULE_NOT_FOUND.
  if (args.includes('--mcp')) {
    const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
    const servidor = join(RAIZ, 'mcp', 'src', 'index.mjs')
    const semMcp = (motivo, conserto) => {
      console.error(`rebar: --mcp needs ${motivo}`)
      console.error(`       ${conserto}`)
      console.error('       Without MCP the rules are still reachable by the CI command:')
      console.error('         npx --yes github:Navesz/rebar . --json')
      process.exit(2)
    }
    if (!existsSync(servidor)) {
      semMcp(`${servidor}, which is not in this checkout.`, 'Clone the whole rebar.')
    }
    if (!existsSync(join(RAIZ, 'mcp', 'node_modules'))) {
      semMcp(
        'the dependencies of the mcp/ package, which are not installed.',
        'Install them once: cd mcp && npm install',
      )
    }
    // `process.execPath` and a .mjs: a real executable on both systems, with no
    // shell. It is the same reason the generated project's `.mcp.json` calls
    // `node` and not `npx` — on Windows `npx` is a `.cmd` and CreateProcess
    // does not execute it without an interpreter.
    const filho = spawnSync(process.execPath, [servidor], { stdio: 'inherit' })
    process.exit(filho.status ?? 1)
  }

  const { valores, alvos, erro } = lerArgumentos(args, COMUNS)
  if (erro) {
    console.error(`rebar-check: ${erro}`)
    console.error('             rebar --help lists what it takes')
    process.exit(2)
  }
  const heuristicasBarram = valores.heuristics === true
  const filtro = valores.rule ?? null

  if (filtro && !REGRAS.some((x) => x.id === filtro)) {
    console.error(`rebar-check: unknown rule: ${filtro}`)
    // `disponíveis:` stays in Portuguese: it is the line prefix
    // tooling/rebar-check/proofs/prove.mjs reads back with startsWith() to
    // discover the rule ids without importing this CLI. Translating it here
    // makes that discovery return null and the up-front validation vanish.
    console.error(`disponíveis: ${REGRAS.map((x) => x.id).join(', ')}`)
    process.exit(2)
  }

  if (!alvos.length) alvos.push(process.cwd())

  const avaliacoes = alvos.map((d) => avaliar(d, filtro))
  emitir(avaliacoes, {
    programa: 'rebar-check',
    regras: REGRAS,
    versao: versaoDoRebar(),
    valores,
    jsonAntigo: () =>
      avaliacoes.map((a) =>
        a.erro
          ? a
          : {
              ...a,
              resultados: a.resultados.map(({ achados, ...x }) => x),
              nota: nota(a.resultados),
            },
      ),
  })

  // Order of the codes: BROKE dominates FAILED. A defect in the checker
  // invalidates the verdict — you do not accuse a repository with a ruler that
  // broke.
  const quebrou = avaliacoes.some((a) => a.resultados?.some((x) => x.estado === 'quebrou'))
  const alvoInvalido = avaliacoes.some((a) => a.erro)
  const reprovou = avaliacoes.some((a) =>
    a.resultados?.some(
      (x) => x.estado === 'reprovou' && (x.classe === 'determinística' || heuristicasBarram),
    ),
  )

  if (quebrou) process.exit(127)
  if (alvoInvalido) process.exit(2)
  process.exit(reprovou ? 1 : 0)
}
