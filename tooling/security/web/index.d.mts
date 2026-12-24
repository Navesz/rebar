// The types of rebar/web. `prove-web.mjs` holds the names here against what the code gives.

/** How far a scan is. `total` grows when a file that was read names another one. */
export interface Progress {
  phase: 'listing' | 'reading' | 'judging'
  done: number
  total: number
}

export interface Limits {
  files: number
  bytes: number
  fileBytes: number
}

export type Outcome = 'found' | 'look' | 'nothing-known' | 'incomplete' | 'broke'

/** Text of the repository. `hidden` pieces are what no screen would have drawn. */
export interface Excerpt {
  parts: Array<{ text: string; hidden: boolean }>
  cutBefore: boolean
  cutAfter: boolean
}

export interface Finding {
  /** `error` fails the rule, `warning` is a heuristic that fired, `note` is worth one look. */
  severity: 'error' | 'warning' | 'note'
  path: string | null
  line: number | null
  column: number | null
  commit: string | null
  /** The finding is that this file should exist and does not. */
  missing: boolean
  message: string
  excerpt: Excerpt | null
}

export interface RuleResult {
  id: string
  title: string
  class: 'deterministic' | 'heuristic'
  state: 'found' | 'look' | 'nothing-known' | 'not-applicable' | 'broke'
  headline: string | null
  /** Why it does not apply, or how it broke. */
  reason: string | null
  why: string | null
  fix: string | null
  findings: Finding[]
}

export interface NotRead {
  reason:
    | 'limit'
    | 'too-large'
    | 'not-text'
    | 'failed'
    | 'mismatch'
    | 'no-content'
    | 'list-cut'
    | 'submodule'
    | 'commit-messages'
    | 'parent-commit'
  count: number | null
  /** Something an agent or an editor would load is among them. */
  matters: boolean
  sentence: string
  /** At most 200, the ones that matter first. */
  paths: string[]
}

export interface Answer {
  schema: 1
  tool: 'rebar-security'
  version: string
  repository: string | null
  commit: string | null
  outcome: Outcome
  sentence: string
  /** Show it beside every answer. */
  caveat: string
  rules: RuleResult[]
  rulesNotRun: Array<{ id: string; title: string; reason: string }>
  read: {
    tracked: number
    files: number
    bytes: number
    commitMessages: number
    paths: string[]
  }
  notRead: NotRead[]
  /** Findings the repository accepts by itself. They are counted here all the same. */
  ownExemptions: number
}

export interface ScanOptions {
  /** The text at each finding. For a person to read: never hand it to a model. */
  excerpts?: boolean
  /** Let the repository accept its own findings. Only for a repository of yours. */
  allowlist?: boolean
}

export interface GitHubOptions extends ScanOptions {
  onProgress?: (progress: Progress) => void
  signal?: AbortSignal
  limits?: Partial<Limits>
  fetch?: typeof fetch
}

export interface RepositoryFile {
  path: string
  text?: string
  bytes?: Uint8Array
  /** As git gives it. '100644' when left out. */
  mode?: string
  oid?: string
  size?: number
}

export interface FilesOptions extends ScanOptions {
  repository?: string
  commit?: string
  /** Newest first. */
  commits?: Array<{ id: string; message: string }>
}

export class ScanError extends Error {
  code:
    'bad-address' | 'not-found' | 'empty' | 'rate-limit' | 'unreachable' | 'github' | 'unreadable'
  resetAt: Date | null
}

export const LIMITS: Readonly<Limits>
export const RULES: ReadonlyArray<{
  id: string
  title: string
  runs: boolean
  reason?: string
  class?: 'deterministic' | 'heuristic'
  why?: string
  fix?: string
}>

export function scanGitHub(repository: string, options?: GitHubOptions): Promise<Answer>
export function scanFiles(files: RepositoryFile[], options?: FilesOptions): Promise<Answer>
export function exampleRepository(): Array<{ path: string; text: string }>
