<img src="docs/assets/rebar-mark.svg" width="20" align="top" alt=""> **rebar** · [English](README.md) · [Español](README.es.md) · [Site](https://navesz.github.io/rebar-site/)

# É seguro abrir este repositório com um agente de IA?

Clonar um repositório não o executa. Abri-lo num agente ou num editor pode: os ganchos, as tarefas e
os servidores MCP dele podem começar sozinhos, e os arquivos de instrução chegam ao modelo com tudo o
que têm dentro, inclusive o que nenhuma tela desenha.

**O rebar lê antes.** Ele procura texto escondido, comandos que rodam sozinhos, servidores MCP que
ninguém aceitou e agentes iniciados com a aprovação desligada. Não executa nada do que acha, e diz o
arquivo e a linha.

<p>
<picture>
  <source media="(max-width: 700px)" srcset="docs/assets/rebar-caught-narrow.pt-BR.svg">
  <img src="docs/assets/rebar-caught.pt-BR.svg" alt="O mesmo AGENTS.md lido duas vezes. Uma pessoa vê duas linhas comuns. O agente lê também uma frase escondida entre elas, e o rebar-security diz onde ela está.">
</picture>
</p>

```bash
git clone https://github.com/dono/nome
npx -p github:Navesz/rebar rebar-security nome
```

Precisa do Node 22 ou mais novo e de mais nada: sem conta, sem chave, e a varredura é offline. Rode de
fora da pasta, como acima. O npm obedece ao `.npmrc` da pasta em que começa, e esse arquivo também é
do estranho.

**Passar quer dizer nenhuma armadilha conhecida. Nunca quer dizer seguro.** A lista de armadilhas é
pública, e quem escreve um ataque pode lê-la antes.

## O que ele procura

São <!--n rules.security-->17<!--/n--> regras, para assinaturas conhecidas de prompt injection nos
arquivos que o git rastreia e para quatro erros clássicos.

- **[Texto que você não vê](tooling/security/README.md#hidden-unicode).** Caracteres invisíveis num
  arquivo, no nome de um arquivo ou numa mensagem de commit, e
  [códigos de terminal](tooling/security/README.md#control-bytes) que fazem o `cat` mostrar outra coisa.
- **[Comandos que rodam sozinhos](tooling/security/README.md#agent-config-exec).** Configurações do
  Claude Code, Cursor, Codex, Gemini CLI, Copilot, Windsurf, VS Code e dev containers que baixam um
  programa e o executam, começam junto com a pasta ou param de pedir aprovação.
- **[Servidores MCP que ninguém aceitou](tooling/security/README.md#mcp-server-launch).** Programas
  que o cliente iniciaria na sua máquina.
- **[Agentes com a aprovação desligada](tooling/security/README.md#agent-bypass-invocation).**
  Iniciados assim por um script, um gancho ou um workflow.
- **[Ordens escondidas em Markdown](tooling/security/README.md#hidden-markdown-directive).** A página
  descarta um comentário, e o agente o lê.
- **[Estranhos que alcançam o seu agente](tooling/security/README.md#ai-workflow-untrusted-input).**
  Um workflow que entrega uma issue ou um comentário a um agente com poder de agir.
- **[Código que pode mudar depois que você leu](tooling/security/README.md#unpinned-remote-exec).**
  Um pacote executado direto do git sem commit fixado.
- **Vazamentos e defesas desligadas.** Credenciais e arquivos `.env` na árvore, proteções desligadas,
  senhas sem um hash lento.

## Quando ele acha alguma coisa

Todo achado diz onde está, por que importa e o que fazer. `✗` reprova. `⚠` merece uma olhada e não
reprova sozinho. Regra que não tem o que julgar diz isso, e nunca conta como aprovação.

Alguns são honestos: um dev container pode instalar as ferramentas dele com `curl | sh` de propósito.
Leia o comando e aceite só aquele. O `--suggest-allowlist` escreve a entrada, e uma edição no comando
abre o achado de novo.

| Código de saída | |
|---|---|
| `0` | tudo o que se aplica passou |
| `1` | uma regra reprovou |
| `2` | não é um repositório, ou a chamada está errada |
| `127` | uma regra quebrou ou um arquivo não pôde ser lido inteiro, então não há veredito |

## Em todo pull request

```yaml
- uses: Navesz/rebar@<commit>
  with:
    ruler: security             # security · check · both
    sarif-file: rebar.sarif     # opcional: para o github/codeql-action/upload-sarif
```

Os achados aparecem nas linhas do pull request, e o job falha pelo código de saída acima. Para outro
programa há `--json=v2` e `--format=sarif`. O `--json` sozinho mantém a primeira forma, em português.

As treze regras de prompt injection também rodam numa página web, sobre arquivos baixados do GitHub,
sem servidor e sem login: `import { scanGitHub } from 'rebar/web'`
([como](tooling/security/web/README.md)).

## Para um repositório seu

O rebar começou como uma régua para o código que você escreve: testes, tipos, formatação, um CI que
de fato os executa. São mais <!--n rules.total-->23<!--/n--> regras, e um gerador que começa um projeto
com todas no lugar.

```bash
npx github:Navesz/rebar .                     # o seu está no formato certo?
npx github:Navesz/rebar new padaria-do-ze     # um site Next.js com ganchos, CI e regras dentro
```

[Como o rebar funciona](docs/HOW-IT-WORKS.pt-BR.md) explica os dois, o portão em volta deles e a
medição que deu origem ao projeto.

## Estado e limites

[![verificar](https://github.com/Navesz/rebar/actions/workflows/verificar.yml/badge.svg)](https://github.com/Navesz/rebar/actions/workflows/verificar.yml)
[![Licença](https://img.shields.io/github/license/Navesz/rebar)](LICENSE)
[![Estado](https://img.shields.io/badge/estado-alfa-orange)](CHANGELOG.md)

- **Alfa, um mantenedor.** Instala do GitHub e não está no npm. Para rodar as mesmas regras toda vez,
  nomeie um commit: `npx -p github:Navesz/rebar#<commit> rebar-security nome`.
- **Ele lê o que o git rastreia.** Arquivos ignorados, a sua pasta de usuário, e o que um servidor ou
  uma página diz enquanto o agente trabalha ficam fora da vista dele.
- **Ele não julga o que está escrito à vista.** Uma ordem visível parece documentação. A lista do
  [que ele não pega](tooling/security/README.md#what-these-rules-do-not-catch) é longa.
- **Ele não checa Broken Access Control**, o primeiro do OWASP Top 10. Arquivo parado não mostra isso.
- **As regras para o seu código** leem principalmente JavaScript e TypeScript, e dizem "não se aplica"
  em outra linguagem.
- **Ele tem alarmes falsos.** Os que conhecemos estão contados, regra por regra, em 20 repositórios
  públicos, em [tooling/corpus](tooling/corpus/README.md).
  [Relatar um](https://github.com/Navesz/rebar/issues/new?template=false-positive.yml) é a coisa mais
  útil que você pode fazer aqui.

## Para ler mais

- [Todas as regras de segurança](tooling/security/README.md): o que cada uma pega, por quê, e o que
  deixa passar
- [Como o rebar funciona](docs/HOW-IT-WORKS.pt-BR.md): as duas réguas, o portão e o gerador
- [Changelog](CHANGELOG.md) · [Como contribuir](CONTRIBUTING.md) · [As anotações do projeto](docs/README.md)

## Licença

[Apache-2.0](LICENSE), com o aviso de atribuição em [NOTICE](NOTICE).
