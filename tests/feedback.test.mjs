/**
 * TD-003…TD-009: Verhalten von feedback.js im Browser (Playwright + Chromium).
 *
 * Alle Tally-Aufrufe sind gestubbt: embed.js wird per Route beantwortet, die
 * FormLoaded/FormSubmitted-Events laufen als JSON-Strings von origin
 * https://tally.so wie beim echten Widget. Keine
 * Assertion geht gegen die echte Tally-Form (das ist MV-001…MV-006).
 *
 * FORM_ID: die Tests pinnen die echte Tally-Formular-ID dbYjzV. Der
 * Platzhalterpfad (FR-008-Fallback) wird separat über eine Kopie mit
 * TALLY_FORM_ID_PLACEHOLDER geprüft.
 *
 * Browser: Playwright startet den installierten Google Chrome (channel
 * "chrome"). Fehlt er, vorher `npx playwright install chromium` ausführen und
 * den channel-Parameter entfernen.
 *
 * Schwester-Repos: buildSite() liest die Live-Seiten aus den Nachbar-Repos
 * unter PROJECTS_ROOT. Fehlen sie, bricht before() absichtlich hart ab — anders
 * als injection.test.mjs, das den Sweep dann überspringt; diese Suite braucht
 * die Seiten als Fixture und darf nicht still grün werden.
 */

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const PROJECTS_ROOT = process.env.BOB_PROJECTS_ROOT || path.resolve(REPO_ROOT, "..");
const LABEL = "Feedback und Verbesserungsvorschläge";
const FORM_ID = "dbYjzV";
const STORAGE_KEY = "bobfeedbackLastSubmit";
const BASE_TIME = Date.UTC(2026, 11, 12, 10, 0, 0);
const INJECTED_IDS = [
  "bob-feedback-button",
  "bob-feedback-link",
  "bob-feedback-footer",
  "bob-feedback-fallback",
  "bob-feedback-notice",
];

const TALLY_STUB = `
window.__bobTally = { open: [], close: [] };
window.Tally = {
  openPopup: function (id, options) {
    window.__bobTally.open.push({ id: id, options: options });
  },
  closePopup: function (id) {
    window.__bobTally.close.push(id);
  }
};
`;

/**
 * Echte Tally-Widget-Nachrichten sind JSON-Strings von origin https://tally.so.
 * Die Tests lösen sie als MessageEvent mit dieser Herkunft aus, damit der
 * String-Pfad und eine künftige Origin-Prüfung realistisch getroffen werden.
 */
function dispatchTallyMessage(page, data, origin = "https://tally.so") {
  return page.evaluate(
    ([messageData, messageOrigin]) => {
      window.dispatchEvent(
        new MessageEvent("message", { data: messageData, origin: messageOrigin }),
      );
    },
    [data, origin],
  );
}

function postTallyEvent(page, eventName, payload = {}) {
  return dispatchTallyMessage(page, JSON.stringify({ event: eventName, payload }));
}

let browser;
let server;
let origin;
let siteDir;

function writePage(name, html) {
  const target = path.join(siteDir, name);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, html, "utf8");
}

function fixturePage({ title, body, scriptTag, extraScript = "" }) {
  return `<!doctype html>
<html lang="de">
<head><meta charset="utf-8"><title>${title}</title></head>
<body>
${body}
${extraScript}
${scriptTag}
</body>
</html>
`;
}

function buildSite() {
  siteDir = mkdtempSync(path.join(os.tmpdir(), "bob-feedback-tests-"));

  copyFileSync(path.join(REPO_ROOT, "index.html"), path.join(siteDir, "index.html"));
  writePage(
    "klima-okr/index.html",
    readFileSync(path.join(PROJECTS_ROOT, "klima-okr", "dashboard.html"), "utf8"),
  );
  writePage(
    "steuer-schweiz/index.html",
    readFileSync(path.join(PROJECTS_ROOT, "steuer-schweiz", "web", "pages", "index.html"), "utf8"),
  );
  writePage(
    "bund-finanzfluss/index.html",
    readFileSync(path.join(PROJECTS_ROOT, "bund-finanzfluss", "index.html"), "utf8"),
  );
  writePage(
    "gleichstellung-ch/index.html",
    readFileSync(path.join(PROJECTS_ROOT, "gleichstellung-ch", "index.html"), "utf8"),
  );

  const script = readFileSync(path.join(REPO_ROOT, "feedback.js"), "utf8");
  writeFileSync(path.join(siteDir, "feedback.js"), script, "utf8");
  writeFileSync(
    path.join(siteDir, "feedback-placeholder.js"),
    script.replace(
      'var FORM_ID = "dbYjzV";',
      'var FORM_ID = "TALLY_FORM_ID_PLACEHOLDER";',
    ),
    "utf8",
  );

  const actionScript = `<script>
document.getElementById("page-action").addEventListener("click", function () {
  document.body.dataset.clicked = "1";
});
</script>`;

  writePage(
    "footer.html",
    fixturePage({
      title: "Marktsignale Testseite",
      body: '<main><button id="page-action" type="button">Seite bedienbar</button></main><footer id="site-footer"><p>Fusszeile</p></footer>',
      extraScript: actionScript,
      scriptTag: '<script src="/feedback.js" data-bob-page="Marktsignale" defer></script>',
    }),
  );

  writePage(
    "empty-label.html",
    fixturePage({
      title: "Leere Kennung",
      body: "<main>Inhalt</main>",
      scriptTag: '<script src="/feedback.js" data-bob-page="" defer></script>',
    }),
  );

  writePage(
    "missing-label.html",
    fixturePage({
      title: "Fehlende Kennung",
      body: "<main>Inhalt</main>",
      scriptTag: '<script src="/feedback.js" defer></script>',
    }),
  );

  writePage(
    "placeholder.html",
    fixturePage({
      title: "Platzhalter",
      body: "<main>Inhalt</main>",
      scriptTag: '<script src="/feedback-placeholder.js" data-bob-page="Platzhalter" defer></script>',
    }),
  );
}

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
};

function startServer() {
  return new Promise((resolve) => {
    server = createServer((request, response) => {
      const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
      let relative = requestPath === "/" ? "index.html" : requestPath.replace(/^\/+/, "");
      if (relative.endsWith("/")) {
        relative += "index.html";
      }
      const file = path.join(siteDir, relative);
      if (!file.startsWith(siteDir)) {
        response.writeHead(403);
        response.end();
        return;
      }
      try {
        const body = readFileSync(file);
        response.writeHead(200, {
          "content-type": CONTENT_TYPES[path.extname(file)] || "application/octet-stream",
        });
        response.end(body);
      } catch {
        response.writeHead(404);
        response.end("not found");
      }
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      origin = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });
}

async function openFixture(options = {}) {
  const {
    url = "/",
    tally = "stub",
    clockTime = null,
    colorScheme = "light",
    blockFeedback = false,
    initScript = null,
  } = options;

  const context = await browser.newContext({ colorScheme });
  let tallyRequests = 0;

  await context.route("**/*", async (route) => {
    const requestUrl = new URL(route.request().url());
    if (blockFeedback && requestUrl.href === `${origin}/feedback.js`) {
      tallyRequests += 1;
      return route.abort("failed");
    }
    if (requestUrl.origin === origin) {
      return route.continue();
    }
    if (requestUrl.href === "https://tally.so/widgets/embed.js") {
      tallyRequests += 1;
      if (tally === "fail") {
        return route.abort("failed");
      }
      if (tally === "hang") {
        return;
      }
      return route.fulfill({
        status: 200,
        contentType: "text/javascript",
        body: TALLY_STUB,
      });
    }
    return route.abort("blockedbyclient");
  });

  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  if (clockTime !== null) {
    await page.clock.install({ time: new Date(clockTime) });
  }
  if (initScript) {
    await page.addInitScript(initScript);
  }
  await page.goto(`${origin}${url}`, { waitUntil: "load" });
  return {
    context,
    page,
    pageErrors,
    tallyRequests: () => tallyRequests,
  };
}

async function withFixture(options, callback) {
  const fixture = await openFixture(options);
  try {
    await callback(fixture);
  } finally {
    await fixture.context.close();
  }
}

function assertEntries(page, { footerSelector = null, ownFooter = false }) {
  return (async () => {
    await page.waitForSelector("#bob-feedback-button");
    assert.equal(await page.textContent("#bob-feedback-button"), LABEL);
    assert.equal(await page.textContent("#bob-feedback-link"), LABEL);
    if (ownFooter) {
      assert.equal(await page.locator("#bob-feedback-footer #bob-feedback-link").count(), 1);
      assert.equal(await page.locator("footer").count(), 1);
    } else {
      assert.equal(await page.locator(`${footerSelector} #bob-feedback-link`).count(), 1);
      assert.equal(await page.locator("#bob-feedback-footer").count(), 0);
    }
  })();
}

function relativeLuminance([r, g, b]) {
  const channels = [r, g, b].map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function parseRgb(value) {
  const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(value);
  assert.ok(match, `unexpected colour ${value}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

before(async () => {
  buildSite();
  await startServer();
  browser = await chromium.launch({
    channel: "chrome",
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
});

after(async () => {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
});

test("TD-003: beide Einstiegspunkte, gleiche Bezeichnung, Footer-Form, embed.js erst nach Klick", async () => {
  const fixtures = [
    { url: "/", label: "bobcat7849", ownFooter: true },
    { url: "/klima-okr/", label: "Klima-OKR", footerSelector: ".page-foot" },
    { url: "/steuer-schweiz/", label: "Steuer-Schweiz", ownFooter: true },
    { url: "/footer.html", label: "Marktsignale", footerSelector: "#site-footer" },
  ];

  for (const fixture of fixtures) {
    await withFixture({ url: fixture.url }, async ({ page, tallyRequests }) => {
      await assertEntries(page, fixture);
      assert.equal(tallyRequests(), 0, `${fixture.url}: embed.js loaded before first click`);
      assert.equal(await page.getAttribute("#bob-feedback-button", "aria-haspopup"), "dialog");
    });
  }
});

test("TD-003 Edge: Floating-Button bleibt im Dark Mode kontrastreich sichtbar", async () => {
  await withFixture({ url: "/", colorScheme: "dark" }, async ({ page }) => {
    await page.waitForSelector("#bob-feedback-button");
    const colours = await page.evaluate(() => {
      const style = getComputedStyle(document.getElementById("bob-feedback-button"));
      return { background: style.backgroundColor, foreground: style.color };
    });
    const background = relativeLuminance(parseRgb(colours.background));
    const foreground = relativeLuminance(parseRgb(colours.foreground));
    const ratio =
      (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05);
    assert.ok(ratio >= 4.5, `contrast ratio ${ratio.toFixed(2)} is too low`);
  });
});

test("TD-004: beide Einstiegspunkte öffnen dasselbe Formular mit seite/url (FR-002, FR-004, FR-005)", async () => {
  const fixtures = [
    { url: "/footer.html", label: "Marktsignale" },
    { url: "/", label: "bobcat7849" },
  ];

  for (const fixture of fixtures) {
    await withFixture({ url: fixture.url }, async ({ page }) => {
      await page.waitForSelector("#bob-feedback-button");
      const locationBefore = page.url();

      await page.click("#bob-feedback-button");
      await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 1);
      await page.click("#bob-feedback-link");
      await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 2);

      const calls = await page.evaluate(() => window.__bobTally.open);
      assert.equal(calls.length, 2);
      for (const call of calls) {
        assert.equal(call.id, FORM_ID);
        assert.equal(call.options.layout, "modal");
        assert.equal(call.options.overlay, true);
        assert.equal(call.options.hiddenFields.seite, fixture.label);
        assert.equal(
          call.options.hiddenFields.url,
          await page.evaluate(() => location.href),
        );
      }
      assert.equal(page.url(), locationBefore, "FR-005: no navigation");
    });
  }
});

test("TD-004 Lücke: leeres oder fehlendes data-bob-page fällt auf document.title zurück", async () => {
  const fixtures = [
    { url: "/empty-label.html", title: "Leere Kennung" },
    { url: "/missing-label.html", title: "Fehlende Kennung" },
  ];

  for (const fixture of fixtures) {
    await withFixture({ url: fixture.url }, async ({ page }) => {
      await page.waitForSelector("#bob-feedback-button");
      await page.click("#bob-feedback-button");
      await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 1);
      const call = await page.evaluate(() => window.__bobTally.open[0]);
      assert.equal(call.options.hiddenFields.seite, fixture.title);
    });
  }
});

test("TD-005: Drossel sperrt unter 5 Minuten, gibt ab 5:00 frei und ignoriert Zukunftsstempel", async () => {
  await withFixture(
    { url: "/footer.html", clockTime: BASE_TIME },
    async ({ page, tallyRequests }) => {
      await page.waitForSelector("#bob-feedback-button");
      await page.evaluate(
        ([key, value]) => localStorage.setItem(key, String(value)),
        [STORAGE_KEY, BASE_TIME - 4 * 60 * 1000],
      );
      await page.click("#bob-feedback-button");
      await page.waitForSelector("#bob-feedback-notice:not([hidden])");
      const notice = await page.textContent("#bob-feedback-notice");
      assert.match(notice, /\d+\s*Minuten?/i);
      assert.equal(await page.evaluate(() => window.__bobTally), undefined);
      assert.equal(tallyRequests(), 0);
    },
  );

  await withFixture({ url: "/footer.html", clockTime: BASE_TIME }, async ({ page }) => {
    await page.waitForSelector("#bob-feedback-button");
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, String(value)),
      [STORAGE_KEY, BASE_TIME - 5 * 60 * 1000],
    );
    await page.click("#bob-feedback-button");
    await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 1);
  });

  await withFixture({ url: "/footer.html", clockTime: BASE_TIME }, async ({ page }) => {
    await page.waitForSelector("#bob-feedback-button");
    await page.click("#bob-feedback-button");
    await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 1);
  });

  await withFixture({ url: "/footer.html", clockTime: BASE_TIME }, async ({ page }) => {
    await page.waitForSelector("#bob-feedback-button");
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, String(value)),
      [STORAGE_KEY, BASE_TIME + 60 * 60 * 1000],
    );
    await page.click("#bob-feedback-button");
    await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 1);
  });
});

test("TD-005: Schlüssel entsteht nur bei Tally.FormSubmitted, nicht beim Öffnen oder Schliessen", async () => {
  await withFixture({ url: "/footer.html", clockTime: BASE_TIME }, async ({ page }) => {
    await page.waitForSelector("#bob-feedback-button");
    await page.click("#bob-feedback-button");
    await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 1);

    await postTallyEvent(page, "Tally.FormLoaded");
    await postTallyEvent(page, "Tally.PopupClosed");
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY), null);

    await page.click("#bob-feedback-button");
    await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 2);
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY), null);

    await postTallyEvent(page, "Tally.FormSubmitted");
    const stored = Number(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY));
    assert.ok(stored >= BASE_TIME && stored < BASE_TIME + 10_000, String(stored));
  });
});

test("TD-005 Edge: localStorage wirft (Privacy-Modus) — Formular bleibt nutzbar, kein Crash", async () => {
  await withFixture(
    {
      url: "/footer.html",
      clockTime: BASE_TIME,
      initScript: () => {
        Object.defineProperty(window, "localStorage", {
          configurable: true,
          get() {
            throw new Error("localStorage blocked");
          },
        });
      },
    },
    async ({ page, pageErrors }) => {
      await page.waitForSelector("#bob-feedback-button");
      await page.click("#bob-feedback-button");
      await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 1);
      await postTallyEvent(page, "Tally.FormSubmitted");
      assert.deepEqual(pageErrors, []);
    },
  );
});

test("TD-006: embed.js-Ladefehler zeigt deutsche Meldung, schliessbar per Button und Esc, Seite bleibt bedienbar (FR-008)", async () => {
  await withFixture({ url: "/footer.html", tally: "fail" }, async ({ page, tallyRequests, pageErrors }) => {
    await page.waitForSelector("#bob-feedback-button");
    await page.click("#bob-feedback-button");
    await page.waitForSelector("#bob-feedback-fallback:not([hidden])");

    const text = await page.textContent("#bob-feedback-fallback-text");
    assert.match(text, /nicht erreichbar/);
    assert.match(text, /verfügbar/);
    assert.equal(await page.evaluate(() => window.__bobTally), undefined);
    assert.equal(tallyRequests(), 1);

    await page.click("#bob-feedback-fallback-close");
    assert.equal(await page.isVisible("#bob-feedback-fallback"), false);

    await page.click("#bob-feedback-button");
    await page.waitForSelector("#bob-feedback-fallback:not([hidden])");
    await page.keyboard.press("Escape");
    assert.equal(await page.isVisible("#bob-feedback-fallback"), false);

    await page.click("#page-action");
    assert.equal(await page.evaluate(() => document.body.dataset.clicked), "1");
    assert.deepEqual(pageErrors, []);
  });
});

test("FR-008: nie antwortendes embed.js endet nach 10 s im Fallback und der Button bleibt nutzbar", async () => {
  await withFixture(
    { url: "/footer.html", tally: "hang", clockTime: BASE_TIME },
    async ({ page, pageErrors }) => {
      await page.waitForSelector("#bob-feedback-button");
      const firstLoad = page.waitForRequest(
        (request) => request.url() === "https://tally.so/widgets/embed.js",
      );
      await page.click("#bob-feedback-button");
      await firstLoad;
      await page.clock.fastForward(10_000);
      await page.waitForSelector("#bob-feedback-fallback:not([hidden])");
      assert.match(await page.textContent("#bob-feedback-fallback-text"), /nicht erreichbar/);

      await page.click("#bob-feedback-fallback-close");
      assert.equal(await page.isVisible("#bob-feedback-fallback"), false);

      await page.click("#bob-feedback-button");
      await page.clock.fastForward(10_000);
      await page.waitForSelector("#bob-feedback-fallback:not([hidden])");
      assert.deepEqual(pageErrors, []);
    },
  );
});

test("TD-007: fehlendes Tally.FormLoaded nach 10 s schliesst das Popup und zeigt die Meldung", async () => {
  await withFixture({ url: "/footer.html", clockTime: BASE_TIME }, async ({ page }) => {
    await page.waitForSelector("#bob-feedback-button");
    await page.click("#bob-feedback-button");
    await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 1);

    await page.clock.fastForward(10_000);
    await page.waitForSelector("#bob-feedback-fallback:not([hidden])");
    assert.deepEqual(await page.evaluate(() => window.__bobTally.close), [FORM_ID]);

    await page.click("#bob-feedback-fallback-close");
    await page.click("#bob-feedback-button");
    await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 2);
    assert.equal(await page.isVisible("#bob-feedback-fallback"), false);

    await page.clock.fastForward(10_000);
    await page.waitForSelector("#bob-feedback-fallback:not([hidden])");
    assert.equal(await page.locator("#bob-feedback-fallback").count(), 1);
    assert.equal((await page.evaluate(() => window.__bobTally.close)).length, 2);
  });
});

test("TD-007 Kontrollfall: FormLoaded bei 9,9 s verhindert den Fallback", async () => {
  await withFixture({ url: "/footer.html", clockTime: BASE_TIME }, async ({ page }) => {
    await page.waitForSelector("#bob-feedback-button");
    await page.click("#bob-feedback-button");
    await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 1);

    await page.clock.fastForward(9_900);
    await postTallyEvent(page, "Tally.FormLoaded");
    await page.clock.fastForward(200);

    assert.equal(await page.isVisible("#bob-feedback-fallback"), false);
    assert.deepEqual(await page.evaluate(() => window.__bobTally.close), []);
  });
});

// Revert-Empfindlichkeit: ohne String-Parsing bliebe die echte FormLoaded-
// Nachricht unerkannt, der 10-s-Timer liefe weiter und der Fallback käme.
test("TD-007 Regression: echte Tally-FormLoaded-Nachricht (JSON-String) verhindert den Fallback", async () => {
  await withFixture({ url: "/footer.html", clockTime: BASE_TIME }, async ({ page }) => {
    await page.waitForSelector("#bob-feedback-button");
    await page.click("#bob-feedback-button");
    await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 1);

    await postTallyEvent(page, "Tally.FormLoaded", { formId: FORM_ID });
    await page.clock.fastForward(10_000);

    assert.equal(await page.isVisible("#bob-feedback-fallback"), false);
    assert.deepEqual(await page.evaluate(() => window.__bobTally.close), []);
  });
});

// Revert-Empfindlichkeit: ohne String-Parsing bliebe FormSubmitted unerkannt,
// der Drossel-Schlüssel fehlte und der zweite Klick öffnete das Formular erneut.
test("TD-005 Regression: echte Tally-FormSubmitted-Nachricht schreibt den Drossel-Schlüssel", async () => {
  await withFixture({ url: "/footer.html", clockTime: BASE_TIME }, async ({ page }) => {
    await page.waitForSelector("#bob-feedback-button");
    await page.click("#bob-feedback-button");
    await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 1);

    await postTallyEvent(page, "Tally.FormSubmitted", { formId: FORM_ID });
    const stored = Number(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY));
    assert.ok(stored >= BASE_TIME && stored < BASE_TIME + 10_000, String(stored));

    await page.click("#bob-feedback-button");
    await page.waitForSelector("#bob-feedback-notice:not([hidden])");
    assert.equal(await page.evaluate(() => window.__bobTally.open.length), 1);
  });
});

// Revert-Empfindlichkeit: ohne String-Parsing bliebe PopupClosed unerkannt, der
// 10-s-Timer liefe weiter und der Fallback käme trotz geschlossenem Popup.
test("TD-007 Regression: echte Tally-PopupClosed-Nachricht räumt den Formular-Timer ab", async () => {
  await withFixture({ url: "/footer.html", clockTime: BASE_TIME }, async ({ page }) => {
    await page.waitForSelector("#bob-feedback-button");
    await page.click("#bob-feedback-button");
    await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 1);

    await postTallyEvent(page, "Tally.PopupClosed", { formId: FORM_ID });
    await page.clock.fastForward(10_000);

    assert.equal(await page.isVisible("#bob-feedback-fallback"), false);
    assert.deepEqual(await page.evaluate(() => window.__bobTally.close), []);
  });
});

// Revert-Empfindlichkeit: fehlte der try/catch um JSON.parse, liefe ein
// iFrameSizer-String in den Fallback-Zweig und die Meldung ginge auf.
test("TD-007 Regression: Nicht-JSON-iFrameSizer-Nachricht bricht nichts und ändert keinen Zustand", async () => {
  await withFixture({ url: "/footer.html", clockTime: BASE_TIME }, async ({ page, pageErrors }) => {
    await page.waitForSelector("#bob-feedback-button");
    await page.click("#bob-feedback-button");
    await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 1);

    await dispatchTallyMessage(page, "[iFrameSizer]message:0:8.5:10");
    assert.equal(await page.isVisible("#bob-feedback-fallback"), false);
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY), null);
    assert.deepEqual(pageErrors, []);

    await page.clock.fastForward(10_000);
    await page.waitForSelector("#bob-feedback-fallback:not([hidden])");
    assert.deepEqual(await page.evaluate(() => window.__bobTally.close), [FORM_ID]);
  });
});

// Revert-Empfindlichkeit: fiele der bisherige Objekt-Pfad weg, bliebe diese
// defensive Form unerkannt, obwohl sie vor dem Fix die einzige war.
test("TD-007 Regression: bisherige objektförmige Tally-Nachricht bleibt akzeptiert", async () => {
  await withFixture({ url: "/footer.html", clockTime: BASE_TIME }, async ({ page }) => {
    await page.waitForSelector("#bob-feedback-button");
    await page.click("#bob-feedback-button");
    await page.waitForFunction(() => window.__bobTally && window.__bobTally.open.length === 1);

    await dispatchTallyMessage(page, { event: "Tally.FormLoaded" });
    await page.clock.fastForward(10_000);

    assert.equal(await page.isVisible("#bob-feedback-fallback"), false);
    assert.deepEqual(await page.evaluate(() => window.__bobTally.close), []);
  });
});

test("TD-008: @media print versteckt alle fünf injizierten Elemente, nie den Seiteninhalt (FR-006)", async () => {
  await withFixture({ url: "/footer.html" }, async ({ page }) => {
    await page.waitForSelector("#bob-feedback-button");
    const style = await page.textContent("#bob-feedback-style");
    const printBlock = style.slice(style.indexOf("@media print"));
    assert.ok(printBlock.startsWith("@media print"));
    for (const id of INJECTED_IDS) {
      assert.ok(printBlock.includes(`#${id}`), `print block misses #${id}`);
    }
    assert.match(printBlock, /display:\s*none\s*!important/);

    await page.emulateMedia({ media: "print" });
    for (const id of ["bob-feedback-button", "bob-feedback-link"]) {
      assert.equal(
        await page.evaluate(
          (elementId) => getComputedStyle(document.getElementById(elementId)).display,
          id,
        ),
        "none",
        id,
      );
    }
    assert.notEqual(
      await page.evaluate(() => getComputedStyle(document.querySelector("main")).display),
      "none",
    );
    assert.notEqual(
      await page.evaluate(() => getComputedStyle(document.getElementById("site-footer")).display),
      "none",
    );
  });

  await withFixture({ url: "/footer.html", clockTime: BASE_TIME }, async ({ page }) => {
    await page.waitForSelector("#bob-feedback-button");
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, String(value)),
      [STORAGE_KEY, BASE_TIME - 4 * 60 * 1000],
    );
    await page.click("#bob-feedback-button");
    await page.waitForSelector("#bob-feedback-notice:not([hidden])");
    await page.emulateMedia({ media: "print" });
    assert.equal(
      await page.evaluate(() => getComputedStyle(document.getElementById("bob-feedback-notice")).display),
      "none",
    );
  });

  await withFixture({ url: "/footer.html", tally: "fail" }, async ({ page }) => {
    await page.waitForSelector("#bob-feedback-button");
    await page.click("#bob-feedback-button");
    await page.waitForSelector("#bob-feedback-fallback:not([hidden])");
    await page.emulateMedia({ media: "print" });
    assert.equal(
      await page.evaluate(
        () => getComputedStyle(document.getElementById("bob-feedback-fallback")).display,
      ),
      "none",
    );
  });

  await withFixture(
    { url: "/gleichstellung-ch/", clockTime: BASE_TIME, tally: "fail" },
    async ({ page }) => {
      await page.waitForSelector("#bob-feedback-button");

      await page.evaluate(
        ([key, value]) => localStorage.setItem(key, String(value)),
        [STORAGE_KEY, BASE_TIME - 4 * 60 * 1000],
      );
      await page.click("#bob-feedback-button");
      await page.waitForSelector("#bob-feedback-notice:not([hidden])");

      await page.evaluate((key) => localStorage.removeItem(key), STORAGE_KEY);
      await page.click("#bob-feedback-button");
      await page.waitForSelector("#bob-feedback-fallback:not([hidden])");

      await page.emulateMedia({ media: "print" });

      // Die Seite hat eigene <footer>-Elemente; feedback.js hängt den Link dort
      // ein und erzeugt kein #bob-feedback-footer. Alle fünf Selektoren stehen
      // dennoch im injizierten Print-Block, die vier vorhandenen Elemente
      // müssen real verschwinden.
      const style = await page.textContent("#bob-feedback-style");
      const printBlock = style.slice(style.indexOf("@media print"));
      for (const id of INJECTED_IDS) {
        assert.ok(printBlock.includes(`#${id}`), `print block misses #${id}`);
      }
      assert.equal(
        await page.evaluate(() => document.getElementById("bob-feedback-footer")),
        null,
        "eigene Seite hat einen <footer>, daher kein injizierter #bob-feedback-footer",
      );
      for (const id of INJECTED_IDS.filter((elementId) => elementId !== "bob-feedback-footer")) {
        assert.equal(
          await page.evaluate(
            (elementId) => getComputedStyle(document.getElementById(elementId)).display,
            id,
          ),
          "none",
          id,
        );
      }
      for (const selector of [".controls", ".counter", ".progress"]) {
        assert.equal(
          await page.evaluate(
            (pageSelector) => getComputedStyle(document.querySelector(pageSelector)).display,
            selector,
          ),
          "none",
          `deck print CSS keeps ${selector} hidden`,
        );
      }
      assert.notEqual(
        await page.evaluate(() => getComputedStyle(document.querySelector("h1")).display),
        "none",
        "page content remains printable",
      );
    },
  );
});

test("TD-009: ohne feedback.js bleiben die Seiten funktionsfähig und fehlerfrei", async () => {
  const fixtures = [
    {
      url: "/",
      check: async (page) => {
        assert.equal(await page.textContent("h1"), "bobcat7849");
        assert.equal(await page.locator("main ul li").count(), 8);
      },
    },
    {
      url: "/klima-okr/",
      check: async (page) => {
        assert.ok((await page.locator("figure.chart").count()) > 0);
      },
    },
    {
      url: "/bund-finanzfluss/",
      check: async (page) => {
        assert.equal(await page.locator("#chart-fallback").count(), 1);
        assert.equal(await page.locator("#kpi-income").count(), 1);
      },
    },
    {
      url: "/steuer-schweiz/",
      check: async (page) => {
        assert.equal(await page.locator("#ladebalken").count(), 1);
        assert.equal(await page.textContent("h1"), "Steuerbelastung und Steueraufkommen");
      },
    },
  ];

  for (const fixture of fixtures) {
    await withFixture(
      { url: fixture.url, blockFeedback: true },
      async ({ page, pageErrors }) => {
        await fixture.check(page);
        assert.equal(await page.evaluate(() => window.__bobFeedbackInitialised), undefined);
        assert.deepEqual(pageErrors, [], `${fixture.url}: page errors`);
      },
    );
  }
});

test("TD-009 Edge: ein Fehler mitten in der Initialisierung bricht die Seite nicht", async () => {
  await withFixture(
    {
      url: "/footer.html",
      initScript: () => {
        const original = Document.prototype.querySelector;
        Document.prototype.querySelector = function (selector) {
          if (selector === "footer") {
            throw new Error("midway failure");
          }
          return original.call(this, selector);
        };
      },
    },
    async ({ page, pageErrors }) => {
      await page.waitForSelector("#bob-feedback-button");
      await page.click("#page-action");
      assert.equal(await page.evaluate(() => document.body.dataset.clicked), "1");
      assert.deepEqual(pageErrors, []);
    },
  );
});

test("FR-008: Platzhalter-FORM_ID endet sichtbar im Fallback, ohne Tally zu laden", async () => {
  await withFixture({ url: "/placeholder.html" }, async ({ page, tallyRequests, pageErrors }) => {
    await page.waitForSelector("#bob-feedback-button");
    await page.click("#bob-feedback-button");
    await page.waitForSelector("#bob-feedback-fallback:not([hidden])");
    const text = await page.textContent("#bob-feedback-fallback-text");
    assert.match(text, /nicht erreichbar/);
    assert.match(text, /verfügbar/);
    assert.equal(tallyRequests(), 0);
    assert.deepEqual(pageErrors, []);
  });
});
