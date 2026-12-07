import { createBgStatsExportFile, createBgStatsUrl, createBgStatsPlay, validateBgStatsPlays } from "./bgstats.ts";
import { DEFAULT_HANAB_BASE_URL, getHanabGame, getHanabGames, getHanabHistory, HanabRequestError, type HanabGameSummary } from "./hanab.ts";
import { createQrSvg } from "./qr.ts";

const GAME_PATH = /^\/import\/(\d+)$/u;
const EXPORT_DATA_PATH = /^\/export\/data\/(\d+)$/u;
const SHARE_PATH = /^\/share\/([a-f0-9-]+)$/u;
const HISTORY_DATA_PATH = "/history/data";
type WorkerEnv = { readonly SHARE_KV: KVNamespace };
const HISTORY_PAGE_SIZE = 100;
const MAX_EXPORT_GAMES = 1000;
const EXPORT_BATCH_SIZE = 40;
const MAX_SHARE_BYTES = 20 * 1024 * 1024;
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
const HANAB_BASE_URL_COOKIE = "hanab_base_url";
const HANAB_BASE_URL_MAX_AGE = 31_536_000;

function normalizeHanabBaseUrl(value: string): string | undefined {
  try {
    const url = new URL(value.trim());
    if (!/^https?:$/u.test(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
      return undefined;
    }
    return url.origin;
  } catch {
    return undefined;
  }
}

function cookieValue(request: Request, name: string): string | undefined {
  const cookies = request.headers.get("cookie")?.split(";") ?? [];
  for (const cookie of cookies) {
    const separator = cookie.indexOf("=");
    if (separator < 0 || cookie.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(cookie.slice(separator + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function configuredHanabBaseUrl(request: Request): string {
  return normalizeHanabBaseUrl(cookieValue(request, HANAB_BASE_URL_COOKIE) ?? "") ?? DEFAULT_HANAB_BASE_URL;
}

function settingsPage(baseUrl: string, error?: string): Response {
  return page(`<main>
  ${siteBrand()}
  <section class="card">
    <h1>Hanab server</h1>
    <p>Choose the Hanab Live server used for imports and history.</p>
    ${error === undefined ? "" : `<p class="error">${escapeHtml(error)}</p>`}
    <form action="/settings" method="post">
      <label for="base-url">Hanab Live URL</label>
      <div class="input-row">
        <input id="base-url" name="baseUrl" type="url" value="${escapeHtml(baseUrl)}" placeholder="https://hanab.live" required>
        <button type="submit">Save</button>
      </div>
      <p class="hint">Use the public URL of a Hanab Live-compatible server, for example https://hanab.live.</p>
    </form>
    <p class="hint service-hint"><a class="plain-link" href="/">Back to import</a></p>
  </section>
</main>`, "Hanab server settings");
}

function normalizeSinceDate(value: string | null): string | undefined {
  const since = value?.trim() ?? "";
  if (since.length === 0) return undefined;
  if (!DATE_ONLY_PATTERN.test(since)) return undefined;

  const date = new Date(`${since}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== since
    ? undefined
    : since;
}

function jsonError(message: string, status: number): Response {
  return Response.json({ error: message }, { status });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function safeJson(value: unknown): string {
  const json = JSON.stringify(value);
  if (json === undefined) throw new Error("Unable to serialize page data.");
  return json
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026");
}

export function createExportFilename(date = new Date()): string {
  const timestamp = date.toISOString().slice(0, 19).replaceAll(/[-:]/gu, "").replace("T", "-");
  return `hanab-live-plays-${timestamp}.bgsplay`;
}

const SITE_NAME = "Hanab → BG Stats";
const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#1e6b5a"/><path d="M26 35 42 19M30 18h12v12" fill="none" stroke="#fffaf0" stroke-linecap="round" stroke-linejoin="round" stroke-width="7"/><g fill="none" stroke="#c62828" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="43" r="5.5" opacity=".55" stroke-width="2"/><path d="M18 43 14 34M18 43 20 31M18 43 25 34M18 43 30 37M18 43 29 44M18 43 26 49M18 43 23 54M18 43 17 52M18 43 12 51M18 43 8 47M18 43 7 42M18 43 10 37" stroke-width="3"/><path d="M10 34 8 30M26 30 25 26M31 35 34 32M32 47 36 49M28 54 30 57M10 53 8 57" stroke-width="2"/></g><circle cx="18" cy="43" r="2.5" fill="#fffaf0"/></svg>`;

function favicon(): Response {
  return new Response(FAVICON_SVG, {
    headers: { "content-type": "image/svg+xml; charset=UTF-8", "cache-control": "public, max-age=86400" },
  });
}

function siteBrand(): string {
  return `<a class="brand" href="/" aria-label="${SITE_NAME} — home"><img class="brand-mark" src="/favicon.svg" alt="" aria-hidden="true" width="30" height="30"> ${SITE_NAME}</a>`;
}

const LOCALE_SCRIPT = `<script>
(() => {
  const translations = {
    fr: {
      "home": "accueil", "Import a game": "Importer une partie", "Enter a Hanab Live game number to generate a BG Stats QR code.": "Entrez le numéro d’une partie Hanab Live pour générer un QR code BG Stats.", "Game number": "Numéro de partie", "Show QR code": "Afficher le QR", "The QR code will contain the game data, ready to import.": "Le QR code contiendra les données de la partie, prêtes à importer.", "Import multiple games": "Importer plusieurs parties", "Your Hanab Live username": "Votre pseudo Hanab Live", "View history": "Voir l’historique", "Select the games to import into BG Stats.": "Sélectionnez ensuite les parties à importer dans BG Stats.", "Download everything": "Tout télécharger", "Hanab Live username": "Pseudo Hanab Live", "Since": "Depuis le", "Download all games": "Télécharger toutes les parties", "Leave the date empty to include your entire history.": "Laissez la date vide pour inclure tout l’historique.", "Import games from": "Pour importer les parties", "into the": "dans l’application", "Your latest games": "Vos dernières parties", "No games found for this username.": "Aucune partie trouvée pour ce pseudo.", "Select all": "Tout sélectionner", "Download all": "Tout télécharger", "Export selection": "Exporter la sélection", "game selected.": "partie sélectionnée.", "games selected.": "parties sélectionnées.", "Deselect all": "Tout désélectionner", "Scan to import": "Scannez pour importer", "is ready in BG Stats.": "est prête dans BG Stats.", "Open BG Stats on your phone, then scan this code.": "Ouvrez BG Stats sur votre téléphone puis scannez ce code.", "Open directly in BG Stats": "Ouvrir directement dans BG Stats", "Preparing export": "Préparation de l’export", "Preparing": "Préparation de", "games…": "parties…", "Export failed.": "L’export a échoué.", "Invalid number": "Numéro invalide", "Enter a game number containing digits only.": "Saisissez un numéro de partie composé uniquement de chiffres.", "Invalid username": "Pseudo invalide", "History unavailable": "Historique indisponible", "No game selected": "Aucune partie sélectionnée", "Select at least one game to import.": "Sélectionnez au moins une partie à importer.", "Expired link": "Lien expiré", "This share link is no longer available.": "Ce lien de partage n’est plus disponible.", "Select games": "Sélectionner des parties", "Hanab server": "Serveur Hanab", "Choose the Hanab Live server used for imports and history.": "Choisissez le serveur Hanab Live utilisé pour les imports et l’historique.", "Hanab Live URL": "URL Hanab Live", "Save": "Enregistrer", "Back to import": "Retour à l’import", "Configure server": "Configurer le serveur", "Score:": "Score :", "Duration:": "Durée :", "Players:": "Joueurs :", "End:": "Fin :", "Unknown players": "Joueurs inconnus", "Unknown duration": "Durée inconnue", "Normal": "Normale", "Strikeout": "Strikeout", "Timeout": "Temps écoulé", "Terminated by player": "Abandon par un joueur", "Speedrun failed": "Échec du speedrun", "Idle timeout": "Inactivité", "Character softlock": "Blocage de personnage", "All or Nothing failed": "Échec All or Nothing", "All or Nothing softlock": "Blocage All or Nothing", "Terminated by vote": "Arrêt par vote"
    }
  };
  window.applyLocale = () => {
    const requested = [...(navigator.languages || []), navigator.language || ""];
    const locale = requested.map((value) => value.toLowerCase().split("-")[0]).find((value) => value === "fr") || "en";
    document.documentElement.lang = locale;
    if (locale !== "fr") return;
    const dictionary = translations.fr;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((node) => {
      const key = node.nodeValue?.trim();
      if (!key || !dictionary[key]) return;
      node.nodeValue = node.nodeValue.replace(key, dictionary[key]);
    });
    document.title = dictionary[document.title] || document.title;
    document.querySelectorAll("[aria-label], [placeholder]").forEach((element) => {
      for (const attribute of ["aria-label", "placeholder"]) {
        const value = element.getAttribute(attribute);
        if (value && dictionary[value]) element.setAttribute(attribute, dictionary[value]);
      }
    });
  };
  window.applyLocale();
})();
</script>`;

function page(content: string, title = SITE_NAME): Response {
  return new Response(
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#f5f0e8">
    <link rel="icon" href="/favicon.svg" type="image/svg+xml">
    <title>${escapeHtml(title)}</title>
    <style>
      :root { color-scheme: light; font-family: Inter, ui-sans-serif, system-ui, sans-serif; background: #f5f0e8; color: #18212b; }
      * { box-sizing: border-box; }
      body { min-height: 100svh; margin: 0; display: grid; place-items: center; padding: 24px; background: radial-gradient(circle at 15% 10%, #fffaf0 0, transparent 32rem), #f5f0e8; }
      main { width: min(100%, 1080px); }
      main:not(.history-page) { width: min(100%, 680px); }
      .brand { display: inline-flex; align-items: center; gap: 10px; margin-bottom: 28px; color: #526170; font-size: .8rem; font-weight: 750; letter-spacing: .12em; text-decoration: none; text-transform: uppercase; }
      .brand:hover { color: #1e6b5a; }
      .brand-mark { display: block; width: 30px; height: 30px; flex: 0 0 30px; border-radius: 9px; }
      .card { padding: clamp(28px, 7vw, 48px); border: 1px solid #e4dbce; border-radius: 24px; background: rgba(255, 252, 246, .86); box-shadow: 0 18px 60px rgba(63, 48, 28, .1); }
      h1 { max-width: 10ch; margin: 0 0 14px; color: #162c3d; font-size: clamp(2.2rem, 8vw, 3.5rem); line-height: .98; letter-spacing: -.055em; }
      p { margin: 0; color: #66717a; line-height: 1.55; }
      form { margin-top: 30px; }
      label, .form-label { display: block; margin-bottom: 9px; color: #34414b; font-size: .9rem; font-weight: 700; }
      .input-row { display: flex; gap: 10px; }
      .field { min-width: 0; flex: 1; }
      .field input { width: 100%; }
      .field label { margin-bottom: 7px; font-size: .78rem; }
      input { min-width: 0; flex: 1; padding: 14px 16px; border: 1px solid #cfc6b9; border-radius: 12px; background: #fffdf9; color: #18212b; font: inherit; font-size: 1.05rem; outline: none; }
      input:focus-visible { border-color: #1e6b5a; box-shadow: 0 0 0 4px rgba(30, 107, 90, .15); }
      button { padding: 14px 18px; border: 0; border-radius: 12px; background: #1e6b5a; color: white; font: inherit; font-weight: 750; cursor: pointer; }
      button:hover { background: #175747; }
      button.secondary-button { border: 1px solid #cfc6b9; background: transparent; color: #1e6b5a; }
      button.secondary-button:hover { background: #edf4f0; }
      button:focus-visible, a:focus-visible { outline: 3px solid #e1a44c; outline-offset: 3px; }
      .hint { margin-top: 12px; font-size: .8rem; }
      .service-hint { margin-top: 28px; padding-top: 24px; border-top: 1px solid #e4dbce; }
      .qr-card { text-align: center; }
      .qr-card h1 { max-width: none; font-size: clamp(2rem, 7vw, 3rem); }
      .qr-frame { display: inline-block; margin: 28px 0 18px; padding: 16px; border: 1px solid #e4dbce; border-radius: 18px; background: white; }
      .qr { display: block; width: min(100%, 280px); height: auto; aspect-ratio: 1; }
      .qr svg { display: block; width: 100%; height: auto; }
      .game-id { margin-top: 8px; color: #1e6b5a; font-weight: 800; }
      .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 16px; margin-top: 24px; font-size: .9rem; }
      a { color: #1e6b5a; font-weight: 750; }
      .error { margin-top: 24px; padding: 13px 15px; border-radius: 12px; background: #fff0eb; color: #a33d2e; font-size: .9rem; }
      .secondary-form { margin-top: 28px; padding-top: 24px; border-top: 1px solid #e4dbce; }
      .plain-link { color: #0000ee; font-weight: 400; text-decoration: underline; }
      .history-page { width: min(100%, 1080px); }
      .history-card { width: 100%; }
      .history-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; margin-bottom: 24px; }
      .history-header > div { min-width: 0; flex: 1; }
      .history-header h1 { max-width: none; margin-bottom: 0; font-size: clamp(2rem, 6vw, 3rem); }
      .history-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; }
      .game-row { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) 72px; align-items: center; gap: 14px; padding: 14px; border: 1px solid #e4dbce; border-radius: 14px; background: #fffdf9; color: #162c3d; cursor: pointer; transition: border-color .15s ease, background-color .15s ease, color .15s ease; }
      .game-row:hover { border-color: #1e6b5a; }
      .game-row:has(input:focus-visible) { outline: 3px solid #e1a44c; outline-offset: 3px; }
      .game-row:has(input:checked) { border-color: #175747; background: #1e6b5a; color: #fff; }
      .game-row input { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; }
      .game-info { display: block; min-width: 0; }
      .game-title { display: block; color: #162c3d; font-weight: 800; line-height: 1.35; }
      .game-meta { display: grid; gap: 2px; margin-top: 5px; color: #66717a; font-size: .83rem; line-height: 1.4; }
      .game-meta-line { min-width: 0; }
      .game-label { color: #526170; font-weight: 700; }
      .game-score { width: 72px; color: #1e6b5a; font-size: 1.15rem; font-weight: 800; text-align: right; white-space: nowrap; }
      .game-row:has(input:checked) .game-title, .game-row:has(input:checked) .game-meta, .game-row:has(input:checked) .game-score { color: #fff; }
      .game-row:has(input:checked) .game-label { color: #d9eee7; }
      .history-actions { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 20px; }
      .history-action-buttons { display: flex; flex-wrap: wrap; gap: 10px; }
      .selection-count { color: #66717a; font-size: .85rem; }
      @media (min-width: 800px) { .history-list { gap: 12px; } }
      @media (max-width: 540px) { .history-header { align-items: start; flex-direction: column; } .game-row { grid-template-columns: minmax(0, 1fr) auto; } .game-score { grid-column: auto; } .history-actions { align-items: stretch; flex-direction: column; } }
      @media (max-width: 430px) { .input-row { flex-direction: column; } button { width: 100%; } }
    </style>
  </head>
  <body>${content}${LOCALE_SCRIPT}</body>
</html>`,
    { headers: { "content-type": "text/html; charset=UTF-8" } },
  );
}

function homePage(baseUrl: string): Response {
  return page(`<main>
  ${siteBrand()}
  <section class="card">
    <h1>Import a game</h1>
    <p>Enter a Hanab Live game number to generate a BG Stats QR code.</p>
    <form action="/import" method="get">
      <label for="game-id">Game number</label>
      <div class="input-row">
        <input id="game-id" name="gameId" type="text" inputmode="numeric" pattern="[0-9]+" placeholder="ex. 123456" required autofocus>
        <button type="submit">Show QR code</button>
      </div>
      <p class="hint">The QR code will contain the game data, ready to import.</p>
    </form>
    <form class="secondary-form" action="/history" method="get">
      <label for="username">Import multiple games</label>
      <div class="input-row">
        <input id="username" name="username" type="text" autocomplete="username" placeholder="Your Hanab Live username" required>
        <button type="submit">View history</button>
      </div>
      <p class="hint">Select the games to import into BG Stats.</p>
    </form>
    <form class="secondary-form" action="/export" method="get">
      <input type="hidden" name="all" value="1">
      <p class="form-label">Download everything</p>
      <div class="input-row">
        <div class="field"><label for="username-all">Hanab Live username</label><input id="username-all" name="username" type="text" autocomplete="username" placeholder="Your username" required></div>
        <div class="field"><label for="since-all">Since</label><input id="since-all" name="since" type="date" aria-describedby="since-hint"></div>
        <button type="submit">Download all games</button>
      </div>
      <p id="since-hint" class="hint">Leave the date empty to include your entire history.</p>
    </form>
    <p class="hint service-hint">Import games from <a class="plain-link" href="${escapeHtml(baseUrl)}">${escapeHtml(baseUrl)}</a> into the <a class="plain-link" href="https://www.bgstatsapp.com/">BG Stats</a> app · <a class="plain-link" href="/settings">Configure server</a></p>
  </section>
</main>`);
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("en-GB", { dateStyle: "short", timeStyle: "short", timeZone: "UTC" }).format(date);
}

function formatDuration(startedAt: string, finishedAt: string): string {
  const durationMs = new Date(finishedAt).getTime() - new Date(startedAt).getTime();
  if (!Number.isFinite(durationMs) || durationMs <= 0) return "Unknown duration";
  const totalMinutes = Math.max(1, Math.round(durationMs / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours === 0 ? `${minutes} min` : `${hours} h ${String(minutes).padStart(2, "0")} min`;
}

function formatEndCondition(endCondition: string): string {
  switch (endCondition) {
    case "normal": return "Normal";
    case "strikeout": return "Strikeout";
    case "timeout": return "Timeout";
    case "terminatedByPlayer": return "Terminated by player";
    case "speedrunFail": return "Speedrun failed";
    case "idleTimeout": return "Idle timeout";
    case "characterSoftlock": return "Character softlock";
    case "allOrNothingFail": return "All or Nothing failed";
    case "allOrNothingSoftlock": return "All or Nothing softlock";
    case "terminatedByVote": return "Terminated by vote";
    default: return endCondition;
  }
}

export function historyPage(username: string, games: readonly HanabGameSummary[]): Response {
  const rows = games.map((game) => `<li>
    <label class="game-row">
    <input id="game-${game.gameId}" name="gameId" value="${game.gameId}" type="checkbox" form="export-form" aria-label="Select game ${game.gameId}">
    <span class="game-info"><span class="game-title">Game #${game.gameId}</span><span class="game-meta"><span class="game-meta-line">${escapeHtml(game.options.variantName ?? `Variant ${game.options.variantId}`)} · ${escapeHtml(formatDate(game.startedAt))}</span><span class="game-meta-line"><span class="game-label">Players:</span> ${escapeHtml(game.playerNames?.join(" · ") ?? "Unknown players")}</span><span class="game-meta-line"><span class="game-label">Duration:</span> ${escapeHtml(formatDuration(game.startedAt, game.finishedAt))} · <span class="game-label">End:</span> ${escapeHtml(formatEndCondition(game.endCondition))}</span></span></span>
    <span class="game-score"><span class="game-label">Score:</span> ${game.score}/${game.options.maxScore ?? "?"}</span>
    </label>
  </li>`).join("");
  return page(`<main class="history-page">
  ${siteBrand()}
  <section class="card history-card">
    <div class="history-header"><div><h1>Your latest games</h1><p>${escapeHtml(username)} · ${games.length} game${games.length > 1 ? "s" : ""} found</p></div></div>
    ${games.length === 0 ? '<p>No games found for this username.</p>' : `<form id="export-form" action="/export" method="get"><input type="hidden" name="username" value="${escapeHtml(username)}"><div class="history-actions"><span id="selection-count" class="selection-count">0 games selected.</span><div class="history-action-buttons"><button id="select-all" class="secondary-button" type="button">Select all</button><button class="secondary-button" name="all" value="1" type="submit">Download all</button><button type="submit">Export selection</button></div></div><ul class="history-list">${rows}</ul></form><script>
      const checkboxes = [...document.querySelectorAll('#export-form input[type="checkbox"]')];
      const selectAllButton = document.getElementById('select-all');
      const selectionCount = document.getElementById('selection-count');
      const updateSelection = () => {
        const selected = checkboxes.filter((checkbox) => checkbox.checked).length;
        selectionCount.textContent = selected + ' game' + (selected === 1 ? '' : 's') + ' selected.';
        selectAllButton.textContent = selected === checkboxes.length ? 'Deselect all' : 'Select all';
      };
      selectAllButton.addEventListener('click', () => {
        const shouldSelect = checkboxes.some((checkbox) => !checkbox.checked);
        checkboxes.forEach((checkbox) => { checkbox.checked = shouldSelect; });
        updateSelection();
      });
      checkboxes.forEach((checkbox) => checkbox.addEventListener('change', updateSelection));
    </script>`}
  </section>
</main>`, "Select games");
}

export function importPage(gameId: number, bgStatsUrl: string): Response {
  const qrSvg = createQrSvg(bgStatsUrl);
  return page(`<main>
  ${siteBrand()}
  <section class="card qr-card">
    <h1>Scan to import</h1>
    <p>Game <span class="game-id">#${gameId}</span> is ready in BG Stats.</p>
    <div class="qr-frame">
      <div class="qr" role="img" aria-label="QR code to import game ${gameId} into BG Stats">${qrSvg}</div>
    </div>
    <p>Open BG Stats on your phone, then scan this code.</p>
    <div class="actions"><a href="${escapeHtml(bgStatsUrl)}">Open directly in BG Stats</a></div>
  </section>
</main>`, "Import into BG Stats");
}

export function bulkExportPage(
  gameIds: readonly number[],
  username?: string,
  loadAll = false,
  since?: string,
): Response {
  return page(`<main>
  ${siteBrand()}
  <section class="card">
    <h1>Preparing export</h1>
    <p id="export-status">Preparing ${gameIds.length} games…</p>
    <p id="export-error" class="error" hidden></p>
  </section>
</main><script>
  let gameIds = ${safeJson(gameIds)};
  const username = ${safeJson(username ?? "")};
  const since = ${safeJson(since ?? "")};
  const loadAll = ${String(loadAll)};
  const status = document.getElementById("export-status");
  const errorBox = document.getElementById("export-error");

  async function getHistoryPage(offset) {
    const historyUrl = new URL("/history/data", window.location.origin);
    historyUrl.searchParams.set("username", username);
    historyUrl.searchParams.set("offset", String(offset));
    const response = await fetch(historyUrl);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "History unavailable.");
    return payload.games;
  }

  function isOnOrAfterSince(game) {
    return since.length === 0 || game.startedAt >= since + "T00:00:00.000Z";
  }

  async function loadAllGameIds() {
    const allGameIds = [];
    let offset = 0;
    while (true) {
      status.textContent = "Loading history… " + allGameIds.length + " games found";
      const games = await getHistoryPage(offset);
      allGameIds.push(...games.filter(isOnOrAfterSince).map((game) => game.gameId));
      historyGames.push(...games);
      if (games.length < ${HISTORY_PAGE_SIZE}) return [...new Set(allGameIds)];
      offset += games.length;
    }
  }

  const historyGames = [];

  async function loadSelectedHistory() {
    if (historyGames.length > 0) return;
    historyGames.push(...await getHistoryPage(0));
  }

  function resultPage(gameCount, downloadUrl, qrSvg) {
    document.body.innerHTML = \`<main>${siteBrand()}\n      <section class="card qr-card"><h1>Scan to import</h1><p><span class="game-id">\${gameCount} games</span> are ready in BG Stats.</p>
      <div class="qr-frame"><div class="qr" role="img" aria-label="QR code to import \${gameCount} games into BG Stats">\${qrSvg}</div></div>
      <p>Scan the code to download the file, then open it with BG Stats.</p><div class="actions"><a href="\${downloadUrl}">Download the BG Stats file</a></div></section></main>\`;
    window.applyLocale?.();
  }

  (async () => {
    try {
      if (loadAll) gameIds = await loadAllGameIds();
      if (gameIds.length === 0) throw new Error("No games found in this history.");
      await loadSelectedHistory();
      const plays = [];
      for (let start = 0; start < gameIds.length; start += ${EXPORT_BATCH_SIZE}) {
        const batchGameIds = gameIds.slice(start, start + ${EXPORT_BATCH_SIZE});
        status.textContent = "Preparing " + Math.min(start + batchGameIds.length, gameIds.length) + "/" + gameIds.length + " games…";
        const exportResponse = await fetch("/export/data", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ gameIds: batchGameIds, summaries: historyGames }) });
        const exportPayload = await exportResponse.json();
        if (!exportResponse.ok) throw new Error(exportPayload.error || "Export unavailable.");
        plays.push(...exportPayload.plays);
      }
      const shareResponse = await fetch("/share", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(plays) });
      const sharePayload = await shareResponse.json();
      if (!shareResponse.ok) throw new Error(sharePayload.error || "Unable to create the share link.");
      resultPage(plays.length, sharePayload.shareUrl, sharePayload.qrSvg);
    } catch (error) {
      errorBox.hidden = false;
      errorBox.textContent = error instanceof Error ? error.message : "Export unavailable.";
      status.textContent = "Export failed.";
    }
  })();
</script>`, "Export games");
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "GET") {
      if (request.method === "POST" && url.pathname === "/settings") {
        const form = await request.formData();
        const baseUrl = normalizeHanabBaseUrl(String(form.get("baseUrl") ?? ""));
        if (baseUrl === undefined) {
          return settingsPage(String(form.get("baseUrl") ?? ""), "Enter an http(s) URL without a path, query, or credentials.");
        }
        return new Response(null, {
          status: 303,
          headers: {
            location: "/",
            "set-cookie": `${HANAB_BASE_URL_COOKIE}=${encodeURIComponent(baseUrl)}; Max-Age=${HANAB_BASE_URL_MAX_AGE}; Path=/; SameSite=Lax`,
          },
        });
      }
      if (request.method === "POST" && url.pathname === "/share") {
        const contentLength = request.headers.get("content-length");
        if (contentLength !== null && (!/^\d+$/u.test(contentLength) || Number(contentLength) > MAX_SHARE_BYTES)) {
          return jsonError("The export is too large to share.", 413);
        }
        let plays: unknown;
        try {
          plays = await request.json();
        } catch {
          return jsonError("Invalid export file.", 400);
        }
        if (!validateBgStatsPlays(plays)) {
          return jsonError("Invalid export file.", 400);
        }
        const exportFile = createBgStatsExportFile(plays);
        if (new TextEncoder().encode(exportFile).byteLength > MAX_SHARE_BYTES) {
          return jsonError("The export is too large to share.", 413);
        }
        const shareId = crypto.randomUUID();
        await env.SHARE_KV.put(`share/${shareId}`, exportFile, {
          expirationTtl: 86_400,
        });
        const shareUrl = new URL(`/share/${shareId}`, url);
        const shareUrlString = shareUrl.toString();
        return Response.json({ shareUrl: shareUrlString, qrSvg: createQrSvg(shareUrlString) });
      }
      if (request.method === "POST" && url.pathname === "/export/data") {
        let payload: { gameIds?: unknown; summaries?: unknown };
        try {
          payload = await request.json() as typeof payload;
        } catch {
          return jsonError("Invalid export request.", 400);
        }
        if (!Array.isArray(payload.gameIds) || !Array.isArray(payload.summaries) || payload.gameIds.length === 0 || payload.gameIds.length > EXPORT_BATCH_SIZE) {
          return jsonError("Invalid export request.", 400);
        }
        const gameIds = [...new Set(payload.gameIds)].filter((gameId): gameId is number => typeof gameId === "number" && Number.isSafeInteger(gameId) && gameId >= 0);
        const summaries = payload.summaries as HanabGameSummary[];
        if (gameIds.length !== payload.gameIds.length || summaries.some((summary) => typeof summary?.gameId !== "number")) {
          return jsonError("Invalid export request.", 400);
        }
        try {
          const games = await getHanabGames(gameIds, summaries, configuredHanabBaseUrl(request));
          return Response.json({ plays: games.map(({ gameId, replay, summary }) => createBgStatsPlay(gameId, replay, summary)) });
        } catch (error) {
          const message = error instanceof Error ? error.message : "Export unavailable.";
          const status = error instanceof HanabRequestError && error.status === 429 ? 429 : 502;
          const headers = error instanceof HanabRequestError && error.retryAfterSeconds !== undefined
            ? { "retry-after": String(error.retryAfterSeconds) }
            : undefined;
          return new Response(JSON.stringify({ error: message }), { status, headers: { "content-type": "application/json", ...headers } });
        }
      }
      return jsonError("Only GET is supported.", 405);
    }
    if (url.pathname === "/health") {
      return Response.json({ ok: true });
    }

    if (url.pathname === "/favicon.svg") {
      return favicon();
    }

    if (url.pathname === "/") {
      return homePage(configuredHanabBaseUrl(request));
    }

    if (url.pathname === "/settings") {
      return settingsPage(configuredHanabBaseUrl(request));
    }

    if (url.pathname === "/import") {
      const gameId = url.searchParams.get("gameId");
      if (gameId !== null && /^\d+$/u.test(gameId)) {
        return Response.redirect(new URL(`/import/${gameId}`, url).toString(), 303);
      }
      return page(`<main>${siteBrand()}<section class="card"><h1>Invalid number</h1><p class="error">Enter a game number containing digits only.</p></section></main>`, "Invalid number");
    }

    if (url.pathname === HISTORY_DATA_PATH) {
      const username = url.searchParams.get("username")?.trim() ?? "";
      const offsetValue = url.searchParams.get("offset") ?? "0";
      const offset = Number(offsetValue);
      if (username.length === 0 || username.length > 100 || !Number.isSafeInteger(offset) || offset < 0) {
        return jsonError("Invalid history parameters.", 400);
      }
      try {
        return Response.json({ games: await getHanabHistory(username, offset, HISTORY_PAGE_SIZE, configuredHanabBaseUrl(request)) });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to load history.";
        return jsonError(message, 502);
      }
    }

    if (url.pathname === "/history") {
      const username = url.searchParams.get("username")?.trim() ?? "";
      if (username.length === 0 || username.length > 100) {
        return page(`<main>${siteBrand()}<section class="card"><h1>Invalid username</h1><p class="error">Enter a valid Hanab Live username.</p></section></main>`, "Invalid username");
      }
      try {
        return historyPage(username, await getHanabHistory(username, 0, HISTORY_PAGE_SIZE, configuredHanabBaseUrl(request)));
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to load history.";
        return page(`<main>${siteBrand()}<section class="card"><h1>History unavailable</h1><p class="error">${escapeHtml(message)}</p></section></main>`, "History unavailable");
      }
    }

    if (url.pathname === "/export") {
      if (url.searchParams.get("all") === "1") {
        const username = url.searchParams.get("username")?.trim() ?? "";
        const sinceParam = url.searchParams.get("since");
        const since = normalizeSinceDate(sinceParam);
        if (username.length === 0 || username.length > 100) {
          return jsonError("Invalid username.", 400);
        }
        if (sinceParam !== null && sinceParam.trim().length > 0 && since === undefined) {
          return jsonError("Invalid start date.", 400);
        }
        return bulkExportPage([], username, true, since);
      }
      const gameIds = [...new Set(url.searchParams.getAll("gameId"))].filter((id) => /^\d+$/u.test(id)).slice(0, MAX_EXPORT_GAMES).map(Number);
      if (gameIds.length === 0) {
        return page(`<main>${siteBrand()}<section class="card"><h1>No game selected</h1><p class="error">Select at least one game to import.</p></section></main>`, "No selection");
      }
      return bulkExportPage(gameIds);
    }

    const exportDataMatch = EXPORT_DATA_PATH.exec(url.pathname);
    if (exportDataMatch !== null) {
      const gameId = Number(exportDataMatch[1]);
      try {
        const { replay, summary } = await getHanabGame(gameId, configuredHanabBaseUrl(request));
        return Response.json(createBgStatsPlay(gameId, replay, summary), {
          headers: { "cache-control": "private, max-age=300" },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Export unavailable.";
        return jsonError(message, 502);
      }
    }

    const shareMatch = SHARE_PATH.exec(url.pathname);
    if (shareMatch !== null) {
      const shareFile = await env.SHARE_KV.get(`share/${shareMatch[1]}`, {
        type: "arrayBuffer",
        cacheTtl: 30,
      });
      if (shareFile === null) {
        return page(`<main>${siteBrand()}<section class="card"><h1>Expired link</h1><p class="error">This share link is no longer available.</p></section></main>`, "Expired link");
      }
      return new Response(shareFile, {
        headers: {
          "cache-control": "private, max-age=3600",
          "content-disposition": `attachment; filename="${createExportFilename()}"`,
          "content-type": "application/octet-stream",
        },
      });
    }

    const match = GAME_PATH.exec(url.pathname);
    if (match === null) {
      return jsonError("Use /import/{gameId}.", 404);
    }

    const gameId = Number(match[1]);
    try {
      const { replay, summary } = await getHanabGame(gameId, configuredHanabBaseUrl(request));
      return importPage(gameId, createBgStatsUrl(gameId, replay, summary));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Import failed.";
      return jsonError(message, 502);
    }
  },
} satisfies ExportedHandler<WorkerEnv>;
