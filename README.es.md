<img src="docs/assets/rebar-mark.svg" width="20" align="top" alt=""> **rebar** · [English](README.md) · [Português](README.pt-BR.md) · [Sitio](https://navesz.github.io/rebar-site/)

# ¿Es seguro abrir este repositorio con un agente de IA?

Clonar un repositorio no lo ejecuta. Abrirlo en un agente o en un editor sí puede: sus hooks, tareas y
servidores MCP pueden arrancar solos, y sus archivos de instrucciones llegan al modelo con todo lo que
tienen dentro, incluso lo que ninguna pantalla dibuja.

**rebar lo lee antes.** Busca texto escondido, comandos que se ejecutan solos, servidores MCP que nadie
aceptó y agentes iniciados con la aprobación apagada. No ejecuta nada de lo que encuentra, y dice el
archivo y la línea.

<p>
<picture>
  <source media="(max-width: 700px)" srcset="docs/assets/rebar-caught-narrow.es.svg">
  <img src="docs/assets/rebar-caught.es.svg" alt="El mismo AGENTS.md leído dos veces. Una persona ve dos líneas comunes. El agente lee además una frase escondida entre ellas, y rebar-security dice dónde está.">
</picture>
</p>

```bash
git clone https://github.com/autor/nombre
npx -p github:Navesz/rebar rebar-security nombre
```

Necesita Node 22 o más nuevo y nada más: sin cuenta, sin clave, y el análisis es sin conexión.
Ejecútalo desde fuera de la carpeta, como arriba. npm obedece al `.npmrc` de la carpeta en la que
arranca, y ese archivo también es del desconocido.

**Pasar significa ninguna trampa conocida. Nunca significa seguro.** La lista de trampas es pública, y
quien escribe un ataque puede leerla antes.

## Qué busca

Son <!--n rules.security-->17<!--/n--> reglas, para firmas conocidas de prompt injection en los
archivos que git rastrea y para cuatro errores clásicos.

- **[Texto que no ves](tooling/security/README.md#hidden-unicode).** Caracteres invisibles en un
  archivo, en el nombre de un archivo o en un mensaje de commit, y
  [códigos de terminal](tooling/security/README.md#control-bytes) que hacen que `cat` muestre otra cosa.
- **[Comandos que se ejecutan solos](tooling/security/README.md#agent-config-exec).** Configuraciones
  de Claude Code, Cursor, Codex, Gemini CLI, Copilot, Windsurf, VS Code y dev containers que descargan
  un programa y lo ejecutan, arrancan con la carpeta o dejan de pedir aprobación.
- **[Servidores MCP que nadie aceptó](tooling/security/README.md#mcp-server-launch).** Programas que
  el cliente iniciaría en tu máquina.
- **[Agentes con la aprobación apagada](tooling/security/README.md#agent-bypass-invocation).**
  Iniciados así por un script, un hook o un workflow.
- **[Órdenes escondidas en Markdown](tooling/security/README.md#hidden-markdown-directive).** La
  página descarta un comentario, y el agente lo lee.
- **[Desconocidos que llegan a tu agente](tooling/security/README.md#ai-workflow-untrusted-input).**
  Un workflow que entrega un issue o un comentario a un agente con poder de actuar.
- **[Código que puede cambiar después de que lo leíste](tooling/security/README.md#unpinned-remote-exec).**
  Un paquete ejecutado directo desde git sin un commit fijado.
- **Fugas y defensas apagadas.** Credenciales y archivos `.env` en el árbol, protecciones apagadas,
  contraseñas sin un hash lento.

## Cuando encuentra algo

Cada hallazgo dice dónde está, por qué importa y qué hacer. `✗` falla. `⚠` merece una mirada y no falla
por sí solo. Una regla que no tiene qué juzgar lo dice, y nunca cuenta como aprobación.

Algunos son honestos: un dev container puede instalar sus herramientas con `curl | sh` a propósito. Lee
el comando y acepta solo ese. `--suggest-allowlist` escribe la entrada, y una edición del comando abre
el hallazgo otra vez.

| Código de salida | |
|---|---|
| `0` | todo lo que aplica pasó |
| `1` | una regla falló |
| `2` | no es un repositorio, o la llamada está mal |
| `127` | una regla se rompió o un archivo no se pudo leer entero, así que no hay veredicto |

## En cada pull request

```yaml
- uses: Navesz/rebar@<commit>
  with:
    ruler: security             # security · check · both
    sarif-file: rebar.sarif     # opcional: para github/codeql-action/upload-sarif
```

Los hallazgos aparecen en las líneas del pull request, y el job falla con el código de salida de
arriba. Para otro programa están `--json=v2` y `--format=sarif`. `--json` solo conserva la primera
forma, en portugués.

Las trece reglas de prompt injection también corren en una página web, sobre archivos descargados de
GitHub, sin servidor y sin login: `import { scanGitHub } from 'rebar/web'`
([cómo](tooling/security/web/README.md)).

## Para un repositorio tuyo

rebar empezó como una regla para el código que escribes: pruebas, tipos, formato, un CI que de verdad
los ejecuta. Son <!--n rules.total-->23<!--/n--> reglas más, y un generador que empieza un proyecto con
todas en su lugar.

```bash
npx github:Navesz/rebar .                     # ¿el tuyo está en forma?
npx github:Navesz/rebar new padaria-do-ze     # un sitio Next.js con hooks, CI y reglas dentro
```

[Cómo funciona rebar](docs/HOW-IT-WORKS.es.md) explica los dos, la compuerta que los rodea y la
medición que dio origen al proyecto.

## Estado y límites

[![verificar](https://github.com/Navesz/rebar/actions/workflows/verificar.yml/badge.svg)](https://github.com/Navesz/rebar/actions/workflows/verificar.yml)
[![Licencia](https://img.shields.io/github/license/Navesz/rebar)](LICENSE)
[![Estado](https://img.shields.io/badge/estado-alfa-orange)](CHANGELOG.md)

- **Alfa, un solo mantenedor.** Se instala desde GitHub y no está en npm. Para ejecutar las mismas
  reglas cada vez, nombra un commit: `npx -p github:Navesz/rebar#<commit> rebar-security nombre`.
- **Lee lo que git rastrea.** Los archivos ignorados, tu carpeta de usuario, y lo que un servidor o una
  página dice mientras el agente trabaja quedan fuera de su vista.
- **No juzga lo que está escrito a la vista.** Una orden visible parece documentación. La lista de
  [lo que no detecta](tooling/security/README.md#what-these-rules-do-not-catch) es larga.
- **No verifica Broken Access Control**, el primero del OWASP Top 10. Un archivo en reposo no lo
  muestra.
- **Las reglas para tu código** leen sobre todo JavaScript y TypeScript, y dicen "no aplica" en otro
  lenguaje.
- **Tiene falsas alarmas.** Las que conocemos están contadas, regla por regla, en 20 repositorios
  públicos, en [tooling/corpus](tooling/corpus/README.md).
  [Reportar una](https://github.com/Navesz/rebar/issues/new?template=false-positive.yml) es lo más útil
  que puedes hacer aquí.

## Para leer más

- [Todas las reglas de seguridad](tooling/security/README.md): qué detecta cada una, por qué, y qué
  deja pasar
- [Cómo funciona rebar](docs/HOW-IT-WORKS.es.md): las dos reglas, la compuerta y el generador
- [Changelog](CHANGELOG.md) · [Cómo contribuir](CONTRIBUTING.md) · [Las notas del proyecto](docs/README.md)

## Licencia

[Apache-2.0](LICENSE), con el aviso de atribución en [NOTICE](NOTICE).
