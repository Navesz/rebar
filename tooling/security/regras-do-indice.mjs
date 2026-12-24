// regras-do-indice — the thirteen rules that read what git tracks, and nothing else.
//
// They look for known prompt-injection signatures: text an agent reads and a reviewer does
// not see, and settings a client obeys by itself. Each one asks its target for an index
// (`injection/leitura.mjs`) and never opens a file, so the same thirteen run over a clone
// and over what a browser downloaded. `index.mjs` puts them after its own four, which do
// open files or start git. Every `checar` names the tables it reads: `mcp/generate.mjs`
// finds the vocabulary of a rule by those names.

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
import { checarHiddenUnicode } from './injection/unicode.mjs'
import { checarUnpinnedExec } from './injection/unpinned-exec.mjs'
import {
  ACOES_DE_AGENTE,
  CAMPOS_DO_EVENTO,
  GATILHOS_DE_FORA,
  checarWorkflowDeAgente,
} from './injection/workflow.mjs'

export const REGRAS_DO_INDICE = [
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
