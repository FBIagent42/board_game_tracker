const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

const BGG_HOT_URL = "https://boardgamegeek.com/xmlapi2/hot?type=boardgame";
const RESEND_URL = "https://api.resend.com/emails";
const RESEND_BATCH_SIZE = 100;

type XmlNode = {
  name: string;
  attributes: Record<string, string>;
  children: XmlNode[];
  text: string;
};

type HotGame = { id: number; rank: number; name: string; year: string | null };
type Subscription = { user_id: number; email: string; last_sent_on: string | null };

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function getServiceKey(): string {
  const keysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keysRaw) {
    try {
      const keys = JSON.parse(keysRaw);
      if (keys.default) return keys.default;
    } catch {
      // Fall through to the legacy key.
    }
  }
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!legacy) throw new Error("Supabase service secret is unavailable.");
  return legacy;
}

function serviceHeaders(extra: Record<string, string> = {}) {
  const serviceKey = getServiceKey();
  const headers: Record<string, string> = { apikey: serviceKey, ...extra };
  if (serviceKey.startsWith("eyJ")) headers.Authorization = `Bearer ${serviceKey}`;
  return headers;
}

function isServiceRoleJwt(request: Request): boolean {
  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.replace(/^Bearer\s+/i, "");
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  try {
    const encoded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(encoded + "=".repeat((4 - encoded.length % 4) % 4)));
    return payload.role === "service_role";
  } catch {
    return false;
  }
}

function decodeXml(value: string): string {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, name: string) => {
    const normalized = name.toLowerCase();
    if (normalized === "amp") return "&";
    if (normalized === "lt") return "<";
    if (normalized === "gt") return ">";
    if (normalized === "quot") return '"';
    if (normalized === "apos") return "'";
    const codePoint = normalized.startsWith("#x")
      ? Number.parseInt(normalized.slice(2), 16)
      : Number.parseInt(normalized.slice(1), 10);
    try {
      return String.fromCodePoint(codePoint);
    } catch {
      return entity;
    }
  });
}

function parseXml(xmlText: string): XmlNode {
  const root: XmlNode = { name: "#document", attributes: {}, children: [], text: "" };
  const stack = [root];
  const tokens = xmlText.match(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[^>]+>|[^<]+/g) ?? [];

  for (const token of tokens) {
    if (token.startsWith("<!--") || token.startsWith("<?") || /^<!DOCTYPE\b/i.test(token)) continue;
    if (token.startsWith("<![CDATA[")) {
      stack[stack.length - 1].text += token.slice(9, -3);
      continue;
    }
    if (token.startsWith("</")) {
      const closingName = token.slice(2, -1).trim();
      const node = stack.pop();
      if (!node || node === root || node.name !== closingName) throw new Error("BGG returned invalid XML.");
      stack[stack.length - 1].text += node.text;
      continue;
    }
    if (token.startsWith("<")) {
      const match = token.match(/^<([\w:.-]+)([\s\S]*?)\/?>(?:\s*)$/);
      if (!match) throw new Error("BGG returned invalid XML.");
      const [, name, rawAttributes] = match;
      const attributes: Record<string, string> = {};
      const attributePattern = /([\w:.-]+)\s*=\s*("[^"]*"|'[^']*')/g;
      for (const attribute of rawAttributes.matchAll(attributePattern)) {
        attributes[attribute[1]] = decodeXml(attribute[2].slice(1, -1));
      }
      const node: XmlNode = { name, attributes, children: [], text: "" };
      stack[stack.length - 1].children.push(node);
      if (!/\/>$/.test(token)) stack.push(node);
      continue;
    }
    stack[stack.length - 1].text += decodeXml(token);
  }
  if (stack.length !== 1) throw new Error("BGG returned invalid XML.");
  return root;
}

function child(node: XmlNode, name: string): XmlNode | undefined {
  return node.children.find((candidate) => candidate.name === name);
}

function parseHotGames(xml: string): HotGame[] {
  const items = child(parseXml(xml), "items");
  if (!items) throw new Error("BGG returned an invalid hotness list.");
  return items.children.filter((item) => item.name === "item").flatMap((item, index) => {
    const id = Number(item.attributes.id);
    if (!Number.isSafeInteger(id) || id <= 0) return [];
    const name = child(item, "name")?.attributes.value || `Board game ${id}`;
    const year = child(item, "yearpublished")?.attributes.value || null;
    const parsedRank = Number(item.attributes.rank);
    return [{ id, rank: Number.isInteger(parsedRank) && parsedRank > 0 ? parsedRank : index + 1, name, year }];
  }).slice(0, 10);
}

async function fetchHotGames(apiKey: string): Promise<HotGame[]> {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const response = await fetch(BGG_HOT_URL, {
      headers: { Authorization: `Bearer ${apiKey}`, "User-Agent": "GameShelf/1.0" },
    });
    if (response.status === 202 || [429, 500, 502, 503, 504].includes(response.status)) {
      if (attempt === 5) throw new Error(`BGG hotness was unavailable after ${attempt} attempts.`);
      await new Promise((resolve) => setTimeout(resolve, Math.max(5000, Number(response.headers.get("Retry-After") || 0) * 1000)));
      continue;
    }
    if (!response.ok) throw new Error(`BGG returned HTTP ${response.status} for hotness.`);
    const games = parseHotGames(await response.text());
    if (!games.length) throw new Error("BGG returned no hot board games.");
    return games;
  }
  throw new Error("BGG hotness could not be loaded.");
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] || character);
}

function makeEmailContent(games: HotGame[], dateLabel: string): { html: string; text: string } {
  const rows = games.map((game) => {
    const title = escapeHtml(game.name);
    const year = game.year ? ` (${escapeHtml(game.year)})` : "";
    const link = `https://boardgamegeek.com/boardgame/${game.id}`;
    return `<li style="padding:8px 0"><strong>#${game.rank}.</strong> <a href="${link}" style="color:#355d49">${title}</a>${year}</li>`;
  }).join("");
  const plainList = games.map((game) => `#${game.rank}. ${game.name}${game.year ? ` (${game.year})` : ""} — https://boardgamegeek.com/boardgame/${game.id}`).join("\n");
  const manageUrl = "https://fbiagent42.github.io/board_game_tracker/collection.html";
  return {
    html: `<div style="font-family:Arial,sans-serif;color:#242a27;max-width:600px;margin:auto"><p style="color:#355d49;font-size:12px;font-weight:bold;letter-spacing:2px">GAME SHELF · DAILY DIGEST</p><h1 style="font-size:26px">Today’s BGG Hotness</h1><p style="color:#717a74">Top 10 hot board games · ${escapeHtml(dateLabel)}</p><ol style="padding-left:22px">${rows}</ol><p style="margin-top:28px;padding-top:16px;border-top:1px solid #e4e4dc;font-size:12px;color:#717a74"><a href="${manageUrl}" style="color:#355d49">Manage your email preferences</a><br/>Powered by <a href="https://boardgamegeek.com/hotness" style="color:#355d49">BoardGameGeek</a>.</p></div>`,
    text: `Game Shelf — Daily BGG Hotness\nTop 10 hot board games · ${dateLabel}\n\n${plainList}\n\nManage your email preferences: ${manageUrl}\nPowered by BoardGameGeek: https://boardgamegeek.com/hotness`,
  };
}

async function loadSubscriptions(): Promise<Subscription[]> {
  const subscriptions: Subscription[] = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const query = new URLSearchParams({
      select: "user_id,email,last_sent_on",
      order: "user_id.asc",
      limit: String(pageSize),
      offset: String(offset),
    });
    const response = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/bgg_hotness_subscriptions?${query}`, {
      headers: serviceHeaders(),
    });
    if (!response.ok) throw new Error(`Could not load subscriptions (HTTP ${response.status}).`);
    const page: Subscription[] = await response.json();
    subscriptions.push(...page);
    if (page.length < pageSize) return subscriptions;
  }
}

function makeEmail(email: string, games: HotGame[], dateLabel: string, fromEmail: string) {
  const content = makeEmailContent(games, dateLabel);
  return {
    from: fromEmail,
    to: [email],
    subject: `Today’s BGG Hotness — ${dateLabel}`,
    html: content.html,
    text: content.text,
  };
}

async function sendEmailBatch(emails: Record<string, unknown>[], date: string, userIds: number[]): Promise<void> {
  const resendKey = Deno.env.get("RESEND_API_KEY");
  const fromEmail = Deno.env.get("RESEND_FROM_EMAIL");
  if (!resendKey || !fromEmail) throw new Error("RESEND_API_KEY and RESEND_FROM_EMAIL must be configured.");
  const response = await fetch(`${RESEND_URL}/batch`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": await makeBatchIdempotencyKey(date, userIds),
    },
    body: JSON.stringify(emails.map((email) => ({ ...email, from: fromEmail }))),
  });
  if (!response.ok) throw new Error(`Email provider returned HTTP ${response.status}.`);
}

async function makeBatchIdempotencyKey(date: string, userIds: number[]): Promise<string> {
  const data = new TextEncoder().encode(`${date}:${userIds.join(",")}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `bgg-hotness-${hash}`;
}

async function markSent(userIds: number[], date: string): Promise<void> {
  const query = new URLSearchParams({ user_id: `in.(${userIds.join(",")})` });
  const response = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/bgg_hotness_subscriptions?${query}`, {
    method: "PATCH",
    headers: serviceHeaders({ "Content-Type": "application/json", Prefer: "return=minimal" }),
    body: JSON.stringify({ last_sent_on: date }),
  });
  if (!response.ok) throw new Error(`Could not record delivery for a subscriber batch (HTTP ${response.status}).`);
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Use POST." }, 405);
  if (!isServiceRoleJwt(request)) return jsonResponse({ error: "A service-role request is required." }, 403);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
  const bggKey = Deno.env.get("BGG_KEY");
  if (!supabaseUrl || !bggKey) return jsonResponse({ error: "Supabase URL or BGG_KEY is missing from function secrets." }, 500);

  try {
    const today = new Date().toISOString().slice(0, 10);
    const subscribers = await loadSubscriptions();
    const due = subscribers.filter((subscriber) => subscriber.last_sent_on !== today);
    if (!due.length) return jsonResponse({ sent: 0, skipped: subscribers.length, date: today });

    const games = await fetchHotGames(bggKey);
    const fromEmail = Deno.env.get("RESEND_FROM_EMAIL");
    if (!Deno.env.get("RESEND_API_KEY") || !fromEmail) {
      throw new Error("RESEND_API_KEY and RESEND_FROM_EMAIL must be configured.");
    }
    let sent = 0;
    for (let offset = 0; offset < due.length; offset += RESEND_BATCH_SIZE) {
      const batch = due.slice(offset, offset + RESEND_BATCH_SIZE);
      const emails = batch.map((subscriber) => makeEmail(subscriber.email, games, today, fromEmail));
      const userIds = batch.map((subscriber) => subscriber.user_id);
      await sendEmailBatch(emails, today, userIds);
      await markSent(userIds, today);
      sent += batch.length;
    }
    return jsonResponse({ sent, skipped: subscribers.length - due.length, date: today });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown digest error.";
    console.error("BGG hotness digest failed:", detail);
    return jsonResponse({ error: detail }, 502);
  }
});
