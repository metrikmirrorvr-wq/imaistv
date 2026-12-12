#!/usr/bin/env node
// DouroAlive · Agregador de notícias do Douro
// Recolhe RSS de jornais regionais, Google Notícias (por concelho) e canais YouTube,
// filtra, deduplica, categoriza e grava noticias.json para o site.
// Só guarda título, resumo curto e link para o artigo original (crédito à fonte).
//
// Uso:
//   node agregador.mjs                         -> recolhe da internet e grava ./publico/noticias.json
//   node agregador.mjs --saida caminho.json    -> grava noutro sítio
//   node agregador.mjs --fixtures pasta        -> lê ficheiros locais em vez da internet (testes)

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { XMLParser } from "fast-xml-parser";

const AQUI = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const SAIDA = opt("--saida", join(AQUI, "publico", "noticias.json"));
const FIXTURES = opt("--fixtures", null);
const ANTERIOR = opt("--anterior", null);
const CONFIG = opt("--config", join(AQUI, "fontes.json"));

const UA = "Mozilla/5.0 (compatible; DouroAlive-agregador/0.2)";

// ---------- utilidades de texto ----------
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", ndash: "–", mdash: "—", laquo: "«", raquo: "»", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };
export function limparHtml(s = "") {
  let t = String(s);
  for (let i = 0; i < 2; i++) // duas passagens: alguns feeds trazem entidades duplamente codificadas
    t = t.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
      if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
      return ENT[e.toLowerCase()] ?? m;
    });
  return t.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
export const semAcentos = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
const norm = (s) => semAcentos(String(s).toLowerCase());
const temPalavra = (texto, termo) => new RegExp(`(^|[^a-z0-9])${norm(termo).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(texto);

export function cortarResumo(s, max) {
  if (!s || s.length <= max) return s || "";
  const c = s.slice(0, max);
  return c.slice(0, Math.max(c.lastIndexOf(" "), max * 0.6)).replace(/[,;:.\s]+$/, "") + "…";
}

// ---------- recolha ----------
async function obter(url, ficheiroFixture) {
  if (FIXTURES) return readFile(join(FIXTURES, ficheiroFixture), "utf8");
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*" }, signal: ctrl.signal, redirect: "follow" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally { clearTimeout(t); }
}

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", textNodeName: "#t", processEntities: false, htmlEntities: false });
const txt = (v) => (v == null ? "" : typeof v === "object" ? (v["#t"] ?? v["@href"] ?? "") : String(v));
const lista = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

export function lerFeed(xml) {
  const doc = parser.parse(xml);
  if (doc.rss?.channel) {
    return lista(doc.rss.channel.item).map((i) => ({
      titulo: txt(i.title), link: txt(i.link), data: txt(i.pubDate) || txt(i["dc:date"]),
      resumo: txt(i.description) || txt(i["content:encoded"]),
      fonteNome: txt(i.source), fonteSite: i.source?.["@url"] || "",
      categoriasFeed: lista(i.category).map(txt),
      imagem: i["media:content"]?.["@url"] || i["media:thumbnail"]?.["@url"] || i.enclosure?.["@url"] || "",
    }));
  }
  if (doc.feed) { // Atom (YouTube e outros)
    return lista(doc.feed.entry).map((e) => {
      const links = lista(e.link);
      const alt = links.find((l) => !l["@rel"] || l["@rel"] === "alternate") || links[0] || {};
      const mg = e["media:group"] || {};
      return {
        titulo: txt(e.title), link: alt["@href"] || "", data: txt(e.published) || txt(e.updated),
        resumo: txt(mg["media:description"]) || txt(e.summary) || txt(e.content),
        fonteNome: txt(e.author?.name), fonteSite: "", categoriasFeed: [],
        imagem: mg["media:thumbnail"]?.["@url"] || "",
        videoId: txt(e["yt:videoId"]),
      };
    });
  }
  throw new Error("formato de feed desconhecido");
}

function urlDaFonte(f) {
  if (f.tipo === "gnews") return `https://news.google.com/rss/search?q=${encodeURIComponent(f.consulta)}&hl=pt-PT&gl=PT&ceid=PT:pt-150`;
  if (f.tipo === "youtube") return `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(f.canalId)}`;
  return f.url;
}

// ---------- categorias ----------
// Termos terminados em * apanham também o resto da palavra (ex.: "desportiv*" -> desportivo, desportivas).
// Em Ocorrências, os termos "fracos" (instituições) só contam aos pares, para não marcar como ocorrência
// uma cerimónia dos bombeiros ou da GNR.
const OCORRENCIAS_FORTES = ["incendio*", "fogo", "chamas", "acidente*", "despiste", "colisao", "atropel*", "detido*", "detem", "deteve", "detida*", "morto", "mortos", "morre*", "vitima mortal", "ferido*", "crime*", "assalto*", "furto*", "roubo*", "afogad*", "desaparecid*", "cheias", "mau tempo", "agressao", "homicidio", "violencia domestica", "buscas"];
const OCORRENCIAS_FRACOS = ["gnr", "psp", "pj", "policia judiciaria", "bombeiros", "tribunal", "julgamento", "suspeito*", "protecao civil", "inem", "vmer"];
const CATEGORIAS = [
  ["Desporto", ["futebol", "golo*", "goleada", "goleia", "jogo", "jogos", "campeonato", "distrital", "liga", "taca", "atleta*", "atletismo", "ciclismo", "rali", "enduro", "andebol", "basquetebol", "futsal", "voleibol", "desport*", "treinador", "sc vila real", "estadio", "maratona", "corrida", "karting", "circuito internacional", "motociclismo", "hoquei", "sao silvestre", "divisao de honra"]],
  ["Turismo e vinho", ["turismo", "turista*", "enoturismo", "vinho*", "vindima*", "vinhateiro", "quinta", "cruzeiro*", "hote*", "alojamento", "roteiro*", "gastronom*", "restaurante*", "miradouro*", "patrimonio mundial", "comboio historico", "linha do douro", "provas de vinho", "ivdp", "moscatel", "rabelo", "viticultor*", "lavoura duriense", "enolog*", "douro"]],
  ["Cultura", ["festival", "concerto*", "exposic*", "livro", "romance", "teatro", "museu", "musica", "cinema", "ballet", "cultura*", "tradic*", "festa", "romaria", "natal*", "artista*", "fado", "biblioteca", "espetaculo*", "coro", "corais", "castros", "arqueolog*", "patrimonio"]],
  ["Economia", ["empresa*", "investimento*", "emprego", "economia", "economic*", "agricultura", "agricola", "agricultores", "exporta*", "precos", "industria", "comercio", "startup", "fundos", "pme", "negocio*", "fruticultura", "castanha", "azeite", "olivicultura", "maca", "orcamento"]],
  ["Poder local", ["camara municipal", "municipio", "autarca*", "autarquia*", "autarquic*", "presidente da camara", "assembleia municipal", "governo", "ministro", "ministra", "eleic*", "deputad*", "junta de freguesia", "vereador*", "ccdr", "parlamento", "poder local", "partido"]],
];
const ORDEM_EMPATE = ["Desporto", "Turismo e vinho", "Cultura", "Economia", "Poder local"];
function contar(t, termos) {
  let n = 0;
  for (const k of termos) {
    const pre = k.endsWith("*"); const base = norm(pre ? k.slice(0, -1) : k).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(^|[^a-z0-9])${base}${pre ? "" : "([^a-z0-9]|$)"}`).test(t)) n++;
  }
  return n;
}
export function categorizar(texto, padrao) {
  const t = norm(texto);
  if (contar(t, OCORRENCIAS_FORTES) >= 1 || contar(t, OCORRENCIAS_FRACOS) >= 2) return "Ocorrências";
  const pontos = CATEGORIAS.map(([nome, termos]) => ({ nome, n: contar(t, termos) }));
  const desp = pontos[0]; if (desp.n >= 1 && desp.n >= Math.max(...pontos.slice(1).map((p) => p.n))) return "Desporto";
  if (padrao) return padrao;
  const melhor = pontos.sort((a, b) => b.n - a.n || ORDEM_EMPATE.indexOf(a.nome) - ORDEM_EMPATE.indexOf(b.nome))[0];
  return melhor.n ? melhor.nome : "Sociedade";
}

// ---------- deduplicação ----------
// Compara "raízes" (5 primeiras letras) do título + início do resumo. Duas notícias são a mesma
// se partilharem pelo menos metade das raízes da mais curta e forem de datas próximas.
const PARAGEM = new Set("para pela pelo pelos pelas como mais este esta isso aquele com sem sobre entre ate apos depois anos foram sera estao tem teve vai vao uma umas uns dos das nos nas que por mas nao sim novo nova seus suas este deste desta".split(" "));
const raizes = (s) => new Set(norm(s).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 3 && !PARAGEM.has(w)).map((w) => w.slice(0, 5)));
function mesmaNoticia(a, b) {
  if (a.link === b.link) return true;
  if (Math.abs(Date.parse(a.data) - Date.parse(b.data)) > 3 * 864e5) return false;
  let inter = 0; for (const w of a._r) if (b._r.has(w)) inter++;
  const menor = Math.min(a._r.size, b._r.size);
  if (menor < 4) return false;
  let interT = 0; for (const w of a._t) if (b._t.has(w)) interT++;
  return inter / menor >= 0.5 || interT / Math.min(a._t.size, b._t.size) >= 0.6;
}

// ---------- vídeos por programa da grelha ----------
// Cada programa da grelha recebe vídeos de notícias do YouTube sobre o seu tema.
// Ordem "duas margens": alterna um vídeo regional com um nacional. O site troca o conjunto
// visível de hora a hora, sempre aos :02 (hora de Lisboa).
const SENSIVEIS = [...OCORRENCIAS_FORTES, "guerra", "ataque*", "tiroteio", "bombardeamento*", "atentado*", "violacao", "abuso*", "droga*", "trafic*", "suicid*"];
function intercalar(regionais, nacionais) {
  const out = [];
  for (let k = 0; k < Math.max(regionais.length, nacionais.length); k++) {
    if (regionais[k]) out.push(regionais[k]);
    if (nacionais[k]) out.push(nacionais[k]);
  }
  return out;
}
const VERSAO_PESQUISA = 3; // mudar quando as regras de filtragem mudam, para não reaproveitar resultados antigos
// Sinais de conteúdo brasileiro (a pesquisa do YouTube mistura muito Brasil, mesmo pedindo Portugal)
const BRASIL = ["brasil", "brasileir*", "lula", "bolsonaro", "stf", "sbt", "globo", "record tv", "r$", "sao paulo", "rio de janeiro", "minas gerais", "bahia", "nordeste", "uol", "cbn", "band"];
async function pesquisarYoutube(chave, consulta, agora, dias = 10, duracao = "") {
  const p = new URLSearchParams({
    part: "snippet", type: "video", q: consulta, maxResults: "25", regionCode: "PT", relevanceLanguage: "pt",
    safeSearch: "strict", videoEmbeddable: "true", order: "relevance",
    publishedAfter: new Date(agora.getTime() - dias * 864e5).toISOString(), key: chave,
  });
  if (duracao) p.set("videoDuration", duracao); // "long" = mais de 20 minutos
  const r = await fetch(`https://www.googleapis.com/youtube/v3/search?${p}`);
  if (!r.ok) throw new Error(`YouTube API HTTP ${r.status}`);
  const j = await r.json();
  const itens = (j.items || []).filter((x) => x.id?.videoId);
  if (!itens.length) return [];
  // Língua de cada vídeo (custa 1 ponto por cada 50 vídeos): só fica português de Portugal
  const q2 = new URLSearchParams({ part: "snippet", id: itens.map((x) => x.id.videoId).join(","), key: chave });
  const r2 = await fetch(`https://www.googleapis.com/youtube/v3/videos?${q2}`);
  const lingua = {};
  if (r2.ok) for (const v of (await r2.json()).items || []) lingua[v.id] = (v.snippet.defaultAudioLanguage || v.snippet.defaultLanguage || "").toLowerCase();
  return itens.map((x) => ({
    id: x.id.videoId, titulo: limparHtml(x.snippet.title), canal: limparHtml(x.snippet.channelTitle),
    data: x.snippet.publishedAt, _desc: limparHtml(x.snippet.description || ""), _lingua: lingua[x.id.videoId] || "",
  }));
}
// O noticias.json que está no site: serve para reaproveitar pesquisas (poupa a quota da API do YouTube)
// e para manter os vídeos de um canal quando o feed dele falha (o YouTube às vezes responde 503 durante horas)
let _anterior = null;
async function anterior(cfg) {
  if (_anterior) return _anterior;
  if (ANTERIOR) return (_anterior = JSON.parse(await readFile(ANTERIOR, "utf8"))); // testes: --anterior ficheiro.json
  if (FIXTURES || !cfg.siteUrl) return (_anterior = {});
  try { const r = await fetch(new URL("noticias.json", cfg.siteUrl), { headers: { "User-Agent": UA } }); _anterior = r.ok ? await r.json() : {}; }
  catch { _anterior = {}; }
  return _anterior;
}
async function anteriores(cfg) { return (await anterior(cfg)).programas || {}; }
export async function videosPorPrograma(cfg, todos, agora, estado = []) {
  const progs = cfg.programasVideo || {};
  const regiao = cfg.regiao || [];
  const excluir = (cfg.excluir || []).map(norm);
  const chave = process.env.YOUTUBE_API_KEY;
  const antes = chave ? await anteriores(cfg) : {};
  const idade = cfg.maxIdadeVideosProgramaDias ?? 10;
  const max = cfg.maxVideosPorPrograma ?? 12;
  const out = {};
  todos = todos.filter((v, i, a) => a.findIndex((w) => w.id === v.id) === i);
  let pesquisas = 0, erroApi = "";
  // vídeos dos canais de notícias (sem "programas"), já sem os sensíveis, para os jornais e para completar
  const recentes = (v) => v._programas || Date.parse(v.data) >= agora.getTime() - idade * 864e5;
  // mais recentes primeiro, mas sem deixar um canal muito ativo encher a lista: um de cada canal à vez
  const ordenar = (l) => {
    const porCanal = new Map();
    for (const v of l.sort((a, b) => b.data.localeCompare(a.data))) { if (!porCanal.has(v.canal)) porCanal.set(v.canal, []); porCanal.get(v.canal).push(v); }
    const filas = [...porCanal.values()], out = [];
    for (let k = 0; out.length < l.length; k++) for (const f of filas) if (f[k]) out.push(f[k]);
    return out;
  };
  const ehRegional = (v) => v.regional || !!v.local;
  for (const [nome, p] of Object.entries(progs)) {
    const termos = [...(p.termos || []), ...(p.usarRubrica ? (cfg.rubricas || {})[nome] || [] : [])];
    const candidatos = todos.filter((v) => recentes(v) && (!v._programas || v._programas.includes(nome) || p.soRegional));
    const tema = candidatos.filter((v) => {
      if (p.soNoticiario) return v._noticiario === p.soNoticiario && !ehRegional(v); // noticiário nacional: só canais de notícias
      if (p.soRegional) return ehRegional(v); // noticiário regional: tudo o que é da região, de qualquer canal
      if (p.soCanais) return v._programas?.includes(nome);
      if (p.semNoticias && !v._programas) return false; // divulgação: sem as notícias do dia, só canais do programa e pesquisa
      if (v._programas?.includes(nome)) return true;
      if (!termos.length) return !v._programas; // jornais: todas as notícias em vídeo
      return contar(norm(v.titulo), termos) > 0; // só o título: as descrições trazem texto genérico do canal
    }).filter((v) => (p.permitirOcorrencias || contar(norm(v.titulo), SENSIVEIS) === 0) && !(p.excluir && contar(norm(v.titulo), p.excluir) > 0));
    // Pesquisa no YouTube (só com chave de API): renova cada programa no máximo a cada N horas
    let pesquisados = [], pesquisadoEm = null;
    if (chave && p.pesquisa) {
      const ant = antes[nome];
      const valido = ant?.pesquisadoEm && ant.versao === VERSAO_PESQUISA;
      // se a API falhar (quota esgotada, etc.), mantém os resultados anteriores em vez de ficar sem vídeos
      const reaproveitar = () => { if (valido) { pesquisados = (ant.videos || []).filter((v) => v.pesquisa); pesquisadoEm = ant.pesquisadoEm; } };
      if (erroApi || (valido && agora - Date.parse(ant.pesquisadoEm) < (p.horasEntrePesquisas ?? cfg.horasEntrePesquisas ?? 6) * 36e5)) {
        reaproveitar();
      } else {
        try {
          const consultas = Array.isArray(p.pesquisa) ? p.pesquisa : [p.pesquisa];
          pesquisados = (await Promise.all(consultas.map((q) => pesquisarYoutube(chave, q, agora, p.pesquisaDias ?? 10, p.duracao)))).flat()
            .map((v) => {
              const t = norm(`${v.titulo} ${v._desc}`);
              // com maiúscula, para "Chaves" (cidade) não apanhar "chaves" (do carro)
              const orig = `${v.titulo} ${v._desc}`;
              let local = regiao.filter((l) => l.length > 4).find((l) => new RegExp(`(^|[^\\p{L}])${l}([^\\p{L}]|$)`, "u").test(orig)) || "";
              // "Chaves" também é o nome de uma série mexicana: só conta com outro sinal da região
              if (local === "Chaves" && !/Flavi|Desportivo de Chaves|GD Chaves|Trás-os-Montes|Vila Real|Barroso|Tâmega/.test(orig)) local = "";
              return { ...v, local: (cfg.aliases || {})[local] || local, _t: t };
            })
            .filter((v) => {
              if (/[^\u0000-ɏḀ-ỿ -⯿️\u{1F000}-\u{1FFFF}]/u.test(v.titulo)) return false; // outras escritas (chinês, árabe…)
              if (v._lingua && !(v._lingua === "pt" || v._lingua === "pt-pt")) return false; // inglês, espanhol, pt-BR…
              if (contar(norm(v.titulo), BRASIL) > 0 || excluir.some((x) => v._t.includes(x))) return false;
              if (!p.permitirOcorrencias && contar(norm(v.titulo), SENSIVEIS) > 0) return false;
              if (p.excluir && contar(norm(v.titulo), p.excluir) > 0) return false; // palavras proibidas só neste programa
              if (p.soRegional) return !!v.local; // regional: tem de falar de um concelho da região
              // Nos outros programas a pesquisa só acrescenta vídeos da região (o resto vinha com muito ruído: Brasil, música gerada, etc.)
              if (!v.local && !p.aceitarNacional) return false;
              return !termos.length || contar(norm(v.titulo), termos) > 0; // e tem de bater com o tema no título
            })
            .map(({ _t, _desc, _lingua, ...v }) => ({ ...v, regional: !!p.soRegional || !!v.local, pesquisa: true }));
          pesquisadoEm = agora.toISOString(); pesquisas++;
        } catch (e) { erroApi = String(e.message || e); reaproveitar(); }
      }
    }
    const vistos = new Set();
    const novo = (v) => { const t = norm(v.titulo).replace(/[^a-z0-9]/g, ""); if (vistos.has(v.id) || vistos.has(t)) return false; vistos.add(v.id); vistos.add(t); return true; };
    const unicos = [...tema.map(({ _desc, _programas, _noticiario, ...v }) => v), ...pesquisados].filter(novo);
    let lista = intercalar(ordenar(unicos.filter(ehRegional)), ordenar(unicos.filter((v) => !ehRegional(v))));
    const doTema = lista.length;
    if (!p.semCompletar && lista.length < (cfg.minVideosPorPrograma ?? 4)) { // poucos vídeos do tema: completa com notícias gerais
      const gerais = todos.filter((v) => recentes(v) && !v._programas && contar(norm(v.titulo), SENSIVEIS) === 0 && novo(v))
        .map(({ _desc, _programas, _noticiario, ...v }) => ({ ...v, geral: true }));
      lista = lista.concat(intercalar(ordenar(gerais.filter(ehRegional)), ordenar(gerais.filter((v) => !ehRegional(v)))));
    }
    out[nome] = { doTema, videos: lista.slice(0, max), ...(pesquisadoEm ? { pesquisadoEm, versao: VERSAO_PESQUISA } : {}) };
  }
  if (chave) estado.push({ id: "yt-api", nome: "Pesquisa YouTube", ok: !erroApi, ...(erroApi ? { erro: erroApi } : { aceites: pesquisas, recebidas: pesquisas }) });
  return out;
}

// ---------- principal ----------
export async function agregar(cfg, agora = new Date()) {
  const limiteIdade = agora.getTime() - (cfg.maxIdadeDias ?? 7) * 864e5;
  const excluir = (cfg.excluir || []).map(norm);
  const regiao = cfg.regiao || [];
  const estado = [];
  const todas = [];
  const videos = [];
  const todosVideos = [];

  const ativas = cfg.fontes.filter((f) => f.ativa !== false);
  const resultados = await Promise.allSettled(ativas.map(async (f) => lerFeed(await obter(urlDaFonte(f), `${f.id}.xml`))));

  const prev = await anterior(cfg);
  resultados.forEach((r, k) => {
    const f = ativas[k];
    if (r.status === "rejected") {
      const erro = String(r.reason?.message || r.reason);
      if (f.tipo === "youtube") { // mantém os vídeos que este canal tinha na última atualização
        const doCanal = [...(prev.videos || []), ...Object.values(prev.programas || {}).flatMap((p) => p.videos || [])]
          .filter((v, i, a) => v.canal === f.nome && !v.pesquisa && !v.geral && a.findIndex((w) => w.id === v.id) === i)
          .filter((v) => Date.parse(v.data) >= agora.getTime() - (f.programas ? cfg.maxIdadeVideosTematicosDias ?? 60 : cfg.maxIdadeVideosDias ?? 30) * 864e5);
        for (const { geral, pesquisa, ...v } of doCanal) {
          todosVideos.push({ ...v, regional: !!f.regional, _desc: "", _programas: f.programas || null, _noticiario: f.noticiario || "" });
          if (!f.programas) videos.push({ ...v, regional: !!f.regional });
        }
        estado.push({ id: f.id, nome: f.nome, ok: false, erro, ...(doCanal.length ? { mantidos: doCanal.length } : {}) });
        return;
      }
      estado.push({ id: f.id, nome: f.nome, ok: false, erro }); return;
    }
    let aceites = 0;
    if (f.tipo === "youtube") { // vídeos vão para o ecrã "Em direto" e para os programas da grelha, não para a lista de notícias
      const limiteV = agora.getTime() - (f.programas ? cfg.maxIdadeVideosTematicosDias ?? 60 : cfg.maxIdadeVideosDias ?? 30) * 864e5;
      for (const it of r.value) {
        const data = new Date(it.data);
        if (!it.videoId || isNaN(data) || data.getTime() < limiteV) continue;
        const titulo = limparHtml(it.titulo).normalize("NFKC");
        const descricao = limparHtml(it.resumo).slice(0, 300);
        const texto = norm(titulo);
        if (excluir.some((x) => texto.includes(x))) continue;
        const local = regiao.filter((l) => l.length > 4).find((l) => temPalavra(texto, l)) || "";
        const v = { id: it.videoId, titulo, canal: f.nome, data: data.toISOString(), regional: !!f.regional, local: (cfg.aliases || {})[local] || local };
        // Canais temáticos (com "programas") só servem os programas indicados; os de notícias servem tudo
        todosVideos.push({ ...v, _desc: descricao, _programas: f.programas || null, _noticiario: f.noticiario || "" });
        if (!f.programas && aceites < (f.maxVideos ?? 8)) videos.push(v);
        aceites++;
      }
      estado.push({ id: f.id, nome: f.nome, ok: true, recebidas: r.value.length, aceites });
      return;
    }
    for (const it of r.value) {
      let titulo = limparHtml(it.titulo);
      let fonte = limparHtml(it.fonteNome).replace(/^\|\s*/, "") || f.nome;
      if (f.tipo === "gnews") { // Google acrescenta " - Nome do Jornal" ao título
        const suf = ` - ${limparHtml(it.fonteNome)}`;
        if (titulo.endsWith(suf)) titulo = titulo.slice(0, -suf.length);
        fonte = fonte.replace(/^\|\s*/, "");
      }
      if (f.tipo === "rss" || f.tipo === "youtube") fonte = f.nome;
      let resumo = f.tipo === "gnews" ? "" : limparHtml(it.resumo)
        .replace(/\s*(The post|O artigo) .*? (appeared first on|apareceu primeiro em) .*$/i, "");
      for (const r of f.limpar || []) resumo = resumo.replace(new RegExp(r, "i"), "");
      resumo = resumo.replace(/([a-zà-ÿ0-9])([.!?])([A-ZÀ-Ý])/g, "$1$2 $3"); // "frase.Outra" -> "frase. Outra"
      if (resumo && norm(resumo).startsWith(norm(titulo))) resumo = resumo.slice(titulo.length).trim();
      const data = new Date(it.data);
      if (!titulo || !it.link || isNaN(data)) continue;
      if (data.getTime() < limiteIdade || data.getTime() > agora.getTime() + 36e5) continue;
      const texto = norm(`${titulo} ${resumo} ${(it.categoriasFeed || []).join(" ")}`);
      if (excluir.some((x) => texto.includes(x))) continue;
      if (it.fonteSite && (cfg.excluirDominios || []).some((d) => new URL(it.fonteSite).hostname.endsWith(d))) continue;
      if (f.filtrarRegiao && !regiao.some((l) => temPalavra(texto, l))) continue;
      const ignorarLocal = ["Douro", "Trás-os-Montes", "Marão", "UTAD", "Tua", "Côa"];
      const catLocal = (it.categoriasFeed || []).map(limparHtml).find((c) => regiao.some((l) => norm(l) === norm(c)));
      let local = catLocal || regiao.filter((l) => !ignorarLocal.includes(l)).sort((a, b) => b.length - a.length).find((l) => temPalavra(texto, l)) || "";
      local = (cfg.aliases || {})[local] || local;
      todas.push({
        titulo, resumo: cortarResumo(resumo, cfg.resumoMaxCaracteres ?? 240), link: it.link.trim(),
        fonte, fonteSite: it.fonteSite || f.site || "", via: f.id, tipo: f.tipo === "youtube" ? "video" : "artigo",
        data: data.toISOString(), categoria: categorizar(`${titulo} ${resumo}`, f.categoria),
        local, imagem: it.imagem || "", regional: !!f.regional, rubricas: [],
        _t: raizes(titulo), _r: raizes(`${titulo} ${resumo.slice(0, 200)}`),
      });
      aceites++;
    }
    estado.push({ id: f.id, nome: f.nome, ok: true, recebidas: r.value.length, aceites });
  });

  // Preferência: fontes regionais com resumo primeiro, depois as mais recentes
  todas.sort((a, b) => (b.regional - a.regional) || (!!b.resumo - !!a.resumo) || b.data.localeCompare(a.data));
  const finais = [];
  for (const n of todas) {
    const igual = finais.find((m) => mesmaNoticia(m, n));
    if (igual) { if (igual.fonte !== n.fonte && !igual.tambemEm.includes(n.fonte)) igual.tambemEm.push(n.fonte); continue; }
    finais.push({ ...n, tambemEm: [] });
  }
  finais.sort((a, b) => b.data.localeCompare(a.data));
  // Rubricas da DouroAlive: cada notícia pode entrar em várias (ou nenhuma)
  for (const n of finais) {
    if (n.categoria === "Ocorrências") continue;
    const t = norm(`${n.titulo} ${n.resumo}`), soTitulo = cfg.rubricasSoTitulo || [];
    n.rubricas = Object.entries(cfg.rubricas || {}).filter(([nome, termos]) =>
      (nome === "Douro Vinhateiro" && n.categoria === "Turismo e vinho") || contar(soTitulo.includes(nome) ? norm(n.titulo) : t, termos) > 0).map(([nome]) => nome);
  }
  const noticias = finais.slice(0, cfg.maxNoticias ?? 120).map(({ _t, _r, regional, ...n }) => ({
    id: createHash("sha1").update(n.link).digest("hex").slice(0, 12), ...n,
  }));

  const porCategoria = {};
  for (const n of noticias) porCategoria[n.categoria] = (porCategoria[n.categoria] || 0) + 1;
  // Ordem do ecrã: canais regionais e vídeos que falam da região primeiro, depois os nacionais; dentro de cada grupo, os mais recentes
  videos.sort((a, b) => ((b.regional || !!b.local) - (a.regional || !!a.local)) || b.data.localeCompare(a.data));
  const porRubrica = {};
  for (const n of noticias) for (const r of n.rubricas || []) porRubrica[r] = (porRubrica[r] || 0) + 1;
  const programas = await videosPorPrograma(cfg, todosVideos, agora, estado);
  return { geradoEm: agora.toISOString(), total: noticias.length, porCategoria, porRubrica, fontes: estado, noticias, videos: videos.filter((v, i, a) => a.findIndex((w) => w.id === v.id) === i).slice(0, cfg.maxVideos ?? 30), programas };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cfg = JSON.parse(await readFile(CONFIG, "utf8"));
  const agoraArg = opt("--agora", null);
  const out = await agregar(cfg, agoraArg ? new Date(agoraArg) : new Date());
  await mkdir(dirname(SAIDA), { recursive: true });
  await writeFile(SAIDA, JSON.stringify(out, null, 1));
  for (const f of out.fontes) console.log(f.ok ? `✓ ${f.nome}: ${f.aceites}/${f.recebidas}` : `✗ ${f.nome}: ${f.erro}${f.mantidos ? ` (mantidos ${f.mantidos} vídeos anteriores)` : ""}`);
  console.log(`→ ${out.total} notícias e ${out.videos.length} vídeos em ${SAIDA}`, out.porCategoria);
  if (out.fontes.every((f) => !f.ok)) process.exit(1);
}
