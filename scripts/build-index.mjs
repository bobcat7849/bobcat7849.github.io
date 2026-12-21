/**
 * build-index.mjs rendert das Portal-index.html aus zwei Eingaben:
 *
 *  1. projects.json — kuratierte Metadaten (title, desc) je Repo.
 *     Einträge für aktuell unsichtbare (private) Repos bleiben stehen,
 *     damit ein Repo bei Rückkehr wieder mit gleichem Text erscheint.
 *     Bei kuratierten Einträgen ohne desc wird fehlende Beschreibung
 *     einmalig aus der GitHub-API nachgetragen (writeback).
 *  2. repos.json — das, was der Workflow an Lebenszeichen sieht:
 *     öffentliche Repos mit Pages (name, description, pushed_at,
 *     pages_build_at). Ein Repo, das hier fehlt, ist privat oder hat
 *     keine Pages — es fällt automatisch aus dem Index.
 *
 * Neues Repo ohne Kuratiereintrag: Titel aus dem Repo-Namen abgeleitet,
 * Beschreibung aus der GitHub-Beschreibung.
 *
 * Sortierung und Nummerierung: ausschliesslich nach dem letzten
 * Änderungsdatum (letzte Pages-Deployments, Rückfallebene pushed_at),
 * neueste zuerst; bei gleichem Zeitstempel alphabetisch. Die Nummer ist
 * reine Position: neueste = N (oben), älteste = 1 — sie wird bei jedem
 * Lauf neu vergeben und steht nicht in projects.json.
 *
 * „Stand" ist das Datum des letzten GitHub-Pages-Deployments
 * (pages_build_at, vom Workflow aus der Deployments-API), Rückfallebene
 * pushed_at; Format TT.MM.JJJJ (UTC). Ein ungültiger Datumswert
 * (z. B. ein 404-Body) wird ignoriert und fällt auf pushed_at zurück.
 *
 * Das Portal-Repo selbst (bobcat7849.github.io) hat zwar Pages, ist
 * aber der Index — es wird nie als Eintrag gerendert.
 *
 * Usage: node scripts/build-index.mjs <projects.json> <repos.json> <index.html>
 */

import { readFileSync, writeFileSync } from "node:fs";

const PORTAL_REPO = "bobcat7849.github.io";

export function formatDate(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${day}.${month}.${date.getUTCFullYear()}`;
}

export function humanizeRepo(name) {
  return name
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}

function escapeText(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * Resolves the last-change timestamp of a repo: pages_build_at first
 * (Deployments-API), fallback pushed_at; an invalid value (e.g. a 404
 * body) is ignored. Returns { ts, iso } — ts as numeric sort key
 * (-Infinity when no valid date), iso for formatting.
 */
function resolveStand(repo) {
  for (const value of [repo.pages_build_at, repo.pushed_at]) {
    const ts = Date.parse(value ?? "");
    if (!Number.isNaN(ts)) return { ts, iso: new Date(ts).toISOString() };
  }
  return { ts: -Infinity, iso: null };
}

/**
 * @param {{projects: Array<{repo: string, title?: string, desc?: string}>}} projectsJson
 * @param {Array<{name: string, description?: string|null, pushed_at?: string, pages_build_at?: string}>} repos
 * @returns {{entries: Array, projects: Array}} entries (nach letztem
 *   Änderungsdatum absteigend, nummeriert N..1) und der zurückgeschriebene
 *   projects-Stand (alphabetisch, ohne Nummern).
 */
export function buildEntries(projectsJson, repos) {
  const projects = [...(projectsJson.projects ?? [])];
  const known = new Map(projects.map((project) => [project.repo, project]));

  const candidates = [...repos].filter((repo) => repo.name !== PORTAL_REPO);

  for (const repo of candidates) {
    const curated = known.get(repo.name);
    if (curated) {
      curated.desc = curated.desc ?? repo.description ?? null;
      continue;
    }
    const entry = {
      repo: repo.name,
      title: humanizeRepo(repo.name),
      desc: repo.description ?? null,
    };
    projects.push(entry);
    known.set(repo.name, entry);
  }

  const entries = [...known.values()]
    .filter((project) => candidates.some((repo) => repo.name === project.repo))
    .map((project) => {
      const repo = candidates.find((candidate) => candidate.name === project.repo);
      const stand = resolveStand(repo);
      return {
        repo: project.repo,
        title: project.title ?? humanizeRepo(project.repo),
        desc: project.desc ?? null,
        ts: stand.ts,
        stand: formatDate(stand.iso),
      };
    })
    .sort((a, b) => b.ts - a.ts || a.repo.localeCompare(b.repo));

  // Neueste Änderung oben mit der höchsten Nummer.
  entries.forEach((entry, index) => {
    entry.num = entries.length - index;
  });

  // Writeback normalisiert: nur repo/title/desc, keine Nummern.
  const persisted = [...known.values()]
    .map((project) => ({
      repo: project.repo,
      title: project.title ?? humanizeRepo(project.repo),
      desc: project.desc ?? null,
    }))
    .sort((a, b) => a.repo.localeCompare(b.repo));
  return { entries, projects: persisted };
}

function renderEntry(entry) {
  const lines = [
    `    <li>`,
    `      <a href="https://bobcat7849.github.io/${escapeText(entry.repo)}/">`,
    `        <span class="num">${entry.num}</span>`,
    `        <span class="title">${escapeText(entry.title)}</span>`,
  ];
  if (entry.desc) {
    lines.push(`        <span class="desc">${escapeText(entry.desc)}</span>`);
  }
  if (entry.stand) {
    lines.push(`        <span class="date">Stand: ${entry.stand}</span>`);
  }
  lines.push(`      </a>`, `    </li>`);
  return lines.join("\n");
}

export function renderIndex(entries) {
  const items = entries.map(renderEntry).join("\n");
  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>bobcat7849</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #ffffff;
    --fg: #1a1a1a;
    --muted: #5f6368;
    --line: #e3e3e3;
    --link: #0b57d0;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #16181c;
      --fg: #e7e7e8;
      --muted: #a0a4ab;
      --line: #2c3037;
      --link: #8ab4f8;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 3rem 1.25rem 4rem;
    background: var(--bg);
    color: var(--fg);
    font: 16px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  main { max-width: 42rem; margin: 0 auto; }
  h1 {
    margin: 0 0 0.5rem;
    font-size: 1.75rem;
    font-weight: 650;
    letter-spacing: -0.01em;
  }
  .intro { margin: 0 0 2.5rem; color: var(--muted); }
  ul { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--line); }
  li { border-bottom: 1px solid var(--line); }
  a {
    display: block;
    padding: 1rem 0;
    color: var(--link);
    text-decoration: none;
  }
  a:hover .title, a:focus .title { text-decoration: underline; }
  .num { display: inline-block; min-width: 2.2ch; color: var(--muted); font-variant-numeric: tabular-nums; }
  .title { display: inline-block; font-weight: 600; color: var(--fg); }
  .desc { display: block; margin-top: 0.15rem; color: var(--muted); font-size: 0.9375rem; }
  .date { display: block; margin-top: 0.15rem; color: var(--muted); font-size: 0.8125rem; }
</style>
</head>
<body>
<main>
  <h1>bobcat7849</h1>
  <p class="intro">Offene Projekte zu Klima, Energie, Wirtschaft, Staatsfinanzen und Politik.</p>
  <ul>
${items}
  </ul>
</main>
<script src="/feedback.js" data-bob-page="bobcat7849" defer></script>
</body>
</html>
`;
}

const usage = "usage: node scripts/build-index.mjs <projects.json> <repos.json> <index.html>";

function main(argv) {
  const [projectsPath, reposPath, outPath] = argv;
  if (!projectsPath || !reposPath || !outPath) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  const projectsJson = JSON.parse(readFileSync(projectsPath, "utf8"));
  const repos = JSON.parse(readFileSync(reposPath, "utf8"));
  const { entries, projects } = buildEntries(projectsJson, repos);
  writeFileSync(outPath, renderIndex(entries));
  writeFileSync(projectsPath, `${JSON.stringify({ projects }, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main(process.argv.slice(2));
}
