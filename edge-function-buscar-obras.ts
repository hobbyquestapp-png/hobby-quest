// Hobby Quest — Edge Function "buscar-obras"
// Proxy de busca de metadados: o navegador nunca vê as chaves.
// Chaves (segredos no Supabase): TMDB_API_KEY, MAL_CLIENT_ID,
// COMIC_VINE_API_KEY, RAWG_API_KEY, GOOGLE_BOOKS_API_KEY.
// MangaDex não precisa de chave.
//
// POST { acao: "buscar", categoria, termo }
// POST { acao: "detalhes", categoria, externo_id }
// Resposta: { resultados: [obraNormalizada] } ou { obra: obraNormalizada }
// obraNormalizada: { id, fonte, externo_id, categoria, titulo_pt,
//   titulo_original, ano, generos[], sinopse, capa, detalhe, criador,
//   temporadas, episodios, volumes, capitulos, paginas, plataformas[],
//   temporadas_detalhe?: [{ numero, nome, episodios: [{ numero, nome }] }] }

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

const GENEROS: Record<string, string> = {
  "Action": "Ação", "Adventure": "Aventura", "Animation": "Animação",
  "Comedy": "Comédia", "Crime": "Crime", "Documentary": "Documentário",
  "Drama": "Drama", "Family": "Família", "Fantasy": "Fantasia",
  "History": "História", "Horror": "Terror", "Music": "Música",
  "Mystery": "Mistério", "Romance": "Romance", "Science Fiction": "Ficção Científica",
  "Sci-Fi": "Ficção Científica", "Thriller": "Suspense", "War": "Guerra",
  "Western": "Faroeste", "Supernatural": "Sobrenatural", "Sports": "Esporte",
  "Psychological": "Psicológico", "Slice of Life": "Cotidiano",
  "School": "Escolar", "Mecha": "Mecha", "Military": "Militar",
  "Shounen": "Shounen", "Shoujo": "Shoujo", "Seinen": "Seinen", "Josei": "Josei",
  "Isekai": "Isekai", "Vampire": "Vampiros", "Gore": "Gore", "Survival": "Sobrevivência",
  "Time Travel": "Viagem no Tempo", "Space": "Espaço", "Detective": "Detetive",
  "Parody": "Paródia", "Samurai": "Samurai", "Mythology": "Mitologia",
  "Historical": "Histórico", "Martial Arts": "Artes Marciais",
  "Superhero": "Super-herói", "Superheroes": "Super-heróis",
  "Platform": "Plataforma", "Shooter": "Tiro", "Fighting": "Luta",
  "Racing": "Corrida", "Strategy": "Estratégia", "Puzzle": "Quebra-cabeça",
  "Simulation": "Simulação", "Role-playing (RPG)": "RPG", "RPG": "RPG",
  "Point-and-click": "Aponte e clique", "Hack and slash/Beat 'em up": "Hack and Slash",
  "Indie": "Indie", "Arcade": "Arcade", "Visual Novel": "Visual Novel",
  "Platformer": "Plataforma", "Casual": "Casual", "Massively Multiplayer": "MMO",
  "Board Games": "Jogos de Tabuleiro", "Educational": "Educativo", "Card": "Cartas",
  "Fiction": "Ficção", "Juvenile Fiction": "Ficção Juvenil",
  "Young Adult Fiction": "Ficção Jovem Adulto", "Biography & Autobiography": "Biografia",
  "Comics & Graphic Novels": "Quadrinhos", "Literary Fiction": "Ficção Literária",
  "Self-Help": "Autoajuda", "Poetry": "Poesia", "Philosophy": "Filosofia",
};

function traduzGeneros(lista: string[] | undefined | null): string[] {
  if (!lista) return [];
  const out: string[] = [];
  for (const g of lista) {
    const t = GENEROS[g] ?? g;
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

async function getJson(url: string, headers: Record<string, string> = {}): Promise<any> {
  const r = await fetch(url, { headers: { "User-Agent": "HobbyQuest/1.0", ...headers } });
  if (!r.ok) throw new Error(`fonte respondeu ${r.status}`);
  return await r.json();
}

function anoDe(data: string | undefined | null): number | null {
  if (!data) return null;
  const m = String(data).match(/(\d{4})/);
  return m ? parseInt(m[1]) : null;
}


// ---------- tradução automática de sinopse (EN -> pt-BR) ----------
// Rota gratuita sem chave; se falhar, mantém o texto original.
// A sinopse traduzida fica salva na obra quando ela é registrada (cache).
async function traduzirTexto(texto: string | null): Promise<string | null> {
  if (!texto) return texto;
  try {
    const partes: string[] = [];
    let atual = "";
    for (const frase of texto.split(/(?<=[.!?])\s+/)) {
      if ((atual + " " + frase).length > 1200 && atual) {
        partes.push(atual);
        atual = frase;
      } else {
        atual = atual ? atual + " " + frase : frase;
      }
    }
    if (atual) partes.push(atual);
    const traduzidas: string[] = [];
    for (const parte of partes.slice(0, 4)) {
      const url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=pt-BR&dt=t&q=" +
        encodeURIComponent(parte);
      const r = await fetch(url, { headers: { "User-Agent": "HobbyQuest/1.0" } });
      if (!r.ok) return texto;
      const d = await r.json();
      const t = (d?.[0] ?? []).map((seg: any) => seg?.[0] ?? "").join("");
      if (!t) return texto;
      traduzidas.push(t);
    }
    return traduzidas.join(" ");
  } catch {
    return texto;
  }
}

// ---------- TMDB (filmes e séries) ----------
const TMDB = "https://api.themoviedb.org/3";
function tmdbKey(): string {
  const k = Deno.env.get("TMDB_API_KEY");
  if (!k) throw new Error("TMDB_API_KEY não configurada");
  return k;
}

async function buscarTmdb(categoria: string, termo: string) {
  const tipo = categoria === "filme" ? "movie" : "tv";
  const d = await getJson(
    `${TMDB}/search/${tipo}?api_key=${tmdbKey()}&language=pt-BR&query=${encodeURIComponent(termo)}&include_adult=false&page=1`,
  );
  const filtrados = (d.results ?? []).filter((r: any) => {
    const animacao = (r.genre_ids ?? []).includes(16);
    const japones = categoria === "serie"
      ? (r.origin_country ?? []).includes("JP")
      : r.original_language === "ja";
    return !(animacao && japones);
  });
  return filtrados.slice(0, 20).map((r: any) => ({
    id: `tmdb-${categoria}-${r.id}`,
    fonte: "tmdb",
    externo_id: String(r.id),
    categoria,
    titulo_pt: r.title ?? r.name ?? "",
    titulo_original: r.original_title ?? r.original_name ?? "",
    ano: anoDe(r.release_date ?? r.first_air_date),
    generos: [],
    sinopse: r.overview || null,
    capa: r.poster_path ? `https://image.tmdb.org/t/p/w500${r.poster_path}` : null,
    detalhe: null, criador: null, temporadas: null, episodios: null,
    volumes: null, capitulos: null, paginas: null, plataformas: [],
  }));
}

async function detalhesTmdb(categoria: string, externoId: string) {
  const tipo = categoria === "filme" ? "movie" : "tv";
  const d = await getJson(
    `${TMDB}/${tipo}/${externoId}?api_key=${tmdbKey()}&language=pt-BR&append_to_response=credits`,
  );
  const obra: any = {
    id: `tmdb-${categoria}-${d.id}`,
    fonte: "tmdb",
    externo_id: String(d.id),
    categoria,
    titulo_pt: d.title ?? d.name ?? "",
    titulo_original: d.original_title ?? d.original_name ?? "",
    ano: anoDe(d.release_date ?? d.first_air_date),
    generos: traduzGeneros((d.genres ?? []).map((g: any) => g.name)),
    sinopse: d.overview || null,
    capa: d.poster_path ? `https://image.tmdb.org/t/p/w500${d.poster_path}` : null,
    detalhe: null, criador: null, temporadas: null, episodios: null,
    volumes: null, capitulos: null, paginas: null, plataformas: [],
  };
  if (categoria === "filme") {
    if (d.runtime) obra.detalhe = `${Math.floor(d.runtime / 60)}h ${d.runtime % 60}min`;
    const dir = (d.credits?.crew ?? []).filter((c: any) => c.job === "Director").map((c: any) => c.name);
    obra.criador = dir.length ? dir.join(", ") : null;
  } else {
    obra.temporadas = d.number_of_seasons ?? null;
    obra.episodios = d.number_of_episodes ?? null;
    obra.criador = (d.created_by ?? []).map((c: any) => c.name).join(", ") || null;
    obra.temporadas_detalhe = [];
    for (const s of d.seasons ?? []) {
      if (s.season_number === 0) continue;
      const sd = await getJson(
        `${TMDB}/tv/${externoId}/season/${s.season_number}?api_key=${tmdbKey()}&language=pt-BR`,
      );
      obra.temporadas_detalhe.push({
        numero: s.season_number,
        nome: s.name ?? `Temporada ${s.season_number}`,
        episodios: (sd.episodes ?? []).map((e: any) => ({
          numero: e.episode_number,
          nome: e.name ?? `Episódio ${e.episode_number}`,
        })),
      });
    }
  }
  return obra;
}

// ---------- MyAnimeList (animes e mangás) ----------
function malHeaders(): Record<string, string> {
  const id = Deno.env.get("MAL_CLIENT_ID");
  if (!id) throw new Error("MAL_CLIENT_ID não configurado");
  return { "X-MAL-CLIENT-ID": id };
}

async function buscarMal(categoria: string, termo: string) {
  const tipo = categoria === "anime" ? "anime" : "manga";
  const campos = tipo === "anime"
    ? "title,alternative_titles,start_date,synopsis,genres,num_episodes,main_picture,studios"
    : "title,alternative_titles,start_date,synopsis,genres,num_volumes,num_chapters,main_picture,authors{first_name,last_name}";
  const d = await getJson(
    `https://api.myanimelist.net/v2/${tipo}?q=${encodeURIComponent(termo)}&limit=20&fields=${campos}`,
    malHeaders(),
  );
  return (d.data ?? []).map(({ node: n }: any) => ({
    id: `mal-${categoria}-${n.id}`,
    fonte: "mal",
    externo_id: String(n.id),
    categoria,
    titulo_pt: n.alternative_titles?.en || n.title,
    titulo_original: n.title,
    ano: anoDe(n.start_date),
    generos: traduzGeneros((n.genres ?? []).map((g: any) => g.name)),
    sinopse: n.synopsis || null,
    capa: n.main_picture?.large ?? n.main_picture?.medium ?? null,
    detalhe: null,
    criador: tipo === "anime"
      ? (n.studios ?? []).map((s: any) => s.name).join(", ") || null
      : (n.authors ?? []).map((a: any) => `${a.node.first_name} ${a.node.last_name}`.trim()).join(", ") || null,
    temporadas: null,
    episodios: n.num_episodes || null,
    volumes: n.num_volumes || null,
    capitulos: n.num_chapters || null,
    paginas: null, plataformas: [],
  }));
}

// ---------- MangaDex (capítulos de mangá, sem chave) ----------
async function capitulosMangaDex(titulo: string): Promise<{ volumes: number | null; capitulos: number | null }> {
  try {
    const busca = await getJson(
      `https://api.mangadex.org/manga?title=${encodeURIComponent(titulo)}&limit=1`,
    );
    const manga = busca.data?.[0];
    if (!manga) return { volumes: null, capitulos: null };
    const agg = await getJson(`https://api.mangadex.org/manga/${manga.id}/aggregate`);
    let volumes = 0, capitulos = 0;
    for (const v of Object.values<any>(agg.volumes ?? {})) {
      volumes++;
      capitulos += Object.keys(v.chapters ?? {}).length;
    }
    return { volumes: volumes || null, capitulos: capitulos || null };
  } catch {
    return { volumes: null, capitulos: null };
  }
}

// ---------- Google Books (livros) ----------
async function buscarLivros(termo: string) {
  const key = Deno.env.get("GOOGLE_BOOKS_API_KEY");
  const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(termo)}&langRestrict=pt&maxResults=20&printType=books${key ? `&key=${key}` : ""}`;
  const d = await getJson(url);
  return (d.items ?? []).map((item: any) => {
    const v = item.volumeInfo ?? {};
    return {
      id: `gbooks-livro-${item.id}`,
      fonte: "gbooks",
      externo_id: item.id,
      categoria: "livro",
      titulo_pt: v.title ?? "",
      titulo_original: v.title ?? "",
      ano: anoDe(v.publishedDate),
      generos: traduzGeneros(v.categories ?? []),
      sinopse: v.description || null,
      capa: (v.imageLinks?.thumbnail ?? v.imageLinks?.smallThumbnail ?? null)?.replace("http://", "https://") ?? null,
      detalhe: v.publisher || null,
      criador: (v.authors ?? []).join(", ") || null,
      temporadas: null, episodios: null, volumes: null, capitulos: null,
      paginas: v.pageCount || null, plataformas: [],
    };
  });
}

// ---------- RAWG (jogos) ----------
async function buscarJogos(termo: string) {
  const key = Deno.env.get("RAWG_API_KEY");
  if (!key) throw new Error("RAWG_API_KEY não configurada");
  const d = await getJson(
    `https://api.rawg.io/api/games?key=${key}&search=${encodeURIComponent(termo)}&page_size=20`,
  );
  return (d.results ?? []).map((g: any) => ({
    id: `rawg-jogo-${g.id}`,
    fonte: "rawg",
    externo_id: String(g.id),
    categoria: "jogo",
    titulo_pt: g.name ?? "",
    titulo_original: g.name ?? "",
    ano: anoDe(g.released),
    generos: traduzGeneros((g.genres ?? []).map((x: any) => x.name)),
    sinopse: null,
    capa: g.background_image || null,
    detalhe: g.metacritic ? `Metacritic ${g.metacritic}` : null,
    criador: null,
    temporadas: null, episodios: null, volumes: null, capitulos: null, paginas: null,
    plataformas: (g.platforms ?? []).map((p: any) => p.platform?.name).filter(Boolean),
  }));
}

async function detalhesJogo(externoId: string) {
  const key = Deno.env.get("RAWG_API_KEY");
  if (!key) throw new Error("RAWG_API_KEY não configurada");
  const g = await getJson(`https://api.rawg.io/api/games/${externoId}?key=${key}`);
  return {
    id: `rawg-jogo-${g.id}`,
    fonte: "rawg",
    externo_id: String(g.id),
    categoria: "jogo",
    titulo_pt: g.name ?? "",
    titulo_original: g.name ?? "",
    ano: anoDe(g.released),
    generos: traduzGeneros((g.genres ?? []).map((x: any) => x.name)),
    sinopse: await traduzirTexto(g.description_raw || null),
    capa: g.background_image || null,
    detalhe: g.metacritic ? `Metacritic ${g.metacritic}` : null,
    criador: (g.developers ?? []).map((x: any) => x.name).join(", ") || null,
    temporadas: null, episodios: null, volumes: null, capitulos: null, paginas: null,
    plataformas: (g.platforms ?? []).map((p: any) => p.platform?.name).filter(Boolean),
  };
}

// ---------- Comic Vine (HQs) ----------
async function buscarHqs(termo: string) {
  const key = Deno.env.get("COMIC_VINE_API_KEY");
  if (!key) throw new Error("COMIC_VINE_API_KEY não configurada");
  const d = await getJson(
    `https://comicvine.gamespot.com/api/search/?api_key=${key}&format=json&query=${encodeURIComponent(termo)}&resources=volume&limit=20&field_list=id,name,start_year,deck,description,image,publisher,count_of_issues`,
  );
  return (d.results ?? []).map((v: any) => ({
    id: `comicvine-hq-${v.id}`,
    fonte: "comicvine",
    externo_id: String(v.id),
    categoria: "hq",
    titulo_pt: v.name ?? "",
    titulo_original: v.name ?? "",
    ano: v.start_year ? parseInt(v.start_year) : null,
    generos: [],
    sinopse: v.deck || null,
    capa: v.image?.medium_url ?? v.image?.small_url ?? null,
    detalhe: v.publisher?.name || null,
    criador: null,
    temporadas: null, episodios: null,
    volumes: 1,
    capitulos: v.count_of_issues || null,
    paginas: null, plataformas: [],
  }));
}



async function detalhesHq(externoId: string) {
  const key = Deno.env.get("COMIC_VINE_API_KEY");
  if (!key) throw new Error("COMIC_VINE_API_KEY não configurada");
  const d = await getJson(
    `https://comicvine.gamespot.com/api/volume/4050-${externoId}/?api_key=${key}&format=json&field_list=id,name,start_year,deck,description,image,publisher,count_of_issues`,
  );
  const v = d.results ?? {};
  const texto = (v.description ?? v.deck ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return {
    id: `comicvine-hq-${v.id}`,
    fonte: "comicvine",
    externo_id: String(v.id),
    categoria: "hq",
    titulo_pt: v.name ?? "",
    titulo_original: v.name ?? "",
    ano: v.start_year ? parseInt(v.start_year) : null,
    generos: [],
    sinopse: await traduzirTexto(texto || null),
    capa: v.image?.medium_url ?? v.image?.small_url ?? null,
    detalhe: v.publisher?.name || null,
    criador: null,
    temporadas: null, episodios: null,
    volumes: 1,
    capitulos: v.count_of_issues || null,
    paginas: null, plataformas: [],
  };
}

// ---------- Animes (híbrido: TMDB pt-BR + gêneros do MyAnimeList) ----------
async function buscarAnimes(termo: string) {
  const [tv, filmes] = await Promise.all([
    getJson(`${TMDB}/search/tv?api_key=${tmdbKey()}&language=pt-BR&query=${encodeURIComponent(termo)}&include_adult=false&page=1`),
    getJson(`${TMDB}/search/movie?api_key=${tmdbKey()}&language=pt-BR&query=${encodeURIComponent(termo)}&include_adult=false&page=1`),
  ]);
  const series = (tv.results ?? [])
    .filter((r: any) => (r.genre_ids ?? []).includes(16) && (r.origin_country ?? []).includes("JP"))
    .map((r: any) => ({ r, tipo: "tv" }));
  const movies = (filmes.results ?? [])
    .filter((r: any) => (r.genre_ids ?? []).includes(16) && r.original_language === "ja")
    .map((r: any) => ({ r, tipo: "movie" }));
  return [...series, ...movies].slice(0, 20).map(({ r, tipo }: any) => ({
    id: `tmdb-anime-${tipo}-${r.id}`,
    fonte: "tmdb",
    externo_id: `${tipo}-${r.id}`,
    categoria: "anime",
    titulo_pt: r.title ?? r.name ?? "",
    titulo_original: r.original_title ?? r.original_name ?? "",
    ano: anoDe(r.release_date ?? r.first_air_date),
    generos: [],
    sinopse: r.overview || null,
    capa: r.poster_path ? `https://image.tmdb.org/t/p/w500${r.poster_path}` : null,
    detalhe: tipo === "movie" ? "Filme" : "Série",
    criador: null, temporadas: null, episodios: null,
    volumes: null, capitulos: null, paginas: null, plataformas: [],
  }));
}

async function generosMal(tituloOriginal: string): Promise<string[]> {
  try {
    const d = await getJson(
      `https://api.myanimelist.net/v2/anime?q=${encodeURIComponent(tituloOriginal)}&limit=1&fields=genres,themes,demographics`,
      malHeaders(),
    );
    const n = d.data?.[0]?.node;
    if (!n) return [];
    const nomes = [...(n.genres ?? []), ...(n.themes ?? []), ...(n.demographics ?? [])]
      .map((g: any) => g.name);
    return traduzGeneros(nomes);
  } catch {
    return [];
  }
}

async function detalhesAnime(externoId: string) {
  const [tipo, id] = externoId.split("-");
  const obra = await detalhesTmdb(tipo === "movie" ? "filme" : "serie", id);
  obra.id = `tmdb-anime-${externoId}`;
  obra.categoria = "anime";
  obra.externo_id = externoId;
  const ricos = await generosMal(obra.titulo_original || obra.titulo_pt);
  if (ricos.length) obra.generos = ricos;
  return obra;
}

async function detalhesManga(externoId: string) {
  const n = await getJson(
    `https://api.myanimelist.net/v2/manga/${externoId}?fields=title,alternative_titles,start_date,synopsis,genres,num_volumes,num_chapters,main_picture,authors{first_name,last_name}`,
    malHeaders(),
  );
  const obra: any = {
    id: `mal-manga-${n.id}`,
    fonte: "mal",
    externo_id: String(n.id),
    categoria: "manga",
    titulo_pt: n.alternative_titles?.en || n.title,
    titulo_original: n.title,
    ano: anoDe(n.start_date),
    generos: traduzGeneros((n.genres ?? []).map((g: any) => g.name)),
    sinopse: n.synopsis || null,
    capa: n.main_picture?.large ?? n.main_picture?.medium ?? null,
    detalhe: null,
    criador: (n.authors ?? []).map((a: any) => `${a.node.first_name} ${a.node.last_name}`.trim()).join(", ") || null,
    temporadas: null, episodios: null,
    volumes: n.num_volumes || null,
    capitulos: n.num_chapters || null,
    paginas: null, plataformas: [],
  };
  obra.sinopse = await traduzirTexto(obra.sinopse);
  if (!obra.volumes || !obra.capitulos) {
    const md = await capitulosMangaDex(n.title);
    obra.volumes = obra.volumes ?? md.volumes;
    obra.capitulos = obra.capitulos ?? md.capitulos;
  }
  return obra;
}

// ---------- entrada ----------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    const { acao, categoria, termo, externo_id } = await req.json();
    if (acao === "buscar") {
      if (!termo || String(termo).trim().length < 2) return json({ resultados: [] });
      let resultados: any[] = [];
      if (categoria === "filme" || categoria === "serie") resultados = await buscarTmdb(categoria, termo);
      else if (categoria === "anime") resultados = await buscarAnimes(termo);
      else if (categoria === "manga") resultados = await buscarMal(categoria, termo);
      else if (categoria === "livro") resultados = await buscarLivros(termo);
      else if (categoria === "jogo") resultados = await buscarJogos(termo);
      else if (categoria === "hq") resultados = await buscarHqs(termo);
      else return json({ erro: "categoria inválida" }, 400);
      return json({ resultados });
    }
    if (acao === "detalhes") {
      if (categoria === "filme" || categoria === "serie") {
        return json({ obra: await detalhesTmdb(categoria, externo_id) });
      }
      if (categoria === "anime") {
        return json({ obra: await detalhesAnime(externo_id) });
      }
      if (categoria === "manga") {
        return json({ obra: await detalhesManga(externo_id) });
      }
      if (categoria === "jogo") {
        return json({ obra: await detalhesJogo(externo_id) });
      }
      if (categoria === "hq") {
        return json({ obra: await detalhesHq(externo_id) });
      }
      return json({ erro: "detalhes não necessários para esta categoria" }, 400);
    }
    return json({ erro: "ação inválida" }, 400);
  } catch (e) {
    return json({ erro: String(e instanceof Error ? e.message : e) }, 502);
  }
});
