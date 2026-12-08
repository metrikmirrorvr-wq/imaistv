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
| YouTube (desligado) | feed de canal | Vídeos de canais escolhidos (câmaras, UTAD…) |

Para acrescentar uma fonte, copie um bloco em `fontes.json`. Para desligar, `"ativa": false`.
Palavras a excluir (ruído) ficam em `"excluir"`; concelhos reconhecidos em `"regiao"`.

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
- **GitHub (grátis):** `.github/workflows/noticias.yml` corre a cada 30 minutos e publica `publico/` no GitHub Pages. Depois aponta-se `o domínio do canal` para lá.
- **Railway (pago, ~5 USD/mês):** um serviço com cron `*/30 * * * *` a correr `node agregador.mjs` e a servir `publico/`.
