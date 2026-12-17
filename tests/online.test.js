"use strict"
// Offline unless asked: dict-lookup consults the online sources only with WORDTAP_ONLINE=1, which the
// popup sets in one place, behind the confirmation row that shows the text and hosts; or with
// WORDTAP_ONLINE=auto while the user's own config turns that confirmation off.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const os = require("os")
const path = require("path")
const { spawnSync } = require("child_process")

const root = path.join(__dirname, "..")
const script = path.join(root, "scripts", "dict-lookup")
const read = (f) => fs.readFileSync(path.join(root, f), "utf8")

test("the shipped defaults use only the bundled, offline dictionary", () => {
  assert.deepEqual(JSON.parse(read("defaults.json")).sources, ["webster1913"])
})

test("configured online sources are named, with their hosts, but never consulted without WORDTAP_ONLINE=1", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wordtap-online-"))
  try {
    fs.mkdirSync(path.join(home, "config/wordtap"), { recursive: true })
    fs.writeFileSync(path.join(home, "config/wordtap/config.json"),
      JSON.stringify({ sources: ["wiktionary", "wikipedia", "webster1913"] }))
    const cache = path.join(home, "cache")
    // A query Webster's lacks, so the accent search would run too if anything online were allowed.
    for (const q of ["dictionary", "Letzebuergesch"]) {
      const r = spawnSync("bash", [script], { encoding: "utf8", env: { ...process.env,
        XDG_CONFIG_HOME: path.join(home, "config"), XDG_CACHE_HOME: cache, WORDTAP_QUERY: q, WORDTAP_ONLINE: "" } })
      assert.equal(r.status, 0, r.stderr)
      const out = JSON.parse(r.stdout)
      assert.deepEqual(out.sections.map((s) => s.id), ["webster1913"], q)
      assert.equal(out.onlineUsed, false)
      assert.deepEqual(out.online.map((s) => [s.id, s.hosts]),
        [["wiktionary", ["kaikki.org", "en.wiktionary.org"]], ["wikipedia", ["en.wikipedia.org"]]])
    }
    const left = fs.existsSync(path.join(cache, "wordtap")) ? fs.readdirSync(path.join(cache, "wordtap")) : []
    for (const d of ["kaikki", "wikipedia", "suggest"]) assert.ok(!left.includes(d), `${d} cache written offline`)
  } finally { fs.rmSync(home, { recursive: true, force: true }) }
})

test("every online provider declares the hosts it contacts", () => {
  for (const f of fs.readdirSync(path.join(root, "providers"))) {
    const d = JSON.parse(read(path.join("providers", f)))
    if (d.kind === "sqlite") continue
    assert.ok(Array.isArray(d.hosts) && d.hosts.length > 0, f)
    assert.ok(d.hosts.includes(new URL(d.base).host), `${f}: base host listed`)
  }
})

test("the popup sends a confirmed lookup only through searchOnline; every other lookup lets dict-lookup decide", () => {
  const qml = read("WordTap.qml")
  assert.equal((qml.match(/WORDTAP_ONLINE/g) || []).length, 1)
  assert.match(qml, /env\.WORDTAP_ONLINE = mode === "1" \|\| mode === "auto" \? mode : null/)
  // Two callers of _env: the lookup ("1" only when confirmed, else "auto") and the offline preview.
  assert.deepEqual(qml.match(/_env\([^)]*\)/g).filter((c) => c !== "_env(mode)"), ["_env(root._pendingMode)", "_env(null)"])
  assert.match(qml, /var env = \(\{ WORDTAP_QUERY: root\._pending, WORDTAP_ONLY: null, WORDTAP_ACCENT_RETRY: null, WORDTAP_SETSID: null \}\)/)
  const online = qml.match(/runLookup\([^)]*,\s*true\)/g) || []
  assert.deepEqual(online, ["runLookup(root.query, true)"])
  assert.match(qml, /function searchOnline\(\) \{\s*if \(root\.onlineOffer\) runLookup\(root\.query, true\)/)
  for (const f of ["scripts/lookup-at-cursor", "scripts/lookup-selection", "scripts/summon", "Service.qml"])
    assert.doesNotMatch(read(f), /WORDTAP_ONLINE/, f)
})

test("WORDTAP_ONLINE=auto goes online only while the config, read on that lookup, turns confirmation off", () => {
  assert.equal(JSON.parse(read("defaults.json")).confirmOnline, true)
  // A copy of the plugin whose online sources point at a closed local port: nothing leaves the machine.
  const box = fs.mkdtempSync(path.join(os.tmpdir(), "wordtap-auto-"))
  try {
    for (const d of ["scripts", "providers", "data"]) fs.cpSync(path.join(root, d), path.join(box, d), { recursive: true })
    for (const f of ["defaults.json", "manifest.json"]) fs.copyFileSync(path.join(root, f), path.join(box, f))
    for (const id of ["wiktionary", "wikipedia"]) {
      const f = path.join(box, "providers", id + ".json"), d = JSON.parse(fs.readFileSync(f, "utf8"))
      d.base = "https://127.0.0.1:9/x"; fs.writeFileSync(f, JSON.stringify(d))
    }
    fs.mkdirSync(path.join(box, "config/wordtap"), { recursive: true })
    const run = (cfg, mode) => {
      fs.writeFileSync(path.join(box, "config/wordtap/config.json"), JSON.stringify(cfg))
      const r = spawnSync("bash", [path.join(box, "scripts/dict-lookup")], { encoding: "utf8", timeout: 20000, env: { ...process.env,
        XDG_CONFIG_HOME: path.join(box, "config"), XDG_CACHE_HOME: path.join(box, "cache"), WORDTAP_QUERY: "dictionary", WORDTAP_ONLINE: mode } })
      assert.equal(r.status, 0, r.stderr)
      return JSON.parse(r.stdout)
    }
    const sources = ["webster1913", "wikipedia"]
    assert.equal(run({ sources }, "auto").onlineUsed, false, "confirmation on (the default): auto stays offline")
    assert.equal(run({ sources }, "auto").confirmOnline, true)
    const off = run({ sources, confirmOnline: false }, "auto")
    assert.equal(off.confirmOnline, false)
    assert.equal(off.onlineUsed, true, "confirmation off: auto goes online")
    assert.equal(run({ sources, confirmOnline: true }, "auto").onlineUsed, false, "turned back on: the next lookup stays offline")
    assert.equal(run({ sources, confirmOnline: "no" }, "auto").onlineUsed, false, "only a real false turns it off")
    assert.equal(run({ sources, confirmOnline: false }, "yes").onlineUsed, false, "no other value goes online")
    assert.equal(run({ sources }, "1").onlineUsed, true, "1 (the user confirmed) goes online")
  } finally { fs.rmSync(box, { recursive: true, force: true }) }
})

test("the popup passes auto for every lookup it was not asked to send, and keeps no consent of its own", () => {
  const qml = read("WordTap.qml")
  assert.match(qml, /lookupProc\.environment = _env\(root\._pendingMode\)/)
  assert.match(qml, /root\._pendingMode = online === true \? "1" : \(online === "offline" \? "" : "auto"\)/)
  // Typing looks up on every pause: those lookups stay offline whatever the config says.
  assert.match(qml, /onTriggered: \{\s*if \(searchField\.text\.trim\(\)\.length > 0\) root\.runLookup\(searchField\.text, "offline"\)/)
  assert.doesNotMatch(qml, /searchOnline\(\)\s*\}\)/, "no automatic second, confirmed pass")
})
