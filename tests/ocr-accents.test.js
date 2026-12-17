"use strict"
// scripts/ocr-accents: the download is bounded and https-only, `status` checks the pinned SHA-256,
// and `disable` removes the model together with its verification stamp. No network is used here.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const os = require("os")
const path = require("path")
const { spawnSync } = require("child_process")

const script = path.join(__dirname, "..", "scripts", "ocr-accents")
const src = fs.readFileSync(script, "utf8")

function run(data, ...args) {
  return spawnSync("bash", [script, ...args], { encoding: "utf8", env: { HOME: data, XDG_DATA_HOME: data } })
}

test("the download is https-only, fails on HTTP errors and has timeouts", () => {
  const curl = src.match(/^\s*curl\b(?:[^\n]*\\\n)*[^\n]*/m)[0]
  for (const flag of ["-fL", "--proto =https", "--proto-redir =https", "--connect-timeout", "--max-time", "--max-filesize"])
    assert.ok(curl.includes(flag), `curl lacks ${flag}`)
})

test("status verifies the checksum instead of trusting the file's presence", () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "wordtap-ocr-"))
  try {
    const dir = path.join(data, "wordtap", "tessdata")
    let r = run(data, "status")
    assert.equal(r.status, 0)
    assert.match(r.stdout, /^disabled/)

    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "Latin.traineddata"), "not the model")
    r = run(data, "status")
    assert.equal(r.status, 1)
    assert.match(r.stdout, /does not match its pinned SHA-256/)

    fs.writeFileSync(path.join(dir, "Latin.verified"), "13 0 0 x\n")
    r = run(data, "disable")
    assert.equal(r.status, 0)
    assert.equal(fs.existsSync(path.join(dir, "Latin.traineddata")), false)
    assert.equal(fs.existsSync(path.join(dir, "Latin.verified")), false)
  } finally {
    fs.rmSync(data, { recursive: true, force: true })
  }
})

test("enable stamps a verified model with size, mtime, inode and hash, mode 0600", () => {
  // A copy of the script that pins the hash of a tiny fixture, so `enable` takes its
  // already-installed path and never downloads.
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "wordtap-ocr-"))
  try {
    const dir = path.join(data, "wordtap", "tessdata")
    fs.mkdirSync(dir, { recursive: true })
    const model = path.join(dir, "Latin.traineddata")
    fs.writeFileSync(model, "tiny model")
    fs.utimesSync(model, 1700000000, 1700000000)
    const sha = require("crypto").createHash("sha256").update("tiny model").digest("hex")
    const copy = path.join(data, "ocr-accents")
    fs.writeFileSync(copy, src.replace(/^readonly SHA256=\w+$/m, `readonly SHA256=${sha}`))
    const go = (...args) =>
      spawnSync("bash", [copy, ...args], { encoding: "utf8", env: { HOME: data, XDG_DATA_HOME: data } })

    assert.equal(go("status").status, 1, "unstamped model is not in use")
    let r = go("enable")
    assert.equal(r.status, 0, r.stderr)
    const stamp = path.join(dir, "Latin.verified")
    const st = fs.statSync(model)
    assert.equal(fs.readFileSync(stamp, "utf8"), `${st.size} 1700000000 ${st.ino} ${sha}\n`)
    assert.equal(fs.statSync(stamp).mode & 0o777, 0o600)
    assert.deepEqual(fs.readdirSync(dir).sort(), ["Latin.traineddata", "Latin.verified"], "no temp file left")
    r = go("status")
    assert.equal(r.status, 0, r.stdout)
    assert.match(r.stdout, /^enabled \(SHA-256 verified\)/)

    fs.utimesSync(model, 1700000001, 1700000001)
    assert.equal(go("status").status, 1, "a model changed after stamping is not in use")
    assert.equal(go("enable").status, 0)
    assert.equal(go("status").status, 0, "enable re-stamps a model that still verifies")

    assert.equal(go("disable").status, 0)
    assert.equal(fs.existsSync(dir), false)
  } finally {
    fs.rmSync(data, { recursive: true, force: true })
  }
})
