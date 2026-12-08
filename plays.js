let supabaseClient;
let appUser;
let profileUserId;
let rosterPlayers = [];
let scorecardTemplates = [];
let defaultScorecardId = null;
let gameScorecardDefaults = new Map();
let playsById = new Map();
let gamesById = new Map();
let resultsByPlayId = new Map();
let resultsByPlayerId = new Map();
let expansionsByPlayId = new Map();
let gameSearchTimer;
let selectedGame = null;
let selectedPlayerIds = new Set();
let scoreValues = {};
let editingPlayId = null;
let editingPlayedAt = null;
let gameSearchRequest = 0;
let playGameSearchCache = [];
let collectionGameIds = new Set();
let collectionGameOptions = [];
let baseCollectionGameOptions = [];
let expansionCollectionOptions = [];
let expansionBaseGameIdsByExpansionId = new Map();
let selectedGameDefaultTemplateId = null;
let selectedGameDefaultGame = null;
let pendingPlayers = [];
let nextPendingPlayerId = -1;
let selectedExpansions = [];
let fateWheelGames = [];
let fateWheelAllGames = [];
let fateWheelClassifications = new Map();
let fateWheelSelectedCategories = new Set();
let fateWheelSelectedMechanics = new Set();
let fateWheelManualSelection = new Set();
let fateWheelSelectedGame = null;
let fateWheelRotation = 0;
let fateWheelSpinTimer;
let fateWheelIsSpinning = false;

const GAME_PRESET_OPTION = "game-preset";
const GAME_PRESET_TEMPLATE = {
  type: "template",
  preset: "game-default",
  name: "Game preset",
  rows: [{ id: "round-1", name: "Round 1" }],
  winner: "highest",
};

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

function isSavedPlayComplete(results, scorecardRows) {
  if (!results.length) return false;
  const allTotalsRecorded = results.every((result) => result.score !== null && result.score !== undefined && Number.isFinite(Number(result.score)));
  if (allTotalsRecorded) return true;
  return scorecardRows.length > 0 && results.every((result) => {
    const breakdown = result.score_breakdown || {};
    return scorecardRows.every((row) => Object.hasOwn(breakdown, String(row.id)));
  });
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

function renderPlayCard(play, gamesById, playersById, resultsByPlayId, scorecardsById, expansionsByPlayId) {
  const card = node("article", "play-card");
  const heading = node("div", "play-card-heading");
  const titleBlock = node("div");
  const date = node("p", "play-date", formatDate(play.played_at));
  const game = gamesById.get(Number(play.game_id));
  const title = node("h2", "", game?.name || `Game #${play.game_id}`);
  titleBlock.append(date, title);
  const resultRows = resultsByPlayId.get(Number(play.play_id)) || [];
  const scorecard = scorecardsById.get(Number(play.scorecard_id));
  const scorecardRows = Array.isArray(scorecard?.scorecard?.rows) ? scorecard.scorecard.rows : [];
  const playIsComplete = isSavedPlayComplete(resultRows, scorecardRows);
  const cardActions = node("div", "play-card-actions");
  const meta = node("span", "play-card-meta", `${playIsComplete ? "" : "In progress · "}${resultRows.length} ${resultRows.length === 1 ? "player" : "players"}`);
  const edit = node("button", "button-secondary play-edit-button", "Edit play");
  edit.type = "button";
  edit.dataset.editPlay = play.play_id;
  const remove = node("button", "button-secondary play-delete-button", "Delete");
  remove.type = "button";
  remove.dataset.deletePlay = play.play_id;
  remove.setAttribute("aria-label", `Delete ${game?.name || "this"} play`);
  cardActions.append(meta, edit, remove);
  heading.append(titleBlock, cardActions);
  card.append(heading);
  const expansions = expansionsByPlayId.get(Number(play.play_id)) || [];
  if (expansions.length) {
    const expansionLine = node("p", "play-card-expansions");
    expansionLine.append(node("strong", "", "Expansions: "));
    expansionLine.append(document.createTextNode(expansions.map((item) => item.name).join(", ")));
    card.append(expansionLine);
  }

  if (!resultRows.length) {
    card.append(node("p", "message", "No player results have been added to this play yet."));
  } else {
    const list = node("ul", "results-list");
    for (const result of resultRows) {
      const row = node("li", "result-row");
      const name = node("span", "result-name", playersById.get(Number(result.player_id))?.name || `Player #${result.player_id}`);
      if (result.is_winner) name.append(node("span", "winner-badge", "Winner"));
      const identity = node("div", "result-row-identity");
      identity.append(name);
      const breakdown = result.score_breakdown || {};
      if (scorecardRows.length && Object.keys(breakdown).length) {
        const details = node("details", "result-breakdown");
        details.append(node("summary", "", "Round scores"));
        const scores = node("span", "result-breakdown-values");
        scores.textContent = scorecardRows.map((scoreRow) => `${scoreRow.name || scoreRow.label}: ${breakdown[scoreRow.id] ?? "—"}`).join(" · ");
        details.append(scores);
        identity.append(details);
      }
      row.append(identity, node("span", "result-score", formatScore(result.score)));
      list.append(row);
    }
    card.append(list);
  }

  return card;
}

function renderPlays(plays, gamesById, playersById, resultsByPlayId, scorecardsById, expansionsByPlayId) {
  const list = document.querySelector("#plays-list");
  list.replaceChildren();
  if (!plays.length) {
    list.append(emptyState("No plays recorded yet", "When you start logging game sessions, each play, player result, and scorecard will appear here."));
    return;
  }
  for (const play of plays) list.append(renderPlayCard(play, gamesById, playersById, resultsByPlayId, scorecardsById, expansionsByPlayId));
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
    identity.append(node("h2", "", player.name));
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

function renderScorecards(scorecards) {
  const list = document.querySelector("#scorecards-list");
  list.replaceChildren();
  const userTemplates = scorecards.filter((item) => item.scorecard?.preset !== "game-default");
  if (!userTemplates.length) {
    list.append(emptyState("No scorecard templates yet", "Create a template with the scoring rows and winner rule you want to use for a play."));
    return;
  }

  for (const scorecard of userTemplates) {
    const card = node("article", "scorecard-card");
    const definition = scorecard.scorecard || {};
    const header = node("div", "scorecard-card-heading");
    const titleBlock = node("div");
    titleBlock.append(
      node("p", "play-date", `Created ${formatDate(scorecard.created_at)}`),
      node("h2", "", definition.name || "Scorecard template"),
    );
    const ruleText = definition.winner === "lowest"
      ? "Lowest score wins"
      : definition.winner === "highest" ? "Highest score wins" : "Winner rule not set";
    const isUsable = isPlayableScorecard(scorecard);
    const defaultButton = node("button", "text-button scorecard-default-button",
      Number(scorecard.scorecard_id) === Number(defaultScorecardId) ? "Default scorecard" : "Set as default");
    defaultButton.type = "button";
    defaultButton.dataset.setDefaultScorecard = scorecard.scorecard_id;
    defaultButton.disabled = !isUsable || Number(scorecard.scorecard_id) === Number(defaultScorecardId);
    const gameDefaultButton = node("button", "button-secondary game-default-card-button", "Set for a game");
    gameDefaultButton.type = "button";
    gameDefaultButton.dataset.setGameDefaultScorecard = scorecard.scorecard_id;
    gameDefaultButton.disabled = !isUsable || collectionGameOptions.length === 0;
    const actions = node("div", "scorecard-template-actions");
    actions.append(node("span", "play-card-meta", ruleText), defaultButton, gameDefaultButton);
    header.append(titleBlock, actions);
    card.append(header);

    const rows = Array.isArray(definition.rows) ? definition.rows : [];
    if (rows.length) {
      const table = node("ol", "scorecard-template-rows");
      for (const row of rows) table.append(node("li", "", row.name || row.label || "Scoring row"));
      card.append(table);
    } else {
      card.append(node("p", "message", "This saved scorecard does not have configured scoring rows yet."));
    }
    const defaultsForTemplate = collectionGameOptions
      .filter((game) => gameScorecardDefaults.get(Number(game.game_id)) === Number(scorecard.scorecard_id))
      .map((game) => game.name);
    if (defaultsForTemplate.length) {
      card.append(node("p", "scorecard-game-defaults", `Game default for: ${defaultsForTemplate.join(", ")}`));
    }
    list.append(card);
  }
}

function renderGameDefaultGameResults(query = "") {
  const container = document.querySelector("#game-default-game-results");
  const normalized = query.trim().toLocaleLowerCase();
  const matches = collectionGameOptions
    .filter((game) => game.name.toLocaleLowerCase().includes(normalized))
    .slice(0, 20);
  container.replaceChildren();
  for (const game of matches) {
    const button = node("button", "play-game-result");
    button.type = "button";
    button.dataset.selectGameDefaultGame = game.game_id;
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", String(Number(selectedGameDefaultGame?.game_id) === Number(game.game_id)));
    button.append(
      node("span", "", game.name),
      node("span", "play-game-year", game.year_published || "Year unknown"),
    );
    container.append(button);
  }
  if (!matches.length) {
    container.append(node("p", "play-selection-summary", "No matching games in your collection."));
  }
  container.hidden = false;
}

function updateGameDefaultDialogStatus() {
  const status = document.querySelector("#game-default-current-status");
  const saveButton = document.querySelector("#save-game-default-in-dialog");
  const clearButton = document.querySelector("#clear-game-default-in-dialog");
  status.classList.remove("error");
  if (!selectedGameDefaultGame) {
    status.textContent = "Select a game to see or change its default scorecard.";
    saveButton.disabled = true;
    clearButton.hidden = true;
    return;
  }

  const currentId = gameScorecardDefaults.get(Number(selectedGameDefaultGame.game_id));
  const currentTemplate = scorecardTemplates.find((item) => Number(item.scorecard_id) === currentId);
  const selectedTemplate = scorecardTemplates.find((item) => Number(item.scorecard_id) === selectedGameDefaultTemplateId);
  status.textContent = currentTemplate
    ? `Current default for ${selectedGameDefaultGame.name}: ${currentTemplate.scorecard?.name || "Saved scorecard"}.`
    : `No game-specific default is set for ${selectedGameDefaultGame.name}.`;
  const isAlreadyDefault = currentId === selectedGameDefaultTemplateId;
  saveButton.disabled = !selectedTemplate || isAlreadyDefault;
  saveButton.textContent = isAlreadyDefault
    ? "This is already the game default"
    : `Set ${selectedTemplate?.scorecard?.name || "selected scorecard"} as default`;
  clearButton.hidden = !currentTemplate;
}

function openGameDefaultDialog(templateId) {
  const template = scorecardTemplates.find((item) => Number(item.scorecard_id) === Number(templateId));
  if (!template || !isPlayableScorecard(template)) return;
  selectedGameDefaultTemplateId = Number(template.scorecard_id);
  selectedGameDefaultGame = null;
  document.querySelector("#game-default-title").textContent = "Set a game default";
  document.querySelector("#game-default-template-summary").textContent = `Choose which game should use “${template.scorecard?.name || "this scorecard"}” by default.`;
  document.querySelector("#game-default-game-search").value = "";
  document.querySelector("#game-default-current-status").classList.remove("error");
  updateGameDefaultDialogStatus();
  renderGameDefaultGameResults();
  document.querySelector("#game-default-dialog").showModal();
  document.querySelector("#game-default-game-search").focus();
}

function isPlayableScorecard(template) {
  return Array.isArray(template?.scorecard?.rows)
    && template.scorecard.rows.length > 0
    && template.scorecard.rows.every((row) => typeof row.id === "string" && row.id.trim())
    && new Set(template.scorecard.rows.map((row) => row.id)).size === template.scorecard.rows.length
    && ["highest", "lowest"].includes(template.scorecard.winner);
}

function renderScorecardRowInputs(count, previousNames = []) {
  const container = document.querySelector("#scorecard-row-fields");
  container.replaceChildren();
  for (let index = 0; index < count; index += 1) {
    const label = node("label", "scorecard-row-label", `Row ${index + 1}`);
    const input = node("input");
    input.type = "text";
    input.name = "score-row-name";
    input.maxLength = 80;
    input.required = true;
    input.placeholder = `Scoring option ${index + 1}`;
    input.value = previousNames[index] || `Round ${index + 1}`;
    label.append(input);
    container.append(label);
  }
}

function openScorecardTemplateForm() {
  const form = document.querySelector("#scorecard-template-form");
  const rowCount = document.querySelector("#scorecard-row-count");
  rowCount.value = "3";
  document.querySelector("#scorecard-template-name").value = "";
  document.querySelector("#scorecard-winner-rule").value = "highest";
  renderScorecardRowInputs(3);
  document.querySelector("#scorecards-message").hidden = true;
  form.hidden = false;
  document.querySelector("#scorecard-template-name").focus();
}

function renderPlayScorecardOptions(selectedId = null) {
  const select = document.querySelector("#play-scorecard-select");
  select.replaceChildren();
  const presetOption = node("option", "", "Game preset · 1 round · highest score wins");
  presetOption.value = GAME_PRESET_OPTION;
  select.append(presetOption);

  const templates = scorecardTemplates.filter((item) => item.scorecard?.preset !== "game-default" && isPlayableScorecard(item));
  for (const template of templates) {
    const option = node("option", "", `${template.scorecard?.name || "Scorecard"} · ${template.scorecard?.winner === "lowest" ? "lowest wins" : "highest wins"}`);
    option.value = String(template.scorecard_id);
    select.append(option);
  }

  const preferredId = selectedId ?? defaultScorecardId;
  const selectedTemplate = templates.find((item) => Number(item.scorecard_id) === Number(preferredId));
  select.value = selectedTemplate ? String(selectedTemplate.scorecard_id) : GAME_PRESET_OPTION;
}

function renderGameScorecardDefaultStatus() {
  const status = document.querySelector("#play-game-default-status");
  const setButton = document.querySelector("#set-game-scorecard-default");
  const clearButton = document.querySelector("#clear-game-scorecard-default");
  const selectedTemplate = getSelectedPlayScorecard();
  if (!selectedGame) {
    status.textContent = "Choose a game to view or set its default. Game defaults take precedence over the collection default.";
    setButton.textContent = "Choose a game first";
    setButton.disabled = true;
    clearButton.hidden = true;
    return;
  }

  const gameId = Number(selectedGame.game_id);
  const gameDefaultId = gameScorecardDefaults.get(gameId);
  const gameDefault = scorecardTemplates.find((item) => Number(item.scorecard_id) === gameDefaultId);
  const collectionDefault = scorecardTemplates.find((item) => Number(item.scorecard_id) === defaultScorecardId);
  if (gameDefault) {
    status.textContent = `Default for ${selectedGame.name}: ${gameDefault.scorecard?.name || "Saved scorecard"}.`;
  } else if (collectionDefault) {
    status.textContent = `No game-specific default. Collection default: ${collectionDefault.scorecard?.name || "Saved scorecard"}.`;
  } else {
    status.textContent = "No custom default is set. The one-round, highest-score game preset will be used.";
  }
  clearButton.hidden = !gameDefault;
  const isCurrentDefault = selectedTemplate?.scorecard_id
    && Number(selectedTemplate.scorecard_id) === gameDefaultId;
  setButton.disabled = !selectedTemplate?.scorecard_id || Boolean(isCurrentDefault);
  setButton.textContent = isCurrentDefault
    ? "This is the game's default"
    : selectedTemplate?.scorecard_id
      ? `Set selected template as ${selectedGame.name}'s default`
      : "Choose a saved template to set a game default";
}

function getSelectedPlayScorecard() {
  const value = document.querySelector("#play-scorecard-select").value;
  if (value === GAME_PRESET_OPTION) return { scorecard_id: null, scorecard: GAME_PRESET_TEMPLATE };
  return scorecardTemplates.find((item) => Number(item.scorecard_id) === Number(value)) || null;
}

function renderPlayPlayerOptions() {
  const container = document.querySelector("#play-player-options");
  container.replaceChildren();
  if (!rosterPlayers.length) {
    container.append(node("p", "play-selection-summary", "No players yet. Create a player to add them to this play."));
    return;
  }
  const players = [...rosterPlayers].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  for (const player of players) {
    const label = node("label", "play-player-option");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.name = "play-player";
    checkbox.value = String(player.player_id);
    checkbox.checked = selectedPlayerIds.has(Number(player.player_id));
    label.append(checkbox, node("span", "", player.name));
    container.append(label);
  }
}

function renderPlayGameResults(results) {
  const container = document.querySelector("#play-game-results");
  container.replaceChildren();
  for (const game of results) {
    const button = node("button", "play-game-result");
    button.type = "button";
    button.dataset.selectPlayGame = game.game_id;
    button.setAttribute("role", "option");
    const name = node("span", "", game.name);
    const year = node("span", "play-game-year", game.year_published || "Year unknown");
    button.append(name, year);
    container.append(button);
  }
  container.hidden = results.length === 0;
}

function renderPlayExpansionPicker() {
  const picker = document.querySelector("#play-expansion-picker");
  const options = document.querySelector("#play-expansion-options");
  options.replaceChildren();
  const linkedExpansions = selectedGame
    ? expansionCollectionOptions.filter((game) => expansionBaseGameIdsByExpansionId.get(Number(game.game_id))?.has(Number(selectedGame.game_id)))
    : [];
  picker.hidden = !selectedGame || linkedExpansions.length === 0;
  if (!selectedGame) {
    selectedExpansions = [];
    return;
  }
  const selectedIds = new Set(selectedExpansions.map((item) => Number(item.game_id)));
  for (const game of linkedExpansions) {
    const label = node("label", "play-expansion-option");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = String(game.game_id);
    checkbox.checked = selectedIds.has(Number(game.game_id));
    checkbox.setAttribute("aria-label", `Add ${game.name}`);
    const text = node("span", "play-expansion-option-name", game.name);
    const year = node("span", "play-game-year", game.year_published || "Year unknown");
    label.append(checkbox, text, year);
    options.append(label);
  }
}

async function searchGamesForPlay(query) {
  const container = document.querySelector("#play-game-results");
  const normalized = query.trim();
  const requestId = ++gameSearchRequest;
  if (normalized.length < 2) {
    playGameSearchCache = [];
    renderPlayGameResults([]);
    return;
  }
  if (requestId !== gameSearchRequest || document.querySelector("#play-game-search").value.trim() !== normalized) return;
  playGameSearchCache = baseCollectionGameOptions
    .filter((game) => game.name.toLocaleLowerCase().includes(normalized.toLocaleLowerCase()))
    .slice(0, 20);
  renderPlayGameResults(playGameSearchCache);
  if (!playGameSearchCache.length) {
    container.hidden = false;
    container.append(node("p", "play-selection-summary", "No matching base games in your collection."));
  }
}

function choosePlayGame(game) {
  gameSearchRequest += 1;
  if (game.is_expansion !== false) {
    showPlayFormError("Choose a base game. Expansions must be added to a base game.");
    return;
  }
  if (selectedGame && Number(selectedGame.game_id) !== Number(game.game_id)) {
    scoreValues = {};
    selectedExpansions = [];
    document.querySelector("#play-scorecard-table-wrap").replaceChildren();
    document.querySelector("#play-scoring-area").hidden = true;
  }
  selectedGame = game;
  const summary = document.querySelector("#play-selected-game");
  summary.replaceChildren(node("strong", "", game.name));
  if (game.year_published) summary.append(document.createTextNode(` · ${game.year_published}`));
  summary.hidden = false;
  renderPlayExpansionPicker();
  document.querySelector("#play-game-search").value = "";
  renderPlayGameResults([]);
  const gameDefaultId = gameScorecardDefaults.get(Number(game.game_id));
  const gameDefault = scorecardTemplates.find((item) => Number(item.scorecard_id) === gameDefaultId && isPlayableScorecard(item));
  renderPlayScorecardOptions(gameDefault?.scorecard_id ?? defaultScorecardId);
  renderGameScorecardDefaultStatus();
  document.querySelector("#play-form-error").hidden = true;
}

async function fetchAllPlayRows(makeQuery) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await checked(makeQuery().range(offset, offset + 999));
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

async function loadFateWheelClassifications(games) {
  const classifications = new Map(games.map((game) => [Number(game.game_id), { categories: [], mechanics: [] }]));
  const gameIds = games.map((game) => Number(game.game_id));
  for (let start = 0; start < gameIds.length; start += 100) {
    const batch = gameIds.slice(start, start + 100);
    const [categories, mechanics] = await Promise.all([
      fetchAllPlayRows(() => supabaseClient.from("game_subcategory").select("game_id, subcategory_name").in("game_id", batch).order("game_id").order("subcategory_name")),
      fetchAllPlayRows(() => supabaseClient.from("game_mechanic").select("game_id, mechanic_name").in("game_id", batch).order("game_id").order("mechanic_name")),
    ]);
    for (const row of categories) classifications.get(Number(row.game_id))?.categories.push(row.subcategory_name);
    for (const row of mechanics) classifications.get(Number(row.game_id))?.mechanics.push(row.mechanic_name);
  }
  return classifications;
}

function renderFateWheelFacetOptions(container, values, selectedValues, datasetKey, query) {
  container.replaceChildren();
  const normalized = query.trim().toLocaleLowerCase();
  const matches = values.filter((value) => !normalized || value.toLocaleLowerCase().includes(normalized));
  if (!matches.length) {
    container.append(node("p", "fate-wheel-filter-empty", values.length ? "No matching options." : "No classification data for your games."));
    return;
  }
  for (const value of matches) {
    const label = node("label", "fate-wheel-check-option");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = selectedValues.has(value);
    checkbox.dataset[datasetKey] = value;
    label.append(checkbox, node("span", "", value));
    container.append(label);
  }
}

function renderFateWheelGameOptions(query) {
  const container = document.querySelector("#fate-wheel-game-options");
  container.replaceChildren();
  const normalized = query.trim().toLocaleLowerCase();
  const matches = fateWheelAllGames.filter((game) => !normalized || game.name.toLocaleLowerCase().includes(normalized));
  if (!matches.length) {
    container.append(node("p", "fate-wheel-filter-empty", "No matching games in your collection."));
    return;
  }
  for (const game of matches) {
    const label = node("label", "fate-wheel-check-option");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = fateWheelManualSelection.has(Number(game.game_id));
    checkbox.value = String(game.game_id);
    checkbox.dataset.wheelGame = "true";
    label.append(checkbox, node("span", "", game.name));
    container.append(label);
  }
}

function populateFateWheelFilters() {
  const categories = [...new Set([...fateWheelClassifications.values()].flatMap((game) => game.categories))]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  const mechanics = [...new Set([...fateWheelClassifications.values()].flatMap((game) => game.mechanics))]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  renderFateWheelFacetOptions(document.querySelector("#fate-wheel-category-options"), categories, fateWheelSelectedCategories, "wheelCategory", document.querySelector("#fate-wheel-category-search").value);
  renderFateWheelFacetOptions(document.querySelector("#fate-wheel-mechanic-options"), mechanics, fateWheelSelectedMechanics, "wheelMechanic", document.querySelector("#fate-wheel-mechanic-search").value);
  renderFateWheelGameOptions(document.querySelector("#fate-wheel-game-search").value);
  document.querySelector("#fate-wheel-category-count").textContent = fateWheelSelectedCategories.size ? `${fateWheelSelectedCategories.size} selected` : "Any";
  document.querySelector("#fate-wheel-mechanic-count").textContent = fateWheelSelectedMechanics.size ? `${fateWheelSelectedMechanics.size} selected` : "Any";
  document.querySelector("#fate-wheel-game-count").textContent = fateWheelManualSelection.size ? `${fateWheelManualSelection.size} selected` : "All matching";
}

function updateFateWheelPool() {
  resetFateWheel();
  const playerValue = document.querySelector("#fate-wheel-player-filter").value;
  const playerCount = playerValue === "" ? null : Number(playerValue);
  const timeValue = document.querySelector("#fate-wheel-time-filter").value;
  const maxPlayTime = timeValue === "" ? null : Number(timeValue);
  let pool = fateWheelAllGames.filter((game) =>
    fateWheelManualSelection.size === 0 || fateWheelManualSelection.has(Number(game.game_id)));
  if (playerCount !== null) {
    pool = pool.filter((game) => game.min_players !== null && game.min_players !== undefined
      && game.max_players !== null && game.max_players !== undefined
      && Number(game.min_players) <= playerCount && Number(game.max_players) >= playerCount);
  }
  if (maxPlayTime !== null) {
    pool = pool.filter((game) => {
      const estimatedMinutes = Number(game.community_max_playtime || game.community_min_playtime || game.manufacturer_playtime);
      return Number.isFinite(estimatedMinutes) && estimatedMinutes > 0 && estimatedMinutes <= maxPlayTime;
    });
  }
  if (fateWheelSelectedCategories.size) {
    pool = pool.filter((game) => {
      const categories = fateWheelClassifications.get(Number(game.game_id))?.categories || [];
      return [...fateWheelSelectedCategories].some((category) => categories.includes(category));
    });
  }
  if (fateWheelSelectedMechanics.size) {
    pool = pool.filter((game) => {
      const mechanics = fateWheelClassifications.get(Number(game.game_id))?.mechanics || [];
      return [...fateWheelSelectedMechanics].some((mechanic) => mechanics.includes(mechanic));
    });
  }
  fateWheelGames = pool;
  drawFateWheel();
  const spinButton = document.querySelector("#spin-fate-wheel");
  spinButton.disabled = pool.length === 0;
  document.querySelector("#fate-wheel-picked-game").hidden = true;
  document.querySelector("#fate-wheel-picked-image").removeAttribute("src");
  document.querySelector("#fate-wheel-result").textContent = pool.length
    ? `${pool.length} ${pool.length === 1 ? "game matches" : "games match"} these filters. Click the wheel to spin.`
    : "No games match these filters. Adjust them or choose different games.";
}

function drawFateWheel() {
  const canvas = document.querySelector("#fate-wheel-canvas");
  const context = canvas.getContext("2d");
  const center = canvas.width / 2;
  const radius = center - 12;
  const games = fateWheelGames;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.save();
  context.translate(center, center);
  if (!games.length) {
    context.beginPath();
    context.arc(0, 0, radius, 0, Math.PI * 2);
    context.fillStyle = "#e9e8df";
    context.fill();
    context.fillStyle = "#4f6154";
    context.font = "600 24px Georgia, serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText("No base games yet", 0, 0, radius * 1.5);
    context.restore();
    return;
  }

  const palette = ["#355d49", "#d98a48", "#76927b", "#b75c49", "#496b83", "#c4a75b", "#647b58", "#ad755d"];
  const slice = (Math.PI * 2) / games.length;
  games.forEach((game, index) => {
    const start = -Math.PI / 2 + index * slice;
    const end = start + slice;
    context.beginPath();
    context.moveTo(0, 0);
    context.arc(0, 0, radius, start, end);
    context.closePath();
    context.fillStyle = palette[index % palette.length];
    context.fill();
    context.strokeStyle = "rgba(255,255,255,.88)";
    context.lineWidth = games.length > 80 ? 1 : 2;
    context.stroke();

    const middle = start + slice / 2;
    const labelRadius = radius * 0.64;
    const x = Math.cos(middle) * labelRadius;
    const y = Math.sin(middle) * labelRadius;
    const normalizedAngle = ((middle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const readableRadial = normalizedAngle > Math.PI / 2 && normalizedAngle < Math.PI * 1.5
      ? middle + Math.PI
      : middle;
    const availableWidth = radius * 0.58;
    const fontSize = Math.max(8, Math.min(15, 300 / Math.max(20, games.length)));
    const maxCharacters = Math.max(3, Math.floor(availableWidth / (fontSize * 0.57)));
    const label = game.name.length > maxCharacters
      ? `${game.name.slice(0, Math.max(2, maxCharacters - 1))}…`
      : game.name;
    context.save();
    context.translate(x, y);
    context.rotate(readableRadial);
    context.fillStyle = "#fffdf5";
    context.font = `600 ${fontSize}px Arial, sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.shadowColor = "rgba(0,0,0,.2)";
    context.shadowBlur = 2;
    context.fillText(label, 0, 0, availableWidth);
    context.restore();
  });
  context.beginPath();
  context.arc(0, 0, 31, 0, Math.PI * 2);
  context.fillStyle = "#f8f5ec";
  context.fill();
  context.strokeStyle = "rgba(35,52,40,.28)";
  context.lineWidth = 2;
  context.stroke();
  context.restore();
}

function resetFateWheel() {
  clearTimeout(fateWheelSpinTimer);
  fateWheelIsSpinning = false;
  fateWheelSelectedGame = null;
  const spinButton = document.querySelector("#spin-fate-wheel");
  spinButton.disabled = false;
  spinButton.style.transition = "none";
  spinButton.style.transform = "rotate(0deg)";
  fateWheelRotation = 0;
  document.querySelector("#fate-wheel-choice-actions").hidden = true;
}

function openFateWheel() {
  const dialog = document.querySelector("#fate-wheel-dialog");
  fateWheelAllGames = [...baseCollectionGameOptions];
  const availableIds = new Set(fateWheelAllGames.map((game) => Number(game.game_id)));
  fateWheelManualSelection = new Set([...fateWheelManualSelection].filter((gameId) => availableIds.has(gameId)));
  populateFateWheelFilters();
  resetFateWheel();
  updateFateWheelPool();
  if (!fateWheelAllGames.length) document.querySelector("#fate-wheel-result").textContent = "Your collection does not have any base games yet.";
  dialog.showModal();
}

function showFateWheelPickedGame(game) {
  const image = document.querySelector("#fate-wheel-picked-image");
  const placeholder = document.querySelector("#fate-wheel-picked-placeholder");
  document.querySelector("#fate-wheel-picked-game").hidden = !game;
  image.onerror = null;
  image.removeAttribute("src");
  image.hidden = true;
  placeholder.hidden = false;
  if (!game?.image_url) return;
  image.alt = `${game.name} cover`;
  image.onerror = () => {
    image.hidden = true;
    placeholder.hidden = false;
  };
  image.src = game.image_url;
  image.hidden = false;
  placeholder.hidden = true;
}

function spinFateWheel() {
  if (fateWheelIsSpinning || !fateWheelGames.length) return;
  const spinButton = document.querySelector("#spin-fate-wheel");
  const actions = document.querySelector("#fate-wheel-choice-actions");
  const result = document.querySelector("#fate-wheel-result");
  const chosenIndex = Math.floor(Math.random() * fateWheelGames.length);
  const slice = (Math.PI * 2) / fateWheelGames.length;
  const currentRadians = fateWheelRotation * Math.PI / 180;
  const alignment = ((-(chosenIndex + 0.5) * slice - currentRadians) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
  const spins = 6 + Math.floor(Math.random() * 4);
  const targetRotation = fateWheelRotation + (spins * Math.PI * 2 + alignment) * 180 / Math.PI;
  fateWheelIsSpinning = true;
  fateWheelSelectedGame = null;
  spinButton.disabled = true;
  actions.hidden = true;
  result.textContent = "Spinning…";
  spinButton.style.transition = "transform 5.2s cubic-bezier(.12,.72,.12,1)";
  spinButton.style.transform = `rotate(${targetRotation}deg)`;
  fateWheelRotation = targetRotation;
  fateWheelSpinTimer = setTimeout(() => {
    fateWheelIsSpinning = false;
    fateWheelSelectedGame = fateWheelGames[chosenIndex];
    showFateWheelPickedGame(fateWheelSelectedGame);
    result.textContent = `Fate picked ${fateWheelSelectedGame.name}. Use it for this play?`;
    actions.hidden = false;
    spinButton.disabled = true;
  }, 5300);
}

function collectDraftScores() {
  for (const input of document.querySelectorAll("[data-score-player][data-score-row]")) {
    const playerId = input.dataset.scorePlayer;
    const rowId = input.dataset.scoreRow;
    scoreValues[playerId] ||= {};
    if (input.value === "") delete scoreValues[playerId][rowId];
    else scoreValues[playerId][rowId] = input.value;
  }
}

function ordinal(position) {
  const mod100 = position % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${position}th`;
  const suffix = { 1: "st", 2: "nd", 3: "rd" }[position % 10] || "th";
  return `${position}${suffix}`;
}

function updatePlayStandings(players, rows, winnerRule) {
  const totals = players.map((player) => {
    let total = 0;
    let entered = 0;
    for (const row of rows) {
      const input = document.querySelector(`[data-score-player="${player.player_id}"][data-score-row="${CSS.escape(row.id)}"]`);
      if (input && input.value !== "") {
        total += Number(input.value);
        entered += 1;
      }
    }
    const totalCell = document.querySelector(`[data-player-total="${player.player_id}"]`);
    if (totalCell) totalCell.textContent = entered ? String(total) : "—";
    return { player, total, entered };
  });
  const ordered = [...totals].sort((a, b) => winnerRule === "lowest"
    ? a.total - b.total || a.player.name.localeCompare(b.player.name)
    : b.total - a.total || a.player.name.localeCompare(b.player.name));
  const hasScores = totals.some((item) => item.entered > 0);
  const standings = document.querySelector("#play-standings");
  standings.replaceChildren();
  let previousScore;
  let previousPlace = 0;
  ordered.forEach((item, index) => {
    const place = index > 0 && item.total === previousScore ? previousPlace : index + 1;
    previousScore = item.total;
    previousPlace = place;
    const line = node("li", hasScores && place === 1 ? "play-standing leader" : "play-standing");
    line.append(node("strong", "play-standing-place", hasScores ? ordinal(place) : "—"), node("span", "", item.player.name));
    line.append(node("span", "play-standing-score", item.entered ? String(item.total) : "—"));
    standings.append(line);
    const rank = document.querySelector(`[data-player-rank="${item.player.player_id}"]`);
    if (rank) rank.textContent = hasScores ? ordinal(place) : "—";
  });
}

function renderPlayScoreMatrix() {
  collectDraftScores();
  const area = document.querySelector("#play-scoring-area");
  const template = getSelectedPlayScorecard();
  const players = rosterPlayers.filter((item) => selectedPlayerIds.has(Number(item.player_id)));
  const rows = Array.isArray(template?.scorecard?.rows) ? template.scorecard.rows : [];
  if (!selectedGame || !players.length || !template || !rows.length) {
    area.hidden = true;
    return;
  }

  const rule = template.scorecard.winner === "lowest" ? "lowest" : "highest";
  document.querySelector("#play-scorecard-title").textContent = `${selectedGame.name} · ${template.scorecard.name || "Scorecard"}`;
  document.querySelector("#play-scorecard-rule").textContent = rule === "lowest" ? "Lowest total wins" : "Highest total wins";
  const table = node("table", "play-scorecard-table");
  const thead = node("thead");
  const heading = node("tr");
  heading.append(node("th", "", "Scoring row"));
  for (const player of players) {
    const th = node("th", "play-score-player-heading");
    th.dataset.playerColumn = player.player_id;
    const rank = node("span", "play-player-rank", "—");
    rank.dataset.playerRank = player.player_id;
    th.append(rank);
    th.append(node("span", "", player.name));
    th.setAttribute("scope", "col");
    heading.append(th);
  }
  thead.append(heading);
  const tbody = node("tbody");
  for (const row of rows) {
    const tr = node("tr");
    tr.append(node("th", "", row.name || row.label || "Scoring row"));
    for (const player of players) {
      const td = node("td");
      const input = document.createElement("input");
      input.type = "number";
      input.step = "any";
      input.inputMode = "decimal";
      input.setAttribute("aria-label", `${row.name || "Score"} for ${player.name}`);
      input.dataset.scorePlayer = String(player.player_id);
      input.dataset.scoreRow = String(row.id);
      input.value = scoreValues[String(player.player_id)]?.[String(row.id)] ?? "";
      td.append(input);
      tr.append(td);
    }
    tbody.append(tr);
  }
  const tfoot = node("tfoot");
  const totalRow = node("tr");
  totalRow.append(node("th", "", "Total score"));
  for (const player of players) {
    const cell = node("td", "", "0");
    cell.dataset.playerTotal = player.player_id;
    totalRow.append(cell);
  }
  tfoot.append(totalRow);
  table.append(thead, tbody, tfoot);
  const wrapper = document.querySelector("#play-scorecard-table-wrap");
  wrapper.replaceChildren(table);
  table.addEventListener("input", () => updatePlayStandings(players, rows, rule));
  area.hidden = false;
  updatePlayStandings(players, rows, rule);
}

async function openPlayEditor(play = null) {
  const form = document.querySelector("#play-entry-form");
  selectedGame = play ? gamesById.get(Number(play.game_id)) || null : null;
  selectedExpansions = play ? [...(expansionsByPlayId.get(Number(play.play_id)) || [])] : [];
  selectedPlayerIds = play
    ? new Set((resultsByPlayId.get(Number(play.play_id)) || []).map((item) => Number(item.player_id)))
    : new Set();
  scoreValues = {};
  document.querySelector("#play-scorecard-table-wrap").replaceChildren();
  editingPlayId = play ? Number(play.play_id) : null;
  document.querySelector("#open-fate-wheel").hidden = Boolean(play);
  editingPlayedAt = play?.played_at || null;
  pendingPlayers = [];
  if (play) {
    for (const result of resultsByPlayId.get(Number(play.play_id)) || []) {
      scoreValues[String(result.player_id)] = result.score_breakdown || {};
    }
    document.querySelector("#play-entry-title").textContent = "Edit play";
    document.querySelector("#save-play").textContent = "Update play";
  } else {
    document.querySelector("#play-entry-title").textContent = "Record a play";
    document.querySelector("#save-play").textContent = "Save play";
  }
  renderPlayScorecardOptions(play?.scorecard_id ?? defaultScorecardId);
  renderGameScorecardDefaultStatus();
  renderPlayPlayerOptions();
  const selectedGameSummary = document.querySelector("#play-selected-game");
  selectedGameSummary.hidden = !selectedGame;
  if (selectedGame) {
    selectedGameSummary.replaceChildren(node("strong", "", selectedGame.name));
    if (selectedGame.year_published) selectedGameSummary.append(document.createTextNode(` · ${selectedGame.year_published}`));
  }
  renderPlayExpansionPicker();
  document.querySelector("#play-game-search").value = "";
  renderPlayGameResults([]);
  document.querySelector("#play-form-error").hidden = true;
  document.querySelector("#play-scoring-area").hidden = !play;
  document.querySelector("#plays-list").hidden = true;
  document.querySelector(".plays-panel-heading").hidden = true;
  document.querySelector("#play-message").hidden = true;
  form.hidden = false;
  if (play) renderPlayScoreMatrix();
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function closePlayEditor() {
  document.querySelector("#play-entry-form").hidden = true;
  document.querySelector("#plays-list").hidden = false;
  document.querySelector(".plays-panel-heading").hidden = false;
  if (pendingPlayers.length) {
    const pendingIds = new Set(pendingPlayers.map((player) => Number(player.player_id)));
    rosterPlayers = rosterPlayers.filter((player) => !pendingIds.has(Number(player.player_id)));
    for (const id of pendingIds) selectedPlayerIds.delete(id);
    renderPlayers(rosterPlayers, resultsByPlayerId);
  }
  pendingPlayers = [];
  selectedExpansions = [];
  editingPlayId = null;
  editingPlayedAt = null;
  scoreValues = {};
}

async function addPlayerToPlay() {
  const name = window.prompt("Enter the new player's name:");
  if (name === null || !name.trim()) return;
  const player = { player_id: nextPendingPlayerId--, name: name.trim(), pending: true };
  pendingPlayers.push(player);
  rosterPlayers.push(player);
  selectedPlayerIds.add(Number(player.player_id));
  renderPlayPlayerOptions();
  const message = document.querySelector("#play-form-error");
  message.textContent = `${player.name} will be added when you save this play.`;
  message.classList.remove("error");
  message.hidden = false;
  if (!document.querySelector("#play-scoring-area").hidden) renderPlayScoreMatrix();
}

function showPlayFormError(text) {
  const message = document.querySelector("#play-form-error");
  message.textContent = text;
  message.hidden = false;
}

async function saveCurrentPlay() {
  const template = getSelectedPlayScorecard();
  const templateId = template?.scorecard_id ?? null;
  const players = rosterPlayers.filter((item) => selectedPlayerIds.has(Number(item.player_id)));
  if (!selectedGame) return showPlayFormError("Choose a game first.");
  if (selectedGame.is_expansion !== false) return showPlayFormError("Choose a base game. Expansions must be added to a base game.");
  if (!players.length) return showPlayFormError("Choose at least one player.");
  if (!template) return showPlayFormError("Choose a scorecard template.");
  const rows = Array.isArray(template.scorecard?.rows) ? template.scorecard.rows : [];
  if (!rows.length) return showPlayFormError("The selected scorecard has no scoring rows.");
  collectDraftScores();

  const participants = [];
  for (const player of players) {
    const scores = {};
    for (const row of rows) {
      const value = scoreValues[String(player.player_id)]?.[String(row.id)];
      if (value === undefined || value === "") continue;
      if (!Number.isFinite(Number(value))) return showPlayFormError(`Enter a valid number for ${player.name} in ${row.name || "each score row"}.`);
      scores[String(row.id)] = Number(value);
    }
    const participant = { player_id: Number(player.player_id), scores };
    if (player.pending) participant.new_player_name = player.name;
    participants.push(participant);
  }

  const playIsComplete = participants.every((participant) => Object.keys(participant.scores).length === rows.length);

  const button = document.querySelector("#save-play");
  const buttonLabel = playIsComplete
    ? (editingPlayId ? "Update play" : "Save play")
    : (editingPlayId ? "Save progress" : "Save partial play");
  button.disabled = true;
  button.textContent = editingPlayId ? "Updating…" : "Saving…";
  document.querySelector("#play-form-error").hidden = true;
  try {
    const { error } = await supabaseClient.rpc("save_play_with_expansions", {
      p_play_id: editingPlayId,
      p_game_id: Number(selectedGame.game_id),
      p_scorecard_id: templateId,
      p_played_at: editingPlayedAt || new Date().toISOString(),
      p_participants: participants,
      p_expansion_game_ids: selectedExpansions.map((item) => Number(item.game_id)),
    });
    if (error) throw error;
    const wasEditing = Boolean(editingPlayId);
    closePlayEditor();
    const message = document.querySelector("#play-message");
    try {
      await loadPageData();
      message.textContent = playIsComplete
        ? (wasEditing ? "Play updated." : "Play saved.")
        : "Play saved in progress. Use Edit play to add or finish scores later.";
      message.classList.remove("error");
    } catch (refreshError) {
      message.textContent = `${wasEditing ? "Play updated" : "Play saved"}, but the list could not be refreshed: ${refreshError.message || "try reloading the page."}`;
      message.classList.add("error");
    }
    message.hidden = false;
  } catch (error) {
    showPlayFormError(error.message || "Could not save this play.");
  } finally {
    button.disabled = false;
    button.textContent = buttonLabel;
  }
}

async function loadPageData() {
  const profileResponse = await supabaseClient
    .from("user")
    .select("user_id, username, default_scorecard_id")
    .eq("auth_user_id", appUser.id)
    .maybeSingle();
  if (profileResponse.error) throw profileResponse.error;
  if (!profileResponse.data) throw new Error("Your Game Shelf profile could not be found. Return to the collection and sign in again.");

  const userId = profileResponse.data.user_id;
  profileUserId = userId;
  defaultScorecardId = profileResponse.data.default_scorecard_id === null
    ? null
    : Number(profileResponse.data.default_scorecard_id);
  document.querySelector("#plays-welcome").textContent = `Your play history, players, and scorecards, ${profileResponse.data.username}.`;

  const [plays, players, scorecards, results, collectionGames, playExpansions, expansionBaseGameLinks] = await Promise.all([
    checked(supabaseClient.from("play").select("play_id, game_id, scorecard_id, played_at").eq("user_id", userId).order("played_at", { ascending: false })),
    checked(supabaseClient.from("player").select("player_id, name").eq("user_id", userId).order("name", { ascending: true })),
    checked(supabaseClient.from("scorecard").select("scorecard_id, scorecard, created_at").eq("user_id", userId).order("created_at", { ascending: false })),
    checked(supabaseClient.from("play_player").select("play_id, player_id, score, score_breakdown, is_winner").eq("user_id", userId)),
    checked(supabaseClient.from("user_collection")
      .select("game_id, game:game!inner(game_id, name, year_published, is_expansion, min_players, max_players, manufacturer_playtime, community_min_playtime, community_max_playtime, image_url)")
      .eq("user_id", userId)
      .eq("own", true)
      .order("game_id", { ascending: true })),
    checked(supabaseClient.from("play_expansion").select("play_id, expansion_game_id").eq("user_id", userId)),
    checked(supabaseClient.from("user_expansion_base_game").select("expansion_game_id, base_game_id").eq("user_id", userId)),
  ]);

  collectionGameOptions = collectionGames
    .map((item) => Array.isArray(item.game) ? item.game[0] : item.game)
    .filter((game) => game?.name)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  baseCollectionGameOptions = collectionGameOptions.filter((game) => game.is_expansion === false);
  expansionCollectionOptions = collectionGameOptions.filter((game) => game.is_expansion === true);
  fateWheelClassifications = await loadFateWheelClassifications(baseCollectionGameOptions);
  expansionBaseGameIdsByExpansionId = new Map();
  for (const link of expansionBaseGameLinks) {
    const expansionId = Number(link.expansion_game_id);
    const baseGameIds = expansionBaseGameIdsByExpansionId.get(expansionId) || new Set();
    baseGameIds.add(Number(link.base_game_id));
    expansionBaseGameIdsByExpansionId.set(expansionId, baseGameIds);
  }
  collectionGameIds = new Set(baseCollectionGameOptions.map((game) => Number(game.game_id)));

  const gameDefaults = await checked(supabaseClient.from("user_game_scorecard_default")
    .select("game_id, scorecard_id")
    .eq("user_id", userId));

  rosterPlayers = players;
  scorecardTemplates = scorecards;
  gameScorecardDefaults = new Map(gameDefaults.map((item) => [Number(item.game_id), Number(item.scorecard_id)]));
  playsById = new Map(plays.map((play) => [Number(play.play_id), play]));

  const gameIds = [...new Set([
    ...plays.map((play) => Number(play.game_id)),
    ...playExpansions.map((item) => Number(item.expansion_game_id)),
  ])];
  const games = gameIds.length
    ? await checked(supabaseClient.from("game").select("game_id, name, year_published, is_expansion").in("game_id", gameIds))
    : [];

  gamesById = new Map(games.map((game) => [Number(game.game_id), game]));
  expansionsByPlayId = new Map();
  for (const item of playExpansions) {
    const playId = Number(item.play_id);
    const expansion = gamesById.get(Number(item.expansion_game_id));
    if (!expansion) continue;
    if (!expansionsByPlayId.has(playId)) expansionsByPlayId.set(playId, []);
    expansionsByPlayId.get(playId).push(expansion);
  }
  const playersById = new Map(players.map((player) => [Number(player.player_id), player]));
  const scorecardsById = new Map(scorecards.map((scorecard) => [Number(scorecard.scorecard_id), scorecard]));
  resultsByPlayId = new Map();
  resultsByPlayerId = new Map();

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

  renderPlays(plays, gamesById, playersById, resultsByPlayId, scorecardsById, expansionsByPlayId);
  renderPlayers(players, resultsByPlayerId);
  renderScorecards(scorecards);
}

async function openRequestedCollectionGamePlay() {
  const params = new URLSearchParams(window.location.search);
  const gameId = Number(params.get("recordGameId"));
  if (!Number.isSafeInteger(gameId) || gameId <= 0) return;
  window.history.replaceState({}, "", window.location.pathname);
  const playsView = viewOptions.find((option) => option.dataset.playsView === "panel-plays");
  if (playsView) activateView(playsView);
  if (!collectionGameIds.has(gameId)) {
    const message = document.querySelector("#play-message");
    message.textContent = "That game is not in your collection. Add it before recording a play.";
    message.classList.add("error");
    message.hidden = false;
    return;
  }
  const { data: game, error } = await supabaseClient.from("game")
    .select("game_id, name, year_published, is_expansion")
    .eq("game_id", gameId)
    .maybeSingle();
  if (error) throw error;
  if (!game) throw new Error("Could not load that game from your collection.");
  if (game.is_expansion !== false) {
    const message = document.querySelector("#play-message");
    message.textContent = "Expansions cannot be played on their own. Choose a base game and add expansions to it.";
    message.classList.add("error");
    message.hidden = false;
    return;
  }
  await openPlayEditor();
  choosePlayGame(game);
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

document.querySelector("#create-scorecard-template").addEventListener("click", openScorecardTemplateForm);
document.querySelector("#cancel-scorecard-template").addEventListener("click", () => {
  document.querySelector("#scorecard-template-form").hidden = true;
});
document.querySelector("#scorecard-row-count").addEventListener("input", (event) => {
  const countInput = event.currentTarget;
  const count = Number(countInput.value);
  if (!Number.isInteger(count) || count < 1 || count > 20) return;
  const previousNames = [...document.querySelectorAll('[name="score-row-name"]')].map((input) => input.value);
  renderScorecardRowInputs(count, previousNames);
});
document.querySelector("#scorecard-template-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.querySelector("#save-scorecard-template");
  const message = document.querySelector("#scorecards-message");
  const templateName = document.querySelector("#scorecard-template-name").value.trim();
  const rows = [...document.querySelectorAll('[name="score-row-name"]')].map((input) => input.value.trim());
  const count = Number(document.querySelector("#scorecard-row-count").value);
  const duplicateNames = rows.map((name) => name.toLocaleLowerCase()).filter((name, index, all) => all.indexOf(name) !== index);
  if (!templateName || !Number.isInteger(count) || count < 1 || count > 20 || rows.length !== count || rows.some((name) => !name)) {
    message.textContent = "Enter a template name and a name for every scoring row.";
    message.classList.add("error");
    message.hidden = false;
    return;
  }
  if (duplicateNames.length) {
    message.textContent = "Each scoring row needs a unique name.";
    message.classList.add("error");
    message.hidden = false;
    return;
  }

  button.disabled = true;
  button.textContent = "Saving…";
  message.hidden = true;
  message.classList.remove("error");
  try {
    const definition = {
      type: "template",
      name: templateName,
      rows: rows.map((name, index) => ({ id: `row-${index + 1}`, name })),
      winner: document.querySelector("#scorecard-winner-rule").value,
    };
    const { error } = await supabaseClient.from("scorecard").insert({
      user_id: profileUserId,
      scorecard: definition,
    });
    if (error) throw error;
    form.reset();
    form.hidden = true;
    await loadPageData();
    message.textContent = `Scorecard template “${templateName}” was saved.`;
    message.hidden = false;
  } catch (error) {
    message.textContent = error.message || "Could not save the scorecard template.";
    message.classList.add("error");
    message.hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = "Save template";
  }
});

document.querySelector("#use-game-preset-default").addEventListener("click", async () => {
  const message = document.querySelector("#scorecards-message");
  const { error } = await supabaseClient.from("user")
    .update({ default_scorecard_id: null })
    .eq("user_id", profileUserId);
  if (error) {
    message.textContent = error.message || "Could not change the default scorecard.";
    message.classList.add("error");
  } else {
    defaultScorecardId = null;
    renderScorecards(scorecardTemplates);
    message.textContent = "New plays will use the game preset unless you choose another scorecard.";
    message.classList.remove("error");
  }
  message.hidden = false;
});

document.querySelector("#scorecards-list").addEventListener("click", async (event) => {
  const setForGameButton = event.target.closest("[data-set-game-default-scorecard]");
  if (setForGameButton) {
    openGameDefaultDialog(setForGameButton.dataset.setGameDefaultScorecard);
    return;
  }
  const button = event.target.closest("[data-set-default-scorecard]");
  if (!button) return;
  const id = Number(button.dataset.setDefaultScorecard);
  const message = document.querySelector("#scorecards-message");
  button.disabled = true;
  const { error } = await supabaseClient.from("user")
    .update({ default_scorecard_id: id })
    .eq("user_id", profileUserId);
  if (error) {
    button.disabled = false;
    message.textContent = error.message || "Could not set the default scorecard.";
    message.classList.add("error");
  } else {
    defaultScorecardId = id;
    renderScorecards(scorecardTemplates);
    message.textContent = "Default scorecard updated.";
    message.classList.remove("error");
  }
  message.hidden = false;
});

document.querySelector("#close-game-default-dialog").addEventListener("click", () => {
  document.querySelector("#game-default-dialog").close();
});
document.querySelector("#cancel-game-default-dialog").addEventListener("click", () => {
  document.querySelector("#game-default-dialog").close();
});
document.querySelector("#game-default-game-search").addEventListener("input", (event) => {
  renderGameDefaultGameResults(event.currentTarget.value);
});
document.querySelector("#game-default-game-results").addEventListener("click", (event) => {
  const option = event.target.closest("[data-select-game-default-game]");
  if (!option) return;
  selectedGameDefaultGame = collectionGameOptions.find((game) => Number(game.game_id) === Number(option.dataset.selectGameDefaultGame)) || null;
  renderGameDefaultGameResults(document.querySelector("#game-default-game-search").value);
  updateGameDefaultDialogStatus();
});
document.querySelector("#save-game-default-in-dialog").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (!selectedGameDefaultGame || !selectedGameDefaultTemplateId) return;
  button.disabled = true;
  try {
    const { error } = await supabaseClient.from("user_game_scorecard_default").upsert({
      user_id: profileUserId,
      game_id: Number(selectedGameDefaultGame.game_id),
      scorecard_id: Number(selectedGameDefaultTemplateId),
    }, { onConflict: "user_id,game_id" });
    if (error) throw error;
    gameScorecardDefaults.set(Number(selectedGameDefaultGame.game_id), Number(selectedGameDefaultTemplateId));
    renderScorecards(scorecardTemplates);
    const message = document.querySelector("#scorecards-message");
    const template = scorecardTemplates.find((item) => Number(item.scorecard_id) === Number(selectedGameDefaultTemplateId));
    message.textContent = `${template?.scorecard?.name || "Scorecard"} is now the default for ${selectedGameDefaultGame.name}.`;
    message.classList.remove("error");
    message.hidden = false;
    document.querySelector("#game-default-dialog").close();
  } catch (error) {
    const status = document.querySelector("#game-default-current-status");
    status.textContent = error.message || "Could not set this game's default scorecard.";
    status.classList.add("error");
  } finally {
    if (document.querySelector("#game-default-dialog").open) updateGameDefaultDialogStatus();
    else button.disabled = false;
  }
});
document.querySelector("#clear-game-default-in-dialog").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (!selectedGameDefaultGame) return;
  button.disabled = true;
  try {
    const { error } = await supabaseClient.from("user_game_scorecard_default")
      .delete()
      .eq("user_id", profileUserId)
      .eq("game_id", Number(selectedGameDefaultGame.game_id));
    if (error) throw error;
    gameScorecardDefaults.delete(Number(selectedGameDefaultGame.game_id));
    renderScorecards(scorecardTemplates);
    document.querySelector("#scorecards-message").textContent = `Cleared the game-specific default for ${selectedGameDefaultGame.name}.`;
    document.querySelector("#scorecards-message").classList.remove("error");
    document.querySelector("#scorecards-message").hidden = false;
    updateGameDefaultDialogStatus();
  } catch (error) {
    const status = document.querySelector("#game-default-current-status");
    status.textContent = error.message || "Could not clear this game's default scorecard.";
    status.classList.add("error");
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#begin-play").addEventListener("click", async () => {
  try {
    await openPlayEditor();
  } catch (error) {
    const message = document.querySelector("#play-message");
    message.textContent = error.message || "Could not prepare a new play.";
    message.classList.add("error");
    message.hidden = false;
  }
});
document.querySelector("#cancel-play-entry").addEventListener("click", closePlayEditor);
document.querySelector("#play-game-search").addEventListener("input", (event) => {
  clearTimeout(gameSearchTimer);
  const query = event.currentTarget.value;
  gameSearchTimer = setTimeout(() => void searchGamesForPlay(query), 250);
});
document.querySelector("#play-game-results").addEventListener("click", (event) => {
  const button = event.target.closest("[data-select-play-game]");
  if (!button) return;
  const game = playGameSearchCache.find((item) => Number(item.game_id) === Number(button.dataset.selectPlayGame));
  if (game) choosePlayGame(game);
});
document.querySelector("#open-fate-wheel").addEventListener("click", openFateWheel);
document.querySelector("#spin-fate-wheel").addEventListener("click", spinFateWheel);
for (const selector of ["#fate-wheel-player-filter", "#fate-wheel-time-filter"]) {
  document.querySelector(selector).addEventListener("input", updateFateWheelPool);
}
document.querySelector("#fate-wheel-category-search").addEventListener("input", (event) => {
  const values = [...new Set([...fateWheelClassifications.values()].flatMap((game) => game.categories))]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  renderFateWheelFacetOptions(document.querySelector("#fate-wheel-category-options"), values, fateWheelSelectedCategories, "wheelCategory", event.currentTarget.value);
});
document.querySelector("#fate-wheel-mechanic-search").addEventListener("input", (event) => {
  const values = [...new Set([...fateWheelClassifications.values()].flatMap((game) => game.mechanics))]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  renderFateWheelFacetOptions(document.querySelector("#fate-wheel-mechanic-options"), values, fateWheelSelectedMechanics, "wheelMechanic", event.currentTarget.value);
});
document.querySelector("#fate-wheel-game-search").addEventListener("input", (event) => {
  renderFateWheelGameOptions(event.currentTarget.value);
});
document.querySelector("#fate-wheel-category-options").addEventListener("change", (event) => {
  const checkbox = event.target.closest("[data-wheel-category]");
  if (!checkbox) return;
  if (checkbox.checked) fateWheelSelectedCategories.add(checkbox.dataset.wheelCategory);
  else fateWheelSelectedCategories.delete(checkbox.dataset.wheelCategory);
  populateFateWheelFilters();
  updateFateWheelPool();
});
document.querySelector("#fate-wheel-mechanic-options").addEventListener("change", (event) => {
  const checkbox = event.target.closest("[data-wheel-mechanic]");
  if (!checkbox) return;
  if (checkbox.checked) fateWheelSelectedMechanics.add(checkbox.dataset.wheelMechanic);
  else fateWheelSelectedMechanics.delete(checkbox.dataset.wheelMechanic);
  populateFateWheelFilters();
  updateFateWheelPool();
});
document.querySelector("#fate-wheel-game-options").addEventListener("change", (event) => {
  const checkbox = event.target.closest("[data-wheel-game]");
  if (!checkbox) return;
  const gameId = Number(checkbox.value);
  if (checkbox.checked) fateWheelManualSelection.add(gameId);
  else fateWheelManualSelection.delete(gameId);
  populateFateWheelFilters();
  updateFateWheelPool();
});
document.querySelector("#close-fate-wheel").addEventListener("click", () => {
  document.querySelector("#fate-wheel-dialog").close();
});
document.querySelector("#reject-fate-game").addEventListener("click", () => {
  fateWheelSelectedGame = null;
  showFateWheelPickedGame(null);
  document.querySelector("#fate-wheel-choice-actions").hidden = true;
  document.querySelector("#spin-fate-wheel").disabled = false;
  document.querySelector("#fate-wheel-result").textContent = "No game selected. Click the wheel to spin again.";
});
document.querySelector("#accept-fate-game").addEventListener("click", () => {
  const game = fateWheelSelectedGame;
  if (!game) return;
  document.querySelector("#fate-wheel-dialog").close();
  choosePlayGame(game);
});
document.querySelector("#fate-wheel-dialog").addEventListener("close", resetFateWheel);
document.querySelector("#play-expansion-options").addEventListener("change", (event) => {
  const checkbox = event.target.closest('input[type="checkbox"]');
  if (!checkbox) return;
  const gameId = Number(checkbox.value);
  const expansion = expansionCollectionOptions.find((item) => Number(item.game_id) === gameId);
  if (!expansion) return;
  if (checkbox.checked) {
    if (!selectedExpansions.some((item) => Number(item.game_id) === gameId)) selectedExpansions.push(expansion);
  } else {
    selectedExpansions = selectedExpansions.filter((item) => Number(item.game_id) !== gameId);
  }
  selectedExpansions.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
});
document.querySelector("#play-player-options").addEventListener("change", (event) => {
  const checkbox = event.target.closest('input[name="play-player"]');
  if (!checkbox) return;
  const id = Number(checkbox.value);
  if (checkbox.checked) selectedPlayerIds.add(id);
  else selectedPlayerIds.delete(id);
  if (!document.querySelector("#play-scoring-area").hidden) renderPlayScoreMatrix();
});
document.querySelector("#play-add-player").addEventListener("click", () => void addPlayerToPlay());
document.querySelector("#play-scorecard-select").addEventListener("change", () => {
  renderGameScorecardDefaultStatus();
  scoreValues = {};
  if (!document.querySelector("#play-scoring-area").hidden) {
    document.querySelector("#play-scorecard-table-wrap").replaceChildren();
    renderPlayScoreMatrix();
  }
});
document.querySelector("#set-game-scorecard-default").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const template = getSelectedPlayScorecard();
  if (!selectedGame || !template?.scorecard_id) return;
  button.disabled = true;
  const { error } = await supabaseClient.from("user_game_scorecard_default").upsert({
    user_id: profileUserId,
    game_id: Number(selectedGame.game_id),
    scorecard_id: Number(template.scorecard_id),
  }, { onConflict: "user_id,game_id" });
  if (error) {
    showPlayFormError(error.message || "Could not set this game's default scorecard.");
  } else {
    gameScorecardDefaults.set(Number(selectedGame.game_id), Number(template.scorecard_id));
    document.querySelector("#play-form-error").hidden = true;
  }
  renderGameScorecardDefaultStatus();
});
document.querySelector("#clear-game-scorecard-default").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (!selectedGame) return;
  button.disabled = true;
  const { error } = await supabaseClient.from("user_game_scorecard_default")
    .delete()
    .eq("user_id", profileUserId)
    .eq("game_id", Number(selectedGame.game_id));
  if (error) {
    showPlayFormError(error.message || "Could not clear this game's default scorecard.");
  } else {
    gameScorecardDefaults.delete(Number(selectedGame.game_id));
    if (!editingPlayId) {
      const fallback = scorecardTemplates.find((item) => Number(item.scorecard_id) === Number(defaultScorecardId) && isPlayableScorecard(item));
      renderPlayScorecardOptions(fallback?.scorecard_id ?? null);
      if (!document.querySelector("#play-scoring-area").hidden) renderPlayScoreMatrix();
    }
    document.querySelector("#play-form-error").hidden = true;
  }
  renderGameScorecardDefaultStatus();
});
document.querySelector("#build-play-scorecard").addEventListener("click", () => {
  document.querySelector("#play-form-error").hidden = true;
  if (!selectedGame) return showPlayFormError("Choose a game first.");
  if (!selectedPlayerIds.size) return showPlayFormError("Choose at least one player.");
  renderPlayScoreMatrix();
  document.querySelector("#play-scoring-area").scrollIntoView({ behavior: "smooth", block: "start" });
});
document.querySelector("#save-play").addEventListener("click", () => void saveCurrentPlay());
document.querySelector("#plays-list").addEventListener("click", async (event) => {
  const deleteButton = event.target.closest("[data-delete-play]");
  if (deleteButton) {
    const playId = Number(deleteButton.dataset.deletePlay);
    const play = playsById.get(playId);
    if (!play) return;
    const gameName = gamesById.get(Number(play.game_id))?.name || "this game";
    const shouldDelete = window.confirm(`Delete the ${formatDate(play.played_at)} play of ${gameName}? Its player scores will also be deleted.`);
    if (!shouldDelete) return;

    const message = document.querySelector("#play-message");
    deleteButton.disabled = true;
    deleteButton.textContent = "Deleting…";
    let deleted = false;
    try {
      const { error } = await supabaseClient.from("play")
        .delete()
        .eq("user_id", profileUserId)
        .eq("play_id", playId);
      if (error) throw error;
      deleted = true;
      await loadPageData();
      message.textContent = "Play deleted.";
      message.classList.remove("error");
      message.hidden = false;
    } catch (error) {
      message.textContent = deleted
        ? `Play deleted, but the list could not be refreshed: ${error.message || "reload the page to see the update."}`
        : error.message || "Could not delete this play.";
      message.classList.add("error");
      message.hidden = false;
      if (deleteButton.isConnected) {
        deleteButton.disabled = false;
        deleteButton.textContent = "Delete";
      }
    }
    return;
  }

  const editButton = event.target.closest("[data-edit-play]");
  if (!editButton) return;
  const play = playsById.get(Number(editButton.dataset.editPlay));
  if (play) void openPlayEditor(play).catch((error) => {
    const message = document.querySelector("#play-message");
    message.textContent = error.message || "Could not open this play.";
    message.classList.add("error");
    message.hidden = false;
  });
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
    await openRequestedCollectionGamePlay();
  } catch (error) {
    loadingMessage.hidden = true;
    errorMessage.textContent = error.message || "Could not load your play records.";
    errorMessage.hidden = false;
  }
})();
