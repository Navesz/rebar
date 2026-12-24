# Changelog

What changed, and what it does to a repository that was passing. The bump is read
from the consumer's side, not from the size of the diff — the rule is in
[`CONTRIBUTING.md`](CONTRIBUTING.md).

Counts are not written here on purpose: the numbers that belong to this tree live
in the READMEs and in `docs/`, where `node tooling/numbers.mjs` keeps them
honest. A number copied into a changelog is a number nothing regenerates.

## [0.3.1] — 2026-12-24

The front page answers one question: is this repository safe to open with an AI agent? No
rule moved, and no verdict with it.

- **The READMEs** open with a catch: one file as a person sees it and as an agent reads it,
  drawn from a run of `rebar-security` in a wide and a narrow shape. The `scoreboard` step
  fails when a drawing no longer matches the run.
- They say to run the scan **from outside the folder**. npm obeys the `.npmrc` of the folder
  it starts in, and in a repository somebody else wrote that file is theirs.
- **On Windows, a `git.exe` committed to a repository ran when either ruler read it.** Windows
  looks in the current folder before `PATH`, and git was started in the audited one. The rulers
  switch that search off. Measured with a harmless program in its place.
- The gate, the proofs, the generator and the origin of the project moved to
  [`docs/HOW-IT-WORKS.md`](docs/HOW-IT-WORKS.md), in the same three languages. `ESTADO.md` moved
  to [`docs/ESTADO.md`](docs/ESTADO.md): a link to it at the root is broken now.
- In a SARIF file, the help of a rule leads to the page that explains it. It pointed at a
  heading of the README, the same one for both rulers.
- The README said that `unpinned-remote-exec` fails an unpinned `uses:`. It does not read
  `uses:`, and the sentence is gone.
- The `links` step of the gate also checks pictures, anchors into Markdown, HTML attributes
  and the link around a badge, and holds each translation to the parts of its original.
- A number at the start of a line broke the page: GitHub printed the rest of that line raw, a
  link as its source. It was so in the README, in the three languages, and the `numbers` step
  let it through. It refuses one now.

## [0.3.0] — 2026-12-24

The prompt-injection rules run in a browser. The command line gives the same `--json`, byte
for byte, over ky, llm, claude-code-action, two hostile samples and rebar itself, and the
same verdicts over the 20 repositories of the corpus. Two shapes that nothing there has can
fail now, below.

- **`rebar/web`** scans a public GitHub repository, or files a page already has, with the
  thirteen rules that read what git tracks. It needs no server, no login and no dependency.
  The answer never says a repository is fine: it says what was read, what was found, what was
  not read and which rules did not run.
  [`tooling/security/web`](tooling/security/web/README.md) documents it.
- The engines no longer import anything of Node. Reading a clone stayed in
  `injection/reader.mjs`; the rest moved to `injection/leitura.mjs`, and the rule list of the
  thirteen to `regras-do-indice.mjs`.

**Can turn green into red**

- **`agent-config-exec`** counts the work of an `autoApprove` expression before it runs it,
  and one that needs more than a million steps on a line of twelve characters is judged
  broad. It used to run it for 200 ms and stop the clock, so a slow machine could fail an
  honest key and a fast one could pass a key built to stall.
- **All thirteen rules of the index**: links between folders that show more than 100,000
  paths are exit 127, a broken measurement. Ten small folders that link to each other used
  to take all the memory there was.

**Can only turn red into green**

- **`agent-bypass-invocation`**, **`unpinned-remote-exec`**, **`mcp-server-launch`**,
  **`ai-workflow-untrusted-input`**, **`hidden-unicode`** and **`control-bytes`** took time with
  the square of the length on text written for it, or broke on it: 3 s on a hook of 20,000
  spaces, 22 s on a line of 40,000 code spans, exit 127 on a command of 150,000 words.

## [0.2.1] — 2026-12-24

Output a person can act on, and the false alarms that the first run over 20 public
repositories found. Nothing that passed can fail.

**The report is new.** What failed comes first: one place per line, as `path:line:column`,
five per rule, with why it matters and what to do. Then what is worth one look, and the
verdict on the last line. `--all` shows every rule and every place. The text of the old
scoreboard is gone; a job that parsed it should read `--json`, whose shape did not change.

- **`--format=sarif`** and **`--sarif-file=<file>`** write SARIF 2.1.0, and the Action has
  a `sarif-file` input. Inside a GitHub workflow the findings are also annotations on the
  diff, ten errors and ten warnings per ruler, every rule once before any rule twice.
- **`--json=v2`** has English names and every finding on its own. `--json` is what it was.
- The report names secret kinds in English. The allowlist takes English keys (`rule`,
  `reason`, `file`, `pointer`, `server`) beside the first ones, `rebar-secret-ok:` means
  the same as `rebar-segredo-ok:`, and `--suggest-allowlist` writes the entries in English.
- A name somebody gave a tracked file cannot become a command in a GitHub log.
- An option with a letter too many (`--jsonx`) is refused. It used to be read as `--json`.
- `package.json` lists what the package is. `npx github:Navesz/rebar` installs 76 files
  and not 763. `tooling/package/build.mjs` builds the npm package, which is not published.

**Can only turn red into green**

- **`hardcoded-secret`**: an expression with no quotes in a language where text has them, such
  as a Terraform reference or a call to `getenv`; a hole in a template, `{name}`; the address
  of a token endpoint; and a vendor prefix followed by the alphabet. A value that starts with
  FAKE, or the password every manual types, is a warning in a test. A tracked `.env` is
  reported once, by `env-committed`.
- **`hidden-unicode`**: the one variation selector GitHub leaves in the anchor of a heading
  with an emoji. A second one there still fails.
- **`env-example`**: the variables a GitHub runner sets by itself, the ones `action.yml`
  hands to its own code, what a file under `examples/` reads, `PATH`, and the first letter
  of a name in mixed case.
- **`phone`** and the other content rules leave out the MCP server `rebar new` writes, while
  its bytes are a version rebar shipped. A project it had just made used to fail over them.
- **`formatter`**: eslint with `indent` on in its config checks the layout.

[`tooling/corpus`](tooling/corpus/README.md) holds those 20 repositories, each at one commit,
with the verdict every rule should give and a judgment on every failure.

## [0.2.0] — 2026-12-24

The rulers tell the truth: one attack that passed now fails, and what they accused
wrongly on public repositories is gone.

**Can turn green into red**

- **`agent-config-exec`** judges the command, not only the place. A hook, a status
  line, a dev container step, an MCP header command, a task that starts with the
  folder or a skill command next to a shell grant fails when it downloads a program
  and runs it, runs text it decodes, or runs a git or tarball package with no commit
  pin. A shell or PowerShell script it starts is read too, one level deep. Before
  this, a repository whose only file was a session-start hook that pipes a download
  into a shell passed with one warning. An honest installer is accepted by
  fingerprint, and `--sugerir-allowlist` prints the line.
- **`hardcoded-secret`** reads every tracked file whole, from the git index. Above
  8 MiB it used to read the first 8 MiB and pass
  ([#47](https://github.com/Navesz/rebar/issues/47)). A file it cannot read is now
  exit 127, an incomplete measurement, and never a pass; a submodule is no longer
  counted as a file it could not read.

**Can only turn red into green**

- **`hidden-unicode`, `control-bytes`, `mixed-script-token`**: a PDF, an Illustrator
  file and PostScript are binary, by their signature or by eight windows sampled
  across the file. The same bytes under the name of an agent file still fail.
- **`hardcoded-secret`**: no longer reports a vendor prefix followed by one repeated
  character (`ghp_XXXX…`), a token cut by an ellipsis, a value that is only a shell
  variable, or an `sk-` whose body is plain words. A value that names itself, such as
  the word "secret" and a number, is a warning in a test, a document or a comment,
  and still a finding in production code. A vendor token of real shape fails
  everywhere.
- **`ai-coauthorship` and `git-identity`** are house rules and judge only a repository
  that adopted them, by tracking `.rebar-coauthors`. Without it they are not
  applicable. rebar and every project `rebar new` writes track the file.
- **`notice`** is a heuristic: section 4(d) of Apache-2.0 asks to pass on a NOTICE
  that exists, not to write one.
- **`typecheck`** accepts a compiler run in any script or CI step outside the build,
  not only in a script with one of five names.
- **`formatter`** counts `xo`, `standard` and its family, `ruff format --check` and
  `black --check`.
- **`hooks-executable`** leaves out a hook that a tracked installer copies into
  `.git/hooks` and makes executable there, and a husky 9 hook in a nested package.

**No verdict moves**

- Both rulers and `rebar new` answer `--help` and `--version`, and the rulers
  `--list-rules`, with exit 0. `--help` was an unknown option, exit 2.
- In `agent-config-exec`, every warning is named next to a failure. They used to
  collapse into "(+N more to review)".
- `env-example` says it read JavaScript and TypeScript, instead of saying that a
  Python repository reads no environment variables.
- The scanner's `--json` gains `fracos`, the stand-in values it did not charge.

## [0.1.0] — 2026-09-21

The first version with a name. Everything below already existed; what is new is
that it can be referenced.

- **`rebar-check`**, the format ruler: every rule ends as passed, failed or not
  applicable **with the reason printed**, and not applicable leaves the
  denominator instead of counting as a pass it never earned.
- **`rebar-security`**, the security ruler: known prompt-injection signatures in
  the files a repository versions — invisible Unicode, terminal control bytes,
  agent settings that run commands, MCP launches that are not allowlisted, agent
  CLIs started with approval off, and AI workflow steps that outside text
  reaches. A pass means "no known signature", never "free of injection".
- **The gate**: a pre-commit and a commit-msg hook, CI on a Windows and Linux
  matrix, and a GitHub ruleset whose bypass list is empty. Every step is proven
  by mutation: the defect is planted and the step is required to find it.
- **`rebar new`**, the generator: a project that is born with the gate inside and
  an MCP server that serves the rules to the agent before it writes code.
- **`action.yml`**: the rulers as a GitHub Action step, so adopting them in CI is
  a line in the workflow rather than an invocation to get right by hand. It reports
  `outputs.exit-code`, because a failed job does not say whether the repository
  violated a rule (1) or a rule broke (127), and those call for opposite reactions. A `rule` input runs one rule
  alone, and an input the rulers cannot act on exits 2, the code the rulers already
  use for a bad invocation.

Known limits, unchanged and stated in the README: alpha, one maintainer, it
gates one repository for real — its own. It decides on a repository at rest: it
does not run your application, and it does not check Broken Access Control.
