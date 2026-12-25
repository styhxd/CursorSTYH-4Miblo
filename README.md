# CursorSTYH 4Miblo

![CursorSTYH 4Miblo](docs/shots/cover.png)

Companion local para o Miblo Desk. A integração oficial do Cursor já cobre trabalhando, terminou e resposta no fim da vez. Este programa completa o que o Cursor não faz aparecer:

- **Precisa de você**: quando o Cursor pede aprovação ou faz uma pergunta. O Miblo só avisa; quem aprova continua sendo você, no Cursor.
- **Limites de uso**: Auto e API, cada um com o próprio número.

Nada disso aprova, responde ou começa tarefa. A regra do Miblo continua: ele mostra, não interfere.

Enquanto o Cursor trabalha, esta página fica no Desk. A cada ciclo entram 8 segundos de temperaturas e, se o Meu computador estiver ligado, mais 8 segundos dele. Quando o Cursor fica quieto ou fechado, fica o Meu computador: a tela do mascote não entra, porque nela o Miblo sempre escreve "limites indisponíveis" e não há opção para esconder. Com o Cursor aberto e quieto, as temperaturas ainda aparecem por 8 segundos a cada 80. Precisa de você e Pronto ficam na página do Cursor, sem rodízio.

## Como o aviso funciona

O Cursor não avisa os hooks quando para e espera um clique. Por isso são três camadas:

1. **Botões**: um leitor procura Run ou Approve ao lado de Skip ou Reject na janela do Cursor. Ele só lê, nunca clica.
2. **Leitor cego**: se o leitor parar ou não enxergar a janela, uma ferramenta parada há mais de 15 segundos já gera o aviso.
3. **Relógio**: um comando que passa do próprio tempo limite sem voltar também gera o aviso.

Se o leitor ou o companion travar, ele é reiniciado sozinho. O estado atual fica em `state/health.json` e o histórico em `state/companion.log`.

## Conta

Cada pessoa usa a própria conta. O companion lê a sessão do Cursor já aberta neste computador e pede os limites dessa conta. Não há login compartilhado, token no repositório, nem envio para outro servidor além do Cursor e do Miblo local.

O Miblo também é o desta máquina: o token da Status API fica na pasta do Miblo, fora deste projeto.

O começo de cada comando aparece no Desk e fica gravado em `state/events.jsonl`, só neste computador. Senhas, tokens e chaves em formatos conhecidos são mascarados antes de gravar, mas nenhuma máscara pega tudo: lembre disso se o Desk ficar à vista de outras pessoas.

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

Quando o Cursor abre uma pasta, ele também sobe o companion se ele não estiver rodando. Isso cobre o caso de o computador ter desligado ou o Miblo ter ficado fora. Se o Desk estava desligado, a página volta sozinha quando o Miblo reaparece.

## O que aparece

Enquanto o Cursor trabalha, o monitor da cena mostra os comandos e arquivos da vez. Embaixo ficam Auto e API, a hora e há quanto tempo a tarefa roda. Se o Cursor pedir confirmação, o Miblo fica amarelo e apita. Quando a tarefa termina, a tela fica azul e diz quanto levou.

A tela padrão de limites do Miblo fica desligada neste computador, porque o Cursor não alimenta aquele painel. Os números do Cursor ficam nesta página.

A tela de temperaturas mostra CPU, GPU e cada SSD NVMe, com o nome da peça e o grau. A cor é o estado: verde ok, amarelo morno, laranja quente, vermelho risco. Sem leitura aparece um traço, nunca zero. Os limites do NVMe ficam mais altos que os de HD, para 60 °C não virar alarme falso. Morno entra só no rodízio curto. Quente segura o Desk por 16 segundos e devolve a tela. Risco fica até esfriar. Precisa de você e Pronto continuam na frente. Neste Dell a CPU só responde a um leitor elevado: a tarefa `CursorSTYH-CPU` lê o sensor e grava `state/cpu.json`. SSD e GPU não pedem administrador.
