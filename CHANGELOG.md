# Changelog

What changed, and what it does to a repository that was passing. The bump is read
from the consumer's side, not from the size of the diff — the rule is in
[`CONTRIBUTING.md`](CONTRIBUTING.md).

Counts are not written here on purpose: the numbers that belong to this tree live
in the READMEs and in `ESTADO.md`, where `node tooling/numbers.mjs` keeps them
honest. A number copied into a changelog is a number nothing regenerates.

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
