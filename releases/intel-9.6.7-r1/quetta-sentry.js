/*!
 * Quetta Office — GlitchTip 오류 리포터 (self-contained, no deps)
 * 브라우저 simple request(POST text/plain, key in query)로 CORS 프리플라이트 회피.
 */
(function () {
  "use strict";
  if (window.__quettaSentryLoaded) return;
  window.__quettaSentryLoaded = true;

  var KEY = "";
  var ENDPOINT = "" + KEY + "&sentry_version=7";
  if (!KEY) return;
  var RELEASE = "quetta-office@9.4.1";
  var ENVIRONMENT = "production";

  var sent = 0, MAX = 50;           // 세션당 상한 (폭주 방지)
  var seen = Object.create(null);   // 중복 억제

  function uuid() {
    return "xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0, v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function which() {
    var p = location.pathname || "";
    var m = p.match(/apps\/([a-z]+editor)/i);
    return m ? m[1] : "editor";
  }

  function frames(stack) {
    if (!stack) return undefined;
    var lines = String(stack).split("\n").slice(0, 30), out = [];
    for (var i = lines.length - 1; i >= 0; i--) {
      var ln = lines[i].trim();
      if (!ln) continue;
      out.push({ filename: location.href, function: ln.slice(0, 200) });
    }
    return out.length ? { frames: out } : undefined;
  }

  function send(type, value, stack, extra) {
    try {
      if (sent >= MAX) return;
      var sig = (type || "") + "|" + (value || "").slice(0, 120);
      if (seen[sig]) return;
      seen[sig] = 1; sent++;

      var evt = {
        event_id: uuid(),
        timestamp: new Date().toISOString(),
        platform: "javascript",
        level: "error",
        logger: "quetta-office",
        release: RELEASE,
        environment: ENVIRONMENT,
        server_name: which(),
        exception: { values: [{ type: type || "Error", value: (value || "").toString().slice(0, 2000), stacktrace: frames(stack) }] },
        tags: { app: "quetta-office", editor: which(), os: (navigator.platform || "") },
        extra: extra || {}
      };
      var xhr = new XMLHttpRequest();
      xhr.open("POST", ENDPOINT, true);
      // simple request: text/plain 로 preflight 회피 (커스텀 헤더 미사용)
      xhr.setRequestHeader("Content-Type", "text/plain;charset=UTF-8");
      xhr.send(JSON.stringify(evt));
    } catch (e) { /* 리포터 자체 오류는 무시 */ }
  }

  window.addEventListener("error", function (e) {
    var err = e && e.error;
    send(err && err.name, (err && err.message) || (e && e.message), err && err.stack,
      { filename: e && e.filename, lineno: e && e.lineno, colno: e && e.colno });
  });

  window.addEventListener("unhandledrejection", function (e) {
    var r = (e && e.reason) || {};
    send(r.name || "UnhandledRejection", r.message || String(r), r.stack, {});
  });

  // 수동 리포팅 훅 (플러그인/코드에서 window.QuettaReport(err) 호출 가능)
  window.QuettaReport = function (err, extra) {
    if (err && typeof err === "object") send(err.name, err.message, err.stack, extra);
    else send("Manual", String(err), null, extra);
  };
})();
