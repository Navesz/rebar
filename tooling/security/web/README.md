# rebar/web — the injection rules in a page with no server

The thirteen rules of `rebar-security` that read what git tracks, over a repository that was
downloaded and not cloned. They are the same files the command line runs. Nothing of the
repository is executed, no login is asked for, and the only host that is asked for anything is
GitHub.

```js
import { scanGitHub } from 'rebar/web'

const answer = await scanGitHub('owner/name')
answer.outcome // 'found' | 'look' | 'nothing-known' | 'incomplete' | 'broke'
answer.sentence // 'No known trap found. 114 of 116 files were read.'
```

Install it from a commit, because nothing is published yet:

```bash
npm install github:Navesz/rebar#<commit>
```

It is plain ES modules with no dependency. The types are in [index.d.mts](index.d.mts). Bundled by
esbuild 0.28.1 on 2026-12-24, all of it is 390 kB minified: 143 kB with gzip, 115 kB with brotli.

## Run it in a worker

The text being judged was written by whoever wrote the repository. Measured on 2026-12-24 with 44
kinds of repetitive text, 300 kB long and under fifteen names the rules read, no rule broke and none
took more than two seconds. A page should not depend on that: put the scan in a worker and end the
worker when it takes too long.

```js
// scan-worker.js
import { scanGitHub } from 'rebar/web'

onmessage = async ({ data }) => {
  try {
    const onProgress = (progress) => postMessage({ progress })
    postMessage({ answer: await scanGitHub(data, { excerpts: true, onProgress }) })
  } catch (e) {
    postMessage({ error: { code: e.code, message: e.message, resetAt: e.resetAt } })
  }
}
```

```js
const worker = new Worker(new URL('./scan-worker.js', import.meta.url), { type: 'module' })
const timer = setTimeout(() => worker.terminate(), 60_000)
```

A scan that was ended has no answer, and the page has to say that. The file hashes come from
`crypto.subtle`, so the page has to be served over https, from localhost or from a file.

## The answer

It is plain data, and it crosses from the worker as it is. It never says that a repository is fine.
The signatures are public and an attacker reads them first, so `caveat` belongs beside every
answer, a good one included.

| field | what it is |
|---|---|
| `outcome` | `found`: a rule failed. `look`: none failed and something is worth one look. `nothing-known`. `incomplete`: nothing was found, and a file that an agent or an editor would load could not be read. `broke`: a rule threw, which is a defect of rebar |
| `sentence` | the outcome in words, with how many files were read |
| `rules` | the thirteen, each with its `state`, a `headline`, `why` it matters and its `findings` |
| `rulesNotRun` | the four rules of `rebar-security` that only the command line has, and the reason |
| `read` | how many files, bytes and commit messages, and the paths |
| `notRead` | everything that was left out, grouped by reason, each with a `sentence`. `matters` is true when an agent or an editor would have loaded one of them |
| `ownExemptions` | how many findings the repository accepts in its own allowlist |

Every string that came from the repository has its invisible characters spelled out, `<U+200B>`.
Put them on a page as text and never as HTML. With `excerpts: true` a finding also brings the text
at its place, in pieces: the ones marked `hidden` are what a screen would not have drawn, so the two
readings can be shown side by side. That is the repository speaking. Show it to a person, and do not
hand it to a model.

**The allowlist of the repository does not count.** A repository you did not write could accept its
own hook. `allowlist: true` makes it count, for one of yours.

`scanGitHub` throws a `ScanError` when there is no answer to give. `code` is `bad-address`,
`not-found`, `empty`, `rate-limit`, `unreachable`, `github` or `unreadable`, which is a repository
whose links multiply until nothing could list them. `resetAt` is when GitHub will answer again.

## What it reads

Two calls to the GitHub API, which allows 60 an hour without a login: the last 100 commits and the
list of files. Then each file from `raw.githubusercontent.com`, at that commit. What arrives is
hashed and compared with the id git gives it, so a file that was cut or changed on the way does not
count as read.

The order is what acts by itself first (agent settings, hooks, editor tasks, MCP configuration,
workflows, package manifests, links), then whatever a rule asks for after reading that, such as the
script a hook starts, then prose, then the rest. It stops at 400 files or 8 MB, and leaves out any
file over 1 MB. `limits` changes the three.

`scanFiles` takes files you already have, and `exampleRepository()` gives it eight with six known
traps in them, for a page that wants to show a catch without the network.

## What is not the same as the command line

- The rules that read all the code of a project do not run: `env-committed`, `disabled-defense`,
  `password-without-kdf` and `hardcoded-secret`.
- There is no parent commit. `indirect-exec-change` judges the Python files that hide a module of
  the standard library, and not the scripts that gained a download since the last commit.
- Commit messages stop at the last 100.
- A name that is not valid UTF-8 arrives from GitHub already repaired.
- What is over a limit was not read, and `notRead` says so.

For everything that was read the two agree. [prove-paridade.mjs](prove-paridade.mjs) builds a
repository out of what the git reader was measured against, reads it both ways, and compares the
index field by field and the thirteen results word by word. It does the same with rebar itself, and
runs every proof case of these rules through this reader.
