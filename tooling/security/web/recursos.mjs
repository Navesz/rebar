// recursos — the tables of rebar a rule compares a target with, as a browser gets them.
//
// The git reader opens these files next to itself. Here they are imported, so a bundler
// carries them and a page asks for nothing else at run time. They are the same three files.
import lancamento from '../../../new/gate/arquivos/mcp.json' with { type: 'json' }
import modelosMcp from '../injection/modelos-mcp.json' with { type: 'json' }
import moldesAgentes from '../injection/moldes-agentes.json' with { type: 'json' }
import { RECURSOS, instalarRecursos } from '../injection/leitura.mjs'

const TABELAS = new Map([
  [RECURSOS.lancamento, lancamento],
  [RECURSOS.modelosMcp, modelosMcp],
  [RECURSOS.moldesAgentes, moldesAgentes],
])

instalarRecursos((nome) => {
  if (!TABELAS.has(nome)) throw new Error(`no such table of rebar: ${nome}`)
  return JSON.stringify(TABELAS.get(nome))
})
