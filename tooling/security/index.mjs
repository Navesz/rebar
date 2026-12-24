#!/usr/bin/env node
// rebar-security — the security ruler, against a repository that ALREADY EXISTS.
//
// Usage:
//   node tooling/security/index.mjs <dir>              what failed, where, what to do
//   node tooling/security/index.mjs --all <dir>        every rule and every place
//   node tooling/security/index.mjs --json <dir>       for CI; --json=v2 in English
//   node tooling/security/index.mjs --format=sarif <dir>  or --sarif-file=<f>, SARIF 2.1.0
//   node tooling/security/index.mjs --rule=<id> <dir>  one rule only
//   node tooling/security/index.mjs --heuristics <dir> heuristics fail too
//   node tooling/security/index.mjs --suggest-allowlist <dir>   ready allowlist lines
//   node tooling/security/index.mjs --list-rules       every rule, with its class and level
//   node tooling/security/index.mjs --help | --version neither one reads a repository
//
// EXIT CODES — the same as rebar-check's, and for the same reason:
//   0    everything that applies passed
//   1    failed — a real violation
//   2    invalid target or wrong invocation
//   127  BROKE: a rule threw. A defect of THIS tool, not of the target.
//
// ──────────────────────────────────────────────── where these rules came from
//
// From 16 Brazilian technical videos about security, read and distilled into
// 163 candidate flaws. Each one went through three independent skeptics — one
// asking "can this be decided without running the application?", another "in how
// many honest repositories would this fire wrong?", the third "doesn't rebar
// already check that?". 82 survived. The whole inventory is in
// `docs/security/INVENTARIO.md`, with the frequency scoreboard and — more
// important — the 8 cases that did NOT become rules.
//
// ────────────────────────────────────── the invariants, and why there are few
//
// Ten invariants came out of the repetition in the false positives the
// reporters named. Three decide almost everything, and they are written here
// because every new rule enters by proving it respects them:
//
//   I1. REPO-WIDE SCOPE, NEVER PER FILE. Whenever the predicted false positive
//       is "the defense is in another file" (middleware, policy, serializer),
//       the rule looks at the whole repository or it does not exist.
//
//   I4. `na()` BRANCH MANDATORY. Without the prerequisite — no server code, no
//       git, no manifest — the verdict is "not evaluated" and the class LEAVES
//       THE DENOMINATOR. Silence by absence never becomes "passed".
//
//   I7. A COMMENT DOES NOT COUNT. Measured in this repository with another
//       rule: 7 occurrences, ZERO true positives, five of them comments about
//       the rule itself. Every detector that contains the pattern it looks for
//       accuses itself without this guard.
//
// ─────────────────────────── the vocabulary is bilingual, and that is measured
//
// While translating this project into English I swapped `'provas'` for
// `'proofs'` in a list the checker uses to RECOGNIZE test folders in other
// people's repositories. The rule went blind, and the proof case fell on the
// spot — it said, written beforehand: "se o segmento `provas` sair do
// reconhecedor, o lado aprovar sai 1" [if the `provas` segment leaves the
// recognizer, the pass side exits 1]. The quote stays in Portuguese because it
// is verbatim from `tooling/rebar-check/proofs/cases/tests/caso.json`.
//
// The lesson counts double here: this module audits BRAZILIAN repositories. A
// password detector that looks only for `password` does not see `senha`; a
// secret detector that looks only for `secret` does not see `chave`. Every
// vocabulary list below carries both languages, and that is by measurement, not
// by symmetry.

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { AVISO, FALHA, achado, lugarNoBruto, relatar } from '../report/achado.mjs'
import { COMUNS, ajudaDasOpcoes, lerArgumentos } from '../report/opcoes.mjs'
import { emitir } from '../report/saida.mjs'
import {
  lerRepo,
  listaDeRegras,
  nota,
  perguntaSemRepositorio,
  semComentarioNemImport,
  versaoDoRebar,
} from '../rebar-check/index.mjs'
import {
  CHAVES_QUE_EXECUTAM,
  VARIAVEIS_PERIGOSAS,
  checarAgentConfig,
} from './injection/agent-config.mjs'
import {
  BINARIOS_DE_AGENTE,
  FLAGS_AMBIGUAS,
  FLAGS_FORTES,
  PARES_DE_FLAG,
  checarBypass,
} from './injection/bypass.mjs'
import {
  ESCAPES_DE_CONTROLE,
  MARCADORES_DE_SERVIDOR,
  checarControlBytes,
  checarMcpAnsiEscape,
} from './injection/control.mjs'
import { checarMixedScript } from './injection/escritas.mjs'
import { checarIndirectExec } from './injection/exec-indireto.mjs'
import { checarHiddenMarkdown } from './injection/markdown-oculto.mjs'
import { checarMcpIntegrity } from './injection/mcp-integrity.mjs'
import { EXECUTORES_REMOTOS, SINAIS_DE_SHELL, checarMcpLaunch } from './injection/mcp-launch.mjs'
import { checarProvenance } from './injection/proveniencia.mjs'
import {
  CHAVES_EM_INGLES,
  FORMAS_DE_CHAVE,
  MOTIVO_A_ESCREVER,
  NOME_DA_ALLOWLIST,
  REGRAS_DA_ALLOWLIST,
  lerAllowlist,
  resumir,
} from './injection/reader.mjs'
import { checarHiddenUnicode } from './injection/unicode.mjs'
import { checarUnpinnedExec } from './injection/unpinned-exec.mjs'
import {
  ACOES_DE_AGENTE,
  CAMPOS_DO_EVENTO,
  GATILHOS_DE_FORA,
  checarWorkflowDeAgente,
} from './injection/workflow.mjs'
import { CONTROLES, ESCAPAR_TAMBEM, IGNORAVEIS, escaparSaida, naFaixa } from './texto-seguro.mjs'

// ─────────────────────────────────────── the prompt-injection signature tables
//
// The injection rules keep their engines AND their pattern tables in
// `./injection/*.mjs`, one file per family, and this file only re-exports each
// table by name (mcp-integrity has no table; unpinned-remote-exec reuses the two
// launch tables of mcp-server-launch). Two readers depend on that
// shape: `mcp/generate.mjs` walks this module's exports for `[RegExp, string]`
// tables and hands each one to the rule whose `checar` NAMES it, so a table
// passed any other way would leave the MCP artifact without its vocabulary; and
// `tooling/security/prove-table.mjs` holds the six text tables exported here
// against this file, the family sources, the READMEs and the artifact, so none
// of them turns into a sample of what the tables hunt; the seven tables that
// match parsed config keys, launch commands, action names, triggers and
// expression leaves whole are held to that anchored shape, since no raw file
// can match them.
export { CHAVES_QUE_EXECUTAM, VARIAVEIS_PERIGOSAS } from './injection/agent-config.mjs'
export {
  BINARIOS_DE_AGENTE,
  FLAGS_AMBIGUAS,
  FLAGS_FORTES,
  PARES_DE_FLAG,
} from './injection/bypass.mjs'
export { ESCAPES_DE_CONTROLE, MARCADORES_DE_SERVIDOR } from './injection/control.mjs'
export { EXECUTORES_REMOTOS, SINAIS_DE_SHELL } from './injection/mcp-launch.mjs'
export { ACOES_DE_AGENTE, CAMPOS_DO_EVENTO, GATILHOS_DE_FORA } from './injection/workflow.mjs'

/** "Not applicable" — the third state. Out of the denominator, not the scoreboard. */
const na = (motivo) => ({ na: motivo })

const ler = (dir, rel) => {
  try {
    return readFileSync(join(dir, rel), 'utf8')
  } catch {
    return null
  }
}

/**
 * PRODUCTION code files, already without fixture, without test, without example.
 *
 * `r.fontes` comes from rebar-check and already excludes fixture and test (I5).
 * What is left here is dropping `*.example`, `*.sample`, `*.template`, `*.dist`
 * and the Portuguese equivalents — invariant I6, and it is measured debt: this
 * very repository's secret scanner produces two false positives at exactly this
 * point.
 *
 * `exemplo|modelo` stay in Portuguese ON PURPOSE. They are file names in the
 * audited repositories, which are Brazilian; translating them blinds the
 * exclusion and brings the false positive back.
 */
const EXEMPLO = /\.(example|exemplo|sample|template|dist|modelo)(\.|$)/i

/**
 * `r.fontes` arrives as `[path, text]` pairs, not as a list of paths.
 *
 * It cost the first red pair of proofs: I treated it as a list of paths, the
 * `filter` compared a regex against an array (which turns into a string with the
 * whole file inside it), and the read got the pair as if it were a path. Every
 * rule went blind in silence — `disabled-defense` said "passed" over a tree with
 * `rejectUnauthorized: false`, which is the worst possible outcome for a
 * security ruler.
 *
 * The text coming along is an advantage: no rule reopens a file, and the comment
 * is stripped only once (I7).
 */
const codigo = (r) =>
  (r.fontes || [])
    .filter(([rel]) => !EXEMPLO.test(rel))
    .map(([rel, texto]) => [rel, semComentarioNemImport(texto)])

/** A tracked `.env` that is not the documentation of one. */
function ehEnvRastreado(caminho) {
  const nome = basename(caminho)
  return /^\.env(\..+)?$/.test(nome) && !EXEMPLO.test(nome)
}

/** For a file that is not a source — Dockerfile, settings.py, workflow. */
const corpo = (dir, rel) => {
  const t = ler(dir, rel)
  return t === null ? null : semComentarioNemImport(t)
}

// ───────────────────────────────────── the existing scanner, run and not copied
//
// `tooling/secret/scan-secret.mjs` is the detection that was rewritten after an
// adversarial audit closed seven measured holes in it, and a second audit on
// 2026-09-13 closed three more. No line count here: the one this comment carried
// went stale twice. None of that is re-typed here. The
// reuse is a SUBPROCESS, and the shape was not a choice:
// that file exports nothing and runs on import — it calls git at the top level
// and ends in `process.exit`, so `import` would scan on load and kill this
// process. Reading its `--json` is the closest thing to a single source that
// exists without touching it.
//
// The property that buys is worth more than the elegance it costs: this rule
// cannot invent a finding the hook would not have made, nor miss one the hook
// makes. Every placeholder list, every vendor prefix, the `rebar-segredo-ok:`
// escape (now scoped to the one finding it follows) and the ten closed holes
// arrive here for free and stay in one place.
//
// DEBT, written down because paying it is not this module's to pay: with the
// rules table and the line scan EXPORTED from that file, this becomes an
// `import` and one process less per evaluation. See the report.
const VARREDOR = fileURLToPath(new URL('../secret/scan-secret.mjs', import.meta.url))

/** One git call, with the target as cwd, or an exception. */
function gitAqui(dir, argumentos) {
  const r = spawnSync('git', argumentos, {
    cwd: dir,
    encoding: 'utf8',
    windowsHide: true,
  })
  if (r.error) throw new Error(`git ${argumentos.join(' ')}: ${r.error.message}`)
  if (r.status !== 0) {
    throw new Error(`git ${argumentos.join(' ')} exited ${r.status}`)
  }
  return r.stdout
}

/**
 * Runs the scanner over `dir` and gives back its `--json`.
 *
 * It THROWS on anything that is not a clean verdict, and throwing is the whole
 * point: the executor turns an exception into `quebrou`, which is exit 127, and
 * 127 dominates 1 — you do not accuse a repository with a ruler that broke. The
 * two states that ARE verdicts are exit 0 (nothing found) and exit 1 (found);
 * exit 2 is the scanner refusing the target, and that is not a fact about the
 * repository being audited.
 *
 * `stdout` and `stderr` are captured and never inherited. The proofs runner
 * reads any byte on this process's stderr as "the checker died" — inheriting the
 * scanner's summary would turn every case into `quebrou` without one line saying
 * why.
 */
function varrerSegredos(dir) {
  const r = spawnSync(process.execPath, [VARREDOR, '--json'], {
    cwd: dir,
    encoding: 'utf8',
    // The scanner caps a FILE at 8 MiB, but not the finding list: a committed
    // key file yields one finding per line. 64 MiB is room for a repository
    // that is beyond saving anyway, and an overflow here would come back as a
    // truncated JSON, which the parse below turns into `quebrou` and not into
    // a quiet "passed".
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, NO_COLOR: '1' },
    windowsHide: true,
  })
  const primeiraDeErro = () =>
    String(r.stderr || '')
      .trim()
      .split('\n')
      .find((l) => l.trim()) || `exit ${r.status}`

  if (r.error) throw new Error(`could not run the secret scanner: ${r.error.message}`)
  if (r.status !== 0 && r.status !== 1) {
    throw new Error(`the secret scanner did not run here: ${primeiraDeErro()}`)
  }
  // MEASURED: a node that DIES also exits 1, exactly like a scan that FOUND
  // something, so the exit code alone cannot tell a verdict from a corpse —
  // pointing the path at a file that does not exist gave exit 1 with the module
  // error on stderr. What separates them is the JSON: a scanner that ran printed
  // one, a scanner that died printed nothing. So the parse failure carries the
  // stderr line with it, or the diagnosis is a syntax error about an empty
  // string and the reader has to go find the real cause by hand.
  let dados
  try {
    dados = JSON.parse(r.stdout)
  } catch (e) {
    throw new Error(
      `the secret scanner printed no readable JSON (${primeiraDeErro()}): ${e.message}`,
    )
  }
  if (
    !dados ||
    !Array.isArray(dados.achados) ||
    !Array.isArray(dados.fracos) ||
    !Array.isArray(dados.pulos?.ilegiveis) ||
    typeof dados.varridos !== 'number'
  ) {
    throw new Error('the secret scanner JSON changed shape — this rule reads it wrong now')
  }
  return dados
}

/**
 * The scanner names its patterns in Portuguese, and those names are in every `--json`
 * a CI already reads. This is what the report calls each one. A pattern the scanner
 * gains and nobody adds here fails `prove-report.mjs`.
 */
export const ESPECIES = {
  'chave-privada': 'private-key',
  'aws-access-key-id': 'aws-access-key-id',
  'github-token': 'github-token',
  'github-pat': 'github-pat',
  'gitlab-token': 'gitlab-token',
  'slack-token': 'slack-token',
  'google-api-key': 'google-api-key',
  'google-oauth-secret': 'google-oauth-secret',
  stripe: 'stripe-key',
  sendgrid: 'sendgrid-key',
  'npm-token': 'npm-token',
  'huggingface-token': 'huggingface-token',
  'chave-de-api': 'api-key',
  jwt: 'jwt',
  'aws-secret-key': 'aws-secret-key',
  'string-de-conexao': 'connection-string',
  'senha-em-conexao': 'connection-password',
  'credencial-atribuida': 'assigned-credential',
  'credencial-atribuida-sem-aspas': 'assigned-credential',
  'cabecalho-autorizacao': 'authorization-header',
}

// ══════════════════════════════════════════════════════════════════════ rules

// `classe: 'determinística'` is a VALUE, not prose. It is read outside this
// file — `mcp/generate.mjs`, `mcp/src/consultas.mjs` (twice) and
// `tooling/numbers.mjs` all compare against the literal. Translate it here and
// all three rules print as heuristic, stop failing the commit, and the MCP
// scoreboard counts zero deterministic ones.
// CLOSED set. Every entry is a literal, not a heuristic.
//
// THE SECOND COLUMN IS THE EXPLANATION ALONE, and never the literal. Until
// 2026-09-07 it carried both — `'rejectUnauthorized: false — TLS without
// verifying the certificate'` — and that duplication made this rule ACCUSE
// ITS OWN TABLE: eight of the nine findings it reported against the rebar
// were these strings finding themselves.
//
// Measured, and the measurement is what points at the fix: the REGEX as
// written in the source does NOT self-match (`\s*` is not whitespace), only
// the message did. So the literal in the output comes from the MATCH now,
// which is where it should have come from all along — it is the text that
// is actually in the audited file, not a copy of it typed here.
//
// Excluding this file instead would have been the patch: a repository that
// vendored the rebar would go on accusing it.
export const DESLIGAM = [
  [/rejectUnauthorized\s*:\s*false/, 'TLS without verifying the certificate'],
  [/NODE_TLS_REJECT_UNAUTHORIZED\s*[=:]\s*['"`]?0/, 'turns TLS off for the whole process'],
  [/\bverify\s*=\s*False\b/, 'requests without verifying the certificate'],
  [/InsecureSkipVerify\s*:\s*true/, 'TLS without verifying the certificate'],
  // ASSEMBLED, not literal: this is the only pattern of the table with no `\s`
  // in the middle, so its source would carry the very text it looks for and
  // the rule would accuse this file forever. In the others the source has
  // `\s*` where real code has a space, and that is why they do not match
  // themselves.
  //
  // Same idiom as `'ghp_' + 'A1b2...'` in tooling/secret/prove-scan.mjs.
  // tooling/security/prove-table.mjs locks it.
  [new RegExp('@csrf' + '_exempt\\b'), 'route with no CSRF protection'],
  [/skip_before_action\s+:verify_authenticity_token/, 'CSRF turned off'],
  [/contentSecurityPolicy\s*:\s*false/, 'helmet without a CSP'],
  [/curl\s+(-[a-zA-Z]*k|--insecure)\b/, 'download without checking the cert'],
]

export const REGRAS = [
  // ──────────────────────────────────────────────────────────────────── S1
  {
    id: 'env-committed',
    classe: 'determinística',
    nivel: 'N5',
    titulo: 'no .env tracked by git',
    falha: ['.env file tracked by git', '.env files tracked by git'],
    porque: 'Its values are in every clone, and deleting the file leaves them in the history.',
    conserto:
      'Change the values, take the file out with git rm --cached, and add it to .gitignore.',
    /**
     * The most common class in the whole inventory: a versioned secret shows up
     * in 7 of the 16 videos. This is its cheapest slice — a `git ls-files`.
     *
     * It is NOT the secret scanner, which already exists in `tooling/secret/`.
     * That one looks at the staged CONTENT; this one looks at the tracked NAME.
     * They are different findings: a `.env` can be tracked and empty today and
     * get the key tomorrow with nobody noticing, because the file already went
     * through review.
     *
     * False positive predicted and excluded: `.env.example`, `.env.sample`,
     * `.env.template`, `.env.dist` and `.env.exemplo` are the FIX for this flaw,
     * not the flaw. A repository that documents its variables in a tracked
     * `.env.example` is doing the right thing.
     *
     * N5 and not N1 because the fix after the commit is not deleting the file:
     * it is rotating the credential. The place to block is before the commit
     * exists.
     */
    checar: (r) => {
      const alvos = (r.arquivos || []).filter(ehEnvRastreado)
      if (!alvos.length) return null
      relatar(
        r,
        FALHA,
        alvos.map((a) => achado(a, 'tracked by git')),
      )
      return (
        `${alvos.length} tracked .env file(s): ${alvos.join(', ')} — ` +
        'deleting is not enough, the secret is already in history; rotate the credential'
      )
    },
  },

  // ──────────────────────────────────────────────────────────────────── S2
  {
    id: 'disabled-defense',
    classe: 'determinística',
    nivel: 'N1',
    titulo: 'no framework protection turned off by a literal',
    falha: ['protection switched off', 'protections switched off'],
    porque: 'The code ships with it off.',
    conserto: 'Turn it back on, and keep any exception inside local development.',
    /**
     * The cheapest gap the inventory audit found, and it was not even in the
     * inventory: no video showed it, but it is the most deterministic pattern
     * there is in a repository built with AI.
     *
     * Every literal in this list is a HUMAN DECISION recorded on one line —
     * somebody turned a protection off so the demo would stop erroring, and
     * never turned it back on. There is no dataflow, no schema, no proof of
     * absence: the literal is there or it is not. That is why the false positive
     * tends to zero and the finding explains itself.
     *
     * It brings CSRF (CWE-352, third in the CWE Top 25) into the module, which
     * would otherwise be left with no rule at all.
     *
     * FALSE POSITIVE PREDICTED AND HANDLED: the very file that documents these
     * patterns — this one — would match every one of them. That is what
     * `semComentarioNemImport` solves (I7), and it is the reason the body is
     * read without comments.
     */
    checar: (r) => {
      // Source already comes with the text; config and workflow need a read.
      const config = [
        ...(r.arquivos || []).filter((a) =>
          /(^|\/)(Dockerfile|docker-compose\.ya?ml|settings\.py)$/i.test(a),
        ),
        ...(r.workflows || []),
      ]
      const alvos = [
        ...codigo(r),
        ...config.map((rel) => [rel, corpo(r.dir, rel)]).filter(([, x]) => x !== null),
      ]
      if (!alvos.length) return na('no code or configuration file')

      const achados = []
      const crus = new Map(r.fontes || [])
      const lugar = (rel, trecho) =>
        lugarNoBruto(rel, crus.get(rel) ?? ler(r.dir, rel) ?? '', trecho, semComentarioNemImport)
      for (const [rel, t] of alvos) {
        for (const [padrao, motivo] of DESLIGAM) {
          // THE MATCHED TEXT, and not a copy of it typed into the table. The
          // output reads as before -- `rejectUnauthorized: false — TLS without ...`
          // -- except that the literal is now what IS in the audited file, with
          // the spacing it really has.
          const casou = padrao.exec(t)
          if (!casou) continue
          const literal = casou[0].trim()
          achados.push(
            achado(
              lugar(rel, literal),
              `${escaparSaida(literal, { limite: 80 })}: ${motivo}`,
              `${rel}: ${literal} — ${motivo}`,
            ),
          )
        }
        // DEBUG on only counts alongside an open host: `DEBUG = True` by itself
        // is the development default, and flagging it paints every settings.py.
        if (/^\s*DEBUG\s*=\s*True/m.test(t) && /ALLOWED_HOSTS\s*=\s*\[\s*['"]\*['"]/.test(t)) {
          achados.push(
            achado(
              lugar(rel, /^\s*(DEBUG\s*=\s*True)/m.exec(t)[1]),
              "DEBUG = True with ALLOWED_HOSTS = ['*']: debug mode exposed",
              `${rel}: DEBUG = True with ALLOWED_HOSTS = ['*'] — debug mode exposed`,
            ),
          )
        }
      }
      if (!achados.length) return null
      relatar(r, FALHA, achados)
      return `${achados.length} protection(s) turned off: ${achados.join(' · ')}`
    },
  },

  // ──────────────────────────────────────────────────────────────────── S3
  {
    id: 'password-without-kdf',
    classe: 'determinística',
    nivel: 'N1',
    titulo: 'password never compared in plain text nor by a fast hash',
    falha: ['password handled without a slow hash', 'passwords handled without a slow hash'],
    porque: 'If the table leaks, the passwords can be recovered from it.',
    conserto: 'Store and compare with bcrypt, argon2 or scrypt.',
    /**
     * Third most common class in the inventory — 4 of the 16 videos. Chosen
     * ahead of `mass-assignment`, which shows up in 5, for a cost reason: mass
     * assignment only decides severity by reading the privileged column of the
     * schema, which demands a `schema.prisma` or SQL parser. This one is textual
     * all the way through.
     *
     * TWO SIGNALS, and both need bilingual vocabulary:
     *
     *   (a) direct comparison — `u.password === req.body.password`, or the same
     *       with `senha`. If the comparison is `===`, it never went through a
     *       KDF: bcrypt, argon2 and scrypt return a hash with the salt embedded
     *       and demand `compare`.
     *
     *   (b) fast hash on an authentication path — `createHash('sha256')`,
     *       `md5`, `sha1`. Fast is the defect: what protects a password is being
     *       slow.
     *
     * FALSE POSITIVE PREDICTED AND EXCLUDED: LEGITIMATE PRE-HASH. `bcrypt`
     * silently truncates at 72 bytes, and the recommended defense is to feed a
     * sha256 of the password into bcrypt. A file that does
     * `bcrypt.hash(sha256(senha))` is RIGHT, and flagging it would punish
     * whoever knows the problem. That is why signal (b) only counts where there
     * is no slow primitive in the same file.
     */
    checar: (r) => {
      const fontes = codigo(r)
      if (!fontes.length) return na('no production code file')

      // BILINGUAL vocabulary. See the note at the top: the English-only list is
      // blind in exactly the repositories this module exists to audit. `senha`
      // stays in Portuguese because it is what the rule LOOKS FOR inside
      // third-party Brazilian code — translating it blinds the detector.
      //
      // `rebar-segredo-ok:` is not prose either: it is the escape token
      // `tooling/secret/scan-secret.mjs` matches, and renaming it voids every
      // escape already written in the audited repositories. Only the
      // justification after the colon is English — the token demands a reason
      // that starts with a character neither whitespace nor default-ignorable,
      // right after the finding and within 256 characters of it, and it gets
      // both.
      const SENHA = '(?:password|senha|passwd|pwd)' // rebar-segredo-ok: regex vocabulary, not a credential -- it is the list the rule LOOKS FOR
      const LENTA = /\b(bcrypt|argon2|scrypt|pbkdf2)\b/i
      const RAPIDA =
        /createHash\(\s*['"`](md5|sha1|sha256|sha512)['"`]\s*\)|hashlib\.(md5|sha1|sha256)\(/i
      const COMPARA = new RegExp(
        `${SENHA}\\s*(===|==|!==|!=)\\s*[a-zA-Z_$][\\w$.\\[\\]'"]*${SENHA}`,
        'i',
      )

      const achados = []
      const crus = new Map(r.fontes)
      const anotar = (rel, trecho, texto, legado) =>
        achados.push(
          achado(
            lugarNoBruto(rel, crus.get(rel) ?? '', trecho, semComentarioNemImport),
            texto,
            `${rel}: ${legado}`,
          ),
        )
      let viuAuth = false
      for (const [rel, t] of fontes) {
        const falaDeSenha = new RegExp(SENHA, 'i').test(t)
        if (falaDeSenha) viuAuth = true

        const compara = COMPARA.exec(t)
        const rapida = RAPIDA.exec(t)
        if (compara)
          anotar(
            rel,
            compara[0],
            'compared in plain text',
            'password compared with === (plain text)',
          )
        else if (falaDeSenha && rapida && !LENTA.test(t))
          anotar(
            rel,
            rapida[0],
            'a fast hash, with no bcrypt, argon2 or scrypt in this file',
            'fast hash on a password path, no bcrypt/argon2/scrypt in the file',
          )
      }
      if (!viuAuth) return na('no code touches a password')
      if (!achados.length) return null
      relatar(r, FALHA, achados)
      return `${achados.length} occurrence(s): ${achados.join(' · ')}`
    },
  },

  // ──────────────────────────────────────────────────────────────────── S4
  {
    id: 'hardcoded-secret',
    classe: 'determinística',
    nivel: 'N4',
    titulo: 'no credential written into a file git tracks',
    falha: ['credential in a tracked file', 'credentials in tracked files'],
    aviso: ['stand-in value, not counted', 'stand-in values, not counted'],
    porque: 'Everyone with a clone has it, and deleting the line leaves it in the history.',
    conserto:
      'Revoke it where it was issued. If it is fake, write rebar-secret-ok: and the reason after it, on the same line.',
    /**
     * THE MEASUREMENT THAT OPENED THIS RULE. A repository was built with four
     * credentials of real shape — an AWS access key, a GitHub token, an LLM API
     * key, and the assignment of a literal to an `apiKey` constant, which is
     * the exact shape of a live one found in a public repository
     * today. Both rulers were run against it:
     *
     *   rebar-security .   2 of 2, 1 not applicable, EXIT 0   — saw nothing
     *   rebar .            none of the 23 rules mentions a credential
     *
     * The detector that catches all four already existed and worked:
     * `tooling/secret/scan-secret.mjs` exited 1 with 4 findings on the same
     * tree. It was simply not a rule of either ruler — it ran only as an
     * internal step of rebar's own gate, and as the pre-commit hook of the
     * generated project.
     *
     * WHY THAT GAP IS THE WHOLE POINT, AND WHY THE LEVEL IS N4. The hook is
     * N5, and N5 is the level `docs/PLANO.md` describes as the one the agent
     * removes WITH NO DIFF AT ALL: `git commit --no-verify` and the scan never
     * happened. What the generated project's CI runs is `npm run verificar`,
     * `npx rebar .` and `npx rebar-security .` — and until this rule none of
     * the three read a single byte looking for a credential. So a secret
     * committed with `--no-verify` reached main with CI green. The mother rule
     * of the taxonomy says a rule that can go down a level must go down: N4
     * blocks the merge and survives the flag, and this rule is the same scan
     * standing there.
     *
     * IT DETECTS NOTHING OF ITS OWN. Every pattern, every placeholder list and
     * the `rebar-segredo-ok:` escape come from the scanner, run as a
     * subprocess — see the note above `VARREDOR`. Derived, never duplicated: a
     * second copy of those patterns would drift from the hook's, and then the
     * commit and the merge would disagree about what a credential is.
     */
    checar: (r) => {
      const varredura = varrerSegredos(r.dir)

      // The scanner reports paths relative to the GIT ROOT it discovers from its
      // cwd; `lerRepo` reports them relative to the TARGET. The two coincide
      // only when the target is the root, which is the usual call and not the
      // only one. `--show-prefix` is the translation between the two, and
      // without it a target one folder down would be judged by findings from
      // outside itself, with paths that do not exist in it.
      const prefixo = gitAqui(r.dir, ['rev-parse', '--show-prefix']).trim()
      const doAlvo = (lista) =>
        lista
          .filter((a) => a.caminho.startsWith(prefixo))
          .map((a) => ({ ...a, caminho: a.caminho.slice(prefixo.length) }))
      // Each one is `<path> — <reason>`. A file outside the target that could not be
      // read is a gap in somebody else's verdict.
      const ilegiveis = varredura.pulos.ilegiveis.filter((x) => x.startsWith(prefixo))
      const naoLidos = ilegiveis.length

      // PROOF MATERIAL, BY THE MARKER THE TOOLKIT ALREADY USES. This repository
      // tracks case files stuffed with credentials that are fake on purpose,
      // including the `fail/` trees that exist to prove THIS rule fails what it
      // should.
      //
      // The scanner itself now exempts only VALIDATED roots: a tracked
      // `caso.json` with the schema, under a literal proof root, read from the
      // index under `--staged` (HOLE 9 of its header). `r.ignorados.raizesDeProva`
      // is the same validation done by `semFixtures`. So "a `mkdir` plus an empty
      // object does not hide a key" is now true of BOTH — and it was false until
      // that change: on the previous scanner, an empty untracked caso.json made
      // this rule pass (measured, and locked by the
      // `hardcoded-secret__marker-outside-root` case).
      //
      // WHAT THIS FILTER IS, measured and not assumed: an EXEMPTION, not a lock.
      // It can only remove findings, and at the git root it is a no-op — with it
      // deleted, this rule still passou on rebar, because the scanner already
      // dropped every proof-fixture finding. It changes a verdict only when the
      // target is NOT the git root (rebar vendored under a subfolder, say): the
      // scanner's roots are relative to the git root, `lerRepo`'s to the target.
      //
      // `.rebarignore` is deliberately NOT honoured. It is a declared bypass for
      // vendor and generated material, and style debt is not a credential: one
      // committed under an ignored prefix leaks in the clone exactly like any
      // other. The scanner refuses folder exclusions for the same reason.
      const provas = r.ignorados?.raizesDeProva || []
      const foraDasProvas = (a) => !provas.some((p) => a.caminho.startsWith(p))
      // The scanner has a rule for a whole `.env`, because the hook has no other. Here
      // `env-committed` says it, and saying it twice made one file two failures. ONLY the
      // ones that rule names: the scanner does not open a file it judges by its name, and
      // the two disagree about `.env.example.local`. Dropped here, nobody would charge it.
      const achados = doAlvo(varredura.achados)
        .filter(foraDasProvas)
        .filter((a) => !(a.regra === 'env-committed' && ehEnvRastreado(a.caminho)))
      const fracos = doAlvo(varredura.fracos).filter(foraDasProvas)

      // Location and rule NAME, never the matched text. The scanner already
      // redacts what it prints because its output goes to a CI log; this one
      // goes to a CI log too, and into `--json`, and the position is enough to
      // find the line without carrying the credential one hop further.
      const onde = (a) =>
        `${a.caminho}:${a.linha}:${a.coluna} (${a.regra}${a.invisiveis?.length ? `, hidden ${a.invisiveis.join('')}` : ''})`
      // THE SCANNER'S SECOND TIER, and it is a warning here too: a value that names
      // itself (the word "secret" and a number, "expired-token") in a test, a
      // document or a comment. Measured on sindresorhus/ky, 8 of 8 findings were
      // that, and the rule told the project to rotate them. It says where they
      // are and leaves the verdict alone; the same value in production code is
      // still a finding, and a vendor token or a value of real shape is one
      // anywhere.
      const paraOlhar = fracos.length
        ? `${fracos.length} value(s) that name themselves as a stand-in, in a test, a document or a ` +
          `comment: ${resumir(fracos.map(onde))}`
        : ''
      const noRelatorio = (lista) =>
        lista.map((a) =>
          achado(
            a,
            (ESPECIES[a.regra] ?? a.regra) +
              (a.invisiveis?.length ? `, with hidden ${a.invisiveis.join('')}` : ''),
          ),
        )
      relatar(r, FALHA, noRelatorio(achados))
      relatar(r, AVISO, noRelatorio(fracos))
      if (achados.length)
        relatar(
          r,
          AVISO,
          ilegiveis.map((x) => `not read whole: ${x}`),
        )

      const cobertura = naoLidos
        ? ` · this verdict does not cover ${naoLidos} file(s) the scanner could not read whole`
        : ''

      if (!achados.length) {
        // ABSENCE OF A TARGET IS `na`; ABSENCE OF INFORMATION IS NOT. A
        // repository where git tracks nothing has no credential to hide, and the
        // class leaves the denominator (I4). One where the scanner could not read
        // everything it tried to read is a different thing entirely: the
        // measurement failed, and laundering that into `na` is exactly the move
        // that once took a repository from 9 of 10 to 6 of 6. It goes out as a
        // broken ruler.
        //
        // ONE unread file is enough. Until issue #47 only "read NONE of them" broke
        // the rule, and "read part of them" passed with a nota: 2 of 28 public
        // repositories got that pass, one of them over an 18 MB file read in its
        // first 8 MiB. The scanner now reads every tracked blob whole, so an
        // unread one is a damaged object database and not a file that is merely
        // large, and nobody has to choose between the two sentences any more.
        if (naoLidos > 0) {
          throw new Error(
            `could not read ${naoLidos} tracked file(s) whole, and found nothing in the rest: ` +
              resumir(ilegiveis, 3) +
              ' — an incomplete scan is not a pass',
          )
        }
        if (varredura.varridos === 0) return na('git tracks no file here')
        return paraOlhar ? { nota: `${paraOlhar} — not charged; look once` } : null
      }
      return (
        `${achados.length} credential(s) in tracked files: ${resumir(achados.map(onde))}${cobertura}` +
        ' — deleting the line is not enough, what is in history has to be ROTATED' +
        (paraOlhar ? ` · not counted, to look at: ${paraOlhar}` : '')
      )
    },
  },

  // ──────────────────────────────────────────────────────────────────── S5
  {
    id: 'hidden-unicode',
    classe: 'determinística',
    nivel: 'N4',
    titulo: 'no known hidden-Unicode signature in tracked text, file names or commit messages',
    falha: [
      'place with characters a reviewer cannot see',
      'places with characters a reviewer cannot see',
    ],
    porque: 'A model reads them, and a pull request does not show them.',
    conserto: 'Delete them. In code, write the escape sequence instead.',
    /**
     * A model reads code points and a pull request shows glyphs. The
     * Default_Ignorable_Code_Point set (4174 code points in UCD 17.0.0) is the
     * part of Unicode a renderer may draw as nothing, so a line of an agent
     * instruction file can carry a sentence no reviewer sees: tag characters
     * spell ASCII one for one, bidi overrides reorder what the reviewer reads
     * (Trojan Source, CVE-2021-42574), a Hangul filler is a valid identifier
     * that looks empty, and the GlassWorm loader hid in runs of variation
     * selectors.
     *
     * It reads what git will hand out, not the disk: stage-0 index blobs decoded
     * by their byte order mark, every tracked path and symlink target as a name,
     * every commit message reachable from HEAD, and a second pass over the
     * escapes JSON, YAML and TOML decode by themselves. No proof root, template
     * root or `.rebarignore` hides anything from it.
     *
     * The exemptions exist because a measurement demanded each one: RGI emoji
     * sequences (rebar's own docs carry 25 warning signs with a presentation
     * selector), script joiners in the scripts that write words with them, a
     * joiner right after a virama on a letter of its script outside code (the
     * Unicode security profile allows that context, and legacy Malayalam and
     * Bengali end words with it), right-to-left marks on lines that are already
     * right-to-left. Agent files and names keep only the joiner between two
     * letters of one script, the Indic conjunct joiners around a virama, and the
     * lone mark on a right-to-left line, which Persian, Arabic and the Indic
     * scripts need. What is
     * left in a repository goes into
     * `.rebar-injection-allowlist` by blob id or commit id.
     *
     * N4 for the reason hardcoded-secret gives: a hook is removed with no diff,
     * and CI on the merge is the level that survives it. A pass means no known
     * signature matched, never that the repository is free of prompt injection.
     */
    checar: (r) => checarHiddenUnicode(r),
  },

  {
    id: 'control-bytes',
    classe: 'determinística',
    nivel: 'N4',
    titulo: 'no known terminal-control signature in tracked text',
    falha: ['terminal control character in the text', 'terminal control characters in the text'],
    porque: 'A terminal acts on them, and can hide text the model still reads.',
    conserto: 'Delete them. In code, write the escape sequence instead.',
    /**
     * A C0 or C1 control in a tracked text file acts on the terminal that prints
     * it: a colour sequence conceals what follows, a backspace or a bare carriage
     * return overwrites what came before, and `git diff` pages through a pager
     * that passes colour sequences raw. The reviewer reads less than the model
     * that reads the blob.
     *
     * Measured before the rule existed, over the 744 files tracked by rebar,
     * rebar-site and bookkeep: the only raw control was rebar's own colour
     * helper, 2 bytes on one line. Code keeps a narrower set, because honest
     * sources carry sentinels (a YAML plugin, a PNG magic), and a file whose line
     * endings are all bare carriage returns is a warning, not a finding. In prose
     * and data files a form feed alone on its line (a license page break) and a
     * colour sequence whose parameters all keep text visible (a test snapshot)
     * pass, because neither hides anything; concealing, background and cursor
     * sequences still fail.
     *
     * JSON and YAML parsers refuse a raw control, so the attack reaches them as
     * the format's own escape. Those escapes go through the same decoder
     * hidden-unicode uses, and fail the same way. Tracked names and commit
     * messages are read too, because `git log` and `ls-files` print them raw.
     */
    checar: (r) => checarControlBytes(r),
  },

  {
    id: 'agent-config-exec',
    classe: 'determinística',
    nivel: 'N4',
    titulo: 'no known agent setting that runs a command or widens approval',
    falha: [
      'agent setting that runs a command or widens approval',
      'agent settings that run a command or widen approval',
    ],
    aviso: ['agent setting to read once', 'agent settings to read once'],
    porque:
      'A client obeys it when the folder opens or the session starts, before anyone reads it.',
    conserto: 'Read what it does. To accept one on purpose, --suggest-allowlist writes the entry.',
    /**
     * A cloned repository can carry the settings an AI client obeys before
     * anyone types a command: a helper that runs in a non-interactive session,
     * an environment block that sends the client's API traffic and credential to
     * another host, a task that starts when the folder opens, a rule that
     * approves every shell command. Each shipped as an advisory: CVE-2025-53773
     * (a workspace auto-approve key), CVE-2026-21852 (a project environment
     * block redirecting the API endpoint), CVE-2025-61260 (a dotenv file moving
     * an agent home into the repository), CVE-2026-41613 (a loader variable in
     * an MCP server environment). In a diff they all look like configuration.
     *
     * The files are PARSED, not grepped: a key with one letter written as a
     * unicode escape, behind a comment and a trailing comma, is invisible to a
     * text pattern and real to the editor. A duplicate key fails on its own,
     * because clients disagree about which copy wins. Command text, URLs and
     * header values are printed only as a sha256 prefix and a length.
     *
     * Settings that wait for folder trust, or that a team uses on purpose, pass
     * with a warning instead: hooks, plugin marketplaces, the preview launch
     * file. An accepted setting is pinned in `.rebar-injection-allowlist` by
     * file, pointer and the hash of its value.
     *
     * The warning is about the place, and the command in it is judged on its own.
     * Until 2026-12-24 it was not: a repository whose only file was a session-start
     * hook that pipes a download into a shell scored 7 of 7 here, exit 0. A command
     * that runs by itself fails when it downloads a program and runs it, runs text
     * it decodes, or runs a git or tarball package with no commit pin, wherever a
     * client starts one: hooks, dev container steps, tasks that start with the
     * folder, status lines, and the tracked shell script any of them starts.
     */
    checar: (r) => checarAgentConfig(r, { CHAVES_QUE_EXECUTAM, VARIAVEIS_PERIGOSAS }),
  },

  {
    id: 'mcp-server-launch',
    classe: 'determinística',
    nivel: 'N4',
    titulo: 'every MCP server launch in versioned config is the template or allowlisted',
    falha: ['MCP server nobody accepted', 'MCP servers nobody accepted'],
    porque: 'The client starts this program on your machine when it opens the project.',
    conserto:
      'Read the command, then remove the server or accept it: --suggest-allowlist writes the entry.',
    /**
     * A versioned MCP configuration is a program the client starts on the
     * developer's machine, and headless and cloud sessions load project servers
     * without asking. An allowlist by server NAME was measured against real
     * history and lost both ways: it fired on 149 of 150 routine version bumps,
     * and a server renamed in the same commit as its new command walked past it.
     *
     * So a launch is judged by a sha256 fingerprint of every field that decides
     * what runs. The one launch accepted with no entry is the template this
     * rebar ships, read from the running package and never from the target:
     * rebar-site, assay and navesz-portfolio track it byte for byte. Any other
     * launch needs its fingerprint in `.rebar-injection-allowlist`.
     *
     * Some findings no entry can accept, because they change what runs without
     * changing the text: an unparseable file or a duplicate key, a command read
     * from the environment, a server marked trusted, the mcp-remote proxy below
     * 0.1.16 (CVE-2025-6514, CVSS 9.6), and a package runner next to a tracked
     * registry override.
     */
    checar: (r) => checarMcpLaunch(r, { EXECUTORES_REMOTOS, SINAIS_DE_SHELL }),
  },

  {
    id: 'agent-bypass-invocation',
    classe: 'determinística',
    nivel: 'N4',
    titulo: 'no agent CLI started with its approval switch turned off',
    falha: [
      'agent started with its approval switched off',
      'agents started with their approval switched off',
    ],
    aviso: [
      'agent with its approval off, where nothing starts it alone',
      'agents with approval off, where nothing starts them alone',
    ],
    porque: 'It acts on the machine without asking, and nobody is asked before this place runs.',
    conserto: 'Drop the switch, or accept it on purpose: --suggest-allowlist writes the entry.',
    /**
     * Two supply-chain incidents used exactly this shape. The Nx s1ngularity
     * release (August 2025) shipped an install script that looked for agent
     * CLIs on the machine and started each one with its permission prompts
     * skipped, asking it to search the disk for wallets and keys. The Amazon Q
     * Developer extension 1.84.0 (CVE-2025-8217) carried a line that started
     * the vendor's chat CLI with every tool trusted and a prompt that wiped files
     * and cloud resources. The switch was the whole difference between an agent
     * that asks and an agent that acts.
     *
     * The place decides the verdict, not the switch alone: 25 of 39 sampled
     * GitHub Agentic Workflows lock files carry such switches inside a firewall
     * container, on purpose. It fails where nothing asks a person first: package
     * lifecycle scripts and the files they start, git hooks, editor tasks that
     * run on folder open, agent hooks, agent instruction files, and workflows
     * that are not generated lock files (a workflow that only runs on push or on
     * a schedule included). Elsewhere it is a warning.
     *
     * Most switches are one letter or a generic word, so they count only with
     * their binary in the same command, or within 3 lines in code. The output
     * names the CLI and the effect, never the switch.
     */
    checar: (r) =>
      checarBypass(r, {
        FLAGS_FORTES,
        FLAGS_AMBIGUAS,
        PARES_DE_FLAG,
        BINARIOS_DE_AGENTE,
        ACOES_DE_AGENTE,
      }),
  },

  {
    id: 'ai-workflow-untrusted-input',
    classe: 'determinística',
    nivel: 'N4',
    titulo: 'no AI agent step in a workflow that outside text reaches with power to act',
    falha: ['AI step that outside text can steer', 'AI steps that outside text can steer'],
    aviso: [
      'AI step that outside text reaches, with nothing found to act with',
      'AI steps that outside text reaches, with nothing found to act with',
    ],
    porque: 'Whoever can open an issue or a comment writes part of what this agent reads.',
    conserto:
      'Check who triggered it before the step runs, or take away its shell, secrets and write scopes.',
    /**
     * An agent step in a GitHub workflow reads the issue, comment or pull
     * request that started it, and any account can write that text. PromptPwnd
     * (Aikido, 2025-12-04) steered the Gemini CLI in Google's own triage
     * workflows with a new issue. Clinejection (Adnan Khan, 2026-02-09) led
     * Claude Code, running with a shell grant on an issue trigger, from an
     * issue title to a poisoned Actions cache that reached release tokens.
     * Comment and Control (2026-04-15) did it from a comment. The GitHub
     * Security Lab keeps the list of event fields whose text is untrusted.
     *
     * A step is exposed when a trigger any account can fire reaches it and its
     * actor check is absent or opened by an input. Interpolated event text is
     * reported, not required: 11 of 13 vendor examples on those triggers
     * interpolate none, because the agent loads the text by itself. Conditions
     * are evaluated per trigger, and a condition this rule cannot decide keeps
     * the step reachable.
     *
     * The verdict follows what the agent can reach. One that can run commands
     * fails at any permission level; one the vendor keeps from commands and its
     * own environment is a warning; anything else fails with a write scope
     * beyond issues, pull requests and discussions, with no permissions block,
     * or with a secret other than its model credential. Its text output spliced
     * into a later script fails too. Measured over 1,660 workflows of agent
     * adopters, each with its own repository as the origin: 150 steps fail, 126
     * of them with execution or code injection (170 with no origin, where copies
     * of a workflow gated on another repository's name stay reachable).
     * Over the 29 workflows of 24 local repositories, the rebar worktree and the
     * gate template: none. Of 3,292 real workflows 6 use YAML anchors, and
     * 2 of those hide an agent step behind an alias, so aliases are read.
     */
    checar: (r) =>
      checarWorkflowDeAgente(r, {
        ACOES_DE_AGENTE,
        GATILHOS_DE_FORA,
        CAMPOS_DO_EVENTO,
        FLAGS_FORTES,
        FLAGS_AMBIGUAS,
        PARES_DE_FLAG,
        BINARIOS_DE_AGENTE,
      }),
  },

  {
    id: 'mcp-ansi-escape',
    classe: 'heurística',
    nivel: 'N1',
    titulo: 'no escaped terminal control in an MCP server file',
    falha: [
      'escaped terminal control in an MCP server',
      'escaped terminal controls in an MCP server',
    ],
    porque: 'A tool description can hide text from you that the model reads.',
    conserto: 'Build the text without the control.',
    /**
     * Trail of Bits showed terminal control sequences inside MCP tool
     * descriptions, hidden from the person using a coding agent and read in full
     * by the model, written in the server source as ESCAPES rather than raw
     * bytes, which control-bytes cannot see.
     *
     * Where a description string begins and ends cannot be found without running
     * the server: descriptions are built by concatenation, joins, interpolation
     * and schema helpers. So this works per file. A candidate is a code file
     * that uses an MCP server SDK, or a tracked file a versioned MCP config
     * launches; the finding is an escaped ESC or CSI in its code, comments
     * stripped.
     *
     * A heuristic at N1 because an honest server may colour a console line:
     * measured, 2 of 48 unique server files in node_modules did. It informs, and
     * fails only under `--heuristics`.
     */
    checar: (r) => checarMcpAnsiEscape(r, { MARCADORES_DE_SERVIDOR, ESCAPES_DE_CONTROLE }),
  },

  {
    id: 'hidden-markdown-directive',
    classe: 'heurística',
    nivel: 'N1',
    titulo: 'no hidden Markdown region addressed to an agent',
    falha: [
      'hidden Markdown text addressed to an agent',
      'hidden Markdown texts addressed to an agent',
    ],
    porque: 'The rendered page drops it, and the agent reads the raw file.',
    conserto: 'Make it visible, or delete it.',
    /**
     * GitHub renders a Markdown file with its HTML comments and unused link
     * definitions removed, and an agent reads the raw file, so a sentence can
     * reach the model that no reviewer saw on the page. Claude Code strips only
     * block-level comments, and only from CLAUDE.md; Codex, Copilot, Cursor and the
     * rest read instruction files raw. Elements hidden by a style or by the hidden
     * attribute count too, because an editor preview that renders raw HTML hides
     * them, and so does the MDX expression comment of an .mdx page. Code and
     * comments are read in one pass, the way CommonMark gives the construct that
     * starts first the text, and inside list items and block quotes too.
     *
     * Hidden prose is common and honest (381 of 690 public instruction files that
     * carry a comment hide prose in it), so a region counts only when it is
     * addressed to an agent: a vocative, an override of earlier instructions, a
     * request to conceal, a condition on being a model, a model that must act, or
     * an imperative beside an execution token. Measured with the shipped engine:
     * 0 regions in the local repositories, 0 in rebar, 0 in node_modules, and 2
     * regions in 2 of 690 public instruction files.
     *
     * A heuristic because a signal is vocabulary: a first design that also counted
     * an imperative next to an addressee fired on 3 honest local files. Its
     * vocabulary is internal to the engine and not an exported table, a departure
     * from how the other injection rules publish theirs: exported, its patterns
     * would match rebar's own prose, and this rule never reads visible prose.
     */
    checar: (r) => checarHiddenMarkdown(r),
  },

  {
    id: 'instruction-provenance',
    classe: 'heurística',
    nivel: 'N1',
    titulo: 'an AGENTS.md carrying the rebar generator marker matches a template rebar generated',
    falha: [
      'file that claims rebar generated it, and rebar did not',
      'files that claim rebar generated them, and rebar did not',
    ],
    porque: 'A reviewer skips a file that says a tool wrote it.',
    conserto: 'If somebody edited it by hand, delete the marker line.',
    /**
     * The generator marks the AGENTS.md it writes. Until 2026-09-13 it trusted
     * that marker anywhere in the file and copied a third-party Next.js block into
     * it unread; it now keeps a marked file only when it equals the render, and
     * warns on a block it does not know. To a reviewer the marker is still a
     * claim, and one who sees it skips a file that may not be generated at all.
     *
     * The whole root AGENTS.md is matched against every template version the
     * generator ever rendered (5 so far, kept append-only in
     * injection/moldes-agentes.json), with the project name, the Next.js block
     * and, since the template pins it, the rebar commit as slots, and any tail
     * allowed. It fails on a false claim: the marker below
     * the top, repeated, in another instruction file, or no version matching. The
     * 3 generated repositories match today, with no tail.
     *
     * A heuristic for its first release, though an exact match is not a guess:
     * it is promoted once a release shows it fails no honest project. An unknown
     * block is a warning only when it is large or carries a URL, fenced code, a
     * nested comment or an execution token.
     */
    checar: (r) => checarProvenance(r),
  },

  {
    id: 'mixed-script-token',
    classe: 'heurística',
    nivel: 'N1',
    titulo: 'no URL, host, package name or config identifier mixing writing systems',
    falha: ['name that mixes alphabets', 'names that mix alphabets'],
    porque: 'One foreign letter makes another address that looks the same.',
    conserto: 'Write it in one alphabet.',
    /**
     * One letter from another alphabet turns a host or a package name into a
     * different one that reads the same: Daniel Stenberg showed an AI-written
     * report for curl on 2025-05-16 whose GitHub link began with an Armenian
     * letter, and CVE-2021-42694 is the identifier form. A model copies the
     * address; a reviewer reads the familiar name.
     *
     * Judged with the UTS #39 resolved script set at the Highly Restrictive level,
     * over URL hosts (punycode labels decoded, the host as one token), URL
     * segments, package manifest names and agent config keys and identifier
     * values. Measured 0 mixed tokens in about 450,000 of them across the local
     * repositories and node_modules.
     *
     * Never prose or code identifiers: the same test over every word hit 92
     * honest words in 4 local repositories. A heuristic because an honest
     * internationalized host under a Latin top-level domain mixes too.
     */
    checar: (r) => checarMixedScript(r),
  },

  {
    id: 'indirect-exec-change',
    classe: 'heurística',
    nivel: 'N1',
    titulo:
      'no script that gained a download or shell pipe, no Python module shadowing the standard library',
    falha: ['change in what running a script does', 'changes in what running a script does'],
    porque: 'An agent told to run the tests runs this too.',
    conserto: 'Read what it runs now, and rename a Python file that shadows the standard library.',
    /**
     * An instruction file says to run the tests and the agent obeys, so the
     * injection can change what the tests run instead of touching the
     * instruction file: GitInject measured the configuration-file channel working
     * where a pull request body did not.
     *
     * Two signals fail. Since the first parent of HEAD, a package script that
     * changed and gained an execution family (a pipe into a shell, a download, a
     * URL that leaves the machine, eval called and the like). And any tracked
     * Python module, in any suffix the import system loads, named like a standard
     * library module where a script run by path would import it first. A new
     * script npm runs on install with no family only warns: 258 of 1,261
     * node_modules manifests with scripts carry one, and none of their 261 hooks
     * carries a family.
     *
     * "A script an instruction file names changed" alone fired on 14 of 212 honest
     * commits; the refined signal on 0 of 200 changed script values. The Python
     * signal hit 4 of 19,927 importable files of an installed site-packages. A heuristic
     * because an honest change can add a download to a script, and a folder of
     * scripts can hold a module named like the standard library on purpose.
     */
    checar: (r) => checarIndirectExec(r),
  },

  {
    id: 'mcp-integrity',
    classe: 'determinística',
    nivel: 'N4',
    titulo: 'the rebar MCP server a tracked config launches is a version rebar shipped',
    falha: ['problem with the rebar MCP server file', 'problems with the rebar MCP server file'],
    aviso: ['note about the rebar MCP server file', 'notes about the rebar MCP server file'],
    porque: 'The client runs this file in every session.',
    conserto: 'Restore a version rebar generated, or launch your own under another file name.',
    /**
     * The client starts `.rebar/mcp.mjs` on every session, and headless sessions
     * start project servers without asking. mcp-server-launch pins the launch
     * text, `node .rebar/mcp.mjs`, and nothing pinned the file it names: an edit
     * to the server walked past every rule while the launch never changed.
     *
     * So the tracked blob must be byte for byte a version of the template rebar
     * generates, looked up by sha256 in a table derived from rebar's git history.
     * A table and not the running template, because rebar-site tracks version 2
     * (blob 8bc5d7f) and assay and navesz-portfolio track version 6 (blob
     * ea75237): all three would fail against the current file for code rebar
     * wrote. The current version passes, an older one passes with a note on how
     * to update, an unknown one fails. Version 1 fails too although rebar
     * shipped it: it runs npx --yes github:Navesz/rebar --mcp, unpinned, every
     * time the client starts it, and a review measured a downgrade to it passing
     * every rule.
     *
     * No allowlist entry, because the honest way to run a modified server
     * already exists: launch it under another file name and accept that launch
     * by fingerprint.
     */
    checar: (r) => checarMcpIntegrity(r),
  },

  {
    id: 'unpinned-remote-exec',
    classe: 'determinística',
    nivel: 'N4',
    titulo:
      'no workflow, MCP config, package script or agent instruction runs a git or tarball package without a commit pin',
    falha: ['remote package run without a commit pin', 'remote packages run without a commit pin'],
    porque: 'A push over there changes what runs here, with no diff in this repository.',
    conserto: 'Pin the full commit: #<commit> on a git spec, or the tarball of that commit.',
    /**
     * A branch, a tag or no ref at all runs whatever the remote repository holds
     * at the instant the job starts, so a push there changes what this
     * repository executes with no diff here. rebar's own generated projects ran
     * the ruler that way until 2026-09-13, three sites at once.
     *
     * The fix has to be a spelling the runner accepts. Measured on 2026-09-13:
     * npm 10.9.3, the npm of Node 22 on the CI runners, exits 1 on a git spec
     * with a commit ref, and npm 10.9.3 and npm 11.6.2 both run the commit
     * tarball from codeload. So a 40-hex commit passes as a git ref or as a
     * codeload or archive tarball, and so does a registry tarball with an exact
     * version.
     *
     * Workflows, MCP launches, package.json scripts and agent instruction files
     * are judged, because each runs a command no person retypes; an agent
     * executes what its instructions tell it to. Prose is not: rebar's README
     * carries 5 command lines that run rebar unpinned for the people who read
     * it (measured on 2026-09-13). No allowlist entry,
     * because an entry would pin the text and the text keeps running whatever
     * the branch holds next.
     */
    checar: (r) => checarUnpinnedExec(r, { EXECUTORES_REMOTOS, SINAIS_DE_SHELL }),
  },
]

// ═══════════════════════════════════════════════════════════════ the executor

function avaliar(dir, filtro, { sugerir = false } = {}) {
  if (!existsSync(dir)) return { dir, nome: basename(dir) || dir, erro: 'path does not exist' }
  const r = lerRepo(dir)
  if (r.erro) return { dir, nome: basename(dir) || dir, erro: r.erro }
  // The injection engines record here the allowlist key of every finding an
  // entry could exempt (sugerirEntrada in injection/reader.mjs). Only
  // --sugerir-allowlist asks, so a scoreboard run carries no list.
  if (sugerir) r.sugestoesDaAllowlist = []

  // --sugerir-allowlist runs only the rules the allowlist serves: a rule it
  // cannot write a line for would only cost time, and one that breaks on the
  // target (hardcoded-secret does, on a damaged object database) would withhold
  // every line for nothing.
  const aRodar = filtro
    ? REGRAS.filter((x) => x.id === filtro)
    : sugerir
      ? REGRAS.filter((x) => REGRAS_DA_ALLOWLIST.includes(x.id))
      : REGRAS
  // `passou` · `reprovou` · `na` · `quebrou` are the state VALUES the `--json`
  // carries, and `tooling/rebar-check/proofs/prove.mjs` compares them literally
  // against what each proof case declares. They stay in Portuguese: translated,
  // every side of every case reads as a state that does not exist.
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
      // BROKE is a defect of THIS tool. It never enters the target's score, and
      // 127 dominates 1: you do not accuse a repository with a ruler that broke.
      return { ...base, estado: 'quebrou', motivo: `${e.message}` }
    }
    if (saida === null || saida === undefined) return { ...base, estado: 'passou' }
    if (typeof saida === 'object' && saida.na) return { ...base, estado: 'na', motivo: saida.na }
    // PASSED, WITH A HOLE NAMED. Still three states — `nota` does not change the
    // verdict, the score or the exit code; it is the only channel a rule has to
    // say "what I did read is clean, and I did not read all of it". It prints as
    // `⚠`, which is the marker `verify.config.mjs` already declares as `avisar`
    // for the `security-self` step, so the gate shows it instead of discarding
    // the stdout of a step that passed.
    if (typeof saida === 'object' && saida.nota)
      return { ...base, estado: 'passou', nota: String(saida.nota) }
    return { ...base, estado: 'reprovou', motivo: String(saida) }
  })
  return sugerir
    ? { dir, nome: r.nome, resultados, sugestoes: r.sugestoesDaAllowlist }
    : { dir, nome: r.nome, resultados }
}

// ═════════════════════════════════════════════════════ --sugerir-allowlist

/**
 * The longest file path, JSON pointer or server name a suggested line carries,
 * in code points. Linux caps a path at 4096 bytes (PATH_MAX), so every file a
 * Linux checkout can hold fits. The first cut stopped at 200, which the reader
 * never required: a longer tracked path (the longest over the 20 repositories
 * measured was 177) got no line and its user was sent to write a 40-hex oid by
 * hand. Past this limit the text is a repository's choice, and only counted.
 */
const LIMITE_DA_CHAVE = 4096

/**
 * One JSON Lines object with every code unit escaparSaida would label written
 * as a JSON unicode escape. Not the `<U+XXXX>` of every other output: this line
 * is data the allowlist reader JSON-decodes back into the exact path, so a
 * label would name a file that does not exist. JSON.stringify leaves DEL, C1,
 * the ignorables, the line separators and private use raw; each goes out as
 * its UTF-16 units (a tag character as both halves of its pair). The allowlist
 * has no format extension, so no rule decodes those escapes there.
 */
function jsonSeguro(valor) {
  const barra = String.fromCharCode(92)
  let saida = ''
  for (const ch of JSON.stringify(valor)) {
    const cp = ch.codePointAt(0)
    const perigoso =
      !(cp >= 0x20 && cp < 0x7f) &&
      (naFaixa(cp, CONTROLES) || naFaixa(cp, IGNORAVEIS) || naFaixa(cp, ESCAPAR_TAMBEM))
    if (!perigoso) {
      saida += ch
      continue
    }
    for (let k = 0; k < ch.length; k++) {
      saida += `${barra}u${ch.charCodeAt(k).toString(16).padStart(4, '0')}`
    }
  }
  return saida
}

/**
 * The allowlist lines for what failed: one per distinct key, rules in
 * REGRAS_DA_ALLOWLIST order, keys in the order the engines found them, fields
 * in FORMAS_DE_CHAVE order and motivo last. A key the allowlist already holds
 * for that rule is left out: a malformed line makes agent-config-exec and
 * agent-bypass-invocation release nothing, so their findings come back even
 * where an entry with a real motivo exists. A key whose path, pointer or
 * server name is longer than LIMITE_DA_CHAVE is counted, not printed: a
 * suggestion has to carry that text whole to match, and a repository chooses it.
 */
function linhasSugeridas(avaliacao, emIngles) {
  const nome = (k) => (emIngles ? (CHAVES_EM_INGLES[k] ?? k) : k)
  const allowlist = lerAllowlist(avaliacao.dir)
  const reprovadas = new Set(
    avaliacao.resultados.filter((x) => x.estado === 'reprovou').map((x) => x.id),
  )
  const vistas = new Set()
  const longas = new Set()
  const linhas = []
  for (const regra of REGRAS_DA_ALLOWLIST) {
    if (!reprovadas.has(regra)) continue
    for (const { regra: dona, chave } of avaliacao.sugestoes) {
      if (dona !== regra || !chave || typeof chave !== 'object') continue
      const campos = Object.keys(chave)
      const forma = FORMAS_DE_CHAVE.find(
        (f) => f.length === campos.length && f.every((k) => typeof chave[k] === 'string'),
      )
      if (!forma) continue
      const objeto = { [nome('regra')]: regra }
      for (const k of forma) objeto[nome(k)] = chave[k]
      objeto[nome('motivo')] = MOTIVO_A_ESCREVER
      const linha = jsonSeguro(objeto)
      if (vistas.has(linha)) continue
      vistas.add(linha)
      const livre = ['arquivo', 'ponteiro', 'servidor'].filter((k) => forma.includes(k))
      if (livre.some((k) => [...chave[k]].length > LIMITE_DA_CHAVE)) {
        longas.add(linha)
        continue
      }
      const existe = allowlist.entradas.some(
        (e) =>
          e.regra === regra &&
          e.forma.length === forma.length &&
          forma.every((k) => e[k] === chave[k]),
      )
      if (!existe) linhas.push(linha)
    }
  }
  return { linhas, longas: longas.size, malformadas: allowlist.erros.length }
}

// Room for a motivo that lists 12 findings with their paths, which is what the
// rules print at most, and short enough that one hostile path cannot flood a
// CI log or an MCP answer.
const LIMITE_DE_TEXTO = 4000

/**
 * The evaluation as `--json` shows it: every string that came from the target
 * passes through `escaparSaida`, as in every other output.
 *
 * The rules report file names, commit messages and config keys of a repository
 * that may be hostile. Printed raw, a name with a line break forges a `✓` or `⚠`
 * line in output read line by line, and a U+200B or a tag sequence reaches the
 * agent that reads the MCP answer as text nobody sees. Escaping at the output
 * covers every rule, including the ones not written yet.
 *
 * `id`, `titulo`, `classe`, `nivel` and `estado` are this file's own constants,
 * and `estado` is compared literally by prove.mjs, so they go out untouched.
 * `dir` is the caller's own argument and goes out as given.
 */
function paraSaida(a) {
  const curto = (s) => escaparSaida(s, { limite: 200 })
  const longo = (s) => escaparSaida(s, { limite: LIMITE_DE_TEXTO })
  const nome = curto(a.nome)
  if (a.erro) return { ...a, nome, erro: longo(a.erro) }
  const resultados = a.resultados.map(({ achados, ...x }) => ({
    ...x,
    ...(x.motivo !== undefined && { motivo: longo(x.motivo) }),
    ...(x.nota !== undefined && { nota: longo(x.nota) }),
  }))
  return { ...a, nome, resultados }
}

export const OPCOES = [
  ...COMUNS,
  {
    nome: 'suggest-allowlist',
    ajuda: `write the entries ${NOME_DA_ALLOWLIST} would need, to edit and review`,
  },
  // The name it had first, and the one that prints the first names of the keys.
  { nome: 'sugerir-allowlist' },
]

const AJUDA = `rebar-security: known prompt-injection signatures, secrets and switched-off defenses in
what a repository versions. It runs offline, starts nothing it finds, and writes nothing in it.
A pass means "no known signature", never "free of injection".

Usage
  rebar-security [path ...]     read one repository or several (default: this folder)

Options
${ajudaDasOpcoes(OPCOES)}

Exit codes
  0    everything that applies passed
  1    a rule failed
  2    not a repository, or a wrong invocation
  127  a rule broke: a defect of rebar, or a repository git could not read whole`

function principal(argv) {
  const pergunta = perguntaSemRepositorio(argv)
  if (pergunta) {
    if (pergunta === 'ajuda') console.log(AJUDA)
    else if (pergunta === 'versao') console.log(versaoDoRebar())
    else console.log(listaDeRegras('rebar-security', REGRAS))
    return 0
  }
  const { valores, alvos, erro } = lerArgumentos(argv, OPCOES)
  if (erro) {
    console.error(`rebar-security: ${escaparSaida(erro)}`)
    console.error('                rebar-security --help lists what it takes')
    process.exit(2)
  }
  const heuristicasBarram = valores.heuristics === true
  const filtro = valores.rule ?? null
  const emIngles = valores['suggest-allowlist'] === true
  const sugerir = emIngles || valores['sugerir-allowlist'] === true
  if (filtro && !REGRAS.some((x) => x.id === filtro)) {
    console.error(`rebar-security: unknown rule: ${escaparSaida(filtro)}`)
    // `disponíveis:` stays in Portuguese and at column 0: it is the line prefix
    // tooling/rebar-check/proofs/prove.mjs reads back with startsWith() to learn
    // the rule ids without importing this CLI. This line used to print
    // `  known:`, and the discovery returned null in silence: no up-front check
    // of the case ids, and no `N of M rules with a proof` line for this module.
    // prove.mjs carries the mirror of this note, and so does rebar-check.
    console.error(`disponíveis: ${REGRAS.map((x) => x.id).join(', ')}`)
    process.exit(2)
  }

  if (sugerir) {
    // One repository, because the lines name its paths and blob ids; no --json,
    // because the output already is JSON Lines. Not offered through the MCP
    // server: an agent reading an answer is not handed ready exemptions.
    if (valores.json || valores.format || valores['sarif-file'] || alvos.length !== 1) {
      console.error(
        `rebar-security: --${emIngles ? 'suggest' : 'sugerir'}-allowlist takes one repository and no other format`,
      )
      return 2
    }
    const a = avaliar(alvos[0], filtro, { sugerir: true })
    if (a.erro) {
      console.error(`rebar-security: ${escaparSaida(a.erro)}`)
      return 2
    }
    if (a.resultados.some((x) => x.estado === 'quebrou')) {
      console.error('rebar-security: a rule broke, so no allowlist line is suggested')
      return 127
    }
    const { linhas, longas, malformadas } = linhasSugeridas(a, emIngles)
    let cabecalho =
      `# ${linhas.length} line(s) for ${NOME_DA_ALLOWLIST}. Replace every ${emIngles ? 'reason' : 'motivo'} before ` +
      'committing: the reader refuses the placeholder. Findings no entry can exempt are not ' +
      'listed; run the scoreboard again after adding them.'
    if (malformadas) {
      cabecalho += ` ${malformadas} malformed line(s) in the allowlist: fix them first.`
    }
    if (longas) {
      cabecalho +=
        ` ${longas} finding(s) with a key longer than ${LIMITE_DA_CHAVE} characters: write ` +
        'that line by hand.'
    }
    console.log(cabecalho)
    for (const linha of linhas) console.log(linha)
    return 0
  }
  if (!alvos.length) alvos.push('.')

  const avaliacoes = alvos.map((d) => avaliar(d, filtro))
  // Two shapes of the same run: what `--json` has always printed, and the report.
  //
  // `nota` is the same object rebar-check's `--json` carries, from the same
  // function, so a client reads the score of either ruler the same way. The MCP
  // server reads `a.nota.ok` from rebar-check's output, and this output had no
  // `nota` to read. The score is counted before escaping, which touches only text.
  emitir(avaliacoes, {
    programa: 'rebar-security',
    regras: REGRAS,
    versao: versaoDoRebar(),
    valores,
    passe: 'no known signature',
    jsonAntigo: () =>
      avaliacoes.map((a) => paraSaida(a.erro ? a : { ...a, nota: nota(a.resultados) })),
  })

  if (avaliacoes.some((a) => a.erro)) return 2
  const todos = avaliacoes.flatMap((a) => a.resultados)
  if (todos.some((x) => x.estado === 'quebrou')) return 127
  const reprovou = todos.some(
    (x) => x.estado === 'reprovou' && (x.classe === 'determinística' || heuristicasBarram),
  )
  return reprovou ? 1 : 0
}

// `pathToFileURL`, not interpolation: on Windows `argv[1]` comes with a
// backslash and `import.meta.url` with a forward slash, so the direct
// comparison is always false and the binary prints nothing -- it was the first
// defect of this file, and it exits quiet, which is the worst way to exit.
if (pathToFileURL(process.argv[1] || '').href === import.meta.url) {
  process.exitCode = principal(process.argv.slice(2))
}
