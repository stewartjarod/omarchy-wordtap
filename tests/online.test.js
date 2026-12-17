"use strict"
// Offline unless asked: dict-lookup consults the online sources only with WORDTAP_ONLINE=1, and the
// popup sets that in exactly one place, behind the confirmation row that shows the text and hosts.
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

test("the popup goes online only through searchOnline, or on every lookup once the user turns confirmation off", () => {
  const qml = read("WordTap.qml")
  assert.equal((qml.match(/WORDTAP_ONLINE/g) || []).length, 1)
  assert.match(qml, /env\.WORDTAP_ONLINE = online \? "1" : null/)
  // Two callers of _env: the lookup (online only as decided below) and the offline preview.
  assert.deepEqual(qml.match(/_env\([^)]*\)/g).filter((c) => c !== "_env(online)"), ["_env(root._pendingOnline)", "_env(false)"])
  assert.match(qml, /root\._pendingOnline = online === true \|\| root\.autoOnline/)
  assert.match(qml, /root\.autoOnline = r\.confirmOnline === false && \(r\.online \|\| \[\]\)\.length > 0/)
  assert.match(qml, /var env = \(\{ WORDTAP_QUERY: root\._pending, WORDTAP_ONLY: null, WORDTAP_ACCENT_RETRY: null, WORDTAP_SETSID: null \}\)/)
  const online = qml.match(/runLookup\([^)]*,\s*true\)/g) || []
  assert.deepEqual(online, ["runLookup(root.query, true)"])
  assert.match(qml, /function searchOnline\(\) \{\s*if \(root\.onlineOffer\) runLookup\(root\.query, true\)/)
  for (const f of ["scripts/lookup-at-cursor", "scripts/lookup-selection", "scripts/summon", "Service.qml"])
    assert.doesNotMatch(read(f), /WORDTAP_ONLINE/, f)
})

test("confirmation is on unless the user turns it off, and only then does the popup skip it", () => {
  assert.equal(JSON.parse(read("defaults.json")).confirmOnline, true)
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wordtap-confirm-"))
  try {
    fs.mkdirSync(path.join(home, "config/wordtap"), { recursive: true })
    const run = (cfg) => {
      fs.writeFileSync(path.join(home, "config/wordtap/config.json"), JSON.stringify(cfg))
      const r = spawnSync("bash", [script], { encoding: "utf8", env: { ...process.env,
        XDG_CONFIG_HOME: path.join(home, "config"), XDG_CACHE_HOME: path.join(home, "cache"), WORDTAP_QUERY: "dictionary", WORDTAP_ONLINE: "" } })
      return JSON.parse(r.stdout)
    }
    assert.equal(run({ sources: ["webster1913", "wikipedia"] }).confirmOnline, true)
    const off = run({ sources: ["webster1913", "wikipedia"], confirmOnline: false })
    assert.equal(off.confirmOnline, false)
    assert.equal(off.onlineUsed, false, "dict-lookup itself still never goes online without the flag")
    assert.equal(run({ sources: ["webster1913"], confirmOnline: "no" }).confirmOnline, true, "only a real false turns it off")
  } finally { fs.rmSync(home, { recursive: true, force: true }) }
  const qml = read("WordTap.qml")
  assert.match(qml, /if \(r\.confirmOnline === false && !r\.onlineUsed\)/)
  assert.match(qml, /if \(root\.onlineOffer && root\.result\.confirmOnline === false\) root\.searchOnline\(\)/)
})
