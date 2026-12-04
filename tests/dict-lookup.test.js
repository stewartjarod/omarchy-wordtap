"use strict"
// scripts/dict-lookup, offline: only the bundled Webster's is configured, so nothing touches the network.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const os = require("os")
const path = require("path")
const { spawnSync } = require("child_process")

const script = path.join(__dirname, "..", "scripts", "dict-lookup")
function sandbox(sources, fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wordtap-dl-"))
  const cfg = path.join(root, "config"), cache = path.join(root, "cache")
  fs.mkdirSync(path.join(cfg, "wordtap"), { recursive: true })
  fs.writeFileSync(path.join(cfg, "wordtap", "config.json"), JSON.stringify({ sources }))
  const run = (word, env = {}) => {
    const r = spawnSync("bash", [script], { encoding: "utf8",
      env: { ...process.env, XDG_CONFIG_HOME: cfg, XDG_CACHE_HOME: cache, WORDTAP_QUERY: word, ...env } })
    assert.equal(r.status, 0, r.stderr)
    return JSON.parse(r.stdout)
  }
  try { fn(run, path.join(cache, "wordtap", "result")) } finally { fs.rmSync(root, { recursive: true, force: true }) }
}

test("a found answer is cached privately and served again unchanged", () => sandbox(["webster1913"], (run, dir) => {
  const a = run("dictionary")
  assert.equal(a.found, true)
  const files = fs.readdirSync(dir).filter((f) => !f.startsWith("."))
  assert.equal(files.length, 1)
  assert.equal(fs.statSync(path.join(dir, files[0])).mode & 0o777, 0o600)
  assert.deepEqual(run("dictionary"), a)
}))

test("a miss is never cached", () => sandbox(["webster1913"], (run, dir) => {
  assert.equal(run("qwertyzzxx").found, false)
  assert.equal(fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => !f.startsWith(".")).length : 0, 0)
}))

test("WORDTAP_ONLY narrows the configured sources and never adds one", () => sandbox(["webster1913"], (run) => {
  assert.deepEqual(run("dictionary", { WORDTAP_ONLY: "webster1913" }).sections.map((s) => s.id), ["webster1913"])
  const none = run("dictionary", { WORDTAP_ONLY: "wiktionary" })
  assert.equal(none.found, false)
  assert.deepEqual(none.sections, [])
}))

test("the cache is keyed by the source list", () => sandbox(["webster1913"], (run, dir) => {
  run("dictionary")
  run("dictionary", { WORDTAP_ONLY: "webster1913" })   // same list: same key
  assert.equal(fs.readdirSync(dir).filter((f) => !f.startsWith(".")).length, 1)
}))
