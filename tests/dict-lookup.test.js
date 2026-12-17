"use strict"
// scripts/dict-lookup, offline: only the bundled Webster's is configured, so nothing touches the network.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const os = require("os")
const path = require("path")
const { spawnSync } = require("child_process")

const script = path.join(__dirname, "..", "scripts", "dict-lookup")
const root = path.join(__dirname, "..")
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
test("dict-lookup runs in its own session under a deadline", () => {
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

// Every spelling of one form missing (a 404 each) must fail only those fetches: under set -e a failed
// `wait` once ended the whole Wiktionary query, so "Philosophy" lost the entries its lowercase spelling
// had. A fake curl, first on a copy's PATH, answers only the lowercase kaikki.org file and logs every URL.
test("a spelling that misses costs only itself, and no URL is asked for twice in one lookup", () => {
  const box = fs.mkdtempSync(path.join(os.tmpdir(), "wordtap-miss-"))
  try {
    for (const d of ["scripts", "providers", "data"]) fs.cpSync(path.join(root, d), path.join(box, d), { recursive: true })
    for (const f of ["defaults.json", "manifest.json"]) fs.copyFileSync(path.join(root, f), path.join(box, f))
    const bin = path.join(box, "bin"), log = path.join(box, "urls.log")
    fs.mkdirSync(bin)
    const entry = JSON.stringify({ word: "philosophy", lang: "English", pos: "noun", senses: [{ glosses: ["The love of wisdom."] }] })
    const body = path.join(box, "philosophy.jsonl")
    fs.writeFileSync(body, entry + "\n")
    fs.writeFileSync(path.join(bin, "curl"), `#!/bin/bash
url="$(sed -n 's/^url = "\\(.*\\)"$/\\1/p')"
printf '%s\\n' "$url" >> ${JSON.stringify(log)}
case "$url" in
  */p/ph/philosophy.jsonl) cat ${JSON.stringify(body)}; printf '200' ;;
  *) printf '\\n404' ;;
esac
`, { mode: 0o755 })
    const dl = path.join(box, "scripts/dict-lookup")
    fs.writeFileSync(dl, fs.readFileSync(dl, "utf8").replace(/^export PATH=/m, `export PATH=${bin}:`))
    fs.mkdirSync(path.join(box, "config/wordtap"), { recursive: true })
    fs.writeFileSync(path.join(box, "config/wordtap/config.json"), JSON.stringify({ sources: ["wiktionary", "webster1913"] }))
    const r = spawnSync("bash", [dl], { encoding: "utf8", timeout: 20000, env: { ...process.env,
      XDG_CONFIG_HOME: path.join(box, "config"), XDG_CACHE_HOME: path.join(box, "cache"), WORDTAP_QUERY: "Philosophy", WORDTAP_ONLINE: "1" } })
    assert.equal(r.status, 0, r.stderr)
    const out = JSON.parse(r.stdout)
    const wikt = out.sections.find((x) => x.id === "wiktionary")
    assert.ok(wikt && wikt.entries.some((e) => /love of wisdom/.test(e.text)), "the lowercase spelling's entry survives the cased misses")
    const urls = fs.readFileSync(log, "utf8").trim().split("\n")
    assert.ok(urls.some((u) => u.endsWith("/P/Ph/Philosophy.jsonl")), "the cased spelling was tried")
    assert.deepEqual(urls.filter((u, i) => urls.indexOf(u) !== i), [], "a URL asked for twice")
  } finally { fs.rmSync(box, { recursive: true, force: true }) }
})
