/**
 * Tests für scripts/build-index.mjs — alles über Inline-Fixtures, keine
 * Assertion gegen die echte projects.json oder die GitHub-API.
 *
 * Abgedeckt:
 *  - TR-001: Repo fehlt in repos.json (privat / ohne Pages) → kein Eintrag.
 *  - TR-002: neues Repo in repos.json → automatisch aufgenommen, Fallback
 *    Titel/Beschreibung, freie Nummer (max + 1).
 *  - TR-003: Altersreihenfolge bleibt stabil; die Anzeige wird auf 1..N
 *    komprimiert (Lücken schliessen sich).
 *  - TR-010: Entfernen verschiebt die Anzeige-Nummern lückenlos.
 *  - TR-011: Rückkehr aus privat reiht sich an der Altersposition ein.
 *  - TR-004: „Stand" aus pages_build_at, Rückfallebene pushed_at; ohne
 *    beide Datumswerte erscheint keine Datumzeile.
 *  - TR-005: Titel/Beschreibung werden HTML-escapet.
 *  - TR-006: das Portal-Repo selbst wird nie als Eintrag gerendert.
 *  - TR-007: Rendering: nummeriert absteigend, Feedback-Script-Tag bleibt
 *    erhalten. Revert-Empfindlichkeit: fehlt die Filterung (TR-001),
 *    erscheint ein privates Repo; geht die Rückfallnummer (TR-002)
 *    verloren, sortiert ein neues Repo falsch und verliert die stabile
 *    Altersposition.
 *  - TR-008: ungültiges pages_build_at fällt auf pushed_at zurück.
 *  - TR-009: CLI-Schnittstelle schreibt beide Dateien (main-Abdeckung).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildEntries, renderIndex } from "../scripts/build-index.mjs";

function fixtureProjects(extra = []) {
  return {
    projects: [
      { repo: "ahv-simulation", num: 1, title: "AHV-Simulation", desc: "Simulation der AHV-Rente" },
      { repo: "wirtschaft-de-ch", num: 5, title: "Wirtschaft DE & CH", desc: "Wirtschaft im Vergleich" },
      ...extra,
    ],
  };
}

function repo(name, extra = {}) {
  return { name, description: null, pushed_at: "2026-12-20T10:00:00Z", ...extra };
}

test("TR-001: Repo ohne Eintrag in repos.json (privat) fällt aus dem Index", () => {
  const repos = [repo("ahv-simulation")];
  const { entries, projects } = buildEntries(fixtureProjects(), repos);
  assert.deepEqual(
    entries.map((entry) => entry.repo),
    ["ahv-simulation"],
  );
  // Der unsichtbare Eintrag bleibt in projects.json erhalten (Rückkehr).
  assert.ok(projects.some((project) => project.repo === "wirtschaft-de-ch"));
});

test("TR-002: neues Repo wird aufgenommen — Fallback-Titel, Beschreibung, nächste Nummer", () => {
  const repos = [
    repo("ahv-simulation"),
    repo("neues-projekt", {
      description: "Neue Beschreibung",
      pushed_at: "2026-12-21T08:00:00Z",
    }),
  ];
  const { entries, projects } = buildEntries(fixtureProjects(), repos);
  const added = entries.find((entry) => entry.repo === "neues-projekt");
  assert.equal(added.num, 2); // Anzeige komprimiert: ältester sichtbarer = 1
  assert.equal(added.title, "Neues Projekt");
  assert.equal(added.desc, "Neue Beschreibung");
  assert.equal(added.stand, "21.12.2026");
  // Altersnummer wird zurückgeschrieben.
  assert.equal(projects.find((project) => project.repo === "neues-projekt")?.num, 6);
});

test("TR-003: Altersreihenfolge bleibt stabil, Anzeige wird komprimiert (Lücke schliesst sich)", () => {
  const repos = [repo("ahv-simulation"), repo("wirtschaft-de-ch")];
  const { entries } = buildEntries(fixtureProjects(), repos);
  assert.deepEqual(
    entries.map((entry) => [entry.repo, entry.num]),
    [["wirtschaft-de-ch", 2], ["ahv-simulation", 1]],
  );
});

test("TR-010: Entfernen verschiebt die Anzeige — Nummern laufen lückenlos", () => {
  const repos = [repo("ahv-simulation"), repo("abstimmungen-ch")];
  const { entries } = buildEntries(
    fixtureProjects([{ repo: "abstimmungen-ch", num: 9, title: "Abstimmungen", desc: "d" }]),
    repos,
  );
  assert.deepEqual(
    entries.map((entry) => [entry.repo, entry.num]),
    [["abstimmungen-ch", 2], ["ahv-simulation", 1]],
  );
});

test("TR-011: Rückkehr aus privat — Eintrag erscheint wieder an seiner Altersposition", () => {
  // Lauf 1: abstimmungen-ch ist neu (Altersnummer 6), wirtschaft-de-ch privat.
  const repos1 = [repo("ahv-simulation"), repo("abstimmungen-ch")];
  const first = buildEntries(fixtureProjects(), repos1);
  assert.ok(!first.entries.some((entry) => entry.repo === "wirtschaft-de-ch"));
  assert.deepEqual(first.entries.map((entry) => [entry.repo, entry.num]),
    [["abstimmungen-ch", 2], ["ahv-simulation", 1]]);
  // Lauf 2: wirtschaft-de-ch (Altersnummer 5) kehrt zurück und rutscht
  // zwischen ahv-simulation (1) und abstimmungen-ch (6) — alte Position.
  const repos2 = [repo("ahv-simulation"), repo("wirtschaft-de-ch"), repo("abstimmungen-ch")];
  const returning = buildEntries({ projects: first.projects }, repos2);
  assert.deepEqual(
    returning.entries.map((entry) => [entry.repo, entry.num]),
    [["abstimmungen-ch", 3], ["wirtschaft-de-ch", 2], ["ahv-simulation", 1]],
  );
  assert.equal(returning.entries[1].title, "Wirtschaft DE & CH");
});

test("TR-004: Stand aus pages_build_at, Fallback pushed_at, ohne Datum keine Zeile", () => {
  const repos = [
    repo("ahv-simulation", { pages_build_at: "2026-12-19T23:30:00Z" }),
    repo("wirtschaft-de-ch", { pushed_at: null, pages_build_at: null }),
  ];
  const { entries } = buildEntries(fixtureProjects(), repos);
  assert.equal(entries.find((entry) => entry.repo === "ahv-simulation")?.stand, "19.12.2026");
  assert.equal(entries.find((entry) => entry.repo === "wirtschaft-de-ch")?.stand, null);
  const html = renderIndex(entries);
  assert.match(html, /<span class="date">Stand: 19\.12\.2026<\/span>/);
  assert.ok(!html.includes("Stand: </span>"));
});

test("TR-008: ungültiges pages_build_at (404-Body) fällt auf pushed_at zurück", () => {
  const repos = [
    repo("ahv-simulation", {
      pages_build_at: '{"message":"Not Found","status":"404"}',
    }),
  ];
  const { entries } = buildEntries(fixtureProjects(), repos);
  assert.equal(entries.find((entry) => entry.repo === "ahv-simulation")?.stand, "20.12.2026");
});

test("TR-009: CLI schreibt index.html und schreibt die Nummer in projects.json zurück", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "build-index-"));
  const projectsPath = path.join(dir, "projects.json");
  const reposPath = path.join(dir, "repos.json");
  const outPath = path.join(dir, "index.html");
  writeFileSync(projectsPath, JSON.stringify(fixtureProjects()));
  writeFileSync(reposPath, JSON.stringify([repo("ahv-simulation"), repo("neues-projekt")]));
  execFileSync(
    process.execPath,
    [path.resolve(import.meta.dirname, "..", "scripts", "build-index.mjs"),
     projectsPath, reposPath, outPath],
  );
  const html = readFileSync(outPath, "utf8");
  assert.ok(html.includes("Neues Projekt"));
  assert.ok(html.includes("<span class=\"num\">2</span>"));
  const persisted = JSON.parse(readFileSync(projectsPath, "utf8"));
  assert.equal(persisted.projects.find((project) => project.repo === "neues-projekt")?.num, 6);
});

test("TR-005: Titel und Beschreibung werden HTML-escapet", () => {
  const repos = [repo("ahv-simulation"), repo("wirtschaft-de-ch"), repo("x-projekt", { description: "a < b & c" })];
  const { entries } = buildEntries(
    fixtureProjects([{ repo: "x-projekt", num: 9, title: "A & B", desc: "d < e" }]),
    repos,
  );
  const html = renderIndex(entries);
  assert.ok(html.includes("Wirtschaft DE &amp; CH"));
  assert.ok(html.includes("d &lt; e"));
  assert.ok(!html.includes("<span class=\"desc\">a < b"));
});

test("TR-006: Portal-Repo selbst erscheint nie als Eintrag", () => {
  const repos = [repo("bobcat7849.github.io"), repo("ahv-simulation")];
  const { entries } = buildEntries(fixtureProjects(), repos);
  assert.ok(!entries.some((entry) => entry.repo === "bobcat7849.github.io"));
});

test("TR-007: Rendering nummeriert absteigend und hält das Feedback-Script", () => {
  const repos = [repo("ahv-simulation"), repo("wirtschaft-de-ch")];
  const { entries } = buildEntries(fixtureProjects(), repos);
  const html = renderIndex(entries);
  const first = html.indexOf("wirtschaft-de-ch");
  const second = html.indexOf("ahv-simulation");
  assert.ok(first > 0 && second > first, "höhere Nummer zuerst");
  assert.ok(
    html.includes('<script src="/feedback.js" data-bob-page="bobcat7849" defer></script>'),
  );
  assert.ok(html.includes('<a href="https://bobcat7849.github.io/wirtschaft-de-ch/">'));
});
