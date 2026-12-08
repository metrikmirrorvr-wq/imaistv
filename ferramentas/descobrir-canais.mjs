// Ferramenta temporária: descobre o ID de canais YouTube a partir do @nome e mostra os títulos recentes.
const handles = process.argv.slice(2);
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36";
for (const h of handles) {
  try {
    const r = await fetch(`https://www.youtube.com/${h}`, { headers: { "User-Agent": UA, "Accept-Language": "pt-PT" } });
    const html = await r.text();
    const id = (html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/) || html.match(/"externalId":"(UC[\w-]{22})"/) || [])[1];
    if (!id) { console.log(`✗ ${h} HTTP ${r.status} sem id`); continue; }
    const f = await (await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`)).text();
    const nome = (f.match(/<title>([^<]*)<\/title>/) || [])[1];
    const tit = [...f.matchAll(/<entry>[\s\S]*?<title>([^<]*)<\/title>[\s\S]*?<published>([^<]*)</g)].map((m) => `${m[2].slice(0, 10)} ${m[1]}`);
    console.log(`✓ ${h} ${id} «${nome}» ${tit.length} vídeos\n    ${tit.slice(0, 6).join("\n    ")}`);
  } catch (e) { console.log(`✗ ${h} ${e.message}`); }
}
