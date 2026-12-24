// validar-esquema — enough of JSON Schema draft-04 to hold a document against the SARIF
// schema, and not one keyword more.
//
// The root of this repository has one dependency and it is prettier, so there is no
// validator to import. What makes a small one honest is the last line of `conferir`: a
// keyword it does not know THROWS. A schema that grows cannot be half checked in silence.
//
// `sarif-schema-2.1.0.json`, next to this file, is the OASIS schema as published in
// oasis-tcs/sarif-spec (sarif-2.1/schema, blob 0f58372b548f60c84d20fca77687435e71b3b3a3),
// byte for byte. It is test material and does not go in the package.

const SO_TEXTO = new Set(['$schema', 'id', 'title', 'description', 'default', 'definitions'])

const tipoDe = (v) =>
  v === null
    ? 'null'
    : Array.isArray(v)
      ? 'array'
      : typeof v === 'number'
        ? Number.isInteger(v)
          ? 'integer'
          : 'number'
        : typeof v

const FORMATOS = {
  uri: (s) => URL.canParse(s),
  'uri-reference': (s) => /^[^\s<>"{}|\\^`]*$/.test(s) && !/%(?![0-9A-Fa-f]{2})/.test(s),
  'date-time': (s) => !Number.isNaN(Date.parse(s)),
}

/** @returns {string[]} what is wrong, each with the pointer to it. Empty is valid. */
export function validar(documento, esquema) {
  const erros = []
  const resolver = (ref) => {
    if (!ref.startsWith('#/')) throw new Error(`a $ref this validator cannot follow: ${ref}`)
    return ref
      .slice(2)
      .split('/')
      .reduce((e, k) => e[k], esquema)
  }

  function conferir(v, e, onde, saida) {
    if (e.$ref) return conferir(v, resolver(e.$ref), onde, saida)
    const tipo = tipoDe(v)
    const diz = (s) => saida.push(`${onde || '/'}: ${s}`)
    for (const [palavra, x] of Object.entries(e)) {
      if (SO_TEXTO.has(palavra)) continue
      if (palavra === 'type') {
        const aceitos = [x].flat()
        if (!aceitos.includes(tipo) && !(tipo === 'integer' && aceitos.includes('number')))
          diz(`is ${tipo}, not ${aceitos.join(' or ')}`)
      } else if (palavra === 'enum') {
        if (!x.some((o) => o === v)) diz(`${JSON.stringify(v)} is not one of the allowed values`)
      } else if (palavra === 'required') {
        if (tipo === 'object')
          for (const k of x) if (!Object.hasOwn(v, k)) diz(`${k} is required and missing`)
      } else if (palavra === 'properties') {
        if (tipo === 'object')
          for (const [k, filho] of Object.entries(x))
            if (Object.hasOwn(v, k)) conferir(v[k], filho, `${onde}/${k}`, saida)
      } else if (palavra === 'additionalProperties') {
        if (tipo !== 'object') continue
        for (const k of Object.keys(v)) {
          if (Object.hasOwn(e.properties ?? {}, k)) continue
          if (x === false) diz(`${k} is not a property here`)
          else if (typeof x === 'object') conferir(v[k], x, `${onde}/${k}`, saida)
        }
      } else if (palavra === 'items') {
        if (tipo === 'array') v.forEach((i, n) => conferir(i, x, `${onde}/${n}`, saida))
      } else if (palavra === 'minItems') {
        if (tipo === 'array' && v.length < x) diz(`has ${v.length} item(s), fewer than ${x}`)
      } else if (palavra === 'uniqueItems') {
        if (tipo === 'array' && x && new Set(v.map((i) => JSON.stringify(i))).size !== v.length)
          diz('repeats an item')
      } else if (palavra === 'minimum') {
        if (typeof v === 'number' && v < x) diz(`${v} is below ${x}`)
      } else if (palavra === 'maximum') {
        if (typeof v === 'number' && v > x) diz(`${v} is above ${x}`)
      } else if (palavra === 'pattern') {
        if (tipo === 'string' && !new RegExp(x, 'u').test(v)) diz(`does not match ${x}`)
      } else if (palavra === 'format') {
        if (!FORMATOS[x]) throw new Error(`a format this validator does not know: ${x}`)
        if (tipo === 'string' && !FORMATOS[x](v)) diz(`is not a ${x}`)
      } else if (palavra === 'anyOf' || palavra === 'oneOf') {
        const tentativas = x.map((alternativa) => {
          const daqui = []
          conferir(v, alternativa, onde, daqui)
          return daqui
        })
        const boas = tentativas.filter((t) => !t.length).length
        if (palavra === 'anyOf' ? boas === 0 : boas !== 1) diz(`${boas} of the ${palavra} fit`)
      } else throw new Error(`a schema keyword this validator does not know: ${palavra}`)
    }
  }

  conferir(documento, esquema, '', erros)
  return erros
}
