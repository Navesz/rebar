#!/usr/bin/env node
// juntar-sarif — the runs of several SARIF files in one, for the Action.
//
// With `ruler: both` two programs run and GitHub takes one file per upload. A file that
// is not there belongs to a ruler that refused its command line, and the job already
// failed for it: what the other one found still goes out.
//
//   node tooling/report/juntar-sarif.mjs <out> <in...>
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

import { documento } from './sarif.mjs'

const [destino, ...entradas] = process.argv.slice(2)
if (!destino || !entradas.length) {
  console.error('usage: node tooling/report/juntar-sarif.mjs <out> <in...>')
  process.exit(2)
}
const corridas = entradas
  .filter((f) => existsSync(f))
  .flatMap((f) => JSON.parse(readFileSync(f, 'utf8')).runs)
writeFileSync(destino, `${JSON.stringify(documento(corridas), null, 2)}\n`)
