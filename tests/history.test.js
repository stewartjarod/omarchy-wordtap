"use strict"
// scripts/history: recents are opt-in, private, and only ever words or short phrases.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const os = require("os")
const path = require("path")
const { spawnSync } = require("child_process")

const history = path.join(__dirname, "..", "scripts", "history")
function sandbox(config, fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wordtap-hist-"))
  const cfg = path.join(root, "config"), state = path.join(root, "state")
  fs.mkdirSync(path.join(cfg, "wordtap"), { recursive: true })
  if (config) fs.writeFileSync(path.join(cfg, "wordtap", "config.json"), JSON.stringify(config))
  const env = { ...process.env, XDG_CONFIG_HOME: cfg, XDG_STATE_HOME: state }
  const run = (arg, word) => spawnSync("bash", [history, arg], { encoding: "utf8", env: { ...env, WORDTAP_QUERY: word || "" } })
  try { fn(run, path.join(state, "wordtap")) } finally { fs.rmSync(root, { recursive: true, force: true }) }
}

test("history is off by default: nothing is written and the list is empty", () => sandbox(null, (run, dir) => {
  run("add", "hello")
  assert.equal(run("list").stdout.trim(), "[]")
  assert.equal(fs.existsSync(dir), false)
}))

test("with history on, words are kept newest first without repeats, in a private file", () => sandbox({ history: true }, (run, dir) => {
  for (const w of ["hello", "Hôtel de Ville", "hello", "world"]) run("add", w)
  assert.deepEqual(JSON.parse(run("list").stdout), ["world", "hello", "Hôtel de Ville"])
  assert.equal(fs.statSync(path.join(dir, "history")).mode & 0o777, 0o600)
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
  run("clear")
  assert.equal(run("list").stdout.trim(), "[]")
}))

test("anything that is not a short word or phrase is never kept (it could be a secret)", () => sandbox({ history: true }, (run) => {
  for (const w of ["p4ssw0rd!", "sk-abc123", "a".repeat(60), "two\nlines 9", "https://x.y", ""]) run("add", w)
  assert.equal(run("list").stdout.trim(), "[]")
}))
