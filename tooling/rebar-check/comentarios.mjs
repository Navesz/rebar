// comentarios — what a code file says once its comments are out.
//
// Out of rebar-check/index.mjs on 2026-12-24, text unchanged, because the security
// ruler reads the same function and that file starts git the moment it is loaded.
// A browser has no git: what judges a text must not import what opens a repository.
// index.mjs re-exports all three, so whoever imported them from there still does.

/**
 * Does a `/` open a regular expression, or divide? The last code character
 * before it decides — and for keywords the word decides, because `return /x/`
 * is a regex and `total / 2` is a division with `total` ending in a letter just
 * like `return`.
 */
const ABRE_REGEX = /[(,=:[!&|?{};+\-*%~^<>]$/
const PALAVRA_ANTES_DE_REGEX =
  /\b(return|typeof|instanceof|in|of|case|do|else|yield|await|new|delete|void|throw)$/

/**
 * Strips comments — and ONLY comments.
 *
 * It lives outside the content rule because six places depend on it for the
 * same reason, and the reason has been recorded in this file since the first
 * measurement: of the SEVEN occurrences the literal-color rule gave on prior-app,
 * FIVE were comments documenting the rule itself. A comment that trips the rule
 * it explains is the cheapest way to burn the tool — and it almost happened
 * again here: writing the client-a number out in full in the `telefone` note
 * made rebar accuse its own index.mjs, and writing `process` `.env.X` in the
 * `url-producao` note made `env-example` charge a `.env.example` for a variable
 * that does not exist.
 *
 * ── WHY IT IS NOT TWO REGEXES, which is what was here until 2026-09-06 ───────
 *
 *   t.replace(<block>, ' ').replace(<line>, '$1 ')
 *
 * where <block> matched from `/`+`*` to the next `*`+`/`, stopping at nothing,
 * and <line> matched from `//` to the end of the line as long as the preceding
 * character was not `:`. (Written that way, and not literally, because a
 * literal `*`+`/` in here would close this comment -- which is the same
 * blindness the text below describes, happening in this paragraph.)
 *
 * A regex does not know what a string is. A block opener INSIDE a string opened
 * a comment that only closed at the file's next block closer, and everything in
 * between was ERASED — with no line limit and leaving no trace. A `//` inside a
 * string ate the rest of the line.
 *
 * Erasing is the wrong outcome. The function exists to take out of the exam
 * what does not run; what it did was take out of the exam what does run, and
 * six rules judged the leftovers. One of them is the SECURITY rule:
 * `rejectUnauthorized: false` written after a string containing a block opener
 * left the audit in silence. A false negative shows up nowhere — it is the
 * worst thing a ruler does.
 *
 * ── THE PROPERTY THAT DECIDES THE DESIGN ─────────────────────────────────────
 *
 * ONLY THE COMMENT BRANCH ERASES. String, template and regular expression are
 * COPIED character by character; they exist here only so that the `//` and the
 * block opener inside them are not read as a comment. So getting string
 * detection wrong never erases code — at most it lets a comment through, which
 * is a false positive, and a false positive shows up in the face of whoever
 * runs it. The old way erred toward the other side.
 *
 * And a string ends at the line break, on purpose: an unclosed quote — or a
 * prose apostrophe, if this ever touches text — contaminates one line and never
 * the whole file. Same for the regular expression.
 *
 * The `:` before `//` is still protected, which is the usual `https://`; inside
 * a string it would already be protected now, but the body of the shell script
 * `ci-gates` assembles arrives here without quotes.
 */
// Exported for `prove-strip.mjs`: six rules judge what this function returns,
// and until 2026-09-06 nothing exercised it on its own.
export function semComentario(t) {
  return partirComentario(t).codigo
}

/**
 * The comments only, from the SAME machine.
 *
 * It exists because the `single-language` rule extracted comments with the same
 * naive `t.match(...)` pair that `semComentario` stopped being — written out here
 * rather than pasted, because a literal close-block inside this doc would end it.
 * Same reason as before: a regex does not know what a string is.
 * Measured in `new/gate/aplicar.mjs`: a block-opener inside a string literal
 * opened a bogus comment and dragged code into the text the rule was about to
 * judge.
 *
 * Two extractions of the same concept are two sources to diverge, and these did.
 * Now there is one.
 */
export function soComentario(t) {
  return partirComentario(t).comentarios
}

function partirComentario(t) {
  let saida = ''
  let notas = ''
  let anterior = '' // last code character emitted, ignoring whitespace
  let palavra = '' // and the last word, for `return /x/`
  // One item per open template. `chaves` is the depth of `${...}` inside it: 0
  // means we are in the body of the template, and not in the code.
  const templates = []
  let i = 0

  const codigo = (c) => {
    saida += c
    if (!/\s/.test(c)) {
      anterior = c
      palavra = /[\w$]/.test(c) ? palavra + c : ''
    }
  }

  while (i < t.length) {
    const topo = templates[templates.length - 1]
    const c = t[i]
    const d = t[i + 1] ?? ''

    // ── template body: only `\`, `${` and the backtick end it
    if (topo && topo.chaves === 0) {
      if (c === '\\') {
        saida += t.slice(i, i + 2)
        i += 2
        continue
      }
      if (c === '`') {
        templates.pop()
        codigo(c)
        i += 1
        continue
      }
      if (c === '$' && d === '{') {
        topo.chaves = 1
        saida += '${'
        i += 2
        continue
      }
      saida += c
      i += 1
      continue
    }

    // ── line comment. The `:` before it is the `https://`.
    if (c === '/' && d === '/' && anterior !== ':') {
      const de = i
      while (i < t.length && t[i] !== '\n') i += 1
      notas += `${t.slice(de, i)}\n`
      saida += ' '
      continue
    }

    // ── block comment. The line breaks stay: without them the text shrinks and
    //    every rule that counts lines starts pointing at the wrong one.
    if (c === '/' && d === '*') {
      const de = i
      i += 2
      while (i < t.length) {
        if (t[i] === '*' && t[i + 1] === '/') {
          i += 2
          break
        }
        if (t[i] === '\n') saida += '\n'
        i += 1
      }
      notas += `${t.slice(de, i)}\n`
      saida += ' '
      continue
    }

    // ── string. Copied whole; ends at the quote or at the line break.
    if (c === '"' || c === "'") {
      codigo(c)
      i += 1
      while (i < t.length) {
        if (t[i] === '\\') {
          saida += t.slice(i, i + 2)
          i += 2
          continue
        }
        if (t[i] === '\n') break
        const fechou = t[i] === c
        saida += t[i]
        i += 1
        if (fechou) break
      }
      continue
    }

    if (c === '`') {
      templates.push({ chaves: 0 })
      codigo(c)
      i += 1
      continue
    }

    // ── regular expression. Also copied, and also confined to one line.
    if (
      c === '/' &&
      (anterior === '' || ABRE_REGEX.test(anterior) || PALAVRA_ANTES_DE_REGEX.test(palavra))
    ) {
      codigo(c)
      i += 1
      let classe = false
      while (i < t.length) {
        if (t[i] === '\\') {
          saida += t.slice(i, i + 2)
          i += 2
          continue
        }
        if (t[i] === '\n') break
        if (t[i] === '[') classe = true
        else if (t[i] === ']') classe = false
        const fechou = t[i] === '/' && !classe
        saida += t[i]
        i += 1
        if (fechou) break
      }
      continue
    }

    // ── braces, which is what returns the template to its own body
    if (topo && c === '{') topo.chaves += 1
    if (topo && c === '}' && topo.chaves > 0) topo.chaves -= 1

    codigo(c)
    i += 1
  }

  return { codigo: saida, comentarios: notas }
}

/** No comments and no import lines: neither of the two is rendered. */
export function semComentarioNemImport(t) {
  return semComentario(t).replace(/^\s*import[^\n]*$/gm, ' ')
}
