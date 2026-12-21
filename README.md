# CursorSTYH 4Miblo

![CursorSTYH 4Miblo](docs/shots/cover.png)

Companion local para o Miblo Desk. A integração oficial do Cursor já cobre trabalhando, terminou e resposta no fim da vez. Este programa completa o que o Cursor não faz aparecer:

- **Precisa de você**: quando o Cursor pede aprovação ou faz uma pergunta. O Miblo só avisa; quem aprova continua sendo você, no Cursor.
- **Limites de uso**: Auto e API, cada um com o próprio número.

Nada disso aprova, responde ou começa tarefa. A regra do Miblo continua: ele mostra, não interfere.

Enquanto o Cursor trabalha, esta página fica no Desk e mostra a ferramenta e o arquivo da vez. Quando o Cursor fica quieto, o mascote e o Meu computador voltam ao rodízio. A página só entra enquanto o Cursor está aberto.

## Conta

Cada pessoa usa a própria conta. O companion lê a sessão do Cursor já aberta neste computador e pede os limites dessa conta. Não há login compartilhado, token no repositório, nem envio para outro servidor além do Cursor e do Miblo local.

O Miblo também é o desta máquina: o token da Status API fica na pasta do Miblo, fora deste projeto.

## Instalar

Requisitos: Windows, Node.js 20+, Cursor e Miblo Desk pareado, com a Status API ligada.

1. Baixe o zip do [release](https://github.com/styhxd/CursorSTYH-4Miblo/releases).
2. Extraia a pasta.
3. No PowerShell, dentro da pasta:

```powershell
npm install
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

O instalador sobe o companion agora e deixa um atalho em Inicializar. Os hooks do Cursor passam a apontar para esta pasta.

## O que aparece

Enquanto o Cursor trabalha, o Desk mostra o canto de programação com Auto e API, a ferramenta e o arquivo. Se o Cursor pedir confirmação, o Miblo fica amarelo e apita. Quando a tarefa termina, a tela fica azul com o check.

A tela padrão de limites do Miblo fica desligada neste computador, porque o Cursor não alimenta aquele painel. Os números do Cursor ficam nesta página.
