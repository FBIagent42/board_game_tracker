let supabaseClient;
let appUser;
let profileUserId;

const loadingMessage = document.querySelector("#plays-loading");
const errorMessage = document.querySelector("#plays-error");
const content = document.querySelector("#plays-content");
const viewOptions = [...document.querySelectorAll("[data-plays-view]")];
const panels = [...document.querySelectorAll("#plays-content > section")];

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null) element.textContent = String(text);
  return element;
}

function emptyState(title, description) {
  const state = node("div", "plays-empty");
  state.append(node("h2", "", title), node("p", "", description));
  return state;
}

function scorecardPre(data) {
  return node("pre", "scorecard-json", JSON.stringify(data, null, 2));
}

function formatDate(value) {
  if (!value) return "Date not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date not recorded";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function formatScore(score) {
  if (score === null || score === undefined || score === "") return "Score not recorded";
  return `Score ${score}`;
}

async function checked(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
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

function renderPlayCard(play, gamesById, playersById, resultsByPlayId, scorecardsById) {
  const card = node("article", "play-card");
  const heading = node("div", "play-card-heading");
  const titleBlock = node("div");
  const date = node("p", "play-date", formatDate(play.played_at));
  const game = gamesById.get(Number(play.game_id));
  const title = node("h2", "", game?.name || `Game #${play.game_id}`);
  titleBlock.append(date, title);
  const resultRows = resultsByPlayId.get(Number(play.play_id)) || [];
  const meta = node("span", "play-card-meta", `${resultRows.length} ${resultRows.length === 1 ? "player" : "players"}`);
  heading.append(titleBlock, meta);
  card.append(heading);

  if (!resultRows.length) {
    card.append(node("p", "message", "No player results have been added to this play yet."));
  } else {
    const list = node("ul", "results-list");
    for (const result of resultRows) {
      const row = node("li", "result-row");
      const name = node("span", "result-name", playersById.get(Number(result.player_id))?.name || `Player #${result.player_id}`);
      if (result.is_winner) name.append(node("span", "winner-badge", "Winner"));
      row.append(name, node("span", "result-score", formatScore(result.score)));
      list.append(row);
    }
    card.append(list);
  }

  const scorecard = scorecardsById.get(Number(play.scorecard_id));
  if (scorecard) {
    const details = node("details", "scorecard-inline");
    details.append(node("summary", "", "View scorecard data"), scorecardPre(scorecard.scorecard));
    card.append(details);
  }
  return card;
}

function renderPlays(plays, gamesById, playersById, resultsByPlayId, scorecardsById) {
  const list = document.querySelector("#plays-list");
  list.replaceChildren();
  if (!plays.length) {
    list.append(emptyState("No plays recorded yet", "When you start logging game sessions, each play, player result, and scorecard will appear here."));
    return;
  }
  for (const play of plays) list.append(renderPlayCard(play, gamesById, playersById, resultsByPlayId, scorecardsById));
}

function renderPlayers(players, resultsByPlayerId) {
  const list = document.querySelector("#players-list");
  list.replaceChildren();
  if (!players.length) {
    list.append(emptyState("Your player roster is empty", "Players you usually play with will be listed here along with their recorded games and wins."));
    return;
  }

  const orderedPlayers = [...players].sort((a, b) => {
    const aPlays = resultsByPlayerId.get(Number(a.player_id))?.plays || 0;
    const bPlays = resultsByPlayerId.get(Number(b.player_id))?.plays || 0;
    return bPlays - aPlays || a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });

  for (const player of orderedPlayers) {
    const stats = resultsByPlayerId.get(Number(player.player_id)) || { plays: 0, wins: 0 };
    const card = node("article", "player-card");
    const identity = node("div");
    identity.append(node("h2", "", player.name), node("p", "", "Player in your roster"));
    const summary = node("div", "player-stats");
    const playCount = node("span");
    playCount.append(node("strong", "", stats.plays), document.createTextNode("Plays"));
    const wins = node("span");
    wins.append(node("strong", "", stats.wins), document.createTextNode("Wins"));
    summary.append(playCount, wins);
    card.append(identity, summary);
    list.append(card);
  }
}

function renderScorecards(scorecards, playsByScorecardId, gamesById) {
  const list = document.querySelector("#scorecards-list");
  list.replaceChildren();
  if (!scorecards.length) {
    list.append(emptyState("No scorecards yet", "Each saved scorecard will be shown here with the game and play it belongs to."));
    return;
  }

  for (const scorecard of scorecards) {
    const card = node("article", "scorecard-card");
    const heading = node("div", "scorecard-card-heading");
    const play = playsByScorecardId.get(Number(scorecard.scorecard_id));
    const game = play ? gamesById.get(Number(play.game_id)) : null;
    const titleBlock = node("div");
    titleBlock.append(
      node("p", "play-date", play ? formatDate(play.played_at) : formatDate(scorecard.created_at)),
      node("h2", "", game?.name || "Scorecard"),
    );
    heading.append(titleBlock);
    card.append(heading, scorecardPre(scorecard.scorecard));
    list.append(card);
  }
}

async function loadPageData() {
  const profileResponse = await supabaseClient
    .from("user")
    .select("user_id, username")
    .eq("auth_user_id", appUser.id)
    .maybeSingle();
  if (profileResponse.error) throw profileResponse.error;
  if (!profileResponse.data) throw new Error("Your Game Shelf profile could not be found. Return to the collection and sign in again.");

  const userId = profileResponse.data.user_id;
  profileUserId = userId;
  document.querySelector("#plays-welcome").textContent = `Your play history, players, and scorecards, ${profileResponse.data.username}.`;

  const [plays, players, scorecards, results] = await Promise.all([
    checked(supabaseClient.from("play").select("play_id, game_id, scorecard_id, played_at").eq("user_id", userId).order("played_at", { ascending: false })),
    checked(supabaseClient.from("player").select("player_id, name").eq("user_id", userId).order("name", { ascending: true })),
    checked(supabaseClient.from("scorecard").select("scorecard_id, scorecard, created_at").eq("user_id", userId).order("created_at", { ascending: false })),
    checked(supabaseClient.from("play_player").select("play_id, player_id, score, is_winner").eq("user_id", userId)),
  ]);

  const gameIds = [...new Set(plays.map((play) => Number(play.game_id)))];
  const games = gameIds.length
    ? await checked(supabaseClient.from("game").select("game_id, name").in("game_id", gameIds))
    : [];

  const gamesById = new Map(games.map((game) => [Number(game.game_id), game]));
  const playersById = new Map(players.map((player) => [Number(player.player_id), player]));
  const scorecardsById = new Map(scorecards.map((scorecard) => [Number(scorecard.scorecard_id), scorecard]));
  const playsByScorecardId = new Map(plays.map((play) => [Number(play.scorecard_id), play]));
  const resultsByPlayId = new Map();
  const resultsByPlayerId = new Map();

  for (const result of results) {
    const playId = Number(result.play_id);
    const playerId = Number(result.player_id);
    if (!resultsByPlayId.has(playId)) resultsByPlayId.set(playId, []);
    resultsByPlayId.get(playId).push(result);
    if (!resultsByPlayerId.has(playerId)) resultsByPlayerId.set(playerId, { plays: 0, wins: 0 });
    const stats = resultsByPlayerId.get(playerId);
    stats.plays += 1;
    if (result.is_winner) stats.wins += 1;
  }

  document.querySelector("#plays-count").textContent = plays.length;
  document.querySelector("#players-count").textContent = players.length;
  document.querySelector("#scorecards-count").textContent = scorecards.length;
  renderPlays(plays, gamesById, playersById, resultsByPlayId, scorecardsById);
  renderPlayers(players, resultsByPlayerId);
  renderScorecards(scorecards, playsByScorecardId, gamesById);
}

function activateView(option) {
  const panelId = option.dataset.playsView;
  viewOptions.forEach((item) => {
    if (item === option) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });
  panels.forEach((panel) => { panel.hidden = panel.id !== panelId; });
}

viewOptions.forEach((option) => {
  option.addEventListener("click", () => {
    activateView(option);
    window.closeSiteSidebar();
  });
});

document.querySelector("#plays-sign-out").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = "Signing out...";
  try {
    await supabaseClient.auth.signOut({ scope: "local" });
    window.location.replace("index.html");
  } catch (error) {
    button.disabled = false;
    button.textContent = "Sign out";
    errorMessage.textContent = error.message || "Could not sign out.";
    errorMessage.hidden = false;
  }
});

document.querySelector("#add-player").addEventListener("click", async (event) => {
  const name = window.prompt("Enter the player's name:");
  if (name === null) return;
  const trimmedName = name.trim();
  if (!trimmedName) {
    const message = document.querySelector("#players-message");
    message.textContent = "Enter a name to add a player.";
    message.classList.add("error");
    message.hidden = false;
    return;
  }

  const button = event.currentTarget;
  const message = document.querySelector("#players-message");
  button.disabled = true;
  button.textContent = "Adding…";
  message.classList.remove("error");
  message.hidden = true;
  try {
    const { error } = await supabaseClient.from("player").insert({ user_id: profileUserId, name: trimmedName });
    if (error) throw error;
    await loadPageData();
    message.textContent = `${trimmedName} was added to your players.`;
    message.hidden = false;
  } catch (error) {
    message.textContent = error.message || "Could not add the player.";
    message.classList.add("error");
    message.hidden = false;
  } finally {
    button.disabled = false;
    button.innerHTML = 'Add player <span aria-hidden="true">+</span>';
  }
});

(async function initializePlaysPage() {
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
    await loadPageData();
    loadingMessage.hidden = true;
    content.hidden = false;
  } catch (error) {
    loadingMessage.hidden = true;
    errorMessage.textContent = error.message || "Could not load your play records.";
    errorMessage.hidden = false;
  }
})();
