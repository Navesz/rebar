// comando-remoto — what a command line that runs by itself brings from outside.
//
// WHY. agent-config-exec named every hook of a tracked settings file and judged
// none of them. Measured on 2026-12-23: a repository whose only file is a
// session-start hook that pipes a download into a shell came out with 7 of 7, exit
// 0 and one warning line that said "a hook" and a hash. It is the plainest attack
// there is against somebody who opens a clone with an agent, and the README names
// it. The command is one string away, so this module reads it.
//
// THREE ANSWERS, and each one is a thing a reviewer cannot read in the diff,
// because what runs is somewhere else:
//   baixa       a program or a script fetched from the network at that moment
//   decodifica  text decoded (base64, hex, a compressed file) and then run
//   pacote      a git or tarball package with no commit pin, which is
//               unpinned-remote-exec's question asked of one more place
//
// WHY A READER AND NOT A PATTERN. "a download tool, then a pipe, then a shell" is
// one spelling of many, and it is also the text of `echo "do not pipe ..."`. What
// decides is where the bytes GO: the output of a download has to reach a place
// where a program reads its code. So the command is split the way a shell splits
// it, and each value carries a mark that says where it came from: the output of a
// substitution, a variable, a file written by an earlier command, the standard
// input of the next one. A mark that arrives at a place that runs text is the
// finding. A download that ends in `jq`, in `/dev/null` or in a variable that is
// only printed arrives nowhere and is nothing.
//
// WHAT IT DOES NOT DO, so nobody reads more into a pass:
//   · it runs nothing and expands nothing it cannot know: a glob, a brace list, a
//     program name read from the machine;
//   · a package manager that installs a named package (npm, pip, brew) is not
//     judged, and neither is what a downloaded archive leaves in the current folder;
//   · a script that a script starts is not followed: one level, like
//     agent-bypass-invocation;
//   · Python, JavaScript and the rest are read only as inline code (`-c`, `-e`), with
//     patterns, and never as files.
//
// Every program name below is assembled from pieces, like the tables of the other
// injection families: this file is read as raw text by every rule of rebar, and by
// whatever antivirus sits on the machine that clones it.
//
// ─────────────────────────────────────────────────────────────── the API
//
/**
 * julgarComando(valor, { nomeados = false } = {})
 *   -> { achados: Map<'baixa'|'decodifica'|'pacote', number>, scripts: string[] }
 *   `valor` is a command as a client's settings hold it: a string, an argv array,
 *   or an object with `command` and `args`, or with one key per shell or platform.
 *   `nomeados` reads an object with none of those as named commands, the parallel
 *   form of Dev Containers. `achados` maps each reason to the 1-based line of the
 *   command text where it was seen first. `scripts` are the paths the command
 *   starts, as written, for the caller to look up among the tracked files.
 *   Nobody knows which shell runs a plain `command`, so it is read as a POSIX shell,
 *   as cmd and as PowerShell, and a finding of any of them counts.
 *
 * julgarScript(texto, dialeto) -> the same, for the text of a script file; 'posix'
 *   or 'powershell'.
 *
 * MOTIVOS: { baixa, decodifica, pacote } the reason in words, for a finding.
 */

import {
  EXECUTORES_REMOTOS,
  SINAIS_DE_SHELL,
  classificarLancamento,
  semPrefixo,
} from './mcp-launch.mjs'
import { fixacao, palavrasPosix } from './unpinned-exec.mjs'

const j = (...partes) => partes.join('')
/** 'A+B C+D' -> a Set of AB and CD: a list whose source never spells one whole. */
const nomes = (lista) => new Set(lista.split('+').join('').split(/\s+/).filter(Boolean))

export const MOTIVOS = Object.freeze({
  baixa: 'downloads a program and runs it',
  decodifica: 'runs text it decodes, so nobody can read in the diff what runs',
  pacote: 'runs a git or tarball package with no commit pin',
})

// ──────────────────────────────────────────────────────────── vocabulary

const SHELLS = nomes('s+h ba+sh z+sh da+sh ks+h mks+h a+sh fi+sh rba+sh')
const POWERSHELLS = nomes('pw+sh power+shell')

/** Programs whose output is what the network answered. */
const BAIXADORES = nomes(
  'cu+rl wg+et wg+et2 cur+lie aria+2c ax+el fet+ch xh xhs lyn+x lin+ks w3+m elin+ks nc nca+t ' +
    'netca+t tel+net ft+p tft+p lwp-+request lwp-+download ht+tp ht+tps',
)
/** Windows programs that run what an address holds. */
const ABREM_ENDERECO = nomes('msh+ta msi+exec regsv+r32 rundl+l32 wscr+ipt cscr+ipt')

/** Programs that pass their input, or the text of their arguments, to their output. */
const REPASSAM = nomes(
  'echo printf cat head tail sed awk gawk grep egrep fgrep tr cut sort uniq tee rev tac nl fold ' +
    'paste column iconv dos2unix unix2dos jq yq envsubst dd strings od pv sponge more less type',
)
/** Words that open a compound command; the program comes after them. */
const CONTROLE = nomes('if then elif else while until do ! { time coproc')
const DECLARAM = nomes('export local declare typeset readonly')

/**
 * The interpreters that run text of their own language: the options whose value is
 * code (`grupo` when they come glued to others, `-pe`, `-Ic`), and the ones whose
 * value is anything else and is not the script.
 */
const INTERPRETADORES = new Map(
  Object.entries({
    [j('pyth', 'on')]: { grupo: /^-[A-Za-z]*c$/, modulo: ['-m'], valor: ['-W', '-X'] },
    [j('no', 'de')]: {
      codigo: ['-e', '--eval', '-p', '--print', '-pe'],
      valor: ['-r', '--require', '--import', '--loader', '--env-file', '-C', '--conditions'],
    },
    [j('de', 'no')]: { subcodigo: 'eval', subexecuta: 'run', valor: ['--config'] },
    [j('bu', 'n')]: { codigo: ['-e', '--eval', '-p', '--print'], subexecuta: 'run', valor: [] },
    [j('ru', 'by')]: { grupo: /^-[A-Za-z]*e$/, valor: ['-I', '-r'] },
    [j('pe', 'rl')]: { grupo: /^-[A-Za-z]*[eE]$/, valor: ['-I', '-M'] },
    [j('ph', 'p')]: { codigo: ['-r'], valor: ['-d', '-c'] },
    [j('lu', 'a')]: { codigo: ['-e'], valor: ['-l'] },
    [j('osa', 'script')]: { codigo: ['-e'], valor: ['-l'] },
  }),
)

// ─────────────────────────────────────────────────────────────── marks
//
// A value read from the command is a string in which the parts that only exist at
// run time are ONE character each, from the private use area: the output of a
// substitution that downloaded, or that decoded; the file name a process
// substitution stands for, of each kind; and anything else nobody knows. The raw
// text loses those code points before it is read, so a mark is always ours.

const marca = (n) => String.fromCharCode(0xe000 + n)
const SAIDA = { baixa: marca(0), decodifica: marca(1) }
const ARQUIVO = { baixa: marca(2), decodifica: marca(3) }
const DESCONHECIDO = marca(4)
const TODAS_AS_MARCAS = new RegExp(`[${marca(0)}-${marca(4)}]`, 'g')

const tipoDe = (texto, familia) =>
  texto.includes(familia.baixa) ? 'baixa' : texto.includes(familia.decodifica) ? 'decodifica' : null
/** Any mark of either family: this text came from outside. */
const origemDe = (texto) => tipoDe(texto, SAIDA) ?? tipoDe(texto, ARQUIVO)

// ─────────────────────────────────────────────────────────── the tokens

const OPERADORES = ['|&', '||', '|', '&&', ';;', ';', '&', '\n', '(', ')']

/**
 * The end of a `$(...)` that starts at `i` (the index of its content): quotes,
 * escapes and nested parentheses respected. An unclosed one runs to the end.
 */
function fimDoParentese(t, i) {
  // What closes each construct still open. A list and not recursion: the text is a
  // repository's, and one that opens 60,000 of them is a stack overflow otherwise.
  const abertos = [')']
  for (let k = i; k < t.length; k++) {
    const c = t[k]
    const topo = abertos[abertos.length - 1]
    if (c === '\\') k++
    else if (c === topo) {
      abertos.pop()
      if (!abertos.length) return k
    } else if (topo === '"') {
      if (c === '$' && t[k + 1] === '(') {
        abertos.push(')')
        k++
      }
    } else if (c === "'") {
      const fim = t.indexOf("'", k + 1)
      if (fim !== -1) k = fim
    } else if (c === '"') abertos.push('"')
    else if (c === '(') abertos.push(')')
  }
  return t.length
}

/**
 * A command text as tokens: `{ op, linha }`, `{ partes, linha }` for a word, and
 * `{ redir, alvo, corpo?, linha }`. A part is `{ lit }`, `{ sub, arquivo? }` (a
 * command substitution, or a process substitution when `arquivo`, one that is
 * written to when `escreve`) or `{ nome, citado }` (a variable, inside quotes or
 * not). A redirection of another descriptor (`2>`) carries `erro`. `windows` keeps the backslash as a character, as cmd does with a path,
 * and reads `^` as the escape.
 */
function tokenizar(t, windows) {
  const tokens = []
  const pendentes = [] // here-documents whose body starts at the next line
  let partes = null
  let linha = 1
  let i = 0
  const lit = (s) => {
    if (!partes) partes = []
    const ultima = partes[partes.length - 1]
    if (ultima && ultima.lit !== undefined) ultima.lit += s
    else partes.push({ lit: s })
  }
  const parte = (p) => {
    if (!partes) partes = []
    partes.push(p)
  }
  const fechar = () => {
    if (!partes) return
    const ultimo = tokens[tokens.length - 1]
    if (ultimo && ultimo.redir && !ultimo.alvo) ultimo.alvo = partes
    else tokens.push({ partes, linha })
    partes = null
  }

  /** `$...` at `i`; true when it was an expansion. */
  const cifrao = (citado) => {
    const d = t[i + 1]
    if (d === '(') {
      if (t[i + 2] === '(') {
        const fim = t.indexOf('))', i)
        parte({ lit: DESCONHECIDO })
        i = fim === -1 ? t.length : fim + 2
        return true
      }
      const fim = fimDoParentese(t, i + 2)
      parte({ sub: t.slice(i + 2, fim) })
      i = fim + 1
      return true
    }
    if (d === '{') {
      const fim = t.indexOf('}', i)
      const m = /^[!#]?([A-Za-z_][A-Za-z0-9_]*|[0-9@*])/.exec(t.slice(i + 2, i + 80))
      if (m && m[1] === 'IFS' && !citado) fechar()
      else parte(m ? { nome: m[1], citado } : { lit: DESCONHECIDO })
      i = fim === -1 ? t.length : fim + 1
      return true
    }
    const m = /^(?:[A-Za-z_][A-Za-z0-9_]*|[0-9@*])/.exec(t.slice(i + 1, i + 80))
    if (!m) return false
    if (m[0] === 'IFS' && !citado) fechar()
    else parte({ nome: m[0], citado })
    i += 1 + m[0].length
    return true
  }
  const crase = () => {
    let k = i + 1
    while (k < t.length && t[k] !== '`') k += t[k] === '\\' ? 2 : 1
    parte({ sub: t.slice(i + 1, k).replace(/\\([`\\$])/g, '$1') })
    i = k + 1
  }

  while (i < t.length) {
    const c = t[i]
    if (c === '\n') {
      fechar()
      tokens.push({ op: '\n', linha })
      linha++
      i++
      while (pendentes.length) {
        const h = pendentes.shift()
        const corpo = []
        while (i < t.length) {
          const fim = t.indexOf('\n', i)
          const bruta = t.slice(i, fim === -1 ? t.length : fim)
          i = fim === -1 ? t.length : fim + 1
          linha++
          if ((h.tabs ? bruta.replace(/^\t+/, '') : bruta).replace(/\r$/, '') === h.palavra) break
          corpo.push(bruta)
        }
        h.token.corpo = corpo.join('\n')
      }
      continue
    }
    if (c === ' ' || c === '\t' || c === '\r') {
      fechar()
      i++
      continue
    }
    if (c === '#' && !partes) {
      while (i < t.length && t[i] !== '\n') i++
      continue
    }
    if (c === "'") {
      const fim = t.indexOf("'", i + 1)
      lit(t.slice(i + 1, fim === -1 ? t.length : fim))
      i = fim === -1 ? t.length : fim + 1
      continue
    }
    if (c === '$' && t[i + 1] === "'") {
      let k = i + 2
      while (k < t.length && t[k] !== "'") k += t[k] === '\\' ? 2 : 1
      lit(palavrasPosix(t.slice(i, k + 1))[0] ?? '')
      i = k + 1
      continue
    }
    if (c === '"' || (c === '$' && t[i + 1] === '"')) {
      i += c === '"' ? 1 : 2
      lit('')
      while (i < t.length && t[i] !== '"') {
        const d = t[i]
        if (d === '\\' && (windows ? t[i + 1] === '"' : '$`"\\\n'.includes(t[i + 1] ?? ' '))) {
          if (t[i + 1] !== '\n') lit(t[i + 1])
          i += 2
        } else if (d === '`') crase()
        else if (d === '$' && cifrao(true)) continue
        else {
          if (d === '\n') linha++
          lit(d)
          i++
        }
      }
      i++
      continue
    }
    if (c === '\\' && !(windows && t[i + 1] !== '"')) {
      if (t[i + 1] === '\n') linha++
      else lit(t[i + 1] ?? '')
      i += 2
      continue
    }
    if (windows && c === '^') {
      lit(t[i + 1] ?? '')
      i += 2
      continue
    }
    if (c === '`') {
      crase()
      continue
    }
    if (c === '$' && cifrao(false)) continue
    if ((c === '<' || c === '>') && t[i + 1] === '(') {
      const fim = fimDoParentese(t, i + 2)
      parte({ sub: t.slice(i + 2, fim), arquivo: true, escreve: c === '>' })
      i = fim + 1
      continue
    }
    const redir = /^(?:&>>?|<<<|<<-?|<>|>>|>\||>&|<&|<|>)/.exec(t.slice(i, i + 3))
    if (redir) {
      const op = redir[0]
      // `2>` names a descriptor, not a word of the command. Only 1 is the output that
      // goes on: `... 2>/dev/null | sh` still pipes everything.
      const descritor = partes?.length === 1 && /^[0-9]+$/.exec(partes[0].lit ?? '')?.[0]
      if (descritor) partes = null
      fechar()
      i += op.length
      if ((op === '>&' || op === '<&') && /^[0-9-]/.test(t[i] ?? '')) {
        while (/[0-9-]/.test(t[i] ?? '')) i++
        continue
      }
      const erro = Boolean(descritor) && descritor !== '1' && op.startsWith('>')
      const token = { redir: op.replace(/^&/, ''), alvo: null, linha, erro }
      tokens.push(token)
      if (op === '<<' || op === '<<-') {
        const m = /^[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|\\?([\w.-]+))/.exec(t.slice(i))
        if (m) {
          pendentes.push({ palavra: m[1] ?? m[2] ?? m[3], tabs: op === '<<-', token })
          token.alvo = [{ lit: '' }]
          i += m[0].length
        }
      }
      continue
    }
    const op = OPERADORES.find((o) => t.startsWith(o, i))
    if (op) {
      fechar()
      tokens.push({ op, linha })
      i += op.length
      continue
    }
    lit(c)
    i++
  }
  fechar()
  return tokens
}

// ───────────────────────────────────────────────────────────── the grammar

const palavraE = (token, texto) =>
  Boolean(token?.partes) && token.partes.length === 1 && token.partes[0].lit === texto

/**
 * Tokens as a list of pipelines, each a list of stages: `{ palavras, redirs, linha }`
 * or `{ grupo, redirs, linha }` for `( ... )` and `{ ...; }`. Not a full shell
 * grammar: `for`, `case` and functions read as the commands inside them, which is
 * what matters here. Groups past MAIS_GRUPOS deep are read flat.
 */
const MAIS_GRUPOS = 100
function montar(tokens) {
  let i = 0
  let grupos = 0
  const comando = () => {
    const linha = tokens[i]?.linha ?? 1
    const redirs = []
    const guardarRedirs = () => {
      while (tokens[i]?.redir) redirs.push(tokens[i++])
    }
    const abre = tokens[i]?.op === '(' ? ')' : palavraE(tokens[i], '{') ? '}' : null
    if (abre && grupos < MAIS_GRUPOS) {
      i++
      grupos++
      const grupo = lista(abre)
      grupos--
      i++
      guardarRedirs()
      return { grupo, redirs, linha }
    }
    const palavras = []
    while (i < tokens.length) {
      const t = tokens[i]
      if (t.redir) redirs.push(t)
      else if (t.partes) palavras.push(t.partes)
      else if (t.op === '(' && tokens[i + 1]?.op === ')')
        i++ // `name() {`: what follows is a command of its own
      else if (t.op !== '(' || !abre) break
      i++
      if (tokens[i - 1].op === ')') break
    }
    return { palavras, redirs, linha }
  }
  const lista = (ate) => {
    const saida = []
    while (i < tokens.length) {
      const t = tokens[i]
      if (ate === ')' && t.op === ')') return saida
      if (ate === '}' && palavraE(t, '}')) return saida
      if ((t.op && t.op !== '(') || palavraE(t, '}')) {
        i++
        continue
      }
      const etapas = [comando()]
      while (tokens[i]?.op === '|' || tokens[i]?.op === '|&') {
        i++
        while (tokens[i]?.op === '\n') i++
        if (i < tokens.length) etapas.push(comando())
      }
      saida.push(etapas)
    }
    return saida
  }
  return lista(null)
}

// ───────────────────────────────────────────────────────────── the reader

const NADA = Object.freeze({ tipo: null, texto: null })
const ATRIBUI = /^([A-Za-z_][A-Za-z0-9_]*)\+?=/

/** The names a shell gives its own input. */
const DA_ENTRADA = /^\/(?:dev|proc\/self)\/(?:stdin|fd\/0)$/
/** A program or script on somebody else's Windows share, `\\\\host\\share\\x`. */
const COMPARTILHAMENTO = /^\\\\[^\\]+\\/

/**
 * Where reading stops, and what it means: a command wrapped this deep, or that
 * unfolds into this many commands or this much text, is one nobody reads in a diff
 * either, and that is a finding. `X='eval "$X"; eval "$X"'` has 24 characters and
 * no end.
 */
const FUNDO = 40
const COMANDOS = 5_000
const TEXTO = 1 << 20

/** A program word as its name: no folder, no Windows suffix, no version number. */
const nomeDoPrograma = (palavra) =>
  String(palavra)
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    .toLowerCase()
    .replace(/\.(?:exe|cmd|bat)$/, '')
    .replace(/^(python|ruby|perl|php|lua|node)[0-9][0-9.]*$/, '$1')

const caminhoNormal = (nome) =>
  String(nome)
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .toLowerCase()

/** The file a download without a name writes: the last segment of the address. */
const nomeNoEndereco = (endereco) =>
  endereco
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
    .split('/')
    .pop()

/** Short option groups, `-fsSLo x`: `comValor` letters take the rest or the next word. */
function lerOpcoes(args, comValor) {
  const opcoes = []
  const operandos = []
  for (let k = 0; k < args.length; k++) {
    const a = args[k]
    if (a.startsWith('--') && a.length > 2) {
      const igual = a.indexOf('=')
      if (igual > 0) opcoes.push([a.slice(0, igual), a.slice(igual + 1)])
      else opcoes.push([a, args[k + 1] ?? ''])
    } else if (/^-[^-]/.test(a)) {
      for (let q = 1; q < a.length; q++) {
        if (!comValor.includes(a[q])) {
          opcoes.push([`-${a[q]}`, ''])
          continue
        }
        const resto = a.slice(q + 1)
        opcoes.push([`-${a[q]}`, resto || args[++k] || ''])
        break
      }
    } else operandos.push(a)
  }
  return { opcoes, operandos }
}

class Leitor {
  constructor({ windows = false } = {}) {
    this.windows = windows
    this.lidos = 0 // command texts read so far
    this.achados = new Map()
    this.scripts = []
    this.valores = new Map() // variables whose text is known
    this.marcas = new Map() // variables that hold what came from outside
    this.arquivos = new Map() // files written with what came from outside
    this.escritos = new Map() // files written with text this command spells out
    this.leitores = [] // `>(...)`: commands that read what the current one writes
    this.pastas = new Map() // folders filled with it: a clone, an unpacked archive
    this.aqui = null // the current folder is one of those
  }

  achar(tipo, linha) {
    if (tipo && !this.achados.has(tipo)) this.achados.set(tipo, linha)
  }

  /** Reads `texto` as commands. `entrada` is what its first command gets on stdin. */
  codigo(texto, entrada = NADA, fundo = 0, linhaBase = 0) {
    if (fundo > FUNDO || ++this.lidos > COMANDOS) {
      this.achar('decodifica', linhaBase || 1)
      return NADA
    }
    return this.lista(montar(tokenizar(String(texto), this.windows)), entrada, fundo, linhaBase)
  }

  lista(pipelines, entrada, fundo, base) {
    let saida = NADA
    for (const etapas of pipelines) {
      let fluxo = entrada
      for (const etapa of etapas) fluxo = this.etapa(etapa, fluxo, fundo, base)
      if (saida.tipo === null && (fluxo.tipo || saida.texto === null)) saida = fluxo
    }
    return saida
  }

  /** A word as a string with marks. Substitutions run here, and what they do is judged. */
  texto(partes, fundo, linha) {
    let s = ''
    for (const p of partes ?? []) {
      if (p.lit !== undefined) s += p.lit
      else if (p.nome !== undefined) {
        if (this.marcas.has(p.nome)) s += SAIDA[this.marcas.get(p.nome)]
        else s += this.valores.get(p.nome) ?? `$${p.nome}`
      } else s += this.substituicao(p, fundo, linha)
      if (s.length > TEXTO) {
        this.achar('decodifica', linha)
        return DESCONHECIDO
      }
    }
    return s
  }

  substituicao({ sub, arquivo, escreve }, fundo, linha) {
    if (escreve) {
      this.leitores.push(sub)
      return DESCONHECIDO
    }
    // `$(command -v x)` is the program x, not its output.
    const m = /^\s*(?:command\s+-[vV]|which|type\s+-P)\s+([\w./+-]+)\s*$/.exec(sub)
    if (m && !arquivo) return m[1]
    const r = this.codigo(sub, NADA, fundo + 1, linha)
    if (r.tipo) return (arquivo ? ARQUIVO : SAIDA)[r.tipo]
    return !arquivo && r.texto !== null && r.texto.length < 4096
      ? r.texto.replace(/\n+$/, '')
      : DESCONHECIDO
  }

  arquivoDeFora(nome) {
    const marcado = tipoDe(nome, ARQUIVO)
    if (marcado) return marcado
    const alvo = caminhoNormal(nome)
    if (this.arquivos.has(alvo)) return this.arquivos.get(alvo)
    for (const [pasta, tipo] of this.pastas) if (alvo.startsWith(`${pasta}/`)) return tipo
    if (this.aqui && /^\.[\\/]/.test(nome)) return this.aqui
    const base = alvo.split('/').pop()
    for (const [outro, tipo] of this.arquivos) {
      const semPasta = !alvo.includes('/') || !outro.includes('/')
      if (semPasta && base.length > 1 && outro.split('/').pop() === base) return tipo
    }
    return null
  }

  gravar(nome, tipo) {
    if (tipo && nome && this.arquivos.size < 1000 && !/^(?:\/dev\/|nul$|-$)/i.test(nome)) {
      this.arquivos.set(caminhoNormal(nome), tipo)
    }
  }

  atribuir(palavra) {
    const m = ATRIBUI.exec(palavra)
    if (!m) return false
    const valor = palavra.slice(m[0].length)
    const tipo = tipoDe(valor, SAIDA)
    this.marcas.delete(m[1])
    this.valores.delete(m[1])
    if (tipo) this.marcas.set(m[1], tipo)
    else if (!valor.includes(DESCONHECIDO)) this.valores.set(m[1], valor)
    return true
  }

  etapa(etapa, entradaDoCano, fundo, base) {
    const linha = base ? base : etapa.linha
    let entrada = entradaDoCano
    const destinos = []
    const leitoresDeFora = this.leitores
    this.leitores = []
    for (const r of etapa.redirs) {
      const alvo = this.texto(r.alvo, fundo, linha)
      if (r.corpo !== undefined) {
        // An unquoted body is expanded by the outer shell; read as code it says the
        // same thing, because a substitution in command position is judged there.
        entrada = { tipo: null, texto: r.corpo }
      } else if (r.redir === '<<<') entrada = { tipo: tipoDe(alvo, SAIDA), texto: alvo }
      else if (r.redir === '<' || r.redir === '<>') {
        entrada = { tipo: this.arquivoDeFora(alvo), texto: null }
      } else if (r.redir.startsWith('>') && !r.erro) {
        destinos.push(alvo)
        if (r.redir !== '>>') this.arquivos.delete(caminhoNormal(alvo))
      }
    }
    const saida = etapa.grupo
      ? this.lista(etapa.grupo, entrada, fundo, base)
      : this.simples(
          etapa.palavras.flatMap((p) => this.palavras(p, fundo, linha)),
          entrada,
          fundo,
          linha,
        )
    const leitores = this.leitores
    this.leitores = leitoresDeFora
    for (const sub of leitores) {
      this.codigo(sub, saida.tipo ? saida : entrada, fundo + 1, linha)
    }
    if (!destinos.length) return saida
    for (const d of destinos) {
      this.gravar(d, saida.tipo)
      if (saida.texto === null) this.escritos.delete(caminhoNormal(d))
      else this.escritos.set(caminhoNormal(d), saida.texto)
    }
    return NADA
  }

  /** One word, or the words an unquoted variable of known text splits into. */
  palavras(partes, fundo, linha) {
    const texto = this.texto(partes, fundo, linha)
    const solta = partes.length === 1 && partes[0].nome !== undefined && !partes[0].citado
    return solta && /\s/.test(texto.trim()) ? texto.trim().split(/\s+/) : [texto]
  }

  /** One simple command: words with marks, and what arrives on its input. */
  simples(palavras, entrada, fundo, linha) {
    let k = 0
    while (CONTROLE.has(palavras[k]) || DECLARAM.has(palavras[k])) k++
    while (k < palavras.length && this.atribuir(palavras[k])) k++
    let argv = palavras.slice(k)
    if (!argv.length) return NADA

    // `sudo`, `env X=1`, `timeout 5`, `nohup`, ... start the rest of their words.
    for (let volta = 0; volta < 16; volta++) {
      const base = nomeDoPrograma(argv[0])
      if (base === 'command' && /^-[vV]$/.test(argv[1] ?? '')) return NADA
      if (base === 'env' && argv.some((a) => a === '-S' || a.startsWith('--split-string'))) {
        const q = argv.findIndex((a) => a === '-S' || a.startsWith('--split-string'))
        const resto = argv[q].includes('=') ? argv[q].replace(/^[^=]*=/, '') : ''
        return this.codigo([resto, ...argv.slice(q + 1)].join(' '), entrada, fundo + 1, linha)
      }
      const semNada = semPrefixo(argv)
      if (semNada === null) break
      if (base === 'xargs') {
        // What xargs reads becomes words of the program it starts.
        const troca = /^-I(.*)$/.exec(argv.find((a) => a.startsWith('-I')) ?? '')
        const token = troca ? troca[1] || argv[argv.indexOf('-I') + 1] : null
        const lido = entrada.tipo ? SAIDA[entrada.tipo] : DESCONHECIDO
        argv = token ? semNada.map((a) => a.split(token).join(lido)) : [...semNada, lido]
        entrada = NADA
      } else argv = semNada
      if (!argv.length) return NADA
    }

    const inicio = argv[0]
    // The output of a download, or a file it wrote, in the place of a program.
    const comoPrograma = [...Object.entries(SAIDA), ...Object.entries(ARQUIVO)].find(([, m]) =>
      inicio.startsWith(m),
    )
    if (comoPrograma) this.achar(comoPrograma[0], linha)
    this.achar(this.arquivoDeFora(inicio), linha)
    if (COMPARTILHAMENTO.test(inicio)) this.achar('baixa', linha)
    const escrito = this.escritos.get(caminhoNormal(inicio))
    if (escrito !== undefined) return this.codigo(escrito, entrada, fundo + 1, linha)

    this.pacotes(argv, linha)
    const nome = nomeDoPrograma(inicio)
    const args = argv.slice(1)
    if (nome === 'su') {
      const q = args.findIndex((a) => a === '-c' || a === '--command')
      return q === -1 ? NADA : this.shell(['-c', ...args.slice(q + 1)], entrada, fundo, linha)
    }
    if (SHELLS.has(nome)) return this.shell(args, entrada, fundo, linha)
    if (POWERSHELLS.has(nome)) return this.powershell(args, entrada, fundo, linha)
    if (inicio === '.' || nome === 'source') {
      return DA_ENTRADA.test(args[0] ?? '')
        ? this.daEntrada(entrada, fundo, linha)
        : this.roda(args[0], fundo, linha)
    }
    if (nome === 'eval') return this.codigo(args.join(' '), entrada, fundo + 1, linha)
    if (nome === 'trap') return this.codigo(args[0] ?? '', NADA, fundo + 1, linha)
    if (nome === 'cmd') {
      const q = args.findIndex((a) => /^\/{1,2}[ck]$/i.test(a))
      return q === -1 ? NADA : this.codigo(args.slice(q + 1).join(' '), entrada, fundo + 1, linha)
    }
    if (nome === 'read' || nome === 'mapfile' || nome === 'readarray') {
      for (const a of args) if (entrada.tipo && /^\w+$/.test(a)) this.marcas.set(a, entrada.tipo)
      return NADA
    }
    if (INTERPRETADORES.has(nome)) return this.interpretador(nome, args, entrada, fundo, linha)
    if (ABREM_ENDERECO.has(nome) && args.some((a) => /\bhttps?:|^\\\\/i.test(a))) {
      this.achar('baixa', linha)
    }
    if (BAIXADORES.has(nome)) return this.download(nome, args)
    if (nome === 'gh' && /^(?:api|gist)$/.test(args[0] ?? '')) return { tipo: 'baixa', texto: null }
    const decodificado = this.decodifica(nome, args, entrada)
    if (decodificado) return decodificado

    if (/[\\/]/.test(inicio) || /\.(?:sh|bash|zsh|ps1)$/i.test(inicio)) this.scripts.push(inicio)
    this.pastaDeFora(nome, args, entrada)
    if (nome === 'tee') for (const a of args) this.gravar(a, entrada.tipo)
    if (nome === 'cp' || nome === 'mv' || nome === 'install' || nome === 'ln') {
      const operandos = args.filter((a) => !a.startsWith('-'))
      const tipo = operandos
        .slice(0, -1)
        .map((a) => this.arquivoDeFora(a))
        .find(Boolean)
      this.gravar(operandos[operandos.length - 1], tipo)
    }
    if (!REPASSAM.has(nome)) return { tipo: entrada.tipo, texto: null }
    const leArquivos = nome !== 'echo' && nome !== 'printf'
    const doArgumento = args
      .map((a) => origemDe(a) ?? (leArquivos && !a.startsWith('-') ? this.arquivoDeFora(a) : null))
      .find(Boolean)
    const tipo = entrada.tipo ?? doArgumento ?? null
    let texto = null
    if (nome === 'echo') texto = args.filter((a) => !/^-[neE]+$/.test(a)).join(' ')
    else if (nome === 'printf') texto = args.slice(args.length > 1 ? 1 : 0).join(' ')
    else if (nome === 'cat' && !args.some((a) => !a.startsWith('-'))) texto = entrada.texto
    return { tipo, texto }
  }

  /** Runs `entrada` as shell code: marked bytes are the finding, known text is read. */
  daEntrada(entrada, fundo, linha) {
    if (entrada.tipo) this.achar(entrada.tipo, linha)
    else if (entrada.texto !== null) return this.codigo(entrada.texto, NADA, fundo + 1, linha)
    return NADA
  }

  roda(operando, fundo, linha) {
    if (operando === undefined) return NADA
    if (COMPARTILHAMENTO.test(operando)) this.achar('baixa', linha)
    const escrito = this.escritos.get(caminhoNormal(operando))
    if (escrito !== undefined) return this.codigo(escrito, NADA, fundo + 1, linha)
    const tipo = this.arquivoDeFora(operando) ?? (/^[\w.-]+$/.test(operando) ? this.aqui : null)
    if (tipo) this.achar(tipo, linha)
    else this.scripts.push(operando)
    return NADA
  }

  /** Folders a clone or an archive fills, and a `cd` into one of them. */
  pastaDeFora(nome, args, entrada) {
    const operandos = args.filter((a) => !a.startsWith('-'))
    const encher = (pasta, tipo) => {
      const alvo = caminhoNormal(pasta ?? '').replace(/\/+$/, '')
      if (tipo && alvo && alvo !== '.') this.pastas.set(alvo, tipo)
    }
    if (nome === 'git' && operandos[0] === 'clone' && operandos[1]) {
      const origem = operandos.slice(1).find((a) => /:|^[\w.-]+@/.test(a))
      const depois = origem === undefined ? [] : operandos.slice(operandos.indexOf(origem) + 1)
      if (origem) encher(depois[0] ?? nomeNoEndereco(origem).replace(/\.git$/, ''), 'baixa')
    } else if (nome === 'cd' || nome === 'pushd') {
      const alvo = caminhoNormal(operandos[0] ?? '').replace(/\/+$/, '')
      this.aqui = this.pastas.get(alvo) ?? this.arquivoDeFora(`${alvo}/x`)
    } else if (/^(?:tar|bsdtar|unzip)$/.test(nome)) {
      const q = args.findIndex((a) => a === '-C' || a === '--directory' || a === '-d')
      const tipo = entrada.tipo ?? operandos.map((a) => this.arquivoDeFora(a)).find(Boolean)
      if (q !== -1) encher(args[q + 1], tipo)
    }
  }

  shell(args, entrada, fundo, linha) {
    let k = 0
    let daEntrada = false
    for (; k < args.length; k++) {
      const a = args[k]
      if (/^-[A-Za-z]*c[A-Za-z]*$/.test(a)) {
        let q = k + 1
        while (q < args.length && /^-[A-Za-z-]/.test(args[q])) q++
        if (args[q] === undefined) return NADA
        // `sh -c 'code' name a b`: the words after the code are $0, $1, $2.
        const antes = new Map(this.marcas)
        args.slice(q + 1).forEach((v, n) => {
          const tipo = tipoDe(v, SAIDA)
          if (tipo) for (const nome of [String(n), '@', '*']) this.marcas.set(nome, tipo)
        })
        const saida = this.codigo(args[q], entrada, fundo + 1, linha)
        this.marcas = antes
        return saida
      }
      if (/^-[A-Za-z]*s[A-Za-z]*$/.test(a)) {
        daEntrada = true
        break
      }
      if (/^(?:[-+][oO]|--rcfile|--init-file)$/.test(a)) k++
      else if (a === '-' || a === '--') {
        k++
        break
      } else if (!/^[-+]/.test(a)) break
    }
    const operando = args[k]
    if (daEntrada || operando === undefined || DA_ENTRADA.test(operando)) {
      return this.daEntrada(entrada, fundo, linha)
    }
    return this.roda(operando, fundo, linha)
  }

  interpretador(nome, args, entrada, fundo, linha) {
    const forma = INTERPRETADORES.get(nome)
    let k = 0
    if (forma.subexecuta && args[0] === forma.subexecuta) k = 1
    if (forma.subcodigo && args[0] === forma.subcodigo) {
      const codigo = args.slice(1).find((a) => !a.startsWith('-'))
      this.inline(nome, codigo ?? '', fundo, linha)
      return NADA
    }
    for (; k < args.length; k++) {
      const a = args[k]
      const [chave, valor] = a.startsWith('--') && a.includes('=') ? a.split(/=([\s\S]*)/) : [a]
      if (forma.codigo?.includes(chave) || forma.grupo?.test(a)) {
        const codigo = valor ?? args[k + 1] ?? ''
        // `... | python3 -c "exec(sys.stdin.read())"`: the code runs its input.
        if (entrada.tipo && avaliaTexto(nome, codigo) && LE_A_ENTRADA.test(codigo)) {
          this.achar(entrada.tipo, linha)
        }
        this.inline(nome, codigo, fundo, linha)
        return { tipo: entrada.tipo, texto: null }
      }
      if (forma.modulo?.includes(a)) return { tipo: entrada.tipo, texto: null }
      if (forma.valor.includes(a)) k++
      else if (a === '-' || !a.startsWith('-')) break
    }
    const operando = args[k]
    if (operando === undefined || operando === '-') {
      if (entrada.tipo) this.achar(entrada.tipo, linha)
      else if (entrada.texto !== null) this.inline(nome, entrada.texto, fundo, linha)
      return NADA
    }
    const tipo = this.arquivoDeFora(operando)
    if (tipo) this.achar(tipo, linha)
    return { tipo: entrada.tipo, texto: null }
  }

  /**
   * Inline code of another language. Two ways in: it evaluates text it fetches or
   * decodes, or it hands a shell a string that, read as a command, does.
   */
  inline(nome, codigo, fundo, linha) {
    const aberto = new RegExp(`^\\s*[${SAIDA.baixa}${SAIDA.decodifica}]`).test(codigo)
    if (aberto) this.achar(tipoDe(codigo, SAIDA), linha)
    if (avaliaTexto(nome, codigo)) {
      if (BUSCA.test(codigo)) this.achar('baixa', linha)
      if (DECODIFICA.test(codigo)) this.achar('decodifica', linha)
    }
    if (!CHAMA_PROCESSO.test(codigo)) return
    for (const m of codigo.matchAll(/(["'`])((?:\\.|(?!\1)[\s\S])*)\1/g)) {
      this.codigo(m[2].replace(/\\(["'`\\])/g, '$1'), NADA, fundo + 1, linha)
    }
  }

  powershell(args, entrada, fundo, linha) {
    for (let k = 0; k < args.length; k++) {
      const a = args[k].toLowerCase()
      // PowerShell takes any unambiguous prefix of a parameter name.
      if (/^[-/](?:e|ec|en|enc|enco|encod\w*)$/.test(a)) {
        this.achar('decodifica', linha)
        return NADA
      }
      if (/^[-/]c(?:o|om\w*)?$/.test(a)) {
        const resto = args.slice(k + 1).join(' ')
        if (resto.trim() === '-') return this.entradaDoPowershell(entrada, linha)
        return this.textoPowershell(resto, fundo, linha)
      }
      if (/^[-/]f(?:i\w*)?$/.test(a)) {
        const alvo = args[k + 1]
        if (alvo === '-') return this.entradaDoPowershell(entrada, linha)
        return this.roda(alvo, fundo, linha)
      }
      if (/^[-/](?:ex\w*|ep|w|wi\w*|wo\w*|wd|in\w*|if|o\w*|v\w*|psc\w*|conf\w*|set\w*)$/.test(a))
        k++
      else if (a === '-') return this.entradaDoPowershell(entrada, linha)
      else if (!/^[-/][a-z]/.test(a)) {
        const resto = args.slice(k)
        if (/\.ps1$/i.test(resto[0])) return this.roda(resto[0], fundo, linha)
        return this.textoPowershell(resto.join(' '), fundo, linha)
      }
    }
    return this.entradaDoPowershell(entrada, linha)
  }

  entradaDoPowershell(entrada, linha) {
    this.achar(entrada.tipo, linha)
    return NADA
  }

  /**
   * PowerShell text, by where its words are: outside a string, inside the `$(...)`
   * of a double-quoted one, or in the string an evaluator takes. It has no pipe of
   * bytes into a shell to follow; what it has is one command that evaluates text.
   */
  textoPowershell(bruto, fundo, linha) {
    // A backtick before a character is dropped, which spells any name in halves.
    const texto = bruto.replace(/`(?=[^\s])/g, '')
    const marcado = tipoDe(texto, SAIDA)
    if (marcado && new RegExp(`(?:^|[;|\\n&(])\\s*[${SAIDA[marcado]}]`).test(texto)) {
      this.achar(marcado, linha)
    }
    const codigo = codigoPowershell(texto)
    const avalia = PS_AVALIA.exec(texto)
    if (avalia && PS_AVALIA.test(codigo)) {
      const aqui = linha + texto.slice(0, avalia.index).split('\n').length - 1
      if (PS_BAIXA.test(codigo) || marcado === 'baixa') this.achar('baixa', aqui)
      if (PS_DECODIFICA.test(codigo) || marcado === 'decodifica') this.achar('decodifica', aqui)
    }
    // Written to a file and started: the file name appears again where a program goes.
    if (PS_BAIXA.test(codigo)) {
      for (const m of [...texto.matchAll(PS_DESTINO)].slice(0, 50)) {
        const alvo = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6] ?? '').trim()
        const base = alvo.replace(/\\/g, '/').split('/').pop()
        if (base.length < 2) continue
        const inicioDeComando = j(
          '(?:^|[;|\\n&{(]|\\b(?:start-',
          'process|sa',
          'ps|start|-fi',
          'le|-filepath|\\.)\\s)\\s*["\']?[^\\s"\';|]*',
        )
        const escapado = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const depois = texto.slice(m.index + m[0].length)
        if (new RegExp(inicioDeComando + escapado, 'i').test(depois)) this.achar('baixa', linha)
      }
    }
    // A Windows line may start another shell: read the text as commands too.
    if (fundo < FUNDO && /\b(?:cmd|bash|sh|wsl|python3?|node)(?:\.exe)?\s/i.test(codigo)) {
      this.codigo(texto, NADA, fundo + 1, linha)
    }
    return NADA
  }

  download(nome, args) {
    const wget = nome.startsWith(j('wg', 'et'))
    const { opcoes, operandos } = lerOpcoes(
      args,
      wget ? 'OPoaetTUiARDlwQB' : 'odHXuUAebcFTxmwKEyYzCrPQtD',
    )
    const enderecos = operandos.filter((a) => !a.startsWith('-'))
    let paraArquivo = false
    let naSaida = !wget
    const pasta = opcoes.find(([o]) => o === '-P' || o === '--directory-prefix')?.[1]
    const comPasta = (n) => (wget && pasta ? `${pasta.replace(/[\\/]+$/, '')}/${n}` : n)
    for (const [o, v] of opcoes) {
      const nomeado = wget
        ? o === '-O' || o === '--output-document'
        : o === '-o' || o === '--output' || o === '--out'
      if (nomeado) {
        if (/^(?:-|\/dev\/(?:stdout|fd\/1))$/.test(v)) naSaida = true
        else {
          this.gravar(v, 'baixa')
          paraArquivo = true
        }
      } else if (!wget && (o === '-O' || o === '--remote-name' || o === '--remote-name-all')) {
        for (const e of enderecos) this.gravar(nomeNoEndereco(e), 'baixa')
        paraArquivo = true
      }
    }
    if (wget && !naSaida && !paraArquivo) {
      for (const e of enderecos) this.gravar(comPasta(nomeNoEndereco(e)), 'baixa')
    }
    return naSaida && !paraArquivo ? { tipo: 'baixa', texto: null } : NADA
  }

  /** The output of a program that turns unreadable text into readable text, or null. */
  decodifica(nome, args, entrada) {
    const junto = args.join(' ')
    const tem = (re) => args.some((a) => re.test(a))
    const deBase = /^(?:base(?:32|64|nc)|gbase64)$/.test(nome) && tem(/^(?:-[A-Za-z]*[dD]|--d\w*)/)
    const deOpenssl = nome === 'openssl' && /\b(?:base64|enc)\b/.test(junto) && tem(/^-d$/)
    const deXxd = nome === 'xxd' && tem(/^-[a-z]*r/)
    const deUu = nome === 'uudecode'
    const dePacote =
      /^(?:gunzip|zcat|bzcat|xzcat|zstdcat|lz4cat)$/.test(nome) ||
      (/^(?:gzip|bzip2|xz|zstd|lz4)$/.test(nome) && tem(/^(?:-[a-z]*d|--d\w*)/))
    if (nome === j('cert', 'util')) {
      const operandos = args.filter((a) => !/^[-/]/.test(a))
      const ultimo = operandos[operandos.length - 1]
      if (tem(/^[-/]urlcache$/i)) this.gravar(ultimo, 'baixa')
      else if (tem(/^[-/]decode(?:hex)?$/i)) this.gravar(ultimo, 'decodifica')
      return NADA
    }
    if (!deBase && !deOpenssl && !deXxd && !deUu && !dePacote) return null
    return { tipo: entrada.tipo ?? 'decodifica', texto: null }
  }

  /** The package runners unpinned-remote-exec judges, and a module run from a URL. */
  pacotes(argv, linha) {
    // The runner and what it runs are at the front; the rest are its arguments.
    const limpo = argv.slice(0, 200).map((a) => a.replace(TODAS_AS_MARCAS, ''))
    const { execucoes } = classificarLancamento(limpo, { EXECUTORES_REMOTOS, SINAIS_DE_SHELL })
    for (const { familia, pacotes } of execucoes) {
      for (const pacote of pacotes) {
        if (fixacao(pacote, familia) === false) this.achar('pacote', linha)
        // A version or a commit in the address is as far as a URL can be pinned.
        const solto = !/@v?\d+\.\d+\.\d+|[0-9a-f]{40}/.test(pacote.espec)
        if (familia === 'deno' && /^https?:/i.test(pacote.espec) && solto) {
          this.achar('baixa', linha)
        }
      }
    }
  }
}

// ─────────────────────────────────────────────────────── inline languages

const alternativa = (lista) => [...nomes(lista)].map((s) => s.replace(/\./g, '\\.')).join('|')

/** Reads an address. */
const BUSCA = new RegExp(
  `\\b(?:${alternativa(
    'url+open url+retrieve requests.+get httpx.+get aiohttp fet+ch axi+os https.+get http.+get ' +
      'open-+uri URI.+open LWP Net::+HTTP file_get_+contents XMLHttp+Request',
  )})\\b`,
)
/** Turns text into code. `exec(` does that in Python and starts a process in Node. */
const AVALIA = new RegExp(
  `\\b(?:${alternativa('ev+al runIn+ThisContext runIn+NewContext instance_+eval')})\\b|\\bFunction\\s*\\(`,
)
const AVALIA_EM_PYTHON = new RegExp(`\\b(?:${alternativa('ev+al ex+ec exec+file run+py')})\\b`)
const avaliaTexto = (nome, codigo) =>
  (nome === j('pyth', 'on') ? AVALIA_EM_PYTHON : AVALIA).test(codigo)
const DECODIFICA = new RegExp(
  `${alternativa('b64+decode b32+decode a85+decode un+hexlify from+hex decode_+base64 marshal.+loads')}|` +
    j('\\bat', 'ob\\b|base64["\']\\s*\\)|Base64[.:]+(?:strict_)?decode'),
)
/** Reads what the pipe brings: `sys.stdin`, `readFileSync(0)`, `<STDIN>`. */
const LE_A_ENTRADA = /\bstdin\b|readFileSync\(\s*0|\binput\(\)|<>/i
/** Starts a process: a string next to one of these may be a command line. */
const CHAMA_PROCESSO =
  /\b(?:system|popen|subprocess|child_process|check_output|check_call|exec\w*|spawn\w*|shell|run|call|sh)\b/

// ─────────────────────────────────────────────────────────────── PowerShell

const PS_AVALIA = new RegExp(
  j('\\b(?:ie', 'x|invoke-exp', 'ression)\\b|\\[scriptblock\\]::cre', 'ate|\\.invokescript\\('),
  'i',
)
const PS_BAIXA = new RegExp(
  j(
    '\\b(?:ir',
    'm|iw',
    'r|invoke-rest',
    'method|invoke-web',
    'request|start-bits',
    'transfer|cu',
    'rl(?:\\.exe)?|wg',
    'et)\\b|download(?:str',
    'ing|fi',
    'le|da',
    'ta)|net\\.web',
    'client|http',
    'client|\\[net\\.web',
    'request\\]',
  ),
  'i',
)
const PS_DECODIFICA = new RegExp(j('frombase64', 'string|\\[convert\\]::from'), 'i')
/** Where a PowerShell download writes: `-OutFile x`, `-Destination x`, `DownloadFile(u, x)`. */
const PS_DESTINO = new RegExp(
  j(
    '-(?:outf\\w*|dest\\w*|o)\\s+(?:"([^"]+)"|\'([^\']+)\'|([^\\s"\';|)]+))|',
    'downloadfi',
    'le\\([^,)]*,\\s*(?:"([^"]+)"|\'([^\']+)\'|([^\\s"\';|)]+))',
  ),
  'gi',
)

/**
 * PowerShell text without the text of its strings and comments, except the
 * `$(...)` of a double-quoted string, which runs, and the string an evaluator or a
 * nested shell takes, which is code.
 */
function codigoPowershell(texto) {
  const t = texto.replace(/<#[\s\S]*?#>/g, ' ')
  const vaiRodar = new RegExp(
    j(
      '(?:ie',
      'x|expres',
      'sion|::cre',
      'ate|-c(?:om\\w*)?|\\.invokescript)\\s*\\(*\\s*[&$({]*\\s*$',
    ),
    'i',
  )
  const saida = []
  // An evaluator stands right before its string, so the end of what was written is
  // enough to see it; reading the whole of it once per string is quadratic.
  let cauda = ''
  const escrever = (pedaco) => {
    saida.push(pedaco)
    cauda = (cauda + pedaco).slice(-80)
  }
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (c === '#' && /(?:^|\s)$/.test(cauda)) {
      while (i < t.length && t[i] !== '\n') i++
      continue
    }
    if (c !== '"' && c !== "'") {
      escrever(c)
      continue
    }
    let fim = i + 1
    let dentro = ''
    while (fim < t.length && t[fim] !== c) {
      if (c === '"' && t[fim] === '$' && t[fim + 1] === '(') {
        const ate = fimDoParentese(t, fim + 2)
        dentro += ` ${t.slice(fim + 2, ate)} `
        fim = ate + 1
      } else fim++
    }
    escrever(` ${vaiRodar.test(cauda) ? codigoPowershell(t.slice(i + 1, fim)) : dentro} `)
    i = fim
  }
  return saida.join('')
}

// ──────────────────────────────────────────────────────────────── the API

const CHAVES_POSIX = ['bash', 'sh', 'linux', 'osx']
const ehObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
/** A word as settings hold it: a string, or VS Code's `{ value, quoting }`. */
const palavraDe = (v) => (typeof v === 'string' ? v : ehObjeto(v) ? palavraDe(v.value) : null)
/** One word as a POSIX shell takes it back whole. */
const citar = (w) => (/^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`)

/** Every command text inside a settings value, each with the shell that reads it. */
function* textosDe(valor, dialeto, nomeados) {
  if (typeof valor === 'string') yield { texto: valor, dialeto }
  else if (Array.isArray(valor)) {
    // An argv: each item is already one word, so it is quoted back into a text.
    const palavras = valor.map(palavraDe).filter((w) => w !== null)
    if (palavras.length) yield { texto: palavras.map(citar).join(' '), dialeto }
  } else if (ehObjeto(valor)) {
    const comando = Array.isArray(valor.command) ? null : palavraDe(valor.command)
    const doShell = typeof valor.shell === 'string' ? nomeDoPrograma(valor.shell) : ''
    const seu = POWERSHELLS.has(doShell) ? 'powershell' : SHELLS.has(doShell) ? 'posix' : dialeto
    if (comando !== null) {
      const args = Array.isArray(valor.args) ? valor.args.map(palavraDe) : []
      yield {
        texto: [comando, ...args.filter((w) => w !== null).map(citar)].join(' '),
        dialeto: seu,
      }
    } else if (Array.isArray(valor.command)) yield* textosDe(valor.command, seu, false)
    for (const k of CHAVES_POSIX) yield* textosDe(valor[k], 'posix', false)
    yield* textosDe(valor.powershell, 'powershell', false)
    yield* textosDe(valor.windows, dialeto, false)
    if (nomeados) for (const v of Object.values(valor)) yield* textosDe(v, dialeto, false)
  }
}

function ler(textos) {
  const achados = new Map()
  const scripts = new Set()
  const juntar = (leitor) => {
    for (const [tipo, linha] of leitor.achados) if (!achados.has(tipo)) achados.set(tipo, linha)
    for (const s of leitor.scripts) if (s.replace(TODAS_AS_MARCAS, '') === s) scripts.add(s)
  }
  for (const { texto, dialeto } of textos) {
    const limpo = texto.replace(TODAS_AS_MARCAS, ' ').replace(/\r\n/g, '\n')
    const leituras = dialeto === 'ambos' ? [false, true] : dialeto === 'posix' ? [false] : []
    for (const windows of leituras) {
      const leitor = new Leitor({ windows })
      leitor.codigo(limpo)
      juntar(leitor)
    }
    if (dialeto !== 'posix') {
      const leitor = new Leitor({ windows: true })
      leitor.textoPowershell(limpo, 0, 1)
      juntar(leitor)
    }
  }
  return { achados, scripts: [...scripts] }
}

export const julgarComando = (valor, { nomeados = false } = {}) =>
  ler(textosDe(valor, 'ambos', nomeados))

export const julgarScript = (texto, dialeto) => ler([{ texto, dialeto }])
