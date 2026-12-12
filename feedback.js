/*!
 * Feedback und Verbesserungsvorschläge — zentrales Skript für alle Pages-Seiten.
 *
 * Wird von jeder Seite mit genau einer Zeile geladen:
 *   <script src="/feedback.js" data-bob-page="…" defer></script>
 *
 * FR-001…FR-008 (Ticket bobcat7849/home#1). Keine Abhängigkeiten; ein Fehler
 * in diesem Skript darf die Seite nie beeinträchtigen (alles in try/catch).
 *
 * TALLY_FORM_ID: die echte Formular-ID des gemeinsamen Tally-Formulars
 * «Feedback und Verbesserungsvorschläge» (dbYjzV). Ist das Formular nicht
 * erreichbar, zeigt ein Klick die FR-008-Meldung statt eines stillen Fehlers.
 *
 * Kanonische data-bob-page-Werte (QA-Testdesign, Abschnitt 1):
 *   bobcat7849 · Klima-OKR · Strommix Schweiz · AHV-Simulation ·
 *   Steuer-Schweiz · Wirtschaft DE & CH · Wohin fliesst das Bundesgeld? ·
 *   Gleichstellung CH · Marktsignale · Marktsignale — Methodik
 *
 * Entscheidungen zu den im QA-Testdesign benannten Lücken:
 * - Portal: data-bob-page="bobcat7849" (h1 und Portal-Karte der Index-Seite).
 * - Leeres oder fehlendes data-bob-page: Rückfall auf document.title.
 * - localStorage nicht verfügbar (Privacy-Modus): Drossel läuft inert weiter,
 *   das Formular bleibt nutzbar; kein Fehler.
 * - Drosselgrenze: exakt 5:00 Minuten nach dem Versand gilt als freigegeben
 *   (elapsed >= THROTTLE_MS), Zukunftswerte gelten als ungültig.
 */
(function () {
  "use strict";

  var FORM_ID = "dbYjzV";
  var EMBED_URL = "https://tally.so/widgets/embed.js";
  var LABEL = "Feedback und Verbesserungsvorschläge";
  var STORAGE_KEY = "bobfeedbackLastSubmit";
  var THROTTLE_MS = 5 * 60 * 1000;
  var FORM_TIMEOUT_MS = 10 * 1000;
  var NOTICE_MS = 8 * 1000;
  var FALLBACK_TEXT =
    "Das Feedback-Formular ist derzeit nicht erreichbar. " +
    "Alle Funktionen dieser Seite bleiben verfügbar — bitte später erneut versuchen.";

  if (window.__bobFeedbackInitialised) {
    return;
  }
  window.__bobFeedbackInitialised = true;

  var page = readPageLabel();
  var opening = false;
  var popupOpen = false;
  var formTimer = null;
  var noticeTimer = null;
  var embedPromise = null;

  function readPageLabel() {
    var script = document.currentScript;
    var value = "";
    if (script && script.dataset && typeof script.dataset.bobPage === "string") {
      value = script.dataset.bobPage;
    }
    value = (value || "").trim();
    return value || document.title || "Unbekannte Seite";
  }

  function onReady(callback) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", callback, { once: true });
    } else {
      callback();
    }
  }

  function injectStyle() {
    if (document.getElementById("bob-feedback-style")) {
      return;
    }
    var style = document.createElement("style");
    style.id = "bob-feedback-style";
    style.textContent =
      "#bob-feedback-button{position:fixed;right:1rem;bottom:1rem;z-index:2147483000;" +
      "max-width:calc(100vw - 2rem);padding:.7rem 1rem;border:1px solid rgba(255,255,255,.6);" +
      "border-radius:999px;background:#1f3a6e;color:#fff;cursor:pointer;text-align:left;" +
      'font:600 14px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;' +
      "box-shadow:0 4px 16px rgba(0,0,0,.35)}" +
      "#bob-feedback-button:hover,#bob-feedback-button:focus-visible{background:#2a4f93;" +
      "outline:3px solid #ffd166;outline-offset:2px}" +
      "#bob-feedback-link{display:inline-block;margin:.35rem 0;color:inherit;font:inherit;" +
      "text-decoration:underline;text-underline-offset:2px}" +
      "#bob-feedback-footer{padding:1rem;text-align:center;color:inherit;" +
      'font:14px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}' +
      "#bob-feedback-notice{position:fixed;right:1rem;bottom:4.75rem;z-index:2147483001;" +
      "max-width:min(24rem,calc(100vw - 2rem));padding:.8rem 1rem;border-radius:.6rem;" +
      "background:#111;color:#fff;border:1px solid rgba(255,255,255,.45);" +
      'font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;' +
      "box-shadow:0 6px 20px rgba(0,0,0,.4)}" +
      "#bob-feedback-notice[hidden]{display:none}" +
      "#bob-feedback-fallback{position:fixed;inset:0;z-index:2147483646;display:flex;" +
      "align-items:center;justify-content:center;padding:1rem;background:rgba(10,12,16,.62)}" +
      "#bob-feedback-fallback[hidden]{display:none}" +
      "#bob-feedback-fallback .bob-feedback-card{width:100%;max-width:32rem;padding:1.25rem;" +
      "border-radius:.8rem;background:#fff;color:#16181c;box-shadow:0 20px 60px rgba(0,0,0,.45);" +
      'font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}' +
      "#bob-feedback-fallback h2{margin:0 0 .6rem;font-size:1.15rem}" +
      "#bob-feedback-fallback p{margin:0 0 1rem}" +
      "#bob-feedback-fallback button{padding:.55rem .9rem;border:0;border-radius:.45rem;" +
      "background:#1f3a6e;color:#fff;font:inherit;cursor:pointer}" +
      "#bob-feedback-fallback button:focus-visible{outline:3px solid #ffd166;outline-offset:2px}" +
      "@media print{" +
      "#bob-feedback-button,#bob-feedback-link,#bob-feedback-footer," +
      "#bob-feedback-fallback,#bob-feedback-notice{display:none !important}}";
    (document.head || document.documentElement).appendChild(style);
  }

  function injectEntries() {
    if (document.getElementById("bob-feedback-button")) {
      return;
    }

    var button = document.createElement("button");
    button.id = "bob-feedback-button";
    button.type = "button";
    button.textContent = LABEL;
    button.setAttribute("aria-haspopup", "dialog");
    button.addEventListener("click", requestOpen);
    document.body.appendChild(button);

    var link = document.createElement("a");
    link.id = "bob-feedback-link";
    link.href = "#";
    link.textContent = LABEL;
    link.setAttribute("role", "button");
    link.addEventListener("click", function (event) {
      event.preventDefault();
      requestOpen();
    });

    var footer = document.querySelector("footer");
    if (footer) {
      footer.appendChild(link);
    } else {
      var ownFooter = document.createElement("footer");
      ownFooter.id = "bob-feedback-footer";
      ownFooter.appendChild(link);
      document.body.appendChild(ownFooter);
    }
  }

  function requestOpen() {
    if (opening) {
      return;
    }
    opening = true;
    try {
      var now = Date.now();
      var last = readLastSubmit();
      if (last !== null && now >= last && now - last < THROTTLE_MS) {
        opening = false;
        var minutes = Math.max(1, Math.ceil((THROTTLE_MS - (now - last)) / 60000));
        showThrottleNotice(minutes);
        return;
      }

      if (FORM_ID === "TALLY_FORM_ID_PLACEHOLDER") {
        opening = false;
        if (window.console && typeof window.console.warn === "function") {
          window.console.warn(
            "[bob-feedback] TALLY_FORM_ID_PLACEHOLDER ist keine echte Tally-Formular-ID; " +
              "FR-008-Meldung wird gezeigt."
          );
        }
        showFallback();
        return;
      }

      loadEmbed()
        .then(function (Tally) {
          try {
            Tally.openPopup(FORM_ID, {
              layout: "modal",
              overlay: true,
              width: 640,
              hiddenFields: { seite: page, url: window.location.href },
              autoClose: 3000
            });
            popupOpen = true;
            armFormTimeout();
          } catch (error) {
            showFallback();
          }
        })
        .catch(function () {
          showFallback();
        })
        .then(function () {
          opening = false;
        });
    } catch (error) {
      opening = false;
      degradeToFallback();
    }
  }

  function loadEmbed() {
    if (window.Tally && typeof window.Tally.openPopup === "function") {
      return Promise.resolve(window.Tally);
    }
    if (embedPromise) {
      return embedPromise;
    }
    embedPromise = new Promise(function (resolve, reject) {
      var settled = false;
      var loadTimer = setTimeout(function () {
        settle(reject, new Error("embed.js load timed out"));
      }, FORM_TIMEOUT_MS);
      function settle(callback, value) {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(loadTimer);
        callback(value);
      }
      var script = document.createElement("script");
      script.src = EMBED_URL;
      script.async = true;
      script.onload = function () {
        if (window.Tally && typeof window.Tally.openPopup === "function") {
          settle(resolve, window.Tally);
        } else {
          settle(reject, new Error("Tally global missing after embed.js"));
        }
      };
      script.onerror = function () {
        settle(reject, new Error("embed.js failed to load"));
      };
      (document.head || document.documentElement).appendChild(script);
    }).catch(function (error) {
      embedPromise = null;
      throw error;
    });
    return embedPromise;
  }

  function armFormTimeout() {
    clearTimeout(formTimer);
    formTimer = setTimeout(function () {
      formTimer = null;
      if (window.Tally && typeof window.Tally.closePopup === "function") {
        try {
          window.Tally.closePopup(FORM_ID);
        } catch (error) {
          /* Fallback-Meldung folgt trotzdem. */
        }
      }
      popupOpen = false;
      showFallback();
    }, FORM_TIMEOUT_MS);
  }

  function readLastSubmit() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return null;
      }
      var value = Number(raw);
      return Number.isFinite(value) ? value : null;
    } catch (error) {
      return null;
    }
  }

  function writeLastSubmit(value) {
    try {
      window.localStorage.setItem(STORAGE_KEY, String(value));
    } catch (error) {
      /* Privacy-Modus: Drossel läuft inert weiter, das Formular bleibt nutzbar. */
    }
  }

  function showThrottleNotice(minutes) {
    var notice = document.getElementById("bob-feedback-notice");
    if (!notice) {
      notice = document.createElement("div");
      notice.id = "bob-feedback-notice";
      notice.setAttribute("role", "status");
      notice.setAttribute("aria-live", "polite");
      document.body.appendChild(notice);
    }
    notice.textContent =
      "Vielen Dank! Ein weiteres Feedback ist möglich in " +
      minutes +
      (minutes === 1 ? " Minute." : " Minuten.");
    notice.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(function () {
      notice.hidden = true;
    }, NOTICE_MS);
  }

  function ensureFallback() {
    var modal = document.getElementById("bob-feedback-fallback");
    if (modal) {
      return modal;
    }

    modal = document.createElement("div");
    modal.id = "bob-feedback-fallback";
    modal.hidden = true;
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "bob-feedback-fallback-title");
    modal.setAttribute("aria-describedby", "bob-feedback-fallback-text");
    modal.addEventListener("click", function (event) {
      if (event.target === modal) {
        hideFallback();
      }
    });

    var card = document.createElement("div");
    card.className = "bob-feedback-card";

    var title = document.createElement("h2");
    title.id = "bob-feedback-fallback-title";
    title.textContent = "Feedback derzeit nicht möglich";

    var text = document.createElement("p");
    text.id = "bob-feedback-fallback-text";
    text.textContent = FALLBACK_TEXT;

    var close = document.createElement("button");
    close.id = "bob-feedback-fallback-close";
    close.type = "button";
    close.textContent = "Schliessen";
    close.addEventListener("click", hideFallback);

    card.appendChild(title);
    card.appendChild(text);
    card.appendChild(close);
    modal.appendChild(card);
    document.body.appendChild(modal);
    return modal;
  }

  function showFallback() {
    var modal = ensureFallback();
    modal.hidden = false;
    var close = document.getElementById("bob-feedback-fallback-close");
    if (close && typeof close.focus === "function") {
      close.focus();
    }
  }

  function hideFallback() {
    var modal = document.getElementById("bob-feedback-fallback");
    if (modal) {
      modal.hidden = true;
    }
  }

  function degradeToFallback() {
    try {
      showFallback();
    } catch (error) {
      /* Inert: die Seite bleibt voll funktionsfähig. */
    }
  }

  function onMessage(event) {
    try {
      var data = event && event.data;
      if (typeof data === "string") {
        try {
          data = JSON.parse(data);
        } catch (error) {
          // iFrameSizer- und andere Nicht-JSON-Nachrichten ignorieren.
          return;
        }
      }
      if (!data || typeof data !== "object") {
        return;
      }
      if (data.event === "Tally.FormLoaded") {
        clearTimeout(formTimer);
        formTimer = null;
        return;
      }
      if (data.event === "Tally.FormSubmitted") {
        writeLastSubmit(Date.now());
        popupOpen = false;
        clearTimeout(formTimer);
        formTimer = null;
        return;
      }
      if (data.event === "Tally.PopupClosed") {
        popupOpen = false;
        clearTimeout(formTimer);
        formTimer = null;
      }
    } catch (error) {
      degradeToFallback();
    }
  }

  function onBeforePrint() {
    if (popupOpen && window.Tally && typeof window.Tally.closePopup === "function") {
      try {
        window.Tally.closePopup(FORM_ID);
      } catch (error) {
        /* Print-CSS versteckt die eigenen Elemente unabhängig davon. */
      }
    }
    popupOpen = false;
  }

  function onKeydown(event) {
    try {
      if (event.key === "Escape" || event.key === "Esc") {
        hideFallback();
      }
    } catch (error) {
      degradeToFallback();
    }
  }

  function init() {
    try {
      injectStyle();
      injectEntries();
      window.addEventListener("message", onMessage);
      window.addEventListener("beforeprint", onBeforePrint);
      document.addEventListener("keydown", onKeydown);
    } catch (error) {
      /* Inert: die Seite bleibt voll funktionsfähig. */
    }
  }

  onReady(init);
})();
