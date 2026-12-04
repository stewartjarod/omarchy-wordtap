"use strict"
// scripts/summon's private hand-offs: the tap position is taken exactly once and never left behind.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const os = require("os")
const path = require("path")
const { spawnSync } = require("child_process")

const summon = path.join(__dirname, "..", "scripts", "summon")
function withRuntime(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wordtap-rt-"))
  fs.mkdirSync(path.join(dir, "wordtap"), { mode: 0o700 })
  try { fn(dir, path.join(dir, "wordtap")) } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
const run = (rt, arg) => spawnSync("bash", [summon, arg], { encoding: "utf8", env: { ...process.env, XDG_RUNTIME_DIR: rt } })

test("summon --pos prints the tap position once and deletes it", () => withRuntime((rt, d) => {
  fs.writeFileSync(path.join(d, "pos"), "1600 900 0 0 3200 1800\n", { mode: 0o600 })
  const a = run(rt, "--pos")
  assert.equal(a.status, 0)
  assert.equal(a.stdout.trim(), "1600 900 0 0 3200 1800")
  assert.equal(fs.existsSync(path.join(d, "pos")), false)
  assert.equal(run(rt, "--pos").stdout, "")
}))

test("summon --pos ignores a symlinked position file", () => withRuntime((rt, d) => {
  fs.writeFileSync(path.join(rt, "elsewhere"), "1 2 3 4 5 6\n")
  fs.symlinkSync(path.join(rt, "elsewhere"), path.join(d, "pos"))
  assert.equal(run(rt, "--pos").stdout, "")
}))
