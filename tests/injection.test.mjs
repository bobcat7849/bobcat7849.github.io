/**
 * TD-001 + TD-008 (statisch): Injektionszeilen-Sweep über alle Portal-Projekte
 * und Nachweis, dass seiten-eigene @media print-Blöcke keinen der vier
 * feedback.js-Selektoren überschreiben (eigene UI zu stylen bleibt erlaubt).
 *
 * Der Test führt keine Seitenliste mehr. Er leitet alles aus dem Portal ab:
 *  - Projekte: Anker `<a href="https://bobcat7849.github.io/<repo>/">` in
 *    index.html; der .title-Text ist das erwartete Basis-Label. Der
 *    Portal-Eintrag selbst ist der einzige Spezialfall (eigenes Repo, kein
 *    Unterpfad, Label aus dem <title>).
 *  - Quelldateien je Repo: rekursiver Scan nach Dateien mit "/feedback.js".
 *    Whitelist: .html, .j2, .py; .js/.mjs nur in Pfaden mit template/vorlage
 *    (feedback.js und Browser-Bundles sind keine Seiten). Übersprungen werden
 *    .git, node_modules, .venv, venv, _site, dist, build, target, .scratch,
 *    __pycache__ und Cache-Verzeichnisse sowie tests/test und Testdateinamen
 *    (dort steht die Zeile nur als Fixture-String).
 *  - Label-Regel: exakt der Portal-Titel oder Titel + " — <Suffix>" (z.B.
 *    "Marktsignale — Methodik").
 * Neue Projekte fallen automatisch in den Sweep, sobald sie im Portal-Index
 * stehen und lokal geklont sind. Fehlt ein Repo unter BOB_PROJECTS_ROOT, wird
 * es übersprungen; ein geklontes Repo ohne gefundene Seite ist rot.
 *
 * Die Dateien werden direkt gelesen (keine Kopie als Fixture, damit der Test
 * nicht still driftet). Überschreiben mit BOB_PROJECTS_ROOT.
 *
 * Revert-Empfindlichkeit: fehlt eine Zeile, findet der Scan die Seite nicht
 * mehr und das Repo meldet "no page source" (FR-001); ein falsches Label
 * schickt die falsche Herkunftsseite (FR-004).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const PROJECTS_ROOT = process.env.BOB_PROJECTS_ROOT || path.resolve(REPO_ROOT, "..");

const PORTAL_REPO = "bobcat7849.github.io";
const PORTAL_FILE = "index.html";

const PORTAL_ANCHOR =
  /<a\b[^>]*\bhref="https:\/\/bobcat7849\.github\.io\/([^/"]+)\/"[^>]*>([\s\S]*?)<\/a>/g;

const SCRIPT_TAG = /<script\b[^>]*\bsrc="\/feedback\.js"[^>]*><\/script>/g;

const FEEDBACK_PRINT_SELECTORS = [
  "#bob-feedback-link",
  "#bob-feedback-footer",
  "#bob-feedback-fallback",
  "#bob-feedback-notice",
];

const PAGE_EXTENSIONS = new Set([".html", ".j2", ".py"]);
const TEMPLATE_SCRIPT_EXTENSIONS = new Set([".js", ".mjs"]);

const SKIPPED_DIRECTORIES = new Set([
  ".git",
  ".github",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
  ".scratch",
  ".tox",
  ".venv",
  "__pycache__",
  "_site",
  "build",
  "dist",
  "node_modules",
  "target",
  "test",
  "tests",
  "venv",
]);

function decodeEntities(value) {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'");
}

/**
 * Reads the project list out of the portal index: one entry per anchor plus
 * the portal itself, whose label is the document <title>.
 */
export function deriveProjects(portalHtml) {
  const projects = [];
  for (const match of portalHtml.matchAll(PORTAL_ANCHOR)) {
    const repo = match[1];
    const titleMatch = /<span class="title">([\s\S]*?)<\/span>/.exec(match[2]);
    if (!titleMatch) {
      throw new Error(`portal entry ${repo} has no .title label`);
    }
    projects.push({ repo, title: decodeEntities(titleMatch[1].trim()) });
  }
  const portalTitle = /<title>([\s\S]*?)<\/title>/.exec(portalHtml);
  if (!portalTitle) {
    throw new Error(`portal ${PORTAL_FILE} has no <title>`);
  }
  projects.push({ repo: PORTAL_REPO, title: decodeEntities(portalTitle[1].trim()) });
  return projects;
}

function isTestFile(name) {
  return /^(?:test_.*|conftest\.py|.*_test\.[^.]+|.*\.test\.[^.]+)$/.test(name);
}

function isPageSource(relativePath) {
  const extension = path.extname(relativePath);
  const inTemplatePath = relativePath
    .split(path.sep)
    .some((segment) => /template|vorlage/i.test(segment));
  const scriptInTemplate = TEMPLATE_SCRIPT_EXTENSIONS.has(extension) && inTemplatePath;
  return (
    (PAGE_EXTENSIONS.has(extension) || scriptInTemplate) &&
    !isTestFile(path.basename(relativePath))
  );
}

/** Returns every page source under a repo that references /feedback.js. */
function collectPageSources(repoRoot) {
  const found = [];
  const pending = [""];
  while (pending.length > 0) {
    const relativeDir = pending.pop();
    const dir = path.join(repoRoot, relativeDir);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const relativePath = relativeDir === "" ? entry.name : path.join(relativeDir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) {
          pending.push(relativePath);
        }
      } else if (entry.isFile() && isPageSource(relativePath)) {
        const source = readFileSync(path.join(repoRoot, relativePath), "utf8");
        if (source.includes("/feedback.js")) {
          found.push(relativePath);
        }
      }
    }
  }
  return found.sort();
}

/** Maps each portal project to its local page sources, or an empty list. */
export function derivePageFixtures(portalHtml, projectsRoot) {
  return deriveProjects(portalHtml).map(({ repo, title }) => {
    const repoRoot = path.join(projectsRoot, repo);
    const local = existsSync(repoRoot);
    return { repo, title, local, files: local ? collectPageSources(repoRoot) : [] };
  });
}

/**
 * A page label is the portal title itself or that title with an em-dash
 * suffix, e.g. "Marktsignale — Methodik" for the portal entry "Marktsignale".
 */
function labelMatches(label, title) {
  return label === title || label.startsWith(`${title} — `);
}

/**
 * Returns null for a valid page, or a human-readable reason.
 * A page is valid with exactly one feedback.js tag, a defer attribute, a
 * data-bob-page label that matches the portal title, and only whitespace
 * between the tag and </body>.
 */
export function validateInjection(html, expectedTitle) {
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
  const label = decodeEntities(labelMatch[1]);
  if (!labelMatches(label, expectedTitle)) {
    return `data-bob-page is ${JSON.stringify(label)}, expected ${JSON.stringify(expectedTitle)} or that title plus " — <Suffix>"`;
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
 * Returns null for a page whose own print CSS leaves the four injected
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

const portalIndex = path.join(PROJECTS_ROOT, PORTAL_REPO, PORTAL_FILE);
const portalAvailable = existsSync(portalIndex);
const fixtures = portalAvailable
  ? derivePageFixtures(readFileSync(portalIndex, "utf8"), PROJECTS_ROOT)
  : [];

function forEachLocalPage(t, visit) {
  let checked = 0;
  for (const page of fixtures) {
    if (!page.local) {
      t.diagnostic(`skip ${page.repo}: not cloned under ${PROJECTS_ROOT}`);
      continue;
    }
    assert.ok(
      page.files.length > 0,
      `${page.repo}: no page source referencing /feedback.js found`,
    );
    for (const file of page.files) {
      visit(page, file);
      checked += 1;
    }
  }
  assert.ok(checked > 0, `sweep found no page source under ${PROJECTS_ROOT}`);
}

test(
  "TD-001: jede abgeleitete Quelldatei trägt genau eine feedback.js-Zeile vor </body> (FR-001, FR-004)",
  { skip: !portalAvailable && `portal repo not found under ${PROJECTS_ROOT}` },
  (t) => {
    forEachLocalPage(t, (page, file) => {
      const source = readFileSync(path.join(PROJECTS_ROOT, page.repo, file), "utf8");
      assert.equal(validateInjection(source, page.title), null, `${page.repo}/${file}`);
      assert.equal(
        source.split("feedback.js").length - 1,
        1,
        `${page.repo}/${file}: no other feedback.js trace`,
      );
      t.diagnostic(`checked ${page.repo}/${file} (${page.title})`);
    });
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

  const suffix = html.replace('data-bob-page="Marktsignale"', 'data-bob-page="Marktsignale — Methodik"');
  assert.equal(validateInjection(suffix, "Marktsignale"), null);
});

test(
  "TD-008 statisch: seiten-eigene Print-CSS lässt die feedback.js-Selektoren unangetastet (FR-006)",
  { skip: !portalAvailable && `portal repo not found under ${PROJECTS_ROOT}` },
  (t) => {
    forEachLocalPage(t, (page, file) => {
      const source = readFileSync(path.join(PROJECTS_ROOT, page.repo, file), "utf8");
      const reason = validatePrintRules(source);
      assert.equal(reason, null, `${page.repo}/${file}: ${reason}`);
    });
  },
);

test("TD-008 Gegenproben: feedback-Selektor im Print-Block ist rot, eigene UI und @page-Tiefe sind grün", () => {
  // (a) Revert-Empfindlichkeit: fällt der Scan auf «irgendein @media print»
  // zurück, bliebe dieser Fall grün; der Test hält den Selektor-Treffer rot.
  const violating = [
    "<style>",
    "@media print {",
    "  #bob-feedback-link { display: block !important; }",
    "}",
    "</style>",
  ].join("\n");
  assert.match(validatePrintRules(violating), /#bob-feedback-link/);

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
