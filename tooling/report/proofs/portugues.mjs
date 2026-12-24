// portugues — words of the language this code is written in, to look for in its output.
//
// The identifiers here are Portuguese and what a person reads is English, so a leak is one
// of OUR words, not any Portuguese: a repository in Portuguese may print its own paths.
export const PALAVRAS_DA_CASA =
  /\b(?:nao|para|chave|credencial|senha|regra|regras|motivo|arquivo|servidor|ponteiro|cabecalho|conexao|linha|repositorio|autorizacao|atribuida|vocativo|ocultacao|sobrepor|condicional|determinística|heurística|reprovou|passou|quebrou|achado|achados|conserto|falha|aviso|porque)\b/i
