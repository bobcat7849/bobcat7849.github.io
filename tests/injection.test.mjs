/**
 * TD-001 + TD-008 (statisch): Injektionszeilen-Sweep über alle 10 Quelldateien
 * und Nachweis, dass seiten-eigene @media print-Blöcke keinen der fünf
 * feedback.js-Selektoren überschreiben (eigene UI zu stylen bleibt erlaubt).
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
  {
    repo: "gleichstellung-ch",
    file: "index.html",
    label: "Gleichstellung CH",
  },
];

const SCRIPT_TAG = /<script\b[^>]*\bsrc="\/feedback\.js"[^>]*><\/script>/g;

const FEEDBACK_PRINT_SELECTORS = [
  "#bob-feedback-button",
  "#bob-feedback-link",
  "#bob-feedback-footer",
  "#bob-feedback-fallback",
  "#bob-feedback-notice",
];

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

/**
 * Returns the body of every @media print block, tracking brace depth so nested
 * blocks such as @page do not end the match early.
 */
function printBlocks(html) {
  const blocks = [];
  const opener = /@media\s+print\b[^{]*\{/gi;
  for (const match of html.matchAll(opener)) {
    let depth = 1;
    let end = match.index + match[0].length;
    while (end < html.length && depth > 0) {
      if (html[end] === "{") depth += 1;
      else if (html[end] === "}") depth -= 1;
      end += 1;
    }
    blocks.push(html.slice(match.index + match[0].length, depth === 0 ? end - 1 : end));
  }
  return blocks;
}

/**
 * Returns null for a page whose own print CSS leaves the five injected
 * feedback selectors alone, or a human-readable reason naming the offender.
 * Page print blocks styling the page's own UI are allowed.
 */
export function validatePrintRules(html) {
  for (const block of printBlocks(html)) {
    for (const selector of FEEDBACK_PRINT_SELECTORS) {
      if (block.includes(selector)) {
        return `page print CSS targets ${selector}`;
      }
    }
  }
  return null;
}

const projectsAvailable = PAGES.every(({ repo }) => existsSync(path.join(PROJECTS_ROOT, repo)));

test(
  "TD-001: jede der 10 Quelldateien trägt genau eine feedback.js-Zeile vor </body> (FR-001, FR-004)",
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
  "TD-008 statisch: seiten-eigene Print-CSS lässt die feedback.js-Selektoren unangetastet (FR-006)",
  { skip: !projectsAvailable && `sibling repos not found under ${PROJECTS_ROOT}` },
  () => {
    for (const page of PAGES) {
      const file = path.join(PROJECTS_ROOT, page.repo, page.file);
      const source = readFileSync(file, "utf8");
      const reason = validatePrintRules(source);
      assert.equal(reason, null, `${page.repo}/${page.file}: ${reason}`);
    }
  },
);

test("TD-008 Gegenproben: feedback-Selektor im Print-Block ist rot, eigene UI und @page-Tiefe sind grün", () => {
  // (a) Revert-Empfindlichkeit: fällt der Scan auf «irgendein @media print»
  // zurück, bliebe dieser Fall grün; der Test hält den Selektor-Treffer rot.
  const violating = [
    "<style>",
    "@media print {",
    "  #bob-feedback-button { display: block !important; }",
    "}",
    "</style>",
  ].join("\n");
  assert.match(validatePrintRules(violating), /#bob-feedback-button/);

  // (b) Revert-Empfindlichkeit: ohne Klammertiefe endet der Block am inneren
  // @page-}; ein Selektor dahinter bliebe unsichtbar (zweite Probe wird rot).
  const nestedPage = [
    "<style>",
    "@media print {",
    "  @page { size: A4 landscape; }",
    "  .controls { display: none; }",
    "}",
    "</style>",
  ].join("\n");
  assert.equal(validatePrintRules(nestedPage), null);

  const nestedViolation = nestedPage.replace(
    ".controls { display: none; }",
    "#bob-feedback-notice { display: block !important; }",
  );
  assert.match(validatePrintRules(nestedViolation), /#bob-feedback-notice/);

  // (c) Revert-Empfindlichkeit: die alte Pauschalregel «@media print → rot»
  // würde diese seiten-eigene UI fälschlich verwerfen; nur feedback.js zählt.
  const pageOwned = [
    "<style>",
    "@media print {",
    "  .controls { display: none; }",
    "}",
    "</style>",
  ].join("\n");
  assert.equal(validatePrintRules(pageOwned), null);
});
