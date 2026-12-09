const collectionView = document.querySelector("#collection-view");
const gameSearchView = document.querySelector("#game-search-view");
const collectionMessage = document.querySelector("#collection-message");
const grid = document.querySelector("#game-grid");
const searchInput = document.querySelector("#game-search");
const sortSelect = document.querySelector("#game-sort");
const collectionExpansionFilter = document.querySelector("#collection-expansion-filter");
const collectionTop100Filter = document.querySelector("#collection-top100-filter");
const catalogInput = document.querySelector("#catalog-query");
const catalogExpansionFilter = document.querySelector("#catalog-expansion-filter");
const catalogTop100Filter = document.querySelector("#catalog-top100-filter");
const catalogStatus = document.querySelector("#catalog-status");
const catalogResults = document.querySelector("#catalog-results");
const bggImportDialog = document.querySelector("#bgg-import-dialog");
const bggConnectionForm = document.querySelector("#bgg-connection-form");
const bggImportStatus = document.querySelector("#bgg-import-status");
const saveBggButton = document.querySelector("#save-bgg-username");
const importBggButton = document.querySelector("#import-bgg-collection");
const bggUsernameInput = document.querySelector("#bgg-username");
const bggConnectionStatus = document.querySelector("#bgg-connection-status");
const gameDetailDialog = document.querySelector("#game-detail-dialog");
const hotnessSubscriptionDialog = document.querySelector("#hotness-subscription-dialog");
const hotnessSubscriptionForm = document.querySelector("#hotness-subscription-form");
const hotnessEmailInput = document.querySelector("#hotness-email");
const hotnessOptIn = document.querySelector("#hotness-email-opt-in");
const hotnessSubscriptionStatus = document.querySelector("#hotness-subscription-status");
const saveHotnessSubscriptionButton = document.querySelector("#save-hotness-subscription");

let supabaseUrl;
let anonKey;
let supabaseClient;
let configPromise;
let currentSession;
let currentUser;
let games = [];
let catalogMatches = [];
let collectionClassifications = new Map();
let expansionBaseGameLinks = [];
let hotnessSubscription = null;
let catalogClassifications = new Map();
let facetOptions = { categories: [], mechanics: [] };
const facetSelections = {
  collection: { categories: new Set(), mechanics: new Set() },
  catalog: { categories: new Set(), mechanics: new Set() },
};
let searchTimer;
let enrichmentTimer;
let activeSearch = 0;

const BGG_ENRICHMENT_DELAY_MS = 5000;

async function loadConfig() {
  if (supabaseClient) return;
  if (!configPromise) {
    configPromise = (async () => {
      const response = await fetch("./config.public.json", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load the public Supabase settings.");
      const config = await response.json();
      supabaseUrl = config.SUPABASE_URL?.replace(/\/$/, "");
      anonKey = config.SUPABASE_ANON_KEY;
      if (!supabaseUrl || !anonKey) throw new Error("Supabase URL or anon key is missing from config.public.json.");
      if (!window.supabase?.createClient) throw new Error("Could not load the Supabase browser client.");
      supabaseClient = window.supabase.createClient(supabaseUrl, anonKey, {
        auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
      });
      supabaseClient.auth.onAuthStateChange((event, session) => {
        currentSession = session;
        if (event === "SIGNED_OUT") showLoginView();
      });
    })();
  }
  await configPromise;
}

async function supabaseGet(table, params) {
  const url = new URL(`${supabaseUrl}/rest/v1/${table}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = await fetch(url, {
    headers: { apikey: anonKey, Authorization: `Bearer ${currentSession?.access_token || anonKey}` },
  });
  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    throw new Error(details.message || `Database request failed (${response.status}).`);
  }
  return response.json();
}

async function loadFacetOptions() {
  const [categories, mechanics] = await Promise.all([
    loadNameOptions("subcategory"),
    loadNameOptions("mechanic"),
  ]);
  facetOptions = { categories, mechanics };
  renderFacetControls();
}

async function loadNameOptions(table) {
  const names = [];
  for (let offset = 0; ; offset += 1000) {
    const rows = await supabaseGet(table, {
      select: "name",
      order: "name.asc",
      limit: "1000",
      offset: String(offset),
    });
    names.push(...rows.map((row) => row.name));
    if (rows.length < 1000) return names;
  }
}

async function loadGameClassifications(gameIds) {
  const classifications = new Map(gameIds.map((id) => [Number(id), { categories: [], mechanics: [] }]));
  const relationTables = [
    { table: "game_subcategory", column: "subcategory_name", key: "categories" },
    { table: "game_mechanic", column: "mechanic_name", key: "mechanics" },
  ];

  for (let start = 0; start < gameIds.length; start += 100) {
    const batch = gameIds.slice(start, start + 100).map(Number);
    for (const relation of relationTables) {
      for (let offset = 0; ; offset += 1000) {
        const rows = await supabaseGet(relation.table, {
          select: `game_id,${relation.column}`,
          game_id: `in.(${batch.join(",")})`,
          limit: "1000",
          offset: String(offset),
        });
        for (const row of rows) {
          const game = classifications.get(Number(row.game_id));
          if (game && row[relation.column]) game[relation.key].push(row[relation.column]);
        }
        if (rows.length < 1000) break;
      }
    }
  }
  return classifications;
}

function renderFacetControls() {
  document.querySelectorAll("[data-facet-filter]").forEach(renderFacetTree);
}

function renderFacetTree(root) {
  const scope = root.dataset.facetFilter;
  const selection = facetSelections[scope];
  if (!selection) return;
  const query = root.querySelector("[data-facet-search]").value.trim().toLocaleLowerCase();
  const groups = [
    { title: "Categories", key: "categories", names: facetOptions.categories },
    { title: "Mechanics", key: "mechanics", names: facetOptions.mechanics },
  ];
  const markup = groups.map((group) => {
    const options = group.names.filter((name) => name.toLocaleLowerCase().includes(query));
    const items = options.map((name) => `<label class="facet-option">
      <input type="checkbox" data-facet-kind="${group.key}" data-facet-name="${escapeHtml(name)}" ${selection[group.key].has(name) ? "checked" : ""} />
      <span>${escapeHtml(name)}</span>
    </label>`).join("");
    return `<details class="facet-group" open>
      <summary>${group.title}<span>${options.length}</span></summary>
      <div class="facet-options" role="group" aria-label="${group.title}">${items || `<p class="facet-empty">${query ? "No matches." : "No BGG entries yet."}</p>`}</div>
    </details>`;
  }).join("");
  root.querySelector("[data-facet-tree]").innerHTML = markup;
  const selectedCount = selection.categories.size + selection.mechanics.size;
  root.querySelector("[data-facet-count]").textContent = selectedCount ? `(${selectedCount})` : "";
  root.querySelector("[data-facet-summary]").textContent = selectedCount
    ? `${selectedCount} filter${selectedCount === 1 ? "" : "s"} selected`
    : "No filters selected";
}

function filterGamesByFacets(gameList, scope, classifications) {
  const selection = facetSelections[scope];
  if (!selection || (!selection.categories.size && !selection.mechanics.size)) return gameList;
  return gameList.filter((game) => {
    const id = Number(game.game_id ?? game.id);
    const labels = classifications.get(id) || { categories: [], mechanics: [] };
    const matchesCategories = !selection.categories.size
      || labels.categories.some((name) => selection.categories.has(name));
    const matchesMechanics = !selection.mechanics.size
      || labels.mechanics.some((name) => selection.mechanics.has(name));
    return matchesCategories && matchesMechanics;
  }).sort((a, b) => facetMatchScore(b, scope, classifications) - facetMatchScore(a, scope, classifications));
}

function facetMatchScore(game, scope, classifications) {
  const selection = facetSelections[scope];
  if (!selection) return 0;
  const id = Number(game.game_id ?? game.id);
  const labels = classifications.get(id) || { categories: [], mechanics: [] };
  let score = 0;
  for (const name of selection.categories) {
    if (labels.categories.includes(name)) score += 1;
  }
  for (const name of selection.mechanics) {
    if (labels.mechanics.includes(name)) score += 1;
  }
  return score;
}

function showMessage(element, text, isError = false) {
  element.textContent = text;
  element.hidden = !text;
  element.classList.toggle("error", isError);
}

async function loadCollection() {
  const [rows, baseGameLinks] = await Promise.all([
    supabaseGet("user_collection", {
      select: "game_id,numplays,own,date_added,game:game(name,description,year_published,game_weight,avg_rating,bayes_avg_rating,bgg_rank,min_players,max_players,community_age_rec,best_players,manufacturer_playtime,community_min_playtime,community_max_playtime,manufacturer_age_rec,image_url,bgg_url,is_expansion)",
      user_id: `eq.${currentUser.user_id}`,
      own: "eq.true",
    }),
    supabaseGet("user_expansion_base_game", {
      select: "expansion_game_id,base_game_id",
      user_id: `eq.${currentUser.user_id}`,
    }),
  ]);
  expansionBaseGameLinks = baseGameLinks.map((link) => ({
    expansionGameId: Number(link.expansion_game_id),
    baseGameId: Number(link.base_game_id),
  }));
  games = rows.map((row) => ({
    id: row.game_id,
    plays: Number(row.numplays || 0),
    dateAdded: row.date_added,
    ...(Array.isArray(row.game) ? row.game[0] : row.game),
  })).filter((game) => game.name);
  collectionClassifications = await loadGameClassifications(games.map((game) => game.id));
  renderCollection();
}

async function loadHotnessSubscription() {
  const rows = await supabaseGet("bgg_hotness_subscriptions", {
    select: "email,last_sent_on",
    user_id: `eq.${currentUser.user_id}`,
    limit: "1",
  });
  hotnessSubscription = rows[0] || null;
}

async function openUserSession(session) {
  currentSession = session;
  const users = await supabaseGet("user", {
    select: "user_id,username,bgg_username,email",
    auth_user_id: `eq.${session.user.id}`,
    limit: "1",
  });
  if (!users.length) throw new Error("Your account profile is still being created. Please sign out and try again shortly.");

  currentUser = users[0];
  await Promise.all([loadCollection(), loadFacetOptions(), loadHotnessSubscription()]);
  collectionView.hidden = false;
}

function openCatalogSearch() {
  activeSearch += 1;
  clearTimeout(enrichmentTimer);
  collectionView.hidden = true;
  gameSearchView.hidden = false;
  catalogInput.value = "";
  catalogMatches = [];
  catalogClassifications = new Map();
  catalogResults.innerHTML = "";
  showMessage(catalogStatus, "Start typing to search games.");
  catalogInput.focus();
}

function normalizeTitle(value) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().trim();
}

function titleSimilarity(title, query) {
  const normalizedTitle = normalizeTitle(title);
  if (normalizedTitle === query) return 0;
  if (normalizedTitle.startsWith(query)) return 1;
  if (normalizedTitle.split(/\s+/).some((word) => word.startsWith(query))) return 2;
  if (normalizedTitle.includes(query)) return 3;
  return 4;
}

function filterGamesByExpansion(gameList, filter) {
  if (filter === "expansions") return gameList.filter((game) => game.is_expansion === true);
  if (filter === "base") return gameList.filter((game) => game.is_expansion === false);
  return gameList;
}

async function enrichMissingGames(targetGames, query, requestId) {
  // The Edge Function checks both scalar metadata and classification relationships
  // before deciding whether it needs to call BGG.
  const ids = targetGames.map((game) => game.game_id);
  if (!ids.length) return;

  try {
    const response = await fetch(`${supabaseUrl}/functions/v1/bgg-enrich`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${currentSession?.access_token || anonKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ game_ids: ids }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const retrySeconds = response.headers.get("Retry-After");
      if (requestId === activeSearch && catalogInput.value.trim() === query) {
        showMessage(
          catalogStatus,
          retrySeconds
            ? "BGG requests are busy. Missing details will be tried again on your next search."
            : (result.error || "Could not update missing BGG details right now."),
          true,
        );
      }
      return;
    }
    if (requestId !== activeSearch || catalogInput.value.trim() !== query) return;

    const updatedById = new Map((result.games || []).map((game) => [Number(game.game_id), game]));
    catalogMatches = catalogMatches.map((game) => ({
      ...game,
      ...(updatedById.get(Number(game.game_id)) || {}),
    }));
    catalogClassifications = await loadGameClassifications(catalogMatches.map((game) => game.game_id));
    await loadFacetOptions();
    if (requestId !== activeSearch || catalogInput.value.trim() !== query) return;
    renderCatalogResults(filterGamesByFacets(catalogMatches, "catalog", catalogClassifications).slice(0, 25));
    if (games.length) {
      collectionClassifications = await loadGameClassifications(games.map((game) => game.id));
      renderCollection();
    }
    if (result.enriched) {
      showMessage(catalogStatus, `Loaded BGG details for ${result.enriched} game${result.enriched === 1 ? "" : "s"}.`);
    } else {
      showMessage(catalogStatus, "Search results are up to date.");
    }
  } catch (error) {
    if (requestId !== activeSearch || catalogInput.value.trim() !== query) return;
    showMessage(catalogStatus, error.message || "Could not update missing BGG details right now.", true);
  }
}

async function searchCatalog(rawQuery) {
  clearTimeout(enrichmentTimer);
  const query = rawQuery.trim();
  const requestId = ++activeSearch;
  catalogMatches = [];
  catalogClassifications = new Map();
  catalogResults.innerHTML = "";
  if (query.length < 2) {
    showMessage(catalogStatus, "Type at least two characters to search.");
    return;
  }

  showMessage(catalogStatus, "Searching the game catalog…");
  try {
    const searchParams = {
      select: "game_id,name,is_expansion,description,year_published,game_weight,avg_rating,bayes_avg_rating,bgg_rank,min_players,max_players,manufacturer_playtime,community_min_playtime,community_max_playtime,manufacturer_age_rec,image_url,bgg_last_checked_at",
      name: `ilike.%${query}%`,
      order: "name.asc",
      limit: "80",
    };
    if (catalogExpansionFilter.value === "expansions") searchParams.is_expansion = "eq.true";
    if (catalogExpansionFilter.value === "base") searchParams.is_expansion = "eq.false";
    if (catalogTop100Filter.value === "top100") searchParams.bgg_rank = "lte.100";
    const matches = await supabaseGet("game", searchParams);
    if (requestId !== activeSearch) return;

    const normalizedQuery = normalizeTitle(query);
    matches.sort((a, b) =>
      titleSimilarity(a.name, normalizedQuery) - titleSimilarity(b.name, normalizedQuery)
      || a.name.length - b.name.length
      || a.name.localeCompare(b.name)
    );
    catalogMatches = matches;
    catalogClassifications = await loadGameClassifications(matches.map((game) => game.game_id));
    if (requestId !== activeSearch) return;
    const filteredMatches = filterGamesByFacets(matches, "catalog", catalogClassifications);
    const visibleMatches = filteredMatches.slice(0, 25);
    renderCatalogResults(visibleMatches);
    const selectedFacets = facetSelections.catalog.categories.size + facetSelections.catalog.mechanics.size > 0;
    const enrichmentCandidates = selectedFacets ? matches.slice(0, 25) : visibleMatches;
    if (enrichmentCandidates.length) {
      enrichmentTimer = setTimeout(
        () => enrichMissingGames(enrichmentCandidates, query, requestId),
        BGG_ENRICHMENT_DELAY_MS,
      );
    }
    showMessage(catalogStatus, !matches.length
      ? "No matching titles found. Try another search."
      : !filteredMatches.length
        ? "No games match these category and mechanic filters yet. Missing BGG classifications will be checked after 5 seconds."
        : `Showing ${Math.min(filteredMatches.length, 25)} of ${filteredMatches.length} matching titles. Missing BGG details, mechanics, and categories are checked if you stay on this search for 5 seconds.`);
  } catch (error) {
    if (requestId !== activeSearch) return;
    showMessage(catalogStatus, error.message || "Could not search the catalog.", true);
  }
}

function renderCatalogResults(results) {
  if (!results.length) {
    catalogResults.innerHTML = "";
    return;
  }
  catalogResults.innerHTML = results.map((game) => {
    const image = game.image_url
      ? `<img src="${escapeHtml(game.image_url)}" alt="" loading="lazy" />`
      : '<span class="cover-placeholder" aria-hidden="true">🎲</span>';
    const players = game.min_players && game.max_players
      ? `${game.min_players}–${game.max_players} players`
      : "Player count not listed";
    const duration = game.manufacturer_playtime ? `${game.manufacturer_playtime} min` : "Time not listed";
    const alreadyOwned = games.some((ownedGame) => Number(ownedGame.id) === Number(game.game_id));
    return `<article class="game-card catalog-card">
      <div class="game-cover">${image}</div>
      <div class="game-info">
        <p class="game-year">${game.year_published || "Year unknown"}</p>
        <h2>${escapeHtml(game.name)}</h2>
        <p class="game-meta">${players}<span aria-hidden="true"> · </span>${duration}</p>
        <button class="add-game-button" type="button" data-add-game="${Number(game.game_id)}" ${alreadyOwned ? "disabled" : ""}>
          ${alreadyOwned ? "In your collection" : "Add to collection"}
        </button>
      </div>
    </article>`;
  }).join("");
}

async function addGameToCollection(gameId, button, statusElement = catalogStatus) {
  if (!currentSession || !currentUser) {
    showMessage(statusElement, "Sign in to add games to your collection.", true);
    return;
  }
  button.disabled = true;
  button.textContent = "Adding…";
  try {
    const { error } = await supabaseClient.rpc("add_game_to_my_collection", {
      p_game_id: Number(gameId),
    });
    if (error) throw error;
    await Promise.all([loadCollection(), loadFacetOptions()]);
    button.textContent = "In your collection";
    document.querySelectorAll(`[data-add-game="${Number(gameId)}"]`).forEach((catalogButton) => {
      catalogButton.disabled = true;
      catalogButton.textContent = "In your collection";
    });
    showMessage(statusElement, "Game added to your collection.");
  } catch (error) {
    button.disabled = false;
    button.textContent = "Add to collection";
    showMessage(statusElement, error.message || "Could not add this game.", true);
  }
}

async function saveBggUsername(event) {
  event.preventDefault();
  saveBggButton.disabled = true;
  saveBggButton.textContent = "Saving…";
  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/user?user_id=eq.${currentUser.user_id}`, {
      method: "PATCH",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${currentSession.access_token}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({ bgg_username: bggUsernameInput.value.trim() }),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.message || `Could not save the BGG username (${response.status}).`);
    }
    currentUser.bgg_username = bggUsernameInput.value.trim();
    renderCollection();
    bggImportDialog.close();
    showMessage(collectionMessage, `Connected BGG username ${currentUser.bgg_username}.`);
  } catch (error) {
    showMessage(bggImportStatus, error.message || "Could not save the BGG username.", true);
  } finally {
    saveBggButton.disabled = false;
    saveBggButton.textContent = "Save BGG username";
  }
}

async function importBggCollection() {
  if (!currentSession || !currentUser?.bgg_username) return;
  importBggButton.disabled = true;
  importBggButton.textContent = "Importing…";
  showMessage(collectionMessage, "Fetching your BGG collection. This can take a little while.");
  try {
    const response = await fetch(`${supabaseUrl}/functions/v1/bgg-import-collection`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${currentSession.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `Collection import failed (${response.status}).`);
    await Promise.all([loadCollection(), loadFacetOptions()]);
    showMessage(
      collectionMessage,
      `Imported ${result.collection_rows} BGG items; added ${result.new_games} missing catalog games and refreshed details for ${result.enriched_games || 0}.${result.enrichment_warning ? ` BGG detail refresh: ${result.enrichment_warning}` : ""}`,
    );
  } catch (error) {
    showMessage(collectionMessage, error.message || "Could not import the BGG collection.", true);
  } finally {
    importBggButton.disabled = !currentUser?.bgg_username;
    importBggButton.textContent = "Import BGG collection";
  }
}

function getFilteredCollectionGames() {
  const search = searchInput.value.trim().toLocaleLowerCase();
  const sortBy = sortSelect.value;
  const searched = games.filter((game) => game.name.toLocaleLowerCase().includes(search));
  let expandedFiltered = filterGamesByExpansion(searched, collectionExpansionFilter.value);
  if (collectionTop100Filter.value === "top100") {
    expandedFiltered = expandedFiltered.filter((game) => Number(game.bgg_rank) >= 1 && Number(game.bgg_rank) <= 100);
  }
  const filtered = filterGamesByFacets(expandedFiltered, "collection", collectionClassifications);
  filtered.sort((a, b) => {
    const facetScore = facetMatchScore(b, "collection", collectionClassifications)
      - facetMatchScore(a, "collection", collectionClassifications);
    if (facetScore) return facetScore;
    if (sortBy === "plays_asc") return a.plays - b.plays || a.name.localeCompare(b.name);
    if (sortBy === "plays_desc") return b.plays - a.plays || a.name.localeCompare(b.name);
    if (sortBy === "year_asc") return (a.year_published || 0) - (b.year_published || 0) || a.name.localeCompare(b.name);
    if (sortBy === "year_desc") return (b.year_published || 0) - (a.year_published || 0) || a.name.localeCompare(b.name);
    if (sortBy === "rank_asc" || sortBy === "rank_desc") {
      const rankA = Number(a.bgg_rank) > 0 ? Number(a.bgg_rank) : null;
      const rankB = Number(b.bgg_rank) > 0 ? Number(b.bgg_rank) : null;
      if (rankA === null || rankB === null) {
        if (rankA !== rankB) return rankA === null ? 1 : -1;
        return a.name.localeCompare(b.name);
      }
      return (sortBy === "rank_asc" ? rankA - rankB : rankB - rankA) || a.name.localeCompare(b.name);
    }
    if (sortBy === "name_desc") return b.name.localeCompare(a.name);
    return a.name.localeCompare(b.name);
  });
  return filtered;
}

function randomGameMatchesFilters(game, classifications, filters) {
  if (filters.top100Only && !(Number(game.bgg_rank) >= 1 && Number(game.bgg_rank) <= 100)) return false;
  if (filters.expansion === "base" && game.is_expansion !== false) return false;
  if (filters.expansion === "expansions" && game.is_expansion !== true) return false;
  if (filters.playerCount !== null) {
    const minPlayers = Number(game.min_players);
    const maxPlayers = Number(game.max_players);
    if (!Number.isFinite(minPlayers) || !Number.isFinite(maxPlayers)) return false;
    if (filters.playerCountMode === "exact") {
      if (minPlayers !== filters.playerCount || maxPlayers !== filters.playerCount) return false;
    } else if (minPlayers > filters.playerCount || maxPlayers < filters.playerCount) return false;
  }
  if (filters.maxPlaytime !== null) {
    const playtime = Number(game.community_max_playtime || game.manufacturer_playtime || game.community_min_playtime);
    if (!Number.isFinite(playtime) || playtime <= 0 || playtime > filters.maxPlaytime) return false;
  }
  const labels = classifications || { categories: [], mechanics: [] };
  if (filters.categories.length && !filters.categories.some((category) => labels.categories.includes(category))) return false;
  if (filters.mechanics.length && !filters.mechanics.some((mechanic) => labels.mechanics.includes(mechanic))) return false;
  return true;
}

async function fetchRandomCatalogGame() {
  const button = document.querySelector("#random-catalog-game");
  const filters = {
    query: catalogInput.value.trim(),
    expansion: catalogExpansionFilter.value,
    top100Only: catalogTop100Filter.value === "top100",
    categories: [...facetSelections.catalog.categories],
    mechanics: [...facetSelections.catalog.mechanics],
    playerCountMode: document.querySelector("#random-game-player-mode").value,
    playerCount: document.querySelector("#random-game-player-filter").value === ""
      ? null
      : Number(document.querySelector("#random-game-player-filter").value),
    maxPlaytime: document.querySelector("#random-game-time-filter").value === ""
      ? null
      : Number(document.querySelector("#random-game-time-filter").value),
  };
  const requiredFields = [
    "is_expansion", "image_url", "description", "year_published", "game_weight", "min_players", "max_players",
    "manufacturer_playtime", "community_min_playtime", "community_max_playtime", "manufacturer_age_rec",
  ];
  const excludedGameIds = new Set();
  const candidateLimit = 12;
  const maxBatches = 6;
  let anyEnrichmentFailure = false;
  let enrichmentCount = 0;
  button.disabled = true;
  button.textContent = "Finding a game…";
  showMessage(catalogStatus, "Finding and checking a random game from the full catalog…");
  try {
    for (let batchNumber = 0; batchNumber < maxBatches; batchNumber += 1) {
      const { data, error } = await supabaseClient.rpc("random_catalog_game", {
        p_name_query: filters.query || null,
        p_expansion_filter: filters.expansion,
        p_categories: filters.categories,
        p_mechanics: filters.mechanics,
        p_player_count: filters.playerCount,
        p_player_count_mode: filters.playerCountMode,
        p_max_playtime: filters.maxPlaytime,
        p_top100_only: filters.top100Only,
        p_excluded_game_ids: [...excludedGameIds],
        p_candidate_limit: candidateLimit,
      });
      if (error) throw error;
      const rows = Array.isArray(data) ? data : data ? [data] : [];
      if (!rows.length) break;
      for (const row of rows) excludedGameIds.add(Number(row.game_id));

      let candidates = rows;
      let classifications;
      let batchEnrichmentWarning = "";
      let batchEnrichmentFailed = false;
      try {
        const candidateIds = rows.map((row) => Number(row.game_id));
        classifications = await loadGameClassifications(candidateIds);
        const anyMissing = rows.some((game) => {
          const labels = classifications.get(Number(game.game_id)) || { categories: [], mechanics: [] };
          return requiredFields.some((field) => game[field] === null || game[field] === undefined || game[field] === "")
            || !labels.categories.length || !labels.mechanics.length;
        });
        if (anyMissing) {
          const response = await fetch(`${supabaseUrl}/functions/v1/bgg-enrich`, {
            method: "POST",
            headers: {
              apikey: anonKey,
              Authorization: `Bearer ${currentSession?.access_token || anonKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ game_ids: candidateIds }),
          });
          const result = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(result.error || `BGG detail refresh failed (${response.status}).`);
          enrichmentCount += Number(result.enriched) || 0;
          const refreshedById = new Map((result.games || []).map((game) => [Number(game.game_id), game]));
          candidates = rows.map((game) => ({ ...game, ...(refreshedById.get(Number(game.game_id)) || {}) }));
          classifications = await loadGameClassifications(candidateIds);
          const stillMissing = candidates.some((game) => {
            const labels = classifications.get(Number(game.game_id)) || { categories: [], mechanics: [] };
            return requiredFields.some((field) => game[field] === null || game[field] === undefined || game[field] === "")
              || !labels.categories.length || !labels.mechanics.length;
          });
          if (stillMissing) {
            batchEnrichmentWarning = "Some BGG attributes are still unavailable after refresh.";
            anyEnrichmentFailure = true;
          }
        }
      } catch (error) {
        batchEnrichmentWarning = error.message || "BGG details could not be refreshed.";
        batchEnrichmentFailed = true;
        classifications ||= new Map(rows.map((game) => [Number(game.game_id), { categories: [], mechanics: [] }]));
      }
      anyEnrichmentFailure ||= batchEnrichmentFailed;

      const matched = candidates.find((game) => randomGameMatchesFilters(
        game,
        classifications.get(Number(game.game_id)),
        filters,
      ));
      if (matched) {
        const gameId = Number(matched.game_id);
        const ownedGame = games.find((game) => Number(game.id) === gameId);
        const game = { ...matched, id: gameId, plays: ownedGame?.plays || 0 };
        collectionClassifications.set(gameId, classifications.get(gameId) || { categories: [], mechanics: [] });
        showMessage(catalogStatus, batchEnrichmentWarning
          ? `Random pick: ${game.name}. ${batchEnrichmentWarning}`
          : enrichmentCount
            ? `Random pick: ${game.name}. BGG data was refreshed for games considered during this search.`
            : `Random pick from the full catalog: ${game.name}.`, Boolean(batchEnrichmentWarning));
        showGameDetails(game);
        return;
      }
      showMessage(catalogStatus, `No confirmed match yet; checking another random group (${excludedGameIds.size} checked)…`);
    }

    showMessage(catalogStatus, anyEnrichmentFailure
      ? `Could not confirm a game matching your filters because some BGG attributes could not be refreshed. Try again or broaden your filters.`
      : `No game matched all active filters after checking ${excludedGameIds.size} candidates. Try broader filters.`,
    anyEnrichmentFailure);
  } catch (error) {
    showMessage(catalogStatus, error.message || "Could not pick a random game from the catalog.", true);
  } finally {
    button.disabled = false;
    button.innerHTML = '<span aria-hidden="true">🎲</span> Let fate decide';
  }
}

function renderCollection() {
  const filtered = getFilteredCollectionGames();
  document.querySelector("#welcome-user").textContent = `Signed in as ${currentUser.username}`;
  const bggConnected = Boolean(currentUser.bgg_username);
  bggConnectionStatus.textContent = bggConnected ? `BGG: ${currentUser.bgg_username}` : "BGG not connected";
  importBggButton.disabled = !bggConnected;
  document.querySelector("#game-count").textContent = games.length;
  document.querySelector("#play-count").textContent = games.reduce((sum, game) => sum + game.plays, 0);
  document.querySelector("#showing-count").textContent = `${filtered.length} / ${games.length}`;

  if (!filtered.length) {
    grid.innerHTML = '<div class="empty-state"><span aria-hidden="true">◌</span><h2>No games found</h2><p>Try another search.</p></div>';
    return;
  }

  grid.innerHTML = filtered.map((game) => {
    const image = game.image_url
      ? `<img src="${escapeHtml(game.image_url)}" alt="" loading="lazy" />`
      : '<span class="cover-placeholder" aria-hidden="true">🎲</span>';
    const players = game.min_players && game.max_players
      ? `${game.min_players}–${game.max_players} players`
      : "Player count not listed";
    const duration = game.manufacturer_playtime ? `${game.manufacturer_playtime} min` : "Time not listed";
    const year = game.year_published || "Year unknown";
    return `<article class="game-card" role="button" tabindex="0" data-game-id="${Number(game.id)}" aria-label="View details for ${escapeHtml(game.name)}">
      <div class="game-cover">${image}<span class="play-badge">${game.plays} ${game.plays === 1 ? "play" : "plays"}</span></div>
      <div class="game-info">
        <p class="game-year">${year}</p>
        <h2>${escapeHtml(game.name)}</h2>
        <p class="game-meta">${players}<span aria-hidden="true"> · </span>${duration}</p>
      </div>
    </article>`;
  }).join("");
}

function detailTextElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = String(text);
  return element;
}

function renderBaseGameExpansionResults(query) {
  const results = document.querySelector("#base-game-expansion-results");
  const controls = document.querySelector("#base-game-expansion-controls");
  const baseGameId = Number(controls.dataset.baseGameId);
  results.replaceChildren();
  const normalized = query.trim().toLocaleLowerCase();
  if (normalized.length < 2) {
    results.append(detailTextElement("p", "play-selection-summary", "Type at least 2 characters to search your expansions."));
    return;
  }
  const linkedIds = new Set(expansionBaseGameLinks
    .filter((link) => link.baseGameId === baseGameId)
    .map((link) => link.expansionGameId));
  const matches = games
    .filter((game) => game.is_expansion === true && !linkedIds.has(Number(game.id)) && game.name.toLocaleLowerCase().includes(normalized))
    .slice(0, 20);
  if (!matches.length) {
    results.append(detailTextElement("p", "play-selection-summary", "No matching unlinked expansions in your collection."));
    return;
  }
  for (const game of matches) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "expansion-base-game-result";
    button.dataset.addBaseGameExpansion = String(game.id);
    button.setAttribute("role", "option");
    button.append(
      detailTextElement("span", "", game.name),
      detailTextElement("span", "play-game-year", game.year_published || "Year unknown"),
    );
    results.append(button);
  }
}

function renderBaseGameExpansionControls(game) {
  const controls = document.querySelector("#base-game-expansion-controls");
  const picker = document.querySelector("#base-game-expansion-picker");
  const search = document.querySelector("#base-game-expansion-search");
  const status = document.querySelector("#base-game-expansions-status");

  const gameIsOwned = games.some((item) => Number(item.id) === Number(game.id));
  controls.hidden = game.is_expansion !== false || !gameIsOwned;
  controls.dataset.baseGameId = String(game.id);
  picker.hidden = true;
  search.value = "";
  renderBaseGameExpansionResults("");
  const linked = expansionBaseGameLinks
    .filter((link) => link.baseGameId === Number(game.id))
    .map((link) => games.find((item) => Number(item.id) === link.expansionGameId))
    .filter(Boolean);
  status.replaceChildren();
  if (!linked.length) {
    status.append(detailTextElement("span", "", "No expansions linked yet."));
  } else {
    status.append(detailTextElement("span", "", "Linked expansions:"));
    const list = document.createElement("ul");
    list.className = "base-game-expansion-list";
    for (const expansion of linked) {
      const item = document.createElement("li");
      item.append(detailTextElement("span", "", expansion.name));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "button-secondary";
      remove.textContent = "Remove";
      remove.dataset.removeBaseGameExpansion = String(expansion.id);
      item.append(remove);
      list.append(item);
    }
    status.append(list);
  }
  document.querySelector("#base-game-expansion-message").hidden = true;
}

async function saveBaseGameExpansion(expansionGameId, baseGameId, linked, button) {
  const message = document.querySelector("#base-game-expansion-message");
  button.disabled = true;
  message.hidden = true;
  try {
    const { error } = await supabaseClient.rpc("set_expansion_base_game_link", {
      p_expansion_game_id: expansionGameId,
      p_base_game_id: baseGameId,
      p_linked: linked,
    });
    if (error) throw error;
    expansionBaseGameLinks = expansionBaseGameLinks.filter((link) =>
      !(link.expansionGameId === expansionGameId && link.baseGameId === baseGameId));
    if (linked) expansionBaseGameLinks.push({ expansionGameId, baseGameId });
    const baseGame = games.find((game) => Number(game.id) === baseGameId);
    renderBaseGameExpansionControls(baseGame);
    if (linked) document.querySelector("#base-game-expansion-picker").hidden = false;
  } catch (error) {
    message.textContent = error.message || "Could not update the expansion link.";
    message.hidden = false;
  } finally {
    button.disabled = false;
  }
}

function showGameDetails(game) {
  if (!game || !gameDetailDialog) return;
  const classifications = collectionClassifications.get(Number(game.id)) || { categories: [], mechanics: [] };
  const cover = document.querySelector("#game-detail-cover");
  cover.replaceChildren();
  if (game.image_url) {
    const image = document.createElement("img");
    image.src = game.image_url;
    image.alt = `${game.name} cover`;
    cover.append(image);
  } else {
    cover.append(detailTextElement("span", "cover-placeholder", "🎲"));
  }

  document.querySelector("#game-detail-title").textContent = game.name;
  const recordPlayButton = document.querySelector("#record-game-play");
  recordPlayButton.dataset.gameId = String(game.id);
  const gameIsOwned = games.some((item) => Number(item.id) === Number(game.id));
  recordPlayButton.hidden = game.is_expansion !== false || !gameIsOwned;
  const addToCollectionButton = document.querySelector("#game-detail-add-to-collection");
  addToCollectionButton.dataset.gameId = String(game.id);
  addToCollectionButton.hidden = gameIsOwned;
  addToCollectionButton.disabled = false;
  addToCollectionButton.textContent = "Add to collection";
  showMessage(document.querySelector("#game-detail-collection-message"), "");
  document.querySelector("#game-detail-year").textContent = game.year_published ? `Released ${game.year_published}` : "Release year not listed";
  document.querySelector("#game-detail-type").textContent = game.is_expansion === true
    ? "Expansion"
    : game.is_expansion === false ? "Base game" : "Game type not listed";
  renderBaseGameExpansionControls(game);
  document.querySelector("#game-detail-description").textContent = game.description || "No description is available for this game yet.";

  const bggLink = document.querySelector("#game-detail-bgg");
  bggLink.href = game.bgg_url || `https://boardgamegeek.com/boardgame/${Number(game.id)}`;

  const playerCount = game.min_players && game.max_players
    ? `${game.min_players}–${game.max_players} players`
    : game.min_players ? `${game.min_players}+ players` : game.max_players ? `Up to ${game.max_players} players` : "Not listed";
  const playTimes = [];
  if (game.manufacturer_playtime) playTimes.push(`${game.manufacturer_playtime} min listed by publisher`);
  if (game.community_min_playtime || game.community_max_playtime) {
    const min = game.community_min_playtime || game.community_max_playtime;
    const max = game.community_max_playtime || game.community_min_playtime;
    playTimes.push(min === max ? `${min} min community estimate` : `${min}–${max} min community estimate`);
  }
  const rating = game.avg_rating ? `${Number(game.avg_rating).toFixed(2)} / 10` : "Not rated";
  const bayesRating = game.bayes_avg_rating ? `${Number(game.bayes_avg_rating).toFixed(2)} / 10` : "Not listed";
  const weight = game.game_weight ? `${Number(game.game_weight).toFixed(2)} / 5` : "Not listed";
  const bggRankValue = game.bgg_rank === null || game.bgg_rank === undefined || game.bgg_rank === ""
    ? null
    : Number(game.bgg_rank);
  const bggRank = bggRankValue === null
    ? "Not listed"
    : Number.isInteger(bggRankValue) && bggRankValue > 0 ? `#${bggRankValue}` : "Unranked";
  const age = game.manufacturer_age_rec
    ? `${game.manufacturer_age_rec}+ (publisher)`
    : game.community_age_rec ? `${game.community_age_rec}+ (community)` : "Not listed";
  const statRows = [
    ["Players", playerCount],
    ["Play time", playTimes.length ? playTimes.join("; ") : "Not listed"],
    ["Recommended age", age],
    ["Best with", game.best_players || "Not listed"],
    ["Community rating", rating],
    ["BGG rating", bayesRating],
    ["BGG rank", bggRank],
    ["Complexity", weight],
    ["Plays in your collection", `${Number(game.plays || 0)}`],
  ];
  const stats = document.querySelector("#game-detail-stats");
  stats.replaceChildren();
  for (const [label, value] of statRows) {
    stats.append(detailTextElement("dt", "", label), detailTextElement("dd", "", value));
  }

  for (const [id, items] of [
    ["#game-detail-categories", classifications.categories],
    ["#game-detail-mechanics", classifications.mechanics],
  ]) {
    const list = document.querySelector(id);
    list.replaceChildren();
    if (items.length) {
      for (const item of items) list.append(detailTextElement("li", "", item));
    } else {
      list.append(detailTextElement("li", "classification-empty", "No data yet"));
    }
  }
  gameDetailDialog.showModal();
}

grid.addEventListener("click", (event) => {
  const card = event.target.closest("[data-game-id]");
  if (card) showGameDetails(games.find((game) => Number(game.id) === Number(card.dataset.gameId)));
});
grid.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  const card = event.target.closest("[data-game-id]");
  if (!card) return;
  event.preventDefault();
  showGameDetails(games.find((game) => Number(game.id) === Number(card.dataset.gameId)));
});
document.querySelector("#close-game-details").addEventListener("click", () => gameDetailDialog.close());
document.querySelector("#game-detail-add-to-collection").addEventListener("click", (event) => {
  const button = event.currentTarget;
  void addGameToCollection(
    button.dataset.gameId,
    button,
    document.querySelector("#game-detail-collection-message"),
  );
});
document.querySelector("#add-expansion-to-base-game").addEventListener("click", () => {
  const picker = document.querySelector("#base-game-expansion-picker");
  picker.hidden = !picker.hidden;
  if (!picker.hidden) {
    document.querySelector("#base-game-expansion-search").focus();
    renderBaseGameExpansionResults(document.querySelector("#base-game-expansion-search").value);
  }
});
document.querySelector("#base-game-expansion-search").addEventListener("input", (event) => {
  renderBaseGameExpansionResults(event.currentTarget.value);
});
document.querySelector("#base-game-expansion-results").addEventListener("click", (event) => {
  const button = event.target.closest("[data-add-base-game-expansion]");
  if (!button) return;
  const expansionGameId = Number(button.dataset.addBaseGameExpansion);
  const baseGameId = Number(document.querySelector("#base-game-expansion-controls").dataset.baseGameId);
  void saveBaseGameExpansion(expansionGameId, baseGameId, true, button);
});
document.querySelector("#base-game-expansions-status").addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-base-game-expansion]");
  if (!button) return;
  const expansionGameId = Number(button.dataset.removeBaseGameExpansion);
  const baseGameId = Number(document.querySelector("#base-game-expansion-controls").dataset.baseGameId);
  void saveBaseGameExpansion(expansionGameId, baseGameId, false, button);
});
document.querySelector("#cancel-base-game-expansion-picker").addEventListener("click", () => {
  document.querySelector("#base-game-expansion-picker").hidden = true;
});
document.querySelector("#record-game-play").addEventListener("click", (event) => {
  const gameId = Number(event.currentTarget.dataset.gameId);
  if (!Number.isSafeInteger(gameId) || gameId <= 0) return;
  window.location.href = `plays.html?recordGameId=${encodeURIComponent(gameId)}`;
});
gameDetailDialog.addEventListener("click", (event) => {
  if (event.target === gameDetailDialog) gameDetailDialog.close();
});

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function applyCatalogFacetSelection() {
  const filtered = filterGamesByFacets(catalogMatches, "catalog", catalogClassifications);
  renderCatalogResults(filtered.slice(0, 25));
  if (!catalogMatches.length) return;
  showMessage(catalogStatus, filtered.length
    ? `Showing ${Math.min(filtered.length, 25)} of ${filtered.length} matching titles.`
    : "No games match these category and mechanic filters yet. Missing BGG classifications will be checked after 5 seconds.");
}

function scheduleCatalogFacetEnrichment() {
  clearTimeout(enrichmentTimer);
  if (!catalogMatches.length) return;
  const query = catalogInput.value.trim();
  const requestId = activeSearch;
  const candidates = catalogMatches.slice(0, 25);
  enrichmentTimer = setTimeout(
    () => enrichMissingGames(candidates, query, requestId),
    BGG_ENRICHMENT_DELAY_MS,
  );
}

function showLoginView() {
  window.location.replace("index.html");
}

document.querySelectorAll("[data-facet-filter]").forEach((root) => {
  root.addEventListener("click", (event) => {
    const toggle = event.target.closest("[data-facet-toggle]");
    if (toggle) {
      const popover = root.querySelector("[data-facet-popover]");
      const opening = popover.hidden;
      document.querySelectorAll("[data-facet-popover]").forEach((panel) => { panel.hidden = true; });
      document.querySelectorAll("[data-facet-toggle]").forEach((button) => button.setAttribute("aria-expanded", "false"));
      popover.hidden = !opening;
      toggle.setAttribute("aria-expanded", String(opening));
      if (opening) root.querySelector("[data-facet-search]").focus();
      return;
    }

    if (event.target.closest("[data-facet-clear]")) {
      const selection = facetSelections[root.dataset.facetFilter];
      selection.categories.clear();
      selection.mechanics.clear();
      renderFacetControls();
      if (root.dataset.facetFilter === "collection") renderCollection();
      else {
        applyCatalogFacetSelection();
        scheduleCatalogFacetEnrichment();
      }
    }
  });

  root.addEventListener("input", (event) => {
    if (event.target.matches("[data-facet-search]")) renderFacetTree(root);
  });

  root.addEventListener("change", (event) => {
    const checkbox = event.target.closest("[data-facet-kind]");
    if (!checkbox) return;
    const selection = facetSelections[root.dataset.facetFilter];
    const chosen = selection[checkbox.dataset.facetKind];
    if (checkbox.checked) chosen.add(checkbox.dataset.facetName);
    else chosen.delete(checkbox.dataset.facetName);
    renderFacetControls();
    if (root.dataset.facetFilter === "collection") renderCollection();
    else {
      applyCatalogFacetSelection();
      scheduleCatalogFacetEnrichment();
    }
  });
});

document.addEventListener("click", (event) => {
  if (event.target.closest("[data-facet-filter]")) return;
  document.querySelectorAll("[data-facet-popover]").forEach((popover) => { popover.hidden = true; });
  document.querySelectorAll("[data-facet-toggle]").forEach((toggle) => toggle.setAttribute("aria-expanded", "false"));
});
document.querySelector("#sign-out").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = "Signing out...";
  try {
    if (supabaseClient) await supabaseClient.auth.signOut({ scope: "local" });
    showLoginView();
  } catch (error) {
    button.disabled = false;
    button.textContent = "Sign out";
    showMessage(collectionMessage, error.message || "Could not sign out.", true);
  }
});

document.querySelector("#open-game-search").addEventListener("click", openCatalogSearch);
document.querySelector("#manage-hotness-email").addEventListener("click", () => {
  hotnessEmailInput.value = hotnessSubscription?.email || currentUser?.email || "";
  hotnessOptIn.checked = Boolean(hotnessSubscription);
  hotnessEmailInput.required = hotnessOptIn.checked;
  showMessage(hotnessSubscriptionStatus, "");
  hotnessSubscriptionDialog.showModal();
});
hotnessOptIn.addEventListener("change", () => {
  hotnessEmailInput.required = hotnessOptIn.checked;
});
document.querySelector("#cancel-hotness-subscription").addEventListener("click", () => hotnessSubscriptionDialog.close());
hotnessSubscriptionForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = hotnessEmailInput.value.trim();
  saveHotnessSubscriptionButton.disabled = true;
  saveHotnessSubscriptionButton.textContent = "Saving…";
  try {
    if (hotnessOptIn.checked) {
      const { error } = await supabaseClient.from("bgg_hotness_subscriptions").upsert({
        user_id: Number(currentUser.user_id),
        email,
      }, { onConflict: "user_id" });
      if (error) throw error;
      hotnessSubscription = { email };
      showMessage(hotnessSubscriptionStatus, "You’re subscribed to the daily hot games email.");
    } else {
      const { error } = await supabaseClient.from("bgg_hotness_subscriptions")
        .delete()
        .eq("user_id", Number(currentUser.user_id));
      if (error) throw error;
      hotnessSubscription = null;
      showMessage(hotnessSubscriptionStatus, "You’re unsubscribed from the daily hot games email.");
    }
  } catch (error) {
    showMessage(hotnessSubscriptionStatus, error.message || "Could not save email preferences.", true);
  } finally {
    saveHotnessSubscriptionButton.disabled = false;
    saveHotnessSubscriptionButton.textContent = "Save preferences";
  }
});
catalogResults.addEventListener("click", (event) => {
  const button = event.target.closest("[data-add-game]");
  if (button) void addGameToCollection(button.dataset.addGame, button);
});
document.querySelector("#connect-bgg").addEventListener("click", () => {
  showMessage(bggImportStatus, "");
  bggUsernameInput.value = currentUser?.bgg_username || "";
  bggImportDialog.showModal();
});
importBggButton.addEventListener("click", () => void importBggCollection());
document.querySelector("#cancel-bgg-import").addEventListener("click", () => bggImportDialog.close());
bggConnectionForm.addEventListener("submit", (event) => void saveBggUsername(event));
document.querySelector("#back-to-collection").addEventListener("click", () => {
  activeSearch += 1;
  clearTimeout(searchTimer);
  clearTimeout(enrichmentTimer);
  gameSearchView.hidden = true;
  collectionView.hidden = false;
});
catalogInput.addEventListener("input", () => {
  activeSearch += 1;
  clearTimeout(searchTimer);
  clearTimeout(enrichmentTimer);
  const query = catalogInput.value;
  searchTimer = setTimeout(() => searchCatalog(query), 250);
});

searchInput.addEventListener("input", renderCollection);
sortSelect.addEventListener("change", renderCollection);
collectionExpansionFilter.addEventListener("change", renderCollection);
collectionTop100Filter.addEventListener("change", renderCollection);
document.querySelector("#random-catalog-game").addEventListener("click", fetchRandomCatalogGame);
catalogExpansionFilter.addEventListener("change", () => {
  clearTimeout(searchTimer);
  searchCatalog(catalogInput.value);
});
catalogTop100Filter.addEventListener("change", () => {
  clearTimeout(searchTimer);
  searchCatalog(catalogInput.value);
});

(async function initializeApp() {
  try {
    await loadConfig();
    const { data, error } = await supabaseClient.auth.getSession();
    if (error) throw error;
    if (!data.session) {
      window.location.replace("index.html");
      return;
    }
    await openUserSession(data.session);
  } catch (error) {
    collectionView.hidden = false;
    showMessage(collectionMessage, error.message || "Could not connect to Supabase.", true);
  }
})();

