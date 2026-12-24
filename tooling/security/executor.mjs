// executor — runs rules over one target and says what each one came to.
//
// One function for both ways of reading a repository: `index.mjs` hands it a clone, and
// `web/index.mjs` what a browser downloaded. A rule that threw means the same in both.

/**
 * `passou` · `reprovou` · `na` · `quebrou` are the state VALUES the `--json`
 * carries, and `tooling/rebar-check/proofs/prove.mjs` compares them literally
 * against what each proof case declares. They stay in Portuguese: translated,
 * every side of every case reads as a state that does not exist.
 *
 * @param {object} r the target: `r.dir` is what the rules hand to their reader
 * @param {object[]} regras
 */
export function julgar(r, regras) {
  return regras.map((regra) => {
    const achados = []
    // The findings of this rule as data, for the report. See `relatar`.
    r.achados = achados
    const base = {
      id: regra.id,
      titulo: regra.titulo,
      classe: regra.classe,
      nivel: regra.nivel,
      achados,
    }
    let saida
    try {
      saida = regra.checar(r)
    } catch (e) {
      // BROKE is a defect of THIS tool. It never enters the target's score, and
      // 127 dominates 1: you do not accuse a repository with a ruler that broke.
      return { ...base, estado: 'quebrou', motivo: `${e.message}` }
    }
    if (saida === null || saida === undefined) return { ...base, estado: 'passou' }
    if (typeof saida === 'object' && saida.na) return { ...base, estado: 'na', motivo: saida.na }
    // PASSED, WITH A HOLE NAMED. Still three states — `nota` does not change the
    // verdict, the score or the exit code; it is the only channel a rule has to
    // say "what I did read is clean, and I did not read all of it". It prints as
    // `⚠`, which is the marker `verify.config.mjs` already declares as `avisar`
    // for the `security-self` step, so the gate shows it instead of discarding
    // the stdout of a step that passed.
    if (typeof saida === 'object' && saida.nota)
      return { ...base, estado: 'passou', nota: String(saida.nota) }
    return { ...base, estado: 'reprovou', motivo: String(saida) }
  })
}
