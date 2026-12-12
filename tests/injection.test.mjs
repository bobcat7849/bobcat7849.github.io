/**
 * TD-001 + TD-008 (statisch): Injektionszeilen-Sweep über alle 9 Quelldateien
 * und Nachweis, dass keine Seite eigene @media-print-Regeln mitbringt.
 *
 * Die Dateien liegen in den Schwester-Repos des Workspace. Der Test liest sie
 * direkt (keine Kopie als Fixture, damit er nicht still driftet); fehlen die
 * Repos, wird der Sweep übersprungen. Überschreiben mit BOB_PROJECTS_ROOT.
 *
 * Revert-Empfindlichkeit: fehlt eine Zeile, hat die Seite keinen Einstieg
 * (FR-001); ein falsches Label schickt die falsche Herkunftsseite (FR-004).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const PROJECTS_ROOT = process.env.BOB_PROJECTS_ROOT || path.resolve(REPO_ROOT, "..");

const PAGES = [
  {
    repo: "bobcat7849.github.io",
    file: "index.html",
    label: "bobcat7849",
  },
  {
    repo: "klima-okr",
    file: "scripts/build_dashboard.py",
    label: "Klima-OKR",
  },
  {
    repo: "strommix-ch",
    file: "index.html",
    label: "Strommix Schweiz",
  },
  {
    repo: "ahv-simulation",
    file: "index.html",
    label: "AHV-Simulation",
  },
  {
    repo: "steuer-schweiz",
    file: "web/pages/index.html",
    label: "Steuer-Schweiz",
  },
  {
    repo: "wirtschaft-de-ch",
    file: "index.html",
    label: "Wirtschaft DE & CH",
  },
  {
    repo: "bund-finanzfluss",
    file: "index.html",
    label: "Wohin fliesst das Bundesgeld?",
  },
  {
    repo: "market-signals",
    file: "src/market_signals/templates/index.html.j2",
    label: "Marktsignale",
  },
  {
    repo: "market-signals",
    file: "src/market_signals/templates/methodik.html.j2",
    label: "Marktsignale — Methodik",
  },
];

const SCRIPT_TAG = /<script\b[^>]*\bsrc="\/feedback\.js"[^>]*><\/script>/g;

function decodeAttribute(value) {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'");
}

/**
 * Returns null for a valid page, or a human-readable reason.
 * A page is valid with exactly one feedback.js tag, a defer attribute, the
 * expected data-bob-page label, and only whitespace between the tag and </body>.
 */
export function validateInjection(html, expectedLabel) {
  const matches = [...html.matchAll(SCRIPT_TAG)];
  if (matches.length !== 1) {
    return `expected exactly 1 feedback.js tag, found ${matches.length}`;
  }
  const match = matches[0];
  const tag = match[0];
  if (!/\bdefer\b/.test(tag)) {
    return "missing defer attribute";
  }
  const labelMatch = /\bdata-bob-page="([^"]*)"/.exec(tag);
  if (!labelMatch) {
    return "missing data-bob-page attribute";
  }
  const label = decodeAttribute(labelMatch[1]);
  if (label !== expectedLabel) {
    return `data-bob-page is ${JSON.stringify(label)}, expected ${JSON.stringify(expectedLabel)}`;
  }
  const after = html.slice(match.index + tag.length);
  if (!/^\s*<\/body>/.test(after)) {
    return "tag is not immediately before </body>";
  }
  return null;
}

const projectsAvailable = PAGES.every(({ repo }) => existsSync(path.join(PROJECTS_ROOT, repo)));

test(
  "TD-001: jede der 9 Quelldateien trägt genau eine feedback.js-Zeile vor </body> (FR-001, FR-004)",
  { skip: !projectsAvailable && `sibling repos not found under ${PROJECTS_ROOT}` },
  () => {
    for (const page of PAGES) {
      const file = path.join(PROJECTS_ROOT, page.repo, page.file);
      const source = readFileSync(file, "utf8");
      assert.equal(
        validateInjection(source, page.label),
        null,
        `${page.repo}/${page.file}`,
      );
      assert.equal(
        source.split("feedback.js").length - 1,
        1,
        `${page.repo}/${page.file}: no other feedback.js trace`,
      );
    }
  },
);

test("TD-001 Gegenproben: Duplikat, falsches Label, Position nach </body>, fehlendes defer sind rot", () => {
  const html = [
    "<!doctype html>",
    "<html><head><title>x</title></head><body>",
    '<main>Inhalt</main>',
    '<script src="/feedback.js" data-bob-page="Marktsignale" defer></script>',
    "</body></html>",
  ].join("\n");

  assert.equal(validateInjection(html, "Marktsignale"), null);

  const duplicated = html.replace(
    "</body>",
    '<script src="/feedback.js" data-bob-page="Marktsignale" defer></script>\n</body>',
  );
  assert.match(validateInjection(duplicated, "Marktsignale"), /exactly 1/);

  const wrongLabel = html.replace('data-bob-page="Marktsignale"', 'data-bob-page="Andere Seite"');
  assert.match(validateInjection(wrongLabel, "Marktsignale"), /data-bob-page/);

  const line = '<script src="/feedback.js" data-bob-page="Marktsignale" defer></script>';
  const withoutLine = html.replace(`${line}\n`, "");

  const afterBody = withoutLine.replace("</html>", `${line}\n</html>`);
  assert.match(validateInjection(afterBody, "Marktsignale"), /not immediately before/);

  const inHead = withoutLine.replace("<title>x</title>", `<title>x</title>${line}`);
  assert.match(validateInjection(inHead, "Marktsignale"), /not immediately before/);

  const noDefer = html.replace(" defer", "");
  assert.match(validateInjection(noDefer, "Marktsignale"), /defer/);
});

test(
  "TD-008 statisch: keine der 9 Seiten bringt eigene @media-print-Regeln mit (FR-006)",
  { skip: !projectsAvailable && `sibling repos not found under ${PROJECTS_ROOT}` },
  () => {
    for (const page of PAGES) {
      const file = path.join(PROJECTS_ROOT, page.repo, page.file);
      const source = readFileSync(file, "utf8");
      assert.doesNotMatch(
        source,
        /@media\s+print/i,
        `${page.repo}/${page.file}: print hiding belongs to feedback.js`,
      );
    }
  },
);
