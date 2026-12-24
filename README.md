<img src="docs/assets/rebar-mark.svg" width="20" align="top" alt=""> **rebar** · [Português](README.pt-BR.md) · [Español](README.es.md) · [Website](https://navesz.github.io/rebar-site/)

# Is this repo safe to open with an AI agent?

Cloning a repository does not run it. Opening it in an agent or an editor can: its hooks, tasks and
MCP servers may start by themselves, and its instruction files reach the model with everything in
them, including what no screen draws.

**rebar reads it first.** It looks for hidden text, commands that run by themselves, MCP servers
nobody accepted and agents started with their approvals off. It starts nothing it finds, and it
names the file and the line.

<p>
<picture>
  <source media="(max-width: 700px)" srcset="docs/assets/rebar-caught-narrow.svg">
  <img src="docs/assets/rebar-caught.svg" alt="The same AGENTS.md read twice. A person sees two ordinary lines. The agent also reads a hidden sentence between them, and rebar-security names the place.">
</picture>
</p>

```bash
git clone https://github.com/owner/name
npx -p github:Navesz/rebar rebar-security name
```

It needs Node 22 or newer and nothing else: no account, no key, and the scan is offline. Run it from
outside the folder, as above. npm obeys the `.npmrc` of the folder it starts in, and that file is
the stranger's too.

**A pass means no known trap. It never means safe.** The list of traps is public, and whoever writes
an attack can read it first.

## What it looks for

There are <!--n rules.security-->17<!--/n--> rules, for known signatures of prompt injection in the
files git tracks and for four classic mistakes.

- **[Text you cannot see](tooling/security/README.md#hidden-unicode).** Invisible characters in a
  file, a file name or a commit message, and
  [terminal codes](tooling/security/README.md#control-bytes) that make `cat` show something else.
- **[Commands that run by themselves](tooling/security/README.md#agent-config-exec).** Settings of
  Claude Code, Cursor, Codex, Gemini CLI, Copilot, Windsurf, VS Code and dev containers that
  download a program and run it, start with the folder, or stop asking for approval.
- **[MCP servers nobody accepted](tooling/security/README.md#mcp-server-launch).** Programs the
  client would start on your machine.
- **[Agents with their approvals off](tooling/security/README.md#agent-bypass-invocation).** Started
  that way by a script, a hook or a workflow.
- **[Orders hidden in Markdown](tooling/security/README.md#hidden-markdown-directive).** The page
  drops a comment, and the agent reads it.
- **[Strangers who reach your agent](tooling/security/README.md#ai-workflow-untrusted-input).**
  A workflow that hands an issue or a comment to an agent with power to act.
- **[Code that can change after you read it](tooling/security/README.md#unpinned-remote-exec).**
  A package run straight from git with no commit pinned.
- **Leaks and switched-off defenses.** Credentials and `.env` files in the tree, protections turned
  off, passwords without a slow hash.

## When it finds something

Every finding says where it is, why it matters and what to do. `✗` fails. `⚠` is worth one look and
does not fail by itself. A rule with nothing to judge says so, and never counts as a pass.

Some are honest: a dev container may install its tools with `curl | sh` on purpose. Read the command,
then accept that one. `--suggest-allowlist` writes the entry, and an edit to the command opens the
finding again.

| Exit code | |
|---|---|
| `0` | everything that applies passed |
| `1` | a rule failed |
| `2` | not a repository, or a wrong invocation |
| `127` | a rule broke or a file could not be read whole, so there is no verdict |

## On every pull request

```yaml
- uses: Navesz/rebar@<commit>
  with:
    ruler: security             # security · check · both
    sarif-file: rebar.sarif     # optional: for github/codeql-action/upload-sarif
```

The findings land on the lines of the pull request, and the job fails on the exit code above. For
another program there are `--json=v2` and `--format=sarif`. Plain `--json` keeps its first shape, in
Portuguese.

The thirteen prompt-injection rules also run in a web page, over files downloaded from GitHub, with
no server and no login: `import { scanGitHub } from 'rebar/web'`
([how](tooling/security/web/README.md)).

## For a repository of your own

rebar began as a ruler for the code you write: tests, types, formatting, a CI that really runs them.
Those are <!--n rules.total-->23<!--/n--> more rules, and a generator that starts a project with all
of them in place.

```bash
npx github:Navesz/rebar .                     # is yours in shape?
npx github:Navesz/rebar new padaria-do-ze     # a Next.js site with hooks, CI and rules inside
```

[How rebar works](docs/HOW-IT-WORKS.md) explains both, the gate around them, and the measurement
that started the project.

## Status and limits

[![verificar](https://github.com/Navesz/rebar/actions/workflows/verificar.yml/badge.svg)](https://github.com/Navesz/rebar/actions/workflows/verificar.yml)
[![License](https://img.shields.io/github/license/Navesz/rebar)](LICENSE)
[![Status](https://img.shields.io/badge/status-alpha-orange)](CHANGELOG.md)

- **Alpha, one maintainer.** It installs from GitHub and is not on npm. To run the same rules every
  time, name a commit: `npx -p github:Navesz/rebar#<commit> rebar-security name`.
- **It reads what git tracks.** Ignored files, your home folder, and what a server or a web page says
  while the agent works are out of its sight.
- **It does not judge what is written in plain sight.** A visible order looks like documentation. The
  list of [what it does not catch](tooling/security/README.md#what-these-rules-do-not-catch) is long.
- **It does not check Broken Access Control**, the first of the OWASP Top 10. Files at rest do not
  show it.
- **The rules for your own code** mostly read JavaScript and TypeScript, and say "not applicable" on
  another language.
- **It has false alarms.** The ones we know are counted, rule by rule, over 20 public repositories in
  [tooling/corpus](tooling/corpus/README.md).
  [Reporting one](https://github.com/Navesz/rebar/issues/new?template=false-positive.yml) is the most
  useful thing you can do here.

## Read more

- [Every security rule](tooling/security/README.md): what it catches, why, and what it misses
- [How rebar works](docs/HOW-IT-WORKS.md): the two rulers, the gate and the generator
- [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [The project's own notes](docs/README.md)

## License

[Apache-2.0](LICENSE), with the attribution notice in [NOTICE](NOTICE).
