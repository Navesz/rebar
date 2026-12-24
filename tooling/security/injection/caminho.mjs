// caminho — the five functions of `node:path`.posix the injection rules call.
//
// Repository paths are always `/` separated, so only the POSIX half was ever used. It is
// written out because a browser has no `node:path`, and it runs on both sides, Node
// included: two implementations would be one more place where the same repository could
// get two answers. `prove-plataforma.mjs` compares each function with Node's own over
// every short string of the characters that matter and a few thousand long ones.

function semBarrasNoFim(p) {
  let fim = p.length
  while (fim > 1 && p[fim - 1] === '/') fim--
  return p.slice(0, fim)
}

function basename(p) {
  const s = semBarrasNoFim(p)
  return s === '/' ? '' : s.slice(s.lastIndexOf('/') + 1)
}

function dirname(p) {
  if (p === '') return '.'
  const s = semBarrasNoFim(p)
  const k = s.lastIndexOf('/')
  if (k === -1) return '.'
  if (k === 0) return '/'
  // Node keeps exactly two leading slashes, which POSIX leaves to the system.
  if (k === 1 && s[0] === '/') return '//'
  return s.slice(0, k)
}

function extname(p) {
  const nome = basename(p)
  const k = nome.lastIndexOf('.')
  // `.env` and `..` have no extension; `a.` has an empty one, spelled as the dot.
  return k <= 0 || nome === '..' ? '' : nome.slice(k)
}

function normalize(p) {
  if (p === '') return '.'
  const absoluto = p[0] === '/'
  const partes = []
  for (const parte of p.split('/')) {
    if (parte === '' || parte === '.') continue
    if (parte !== '..') partes.push(parte)
    else if (partes.length && partes[partes.length - 1] !== '..') partes.pop()
    else if (!absoluto) partes.push('..')
  }
  let s = partes.join('/')
  if (s === '' && !absoluto) s = '.'
  if (s !== '' && p.endsWith('/')) s += '/'
  return absoluto ? `/${s}` : s
}

const join = (...partes) => normalize(partes.filter((p) => p !== '').join('/'))

export const posix = Object.freeze({ basename, dirname, extname, join, normalize })
