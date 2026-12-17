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

// The query may be a highlighted password: nothing derived from it is kept on disk.
test("a lookup leaves nothing derived from the query on disk", () => sandbox(["webster1913"], (run, dir) => {
  const cache = path.dirname(dir)
  const rt = fs.mkdtempSync(path.join(os.tmpdir(), "wordtap-rt-"))
  try {
    for (const q of ["dictionary", "qwertyzzxx"]) run(q, { XDG_RUNTIME_DIR: rt })
    assert.deepEqual(fs.readdirSync(cache).filter((f) => !f.startsWith(".")), ["webster1913.sqlite"])
    assert.deepEqual(fs.readdirSync(path.join(rt, "wordtap")), [], "the work directory is removed")
  } finally { fs.rmSync(rt, { recursive: true, force: true }) }
}))

test("caches written by older versions are deleted", () => sandbox(["webster1913"], (run, dir) => {
  const cache = path.dirname(dir)
  for (const sub of ["kaikki", "wikipedia", "suggest", "result"]) {
    fs.mkdirSync(path.join(cache, sub), { recursive: true })
    fs.writeFileSync(path.join(cache, sub, "abc"), "{}")
  }
  fs.writeFileSync(path.join(cache, ".pruned"), "")
  run("dictionary")
  assert.deepEqual(fs.readdirSync(cache).sort(), ["webster1913.sqlite"])
}))

// One lookup at a time is bounded: it leads its own process group, so the popup's watchdog (SIGTERM)
// and the deadline stop every helper it started, not just the shell.
test("dict-lookup runs in its own process group under a deadline", () => {
  const src = fs.readFileSync(script, "utf8")
  assert.match(src, /exec "\$SETSID" -w -- \/usr\/bin\/bash "\$\{BASH_SOURCE\[0\]\}"/)
  assert.match(src, /trap stop_group EXIT/)
  assert.match(src, /trap 'exit 143' TERM INT HUP/)
  assert.match(src, /kill -TERM -- "-\$\$"/)
  assert.match(src, /readonly DEADLINE=8/)
  assert.doesNotMatch(src, /^\s*wait\s*$/m, "a bare wait also waits for the deadline timer")
  const qml = fs.readFileSync(path.join(__dirname, "..", "WordTap.qml"), "utf8")
  assert.match(qml, /lookupTimeoutMs: 10000/)
})

test("WORDTAP_ONLY narrows the configured sources and never adds one", () => sandbox(["webster1913"], (run) => {
  assert.deepEqual(run("dictionary", { WORDTAP_ONLY: "webster1913" }).sections.map((s) => s.id), ["webster1913"])
  const none = run("dictionary", { WORDTAP_ONLY: "wiktionary" })
  assert.equal(none.found, false)
  assert.deepEqual(none.sections, [])
}))

// Run as the first command of a pipeline in an interactive shell, dict-lookup leads a process group
// it shares with the rest of the pipeline. Its cleanup must not reach them: it runs in its own session.
test("dict-lookup's cleanup never signals the processes it shares a pipeline with", () => {
  const r = spawnSync("bash", ["-c", `set -m; WORDTAP_QUERY=dictionary bash ${JSON.stringify(script)} | cat >/dev/null; echo "\${PIPESTATUS[*]}"`],
    { encoding: "utf8", env: { ...process.env, XDG_CACHE_HOME: fs.mkdtempSync(path.join(os.tmpdir(), "wordtap-pipe-")) } })
  assert.equal(r.stdout.trim(), "0 0", r.stderr)
})

// Every spelling missing (a 404 each) must fail only those fetches: under set -e a failed `wait` once
// ended the whole Wiktionary query, so "Philosophy" lost the entries its lowercase spelling had.
test("a source whose every spelling misses still returns the others' answer", () => {
  const src = fs.readFileSync(script, "utf8")
  assert.match(src, /wait "\$\{p\[@\]\}" \|\| true/)
  assert.match(src, /wait "\$cpid" \|\| true/)
})
