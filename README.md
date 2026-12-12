# DouroAlive · Agregador de notícias do Douro

Recolhe notícias automaticamente de várias fontes, junta as repetidas, arruma-as por tema e concelho, e grava `publico/noticias.json`. O site (`publico/index.html`) lê esse ficheiro e mostra a secção **Notícias do Douro** e a faixa **Última hora**.

## Fontes (fontes.json)
| Fonte | Tipo | O que traz |
|---|---|---|
| Diário de Trás-os-Montes | RSS | Título, resumo, concelho |
| A Voz de Trás-os-Montes | RSS | Título, resumo, concelho |
| Google Notícias · Vila Real | pesquisa | Tudo o que sai sobre Vila Real (JN, Observador, rádios locais…) |
| Google Notícias · Régua, Lamego, Alijó, Sabrosa… | pesquisa | Douro Sul / Baixo Corgo |
| Google Notícias · Douro Superior | pesquisa | Tabuaço, Armamar, Pesqueira, Foz Côa, Moncorvo… |
| Google Notícias · Vinho e turismo | pesquisa | Vai direto para a rubrica **Douro Vinhateiro** |
| YouTube | feed de canal | Vídeos para o ecrã Em direto e para os programas da grelha |

Para acrescentar uma fonte, copie um bloco em `fontes.json`. Para desligar, `"ativa": false`.
Palavras a excluir (ruído) ficam em `"excluir"`; concelhos reconhecidos em `"regiao"`.

## Vídeos nos programas da grelha
O programa que está a dar na grelha **Hoje na DouroAlive** mostra vídeos de notícias do YouTube sobre o seu tema (ex.: Mulher → saúde, beleza, moda), e o ecrã Em direto passa-os em sequência.
- **Troca aos :02**: o conjunto de vídeos muda de hora a hora, sempre às 8h02, 9h02, 10h02… (hora de Lisboa). Quem faz a troca é o próprio site, por isso acontece à hora certa mesmo que o GitHub atrase a recolha.
- **Duas margens**: os vídeos alternam um regional e um nacional; em cada hora começa pela outra margem.
- **Temas**: em `fontes.json`, `programasVideo` (palavras de cada programa). Canais com `programas` só aparecem nesses programas (ex.: RTP zigzag só no Kuala). Acidentes e crimes só entram nos jornais.
- **Pesquisa no YouTube (opcional)**: com uma chave gratuita da YouTube Data API guardada no GitHub como segredo `YOUTUBE_API_KEY`, cada programa passa também a ter resultados de pesquisa (campo `pesquisa`), renovados a cada 5 horas para não passar a quota grátis.

## Noticiário de hora a hora
A cada hora, aos :02 (8h02, 9h02…), entra na grelha um **noticiário** de 10 minutos, a alternar: horas ímpares **nacional** (RTP Notícias, SIC Notícias, Observador, Euronews), horas pares **regional** (vídeos que falam de um concelho da região, de qualquer canal, mais pesquisas no YouTube). Depois o programa continua. A duração está em `NOTICIARIO_MIN` no `publico/index.html`.
A pesquisa no YouTube só aceita vídeos em português de Portugal que falem de um concelho da região (a pesquisa geral trazia muito conteúdo brasileiro e de outras línguas).

## Douro Património da Humanidade

Todas as horas, logo a seguir ao noticiário (das hh:12 às hh:27), passam 15 minutos de vídeos de divulgação do Douro. Os vídeos vêm da pesquisa no YouTube (programa "Douro Património da Humanidade" em `programasVideo`): não precisam de ser recentes (últimos 5 anos, `pesquisaDias`), a pesquisa renova-se uma vez por dia e ficam de fora as notícias do dia (`semNoticias`) e títulos com palavras de `excluir` (imobiliário, shorts). A duração está em `DPH_MIN` no `publico/index.html`.

## Grelha da semana e do fim de semana

Em `publico/index.html`, `GRELHAS.semana` (segunda a sexta) e `GRELHAS.fimDeSemana` (sábado e domingo), divididas em partes do dia (`PARTES`): de manhã notícias e agenda, à tarde turismo e cultura, à noite informação e documentários. Ao fim de semana há menos informação (sem Jornal + nem Jornal da Noite) e mais turismo, vinho e documentários. A grelha de um dia vai das 07h às 07h: a madrugada de sábado ainda é a grelha de sexta. "Douro em Documentário" usa a pesquisa do YouTube só com vídeos longos (`"duracao": "long"`, mais de 20 minutos).

## Música e Tradições, Agenda do Douro e Mulher

- **Música e Tradições** (programa e rubrica): bandas filarmónicas, ranchos folclóricos, gaiteiros, pauliteiros e festas. Pesquisa nos últimos 2 anos, 1 vez por dia.
- **Agenda do Douro** (programa às 08:30 e secção "Agenda da semana" no site): as notícias com feiras, festas, festivais, concertos e exposições (palavras em `rubricas["Agenda do Douro"]`) dos últimos 10 dias, mais vídeos de eventos da região.
- **Mulher**: 3 pesquisas (saúde, beleza e moda, e mulheres da região), últimos 4 meses, de 12 em 12 horas. Aceita vídeos nacionais em português de Portugal com o tema no título (`aceitarNacional`), porque quase não há vídeos regionais, e já não completa com notícias gerais.
- Se a API do YouTube falhar (por exemplo, quota esgotada), cada programa mantém os vídeos da pesquisa anterior.
- Se o feed de um canal do YouTube falhar (o YouTube às vezes responde 503 durante horas), mantêm-se os vídeos que esse canal tinha na última atualização do site. Para testar: `node agregador.mjs --fixtures fixtures --anterior noticias-antigo.json`.
- Quota da API do YouTube: cerca de 7 500 pontos por dia em 10 000 (`horasEntrePesquisas` passou a 8 horas).

## Temas
Ocorrências · Desporto · Turismo e vinho · Cultura · Economia · Poder local · Sociedade.
As palavras-chave de cada tema estão no topo de `agregador.mjs` (secção "categorias").

## Direitos de autor
Só se guarda o título, um resumo curto (máx. 240 caracteres, o que o próprio jornal publica no RSS) e o link. Cada notícia abre no site original e mostra o nome do jornal. As imagens dos jornais não são mostradas.

## Correr
```
npm install
node agregador.mjs                       # recolhe agora
node agregador.mjs --fixtures fixtures   # teste sem internet
```
Precisa de Node 18 ou mais recente.

## Atualização automática
- **GitHub (grátis):** `.github/workflows/noticias.yml` corre aos :02 e aos :32 de cada hora e publica `publico/` no GitHub Pages. Depois aponta-se `o domínio do canal` para lá.
- **Relógio:** o `schedule` do GitHub falhava muito (chegou a passar 12 h sem atualizar). `.github/workflows/relogio.yml` fica ligado ~5h45, lança `noticias.yml` aos :02 e :32 e no fim lança-se a si próprio. Para o parar: Actions > Relógio > Disable workflow. Se a cadeia parar, o cron de 3 em 3 horas volta a ligá-lo.
- **Railway (pago, ~5 USD/mês):** um serviço com cron `*/30 * * * *` a correr `node agregador.mjs` e a servir `publico/`.
