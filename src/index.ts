import { createBgStatsExportFile, createBgStatsUrl, createBgStatsPlay, type BgStatsPlay } from "./bgstats.ts";
import { getHanabGame, getHanabHistory, type HanabGameSummary } from "./hanab.ts";

const GAME_PATH = /^\/import\/(\d+)$/u;
const EXPORT_DATA_PATH = /^\/export\/data\/(\d+)$/u;
const SHARE_PATH = /^\/share\/([a-f0-9-]+)$/u;
const HISTORY_DATA_PATH = "/history/data";
const QR_CODE_BASE_URL = "https://api.qrserver.com/v1/create-qr-code/";
type WorkerEnv = { readonly SHARE_KV: KVNamespace };
const HISTORY_PAGE_SIZE = 100;
const MAX_SHARE_BYTES = 20 * 1024 * 1024;
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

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
  return `<a class="brand" href="/" aria-label="${SITE_NAME} — accueil"><img class="brand-mark" src="/favicon.svg" alt="" aria-hidden="true" width="30" height="30"> ${SITE_NAME}</a>`;
}

function page(content: string, title = SITE_NAME): Response {
  return new Response(
    `<!doctype html>
<html lang="fr">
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
      .game-meta { display: block; margin-top: 3px; color: #66717a; font-size: .83rem; line-height: 1.4; }
      .game-score { width: 72px; color: #1e6b5a; font-size: 1.15rem; font-weight: 800; text-align: right; white-space: nowrap; }
      .game-row:has(input:checked) .game-title, .game-row:has(input:checked) .game-meta, .game-row:has(input:checked) .game-score { color: #fff; }
      .history-actions { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 20px; }
      .history-action-buttons { display: flex; flex-wrap: wrap; gap: 10px; }
      .selection-count { color: #66717a; font-size: .85rem; }
      @media (min-width: 800px) { .history-list { gap: 12px; } }
      @media (max-width: 540px) { .history-header { align-items: start; flex-direction: column; } .game-row { grid-template-columns: minmax(0, 1fr) auto; } .game-score { grid-column: auto; } .history-actions { align-items: stretch; flex-direction: column; } }
      @media (max-width: 430px) { .input-row { flex-direction: column; } button { width: 100%; } }
    </style>
  </head>
  <body>${content}</body>
</html>`,
    { headers: { "content-type": "text/html; charset=UTF-8" } },
  );
}

function homePage(): Response {
  return page(`<main>
  ${siteBrand()}
  <section class="card">
    <h1>Importer une partie</h1>
    <p>Entrez le numéro d’une partie Hanab Live pour générer un QR code BG Stats.</p>
    <form action="/import" method="get">
      <label for="game-id">Numéro de partie</label>
      <div class="input-row">
        <input id="game-id" name="gameId" type="text" inputmode="numeric" pattern="[0-9]+" placeholder="ex. 123456" required autofocus>
        <button type="submit">Afficher le QR</button>
      </div>
      <p class="hint">Le QR code contiendra les données de la partie, prêtes à importer.</p>
    </form>
    <form class="secondary-form" action="/history" method="get">
      <label for="username">Importer plusieurs parties</label>
      <div class="input-row">
        <input id="username" name="username" type="text" autocomplete="username" placeholder="Votre pseudo Hanab Live" required>
        <button type="submit">Voir l’historique</button>
      </div>
      <p class="hint">Sélectionnez ensuite les parties à importer dans BG Stats.</p>
    </form>
    <form class="secondary-form" action="/export" method="get">
      <input type="hidden" name="all" value="1">
      <p class="form-label">Tout télécharger</p>
      <div class="input-row">
        <div class="field"><label for="username-all">Pseudo Hanab Live</label><input id="username-all" name="username" type="text" autocomplete="username" placeholder="Votre pseudo" required></div>
        <div class="field"><label for="since-all">Depuis le</label><input id="since-all" name="since" type="date" aria-describedby="since-hint"></div>
        <button type="submit">Télécharger toutes les parties</button>
      </div>
      <p id="since-hint" class="hint">Laissez la date vide pour inclure tout l’historique.</p>
    </form>
    <p class="hint service-hint">Pour importer les parties <a class="plain-link" href="https://hanab.live">hanab.live</a> dans l'application <a class="plain-link" href="https://www.bgstatsapp.com/">BG Stats</a></p>
  </section>
</main>`);
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "UTC" }).format(date);
}

function historyPage(username: string, games: readonly HanabGameSummary[]): Response {
  const rows = games.map((game) => `<li>
    <label class="game-row">
    <input id="game-${game.gameId}" name="gameId" value="${game.gameId}" type="checkbox" form="export-form" aria-label="Sélectionner la partie ${game.gameId}">
    <span class="game-info"><span class="game-title">Partie #${game.gameId}</span><span class="game-meta">${escapeHtml(game.options.variantName ?? `Variante ${game.options.variantId}`)} · ${escapeHtml(game.playerNames?.join(" · ") ?? "Joueurs inconnus")}<br>${escapeHtml(formatDate(game.startedAt))} · ${escapeHtml(game.endCondition)}</span></span>
    <span class="game-score">${game.score} pts</span>
    </label>
  </li>`).join("");
  return page(`<main class="history-page">
  ${siteBrand()}
  <section class="card history-card">
    <div class="history-header"><div><h1>Vos dernières parties</h1><p>${escapeHtml(username)} · ${games.length} partie${games.length > 1 ? "s" : ""} trouvée${games.length > 1 ? "s" : ""}</p></div></div>
    ${games.length === 0 ? '<p>Aucune partie trouvée pour ce pseudo.</p>' : `<form id="export-form" action="/export" method="get"><input type="hidden" name="username" value="${escapeHtml(username)}"><div class="history-actions"><span id="selection-count" class="selection-count">0 partie sélectionnée.</span><div class="history-action-buttons"><button id="select-all" class="secondary-button" type="button">Tout sélectionner</button><button class="secondary-button" name="all" value="1" type="submit">Tout télécharger</button><button type="submit">Exporter la sélection</button></div></div><ul class="history-list">${rows}</ul></form><script>
      const checkboxes = [...document.querySelectorAll('#export-form input[type="checkbox"]')];
      const selectAllButton = document.getElementById('select-all');
      const selectionCount = document.getElementById('selection-count');
      const updateSelection = () => {
        const selected = checkboxes.filter((checkbox) => checkbox.checked).length;
        selectionCount.textContent = selected + ' partie' + (selected > 1 ? 's' : '') + ' sélectionnée' + (selected > 1 ? 's' : '') + '.';
        selectAllButton.textContent = selected === checkboxes.length ? 'Tout désélectionner' : 'Tout sélectionner';
      };
      selectAllButton.addEventListener('click', () => {
        const shouldSelect = checkboxes.some((checkbox) => !checkbox.checked);
        checkboxes.forEach((checkbox) => { checkbox.checked = shouldSelect; });
        updateSelection();
      });
      checkboxes.forEach((checkbox) => checkbox.addEventListener('change', updateSelection));
    </script>`}
  </section>
</main>`, "Sélectionner des parties");
}

function importPage(gameId: number, bgStatsUrl: string): Response {
  const qrUrl = new URL(QR_CODE_BASE_URL);
  qrUrl.searchParams.set("size", "600x600");
  qrUrl.searchParams.set("margin", "12");
  qrUrl.searchParams.set("data", bgStatsUrl);
  return page(`<main>
  ${siteBrand()}
  <section class="card qr-card">
    <h1>Scannez pour importer</h1>
    <p>La partie <span class="game-id">#${gameId}</span> est prête dans BG Stats.</p>
    <div class="qr-frame">
      <img class="qr" src="${escapeHtml(qrUrl.toString())}" alt="QR code pour importer la partie ${gameId} dans BG Stats" width="600" height="600">
    </div>
    <p>Ouvrez BG Stats sur votre téléphone puis scannez ce code.</p>
    <div class="actions"><a href="${escapeHtml(bgStatsUrl)}">Ouvrir directement dans BG Stats</a></div>
  </section>
</main>`, "Importer dans BG Stats");
}

function bulkExportPage(
  gameIds: readonly number[],
  username?: string,
  loadAll = false,
  since?: string,
): Response {
  return page(`<main>
  ${siteBrand()}
  <section class="card">
    <h1>Préparation de l’export</h1>
    <p id="export-status">Préparation de ${gameIds.length} parties…</p>
    <p id="export-error" class="error" hidden></p>
  </section>
</main><script>
  let gameIds = ${safeJson(gameIds)};
  const username = ${safeJson(username ?? "")};
  const since = ${safeJson(since ?? "")};
  const loadAll = ${String(loadAll)};
  const status = document.getElementById("export-status");
  const errorBox = document.getElementById("export-error");

  async function getPlay(gameId) {
    const response = await fetch("/export/data/" + gameId);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Export impossible.");
    return payload;
  }

  async function getHistoryPage(offset) {
    const historyUrl = new URL("/history/data", window.location.origin);
    historyUrl.searchParams.set("username", username);
    historyUrl.searchParams.set("offset", String(offset));
    const response = await fetch(historyUrl);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Historique indisponible.");
    return payload.games;
  }

  function isOnOrAfterSince(game) {
    return since.length === 0 || game.startedAt >= since + "T00:00:00.000Z";
  }

  async function loadAllGameIds() {
    const allGameIds = [];
    let offset = 0;
    while (true) {
      status.textContent = "Chargement de l’historique… " + allGameIds.length + " parties trouvées";
      const games = await getHistoryPage(offset);
      allGameIds.push(...games.filter(isOnOrAfterSince).map((game) => game.gameId));
      if (games.length < ${HISTORY_PAGE_SIZE}) return [...new Set(allGameIds)];
      offset += games.length;
    }
  }

  function resultPage(gameCount, downloadUrl, shareUrl) {
    const qrUrl = new URL("${QR_CODE_BASE_URL}");
    qrUrl.searchParams.set("size", "600x600");
    qrUrl.searchParams.set("margin", "12");
    qrUrl.searchParams.set("data", shareUrl);
    document.body.innerHTML = \`<main>${siteBrand()}\n      <section class="card qr-card"><h1>Scannez pour importer</h1><p><span class="game-id">\${gameCount} parties</span> sont prêtes dans BG Stats.</p>
      <div class="qr-frame"><img class="qr" src="\${qrUrl}" alt="QR code pour importer \${gameCount} parties dans BG Stats" width="600" height="600"></div>
      <p>Scannez le code pour télécharger le fichier, puis ouvrez-le avec BG Stats.</p><div class="actions"><a href="\${downloadUrl}">Télécharger le fichier BG Stats</a></div></section></main>\`;
  }

  (async () => {
    try {
      if (loadAll) gameIds = await loadAllGameIds();
      if (gameIds.length === 0) throw new Error("Aucune partie trouvée dans cet historique.");
      const plays = [];
      for (let index = 0; index < gameIds.length; index += 5) {
        const batch = gameIds.slice(index, index + 5);
        plays.push(...await Promise.all(batch.map(getPlay)));
        status.textContent = (index + batch.length) + " / " + gameIds.length + " parties préparées…";
      }
      const shareResponse = await fetch("/share", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(plays) });
      const sharePayload = await shareResponse.json();
      if (!shareResponse.ok) throw new Error(sharePayload.error || "Impossible de créer le lien de partage.");
      resultPage(plays.length, sharePayload.shareUrl, sharePayload.shareUrl);
    } catch (error) {
      errorBox.hidden = false;
      errorBox.textContent = error instanceof Error ? error.message : "Export impossible.";
      status.textContent = "L’export a échoué.";
    }
  })();
</script>`, "Exporter les parties");
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "GET") {
      if (request.method === "POST" && url.pathname === "/share") {
        let plays: unknown;
        try {
          plays = await request.json();
        } catch {
          return jsonError("Fichier d’export invalide.", 400);
        }
        if (!Array.isArray(plays) || plays.length === 0) {
          return jsonError("La sélection doit contenir au moins une partie.", 400);
        }
        const exportFile = createBgStatsExportFile(plays as readonly BgStatsPlay[]);
        if (new TextEncoder().encode(exportFile).byteLength > MAX_SHARE_BYTES) {
          return jsonError("L’export est trop volumineux pour être partagé.", 413);
        }
        const shareId = crypto.randomUUID();
        await env.SHARE_KV.put(`share/${shareId}`, exportFile, {
          expirationTtl: 86_400,
        });
        const shareUrl = new URL(`/share/${shareId}`, url);
        return Response.json({ shareUrl: shareUrl.toString() });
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
      return homePage();
    }

    if (url.pathname === "/import") {
      const gameId = url.searchParams.get("gameId");
      if (gameId !== null && /^\d+$/u.test(gameId)) {
        return Response.redirect(new URL(`/import/${gameId}`, url).toString(), 303);
      }
      return page(`<main>${siteBrand()}<section class="card"><h1>Numéro invalide</h1><p class="error">Saisissez un numéro de partie composé uniquement de chiffres.</p></section></main>`, "Numéro invalide");
    }

    if (url.pathname === HISTORY_DATA_PATH) {
      const username = url.searchParams.get("username")?.trim() ?? "";
      const offsetValue = url.searchParams.get("offset") ?? "0";
      const offset = Number(offsetValue);
      if (username.length === 0 || username.length > 100 || !Number.isSafeInteger(offset) || offset < 0) {
        return jsonError("Paramètres d’historique invalides.", 400);
      }
      try {
        return Response.json({ games: await getHanabHistory(username, offset, HISTORY_PAGE_SIZE) });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Impossible de charger l’historique.";
        return jsonError(message, 502);
      }
    }

    if (url.pathname === "/history") {
      const username = url.searchParams.get("username")?.trim() ?? "";
      if (username.length === 0 || username.length > 100) {
        return page(`<main>${siteBrand()}<section class="card"><h1>Pseudo invalide</h1><p class="error">Saisissez un pseudo Hanab Live valide.</p></section></main>`, "Pseudo invalide");
      }
      try {
        return historyPage(username, await getHanabHistory(username, 0, HISTORY_PAGE_SIZE));
      } catch (error) {
        const message = error instanceof Error ? error.message : "Impossible de charger l’historique.";
        return page(`<main>${siteBrand()}<section class="card"><h1>Historique indisponible</h1><p class="error">${escapeHtml(message)}</p></section></main>`, "Historique indisponible");
      }
    }

    if (url.pathname === "/export") {
      if (url.searchParams.get("all") === "1") {
        const username = url.searchParams.get("username")?.trim() ?? "";
        const sinceParam = url.searchParams.get("since");
        const since = normalizeSinceDate(sinceParam);
        if (username.length === 0 || username.length > 100) {
          return jsonError("Pseudo invalide.", 400);
        }
        if (sinceParam !== null && sinceParam.trim().length > 0 && since === undefined) {
          return jsonError("Date de début invalide.", 400);
        }
        return bulkExportPage([], username, true, since);
      }
      const gameIds = [...new Set(url.searchParams.getAll("gameId"))].filter((id) => /^\d+$/u.test(id)).slice(0, 100).map(Number);
      if (gameIds.length === 0) {
        return page(`<main>${siteBrand()}<section class="card"><h1>Aucune partie sélectionnée</h1><p class="error">Sélectionnez au moins une partie à importer.</p></section></main>`, "Aucune sélection");
      }
      return bulkExportPage(gameIds);
    }

    const exportDataMatch = EXPORT_DATA_PATH.exec(url.pathname);
    if (exportDataMatch !== null) {
      const gameId = Number(exportDataMatch[1]);
      try {
        const { replay, summary } = await getHanabGame(gameId);
        return Response.json(createBgStatsPlay(gameId, replay, summary), {
          headers: { "cache-control": "private, max-age=300" },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Export impossible.";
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
        return page(`<main>${siteBrand()}<section class="card"><h1>Lien expiré</h1><p class="error">Ce lien de partage n’est plus disponible.</p></section></main>`, "Lien expiré");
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
      const { replay, summary } = await getHanabGame(gameId);
      return importPage(gameId, createBgStatsUrl(gameId, replay, summary));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Import failed.";
      return jsonError(message, 502);
    }
  },
} satisfies ExportedHandler<WorkerEnv>;
