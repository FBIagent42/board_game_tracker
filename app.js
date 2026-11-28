const loginView = document.querySelector("#login-view");
const collectionView = document.querySelector("#collection-view");
const gameSearchView = document.querySelector("#game-search-view");
const signupView = document.querySelector("#signup-view");
const loginForm = document.querySelector("#login-form");
const signupForm = document.querySelector("#signup-form");
const loginButton = document.querySelector("#login-button");
const loginError = document.querySelector("#login-error");
const signupButton = document.querySelector("#signup-button");
const signupError = document.querySelector("#signup-error");
const loginUsernameInput = document.querySelector("#login-username");
const loginPasswordInput = document.querySelector("#login-password");
const signupUsernameInput = document.querySelector("#signup-username");
const signupEmailInput = document.querySelector("#signup-email");
const signupPasswordInput = document.querySelector("#signup-password");
const usernameStatus = document.querySelector("#username-status");
const collectionMessage = document.querySelector("#collection-message");
const grid = document.querySelector("#game-grid");
const searchInput = document.querySelector("#game-search");
const sortSelect = document.querySelector("#game-sort");
const collectionExpansionFilter = document.querySelector("#collection-expansion-filter");
const catalogInput = document.querySelector("#catalog-query");
const catalogExpansionFilter = document.querySelector("#catalog-expansion-filter");
const catalogStatus = document.querySelector("#catalog-status");
const catalogResults = document.querySelector("#catalog-results");
const bggImportDialog = document.querySelector("#bgg-import-dialog");
const bggConnectionForm = document.querySelector("#bgg-connection-form");
const bggImportStatus = document.querySelector("#bgg-import-status");
const saveBggButton = document.querySelector("#save-bgg-username");
const importBggButton = document.querySelector("#import-bgg-collection");
const bggUsernameInput = document.querySelector("#bgg-username");
const bggConnectionStatus = document.querySelector("#bgg-connection-status");

let supabaseUrl;
let anonKey;
let supabaseClient;
let configPromise;
let currentSession;
let currentUser;
let games = [];
let catalogMatches = [];
let collectionClassifications = new Map();
let catalogClassifications = new Map();
let facetOptions = { categories: [], mechanics: [] };
const facetSelections = {
  collection: { categories: new Set(), mechanics: new Set() },
  catalog: { categories: new Set(), mechanics: new Set() },
};
let searchTimer;
let enrichmentTimer;
let activeSearch = 0;
let usernameCheckTimer;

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

function setLoading(loading) {
  loginButton.disabled = loading;
  loginButton.innerHTML = loading ? "Signing in…" : 'Sign in <span aria-hidden="true">→</span>';
}

function showMessage(element, text, isError = false) {
  element.textContent = text;
  element.hidden = !text;
  element.classList.toggle("error", isError);
}

async function loadCollection() {
  const rows = await supabaseGet("user_collection", {
    select: "game_id,numplays,own,date_added,game:game(name,year_published,min_players,max_players,manufacturer_playtime,image_url,is_expansion)",
    user_id: `eq.${currentUser.user_id}`,
    own: "eq.true",
  });
  games = rows.map((row) => ({
    id: row.game_id,
    plays: Number(row.numplays || 0),
    dateAdded: row.date_added,
    ...(Array.isArray(row.game) ? row.game[0] : row.game),
  })).filter((game) => game.name);
  collectionClassifications = await loadGameClassifications(games.map((game) => game.id));
  renderCollection();
}

async function openUserSession(session) {
  currentSession = session;
  const users = await supabaseGet("user", {
    select: "user_id,username,bgg_username",
    auth_user_id: `eq.${session.user.id}`,
    limit: "1",
  });
  if (!users.length) throw new Error("Your account profile is still being created. Please sign out and try again shortly.");

  currentUser = users[0];
  await Promise.all([loadCollection(), loadFacetOptions()]);
  signupView.hidden = true;
  loginView.hidden = true;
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
      select: "game_id,name,is_expansion,description,year_published,game_weight,min_players,max_players,manufacturer_playtime,community_min_playtime,community_max_playtime,manufacturer_age_rec,image_url,bgg_last_checked_at",
      name: `ilike.%${query}%`,
      order: "name.asc",
      limit: "80",
    };
    if (catalogExpansionFilter.value === "expansions") searchParams.is_expansion = "eq.true";
    if (catalogExpansionFilter.value === "base") searchParams.is_expansion = "eq.false";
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

async function addGameToCollection(gameId, button) {
  if (!currentSession || !currentUser) {
    showMessage(catalogStatus, "Sign in to add games to your collection.", true);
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
    showMessage(catalogStatus, "Game added to your collection.");
  } catch (error) {
    button.disabled = false;
    button.textContent = "Add to collection";
    showMessage(catalogStatus, error.message || "Could not add this game.", true);
  }
}

function showSignupView() {
  loginView.hidden = true;
  collectionView.hidden = true;
  gameSearchView.hidden = true;
  signupView.hidden = false;
  showMessage(signupError, "");
  signupUsernameInput.focus();
}

function showSigninView() {
  signupView.hidden = true;
  collectionView.hidden = true;
  gameSearchView.hidden = true;
  loginView.hidden = false;
  showMessage(loginError, "");
  loginUsernameInput.focus();
}

async function isUsernameAvailable(username) {
  await loadConfig();
  const { data, error } = await supabaseClient.rpc("is_username_available", { p_username: username });
  if (error) throw error;
  return data === true;
}

async function updateUsernameAvailability() {
  clearTimeout(usernameCheckTimer);
  const username = signupUsernameInput.value.trim();
  showMessage(usernameStatus, "");
  if (!username) return;
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
    showMessage(usernameStatus, "Use 3–32 letters, numbers, dots, underscores, or hyphens.", true);
    return;
  }
  showMessage(usernameStatus, "Checking username…");
  usernameCheckTimer = setTimeout(async () => {
    try {
      const available = await isUsernameAvailable(username);
      if (signupUsernameInput.value.trim() !== username) return;
      showMessage(usernameStatus, available ? "Username is available." : "That username is already taken.", !available);
    } catch (error) {
      showMessage(usernameStatus, "Could not check username availability. It will be checked when you create the account.", true);
    }
  }, 300);
}

async function submitSignin() {
  await loadConfig();
  const username = loginUsernameInput.value.trim();
  const password = loginPasswordInput.value;
  const response = await fetch(`${supabaseUrl}/functions/v1/username-sign-in`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ username, password }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Username or password is incorrect.");
  const { data, error } = await supabaseClient.auth.setSession({
    access_token: result.access_token,
    refresh_token: result.refresh_token,
  });
  if (error) throw error;
  await openUserSession(data.session);
}

async function submitSignup() {
  await loadConfig();
  const username = signupUsernameInput.value.trim();
  const email = signupEmailInput.value.trim();
  const password = signupPasswordInput.value;
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) {
    throw new Error("Username must be 3–32 letters, numbers, dots, underscores, or hyphens.");
  }
  if (password.length < 8) throw new Error("Password must be at least 8 characters.");

  if (!(await isUsernameAvailable(username))) {
    throw new Error("That username is already taken. Please choose another.");
  }

  const { data, error } = await supabaseClient.auth.signUp({
    email,
    password,
    options: { data: { username } },
  });
  if (error) {
    if (/already registered|already exists|user exists/i.test(error.message)) {
      throw new Error("That email may already be in use. Try signing in or use a different email.");
    }
    throw error;
  }
  if (data.user?.identities?.length === 0) {
    throw new Error("That email may already be in use. Try signing in or use a different email.");
  }
  if (!data.session) {
    throw new Error("Account created, but no session was returned. Check the Supabase email confirmation setting.");
  }
  await openUserSession(data.session);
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

function renderCollection() {
  const search = searchInput.value.trim().toLocaleLowerCase();
  const sortBy = sortSelect.value;
  const searched = games.filter((game) => game.name.toLocaleLowerCase().includes(search));
  const expandedFiltered = filterGamesByExpansion(searched, collectionExpansionFilter.value);
  const filtered = filterGamesByFacets(expandedFiltered, "collection", collectionClassifications);
  filtered.sort((a, b) => {
    const facetScore = facetMatchScore(b, "collection", collectionClassifications)
      - facetMatchScore(a, "collection", collectionClassifications);
    if (facetScore) return facetScore;
    if (sortBy === "plays_asc") return a.plays - b.plays || a.name.localeCompare(b.name);
    if (sortBy === "plays_desc") return b.plays - a.plays || a.name.localeCompare(b.name);
    if (sortBy === "year_asc") return (a.year_published || 0) - (b.year_published || 0) || a.name.localeCompare(b.name);
    if (sortBy === "year_desc") return (b.year_published || 0) - (a.year_published || 0) || a.name.localeCompare(b.name);
    if (sortBy === "name_desc") return b.name.localeCompare(a.name);
    return a.name.localeCompare(b.name);
  });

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
    return `<article class="game-card">
      <div class="game-cover">${image}<span class="play-badge">${game.plays} ${game.plays === 1 ? "play" : "plays"}</span></div>
      <div class="game-info">
        <p class="game-year">${year}</p>
        <h2>${escapeHtml(game.name)}</h2>
        <p class="game-meta">${players}<span aria-hidden="true"> · </span>${duration}</p>
      </div>
    </article>`;
  }).join("");
}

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
  currentSession = null;
  currentUser = null;
  games = [];
  searchInput.value = "";
  collectionView.hidden = true;
  gameSearchView.hidden = true;
  signupView.hidden = true;
  loginView.hidden = false;
  loginForm.reset();
  showMessage(loginError, "");
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  showMessage(loginError, "");
  setLoading(true);
  try {
    await submitSignin();
  } catch (error) {
    showMessage(loginError, error.message || "Could not sign in.", true);
  } finally {
    setLoading(false);
  }
});

signupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  showMessage(signupError, "");
  signupButton.disabled = true;
  signupButton.textContent = "Creating account…";
  try {
    await submitSignup();
  } catch (error) {
    showMessage(signupError, error.message || "Could not create your account.", true);
  } finally {
    signupButton.disabled = false;
    signupButton.innerHTML = 'Create account <span aria-hidden="true">→</span>';
  }
});

document.querySelector("#open-signup").addEventListener("click", showSignupView);
document.querySelector("#back-to-signin").addEventListener("click", showSigninView);
signupUsernameInput.addEventListener("input", updateUsernameAvailability);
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
document.querySelector(".brand").addEventListener("click", (event) => {
  event.preventDefault();
  if (currentSession && currentUser) {
    signupView.hidden = true;
    gameSearchView.hidden = true;
    loginView.hidden = true;
    collectionView.hidden = false;
  } else {
    showSigninView();
  }
});
document.querySelector("#sign-out").addEventListener("click", async () => {
  if (supabaseClient) await supabaseClient.auth.signOut();
  showLoginView();
});

document.querySelector("#open-game-search").addEventListener("click", openCatalogSearch);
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
catalogExpansionFilter.addEventListener("change", () => {
  clearTimeout(searchTimer);
  searchCatalog(catalogInput.value);
});

(async function initializeApp() {
  try {
    await loadConfig();
    const { data, error } = await supabaseClient.auth.getSession();
    if (error) throw error;
    if (data.session) await openUserSession(data.session);
  } catch (error) {
    showMessage(loginError, error.message || "Could not connect to Supabase.", true);
  }
})();

