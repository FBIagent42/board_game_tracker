let supabaseClient;
let appUser;
let profileUserId;
let loadedStats;

const loadingMessage = document.querySelector("#stats-loading");
const errorMessage = document.querySelector("#stats-error");
const content = document.querySelector("#stats-content");

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null) element.textContent = String(text);
  return element;
}

async function checked(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

async function fetchAllPages(makeQuery) {
  const pageSize = 1000;
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await makeQuery().range(offset, offset + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return rows;
  }
}

async function loadConfig() {
  const response = await fetch("./config.public.json", { cache: "no-store" });
  if (!response.ok) throw new Error("Could not load the Supabase connection settings.");
  const config = await response.json();
  if (!config.SUPABASE_URL || !config.SUPABASE_ANON_KEY) {
    throw new Error("The Supabase URL or public anon key is missing from config.public.json.");
  }
  if (!window.supabase?.createClient) throw new Error("Could not load the Supabase browser client.");
  supabaseClient = window.supabase.createClient(
    config.SUPABASE_URL.replace(/\/$/, ""),
    config.SUPABASE_ANON_KEY,
    { auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true } },
  );
}

function playIsComplete(play, resultsByPlayId, scorecardsById) {
  const results = resultsByPlayId.get(Number(play.play_id)) || [];
  if (!results.length) return false;
  if (results.some((result) => result.is_winner !== null && result.is_winner !== undefined)) return true;
  const rows = scorecardsById.get(Number(play.scorecard_id))?.scorecard?.rows;
  if (!Array.isArray(rows) || !rows.length) return true;
  return results.every((result) => {
    const breakdown = result.score_breakdown || {};
    return rows.every((row) => Object.hasOwn(breakdown, String(row.id)));
  });
}

function average(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function numberText(value, decimals = 1) {
  return value === null || !Number.isFinite(value) ? "—" : Number(value).toFixed(decimals);
}

function metricCard(label, value, note) {
  const card = node("article", "stat-card stats-metric-card");
  card.append(node("span", "stat-label", label), node("strong", "", value), node("span", "stats-metric-note", note));
  return card;
}

function renderBarRows(container, items, maxValue) {
  container.replaceChildren();
  for (const item of items) {
    const row = node("li", "stats-bar-row");
    const label = node("span", "stats-bar-label", item.label);
    const track = node("span", "stats-bar-track");
    const bar = node("span", "stats-bar-fill");
    const width = maxValue > 0 ? (item.value / maxValue) * 100 : 0;
    bar.style.width = `${width}%`;
    track.append(bar);
    row.append(label, track, node("strong", "stats-bar-value", item.value));
    container.append(row);
  }
}

function renderPlayerStats(players, completedPlays, resultsByPlayId) {
  const rows = document.querySelector("#stats-player-rows");
  const empty = document.querySelector("#stats-players-empty");
  const table = document.querySelector(".stats-table-wrap");
  rows.replaceChildren();
  if (!players.length) {
    empty.hidden = false;
    table.hidden = true;
    return;
  }
  empty.hidden = true;
  table.hidden = false;

  const stats = new Map(players.map((player) => [Number(player.player_id), {
    player,
    plays: 0,
    wins: 0,
    scores: [],
  }]));
  for (const play of completedPlays) {
    for (const result of resultsByPlayId.get(Number(play.play_id)) || []) {
      if (!stats.has(Number(result.player_id))) continue;
      const item = stats.get(Number(result.player_id));
      item.plays += 1;
      if (result.is_winner === true) item.wins += 1;
      if (result.score !== null && result.score !== undefined && Number.isFinite(Number(result.score))) {
        item.scores.push(Number(result.score));
      }
    }
  }

  const ordered = [...stats.values()].sort((a, b) =>
    b.plays - a.plays || b.wins - a.wins || a.player.name.localeCompare(b.player.name, undefined, { sensitivity: "base" }));
  for (const item of ordered) {
    const row = node("tr");
    row.append(
      node("th", "stats-player-name", item.player.name),
      node("td", "", item.plays),
      node("td", "", item.wins),
      node("td", "", item.plays ? `${numberText((item.wins / item.plays) * 100, 0)}%` : "—"),
      node("td", "", numberText(average(item.scores))),
      node("td", "", item.scores.length ? numberText(Math.max(...item.scores)) : "—"),
    );
    rows.append(row);
  }
}

function renderGameStats(plays, bggPlaysByGameId, gamesById) {
  const list = document.querySelector("#stats-game-rows");
  const empty = document.querySelector("#stats-games-empty");
  list.replaceChildren();
  const stats = new Map();
  for (const [gameId, bggPlays] of bggPlaysByGameId) {
    stats.set(gameId, {
      name: gamesById.get(gameId)?.name || `Game #${gameId}`,
      importedPlays: bggPlays,
      recordedPlays: 0,
    });
  }
  for (const play of plays) {
    const key = Number(play.game_id);
    if (!stats.has(key)) {
      stats.set(key, {
        name: gamesById.get(key)?.name || `Game #${key}`,
        importedPlays: 0,
        recordedPlays: 0,
      });
    }
    const item = stats.get(key);
    item.recordedPlays += 1;
  }
  const ordered = [...stats.values()]
    .map((game) => ({ ...game, plays: game.importedPlays + game.recordedPlays }))
    .filter((game) => game.plays > 0)
    .sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name));
  if (!ordered.length) {
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  for (const [index, game] of ordered.slice(0, 5).entries()) {
    const row = node("li", "stats-ranked-row");
    row.append(
      node("span", "stats-ranked-position", index + 1),
      node("span", "stats-ranked-name", game.name),
      node("span", "stats-ranked-count", `${game.plays} ${game.plays === 1 ? "play" : "plays"}`),
    );
    list.append(row);
  }
}

function renderExpansionStats({ plays, playExpansions, bggPlaysByGameId, expansionBaseGameLinks, gamesById }, selectedGameId) {
  const list = document.querySelector("#stats-expansion-rows");
  const empty = document.querySelector("#stats-expansions-empty");
  const panel = document.querySelector("#stats-expansions-panel");
  const totalPlays = document.querySelector("#stats-expansion-total-plays");
  const totalUsed = document.querySelector("#stats-expansion-total-used");
  const hasLinkedExpansions = selectedGameId === "overall" || expansionBaseGameLinks.some((link) =>
    Number(link.base_game_id) === Number(selectedGameId));
  panel.hidden = !hasLinkedExpansions;
  const scopedPlayIds = new Set(plays.map((play) => Number(play.play_id)));
  const playExpansionRows = playExpansions.filter((item) => scopedPlayIds.has(Number(item.play_id)));
  const counts = new Map();
  for (const item of playExpansionRows) {
    const expansionId = Number(item.expansion_game_id);
    counts.set(expansionId, (counts.get(expansionId) || 0) + 1);
  }

  for (const [expansionId, bggPlays] of bggPlaysByGameId) {
    if (gamesById.get(Number(expansionId))?.is_expansion !== true || bggPlays <= 0) continue;
    const isLinkedToSelectedBase = selectedGameId === "overall" || expansionBaseGameLinks.some((link) =>
      Number(link.expansion_game_id) === Number(expansionId) && Number(link.base_game_id) === Number(selectedGameId));
    if (isLinkedToSelectedBase) counts.set(Number(expansionId), (counts.get(Number(expansionId)) || 0) + bggPlays);
  }

  const ordered = [...counts.entries()]
    .map(([gameId, count]) => ({ gameId, count, name: gamesById.get(gameId)?.name || `Game #${gameId}` }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  list.replaceChildren();
  if (!ordered.length) {
    empty.hidden = false;
  } else {
    empty.hidden = true;
    for (const [index, expansion] of ordered.slice(0, 5).entries()) {
      const row = node("li", "stats-ranked-row");
      row.append(
        node("span", "stats-ranked-position", index + 1),
        node("span", "stats-ranked-name", expansion.name),
        node("span", "stats-ranked-count", `${expansion.count} ${expansion.count === 1 ? "play" : "plays"}`),
      );
      list.append(row);
    }
  }
  totalPlays.textContent = String(ordered.reduce((sum, expansion) => sum + expansion.count, 0));
  totalUsed.textContent = String(ordered.length);
}

function renderWeekdayStats(completedPlays) {
  const counts = Array(7).fill(0);
  for (const play of completedPlays) {
    const date = new Date(play.played_at);
    if (!Number.isNaN(date.getTime())) counts[date.getDay()] += 1;
  }
  const order = [1, 2, 3, 4, 5, 6, 0];
  const items = order.map((day) => ({
    label: new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(new Date(2024, 0, 7 + day)),
    value: counts[day],
  }));
  renderBarRows(document.querySelector("#stats-weekday-rows"), items, Math.max(1, ...counts));
}

function renderMonthlyStats(completedPlays) {
  const now = new Date();
  const months = [];
  const counts = new Map();
  for (const play of completedPlays) {
    const date = new Date(play.played_at);
    if (Number.isNaN(date.getTime())) continue;
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  for (let offset = 5; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    months.push({
      label: new Intl.DateTimeFormat(undefined, { month: "short" }).format(date),
      value: counts.get(key) || 0,
    });
  }
  renderBarRows(document.querySelector("#stats-month-rows"), months, Math.max(1, ...months.map((month) => month.value)));
}

function renderStats({ plays, players, resultsByPlayId, scorecardsById, gamesById, bggPlaysByGameId, playExpansions, expansionBaseGameLinks }, selectedGameId = "overall") {
  const scopedPlays = selectedGameId === "overall"
    ? plays
    : plays.filter((play) => Number(play.game_id) === Number(selectedGameId));
  const scopedBggPlays = selectedGameId === "overall"
    ? bggPlaysByGameId
    : new Map([[Number(selectedGameId), bggPlaysByGameId.get(Number(selectedGameId)) || 0]]);
  const selectedGameName = selectedGameId === "overall"
    ? "Overall"
    : (gamesById.get(Number(selectedGameId))?.name || `Game #${selectedGameId}`);
  document.querySelector("#stats-overview-heading").textContent = selectedGameName;

  const completedPlays = scopedPlays.filter((play) => playIsComplete(play, resultsByPlayId, scorecardsById));
  const inProgressPlays = scopedPlays.length - completedPlays.length;
  const completedScores = [];
  const playerCounts = [];
  for (const play of completedPlays) {
    const results = resultsByPlayId.get(Number(play.play_id)) || [];
    playerCounts.push(results.length);
    for (const result of results) {
      if (result.score !== null && result.score !== undefined && Number.isFinite(Number(result.score))) {
        completedScores.push(Number(result.score));
      }
    }
  }
  const activeGameIds = new Set([
    ...scopedPlays.map((play) => Number(play.game_id)),
    ...[...scopedBggPlays].filter(([, count]) => count > 0).map(([gameId]) => gameId),
  ]);
  const importedPlayCount = [...scopedBggPlays.values()].reduce((sum, count) => sum + count, 0);
  const playersForScope = selectedGameId === "overall"
    ? players
    : players.filter((player) => completedPlays.some((play) =>
      (resultsByPlayId.get(Number(play.play_id)) || []).some((result) => Number(result.player_id) === Number(player.player_id))));
  const overview = document.querySelector("#stats-overview-cards");
  renderExpansionStats({
    plays: scopedPlays,
    playExpansions,
    bggPlaysByGameId,
    expansionBaseGameLinks,
    gamesById,
  }, selectedGameId);
  overview.replaceChildren(
    metricCard("Plays", scopedPlays.length + importedPlayCount, "Total play count for this selection"),
    metricCard("In progress", inProgressPlays, "Saved plays with scores to finish"),
    metricCard("Games with plays", activeGameIds.size, "Different games with a play count"),
    metricCard("Average players", numberText(average(playerCounts)), "Players per completed play"),
    metricCard("Average total score", numberText(average(completedScores)), "Across completed player results"),
  );
  renderPlayerStats(playersForScope, completedPlays, resultsByPlayId);
  renderGameStats(scopedPlays, scopedBggPlays, gamesById);
  renderWeekdayStats(completedPlays);
  renderMonthlyStats(completedPlays);
}

function populateGameFilter(collection, gamesById) {
  const filter = document.querySelector("#stats-game-filter");
  const options = collection
    .filter((item) => gamesById.get(Number(item.game_id))?.is_expansion === false)
    .map((item) => ({
      id: Number(item.game_id),
      name: gamesById.get(Number(item.game_id))?.name || `Game #${item.game_id}`,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  for (const game of options) {
    const option = document.createElement("option");
    option.value = String(game.id);
    option.textContent = game.name;
    filter.append(option);
  }
  filter.addEventListener("change", () => {
    if (loadedStats) renderStats(loadedStats, filter.value);
  });
}

async function loadStats() {
  const { data: profile, error: profileError } = await supabaseClient
    .from("user")
    .select("user_id, username")
    .eq("auth_user_id", appUser.id)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile) throw new Error("Your Game Shelf profile could not be found. Return to the collection and sign in again.");
  profileUserId = profile.user_id;
  document.querySelector("#stats-welcome").textContent = `Your stats, ${profile.username}. Completed plays are used for averages and rankings.`;

  const [plays, players, scorecards, results, collection, playExpansions, expansionBaseGameLinks] = await Promise.all([
    fetchAllPages(() => supabaseClient.from("play").select("play_id, game_id, scorecard_id, played_at").eq("user_id", profileUserId).order("played_at", { ascending: false })),
    fetchAllPages(() => supabaseClient.from("player").select("player_id, name").eq("user_id", profileUserId)),
    fetchAllPages(() => supabaseClient.from("scorecard").select("scorecard_id, scorecard").eq("user_id", profileUserId)),
    fetchAllPages(() => supabaseClient.from("play_player").select("play_id, player_id, score, score_breakdown, is_winner").eq("user_id", profileUserId)),
    fetchAllPages(() => supabaseClient.from("user_collection").select("game_id, bgg_numplays").eq("user_id", profileUserId)),
    fetchAllPages(() => supabaseClient.from("play_expansion").select("play_id, expansion_game_id").eq("user_id", profileUserId)),
    fetchAllPages(() => supabaseClient.from("user_expansion_base_game").select("expansion_game_id, base_game_id").eq("user_id", profileUserId)),
  ]);

  const bggPlaysByGameId = new Map(collection.map((item) => [
    Number(item.game_id),
    Math.max(0, Number(item.bgg_numplays) || 0),
  ]));
  const gameIds = [...new Set([
    ...plays.map((play) => Number(play.game_id)),
    ...bggPlaysByGameId.keys(),
    ...playExpansions.map((item) => Number(item.expansion_game_id)),
  ])];
  const games = [];
  for (let offset = 0; offset < gameIds.length; offset += 250) {
    const ids = gameIds.slice(offset, offset + 250);
    games.push(...await checked(supabaseClient.from("game").select("game_id, name, is_expansion").in("game_id", ids)));
  }
  const gamesById = new Map(games.map((game) => [Number(game.game_id), game]));
  populateGameFilter(collection, gamesById);
  const resultsByPlayId = new Map();
  for (const result of results) {
    const playId = Number(result.play_id);
    if (!resultsByPlayId.has(playId)) resultsByPlayId.set(playId, []);
    resultsByPlayId.get(playId).push(result);
  }

  loadedStats = {
    plays,
    players,
    resultsByPlayId,
    scorecardsById: new Map(scorecards.map((scorecard) => [Number(scorecard.scorecard_id), scorecard])),
    gamesById,
    bggPlaysByGameId,
    playExpansions,
    expansionBaseGameLinks,
  };
  renderStats(loadedStats, document.querySelector("#stats-game-filter").value);
}

document.querySelector("#stats-sign-out").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = "Signing out...";
  const { error } = await supabaseClient.auth.signOut({ scope: "local" });
  if (error) {
    button.disabled = false;
    button.textContent = "Sign out";
    errorMessage.textContent = error.message || "Could not sign out.";
    errorMessage.hidden = false;
  } else {
    window.location.replace("index.html");
  }
});

(async function initializeStatsPage() {
  try {
    await loadConfig();
    const { data, error } = await supabaseClient.auth.getSession();
    if (error) throw error;
    if (!data.session) {
      window.location.replace("index.html");
      return;
    }
    appUser = data.session.user;
    supabaseClient.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") window.location.replace("index.html");
    });
    await loadStats();
    loadingMessage.hidden = true;
    content.hidden = false;
  } catch (error) {
    loadingMessage.hidden = true;
    errorMessage.textContent = error.message || "Could not load your statistics.";
    errorMessage.hidden = false;
  }
})();
