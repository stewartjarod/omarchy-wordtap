"use strict"
// scripts/lookup-at-cursor as tap-watch or a key binding runs it, with stand-ins for the desktop
// (hyprctl, grim, wl-paste, summon) and, where a test needs it, a tesseract that never finishes. A
// lookup has an overall deadline, stops every helper it started when it ends, and runs one at a time.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const os = require("os")
const path = require("path")
const { spawn, spawnSync } = require("child_process")

const root = path.join(__dirname, "..")
const have = (cmd) => spawnSync("sh", ["-c", `command -v ${cmd}`]).status === 0
const needs = ["jq", "setsid", "flock", "timeout"].filter((c) => !have(c))
const skip = needs.length > 0 && "needs " + needs.join(", ")
const skipOcr = skip || (!have("magick") && "needs imagemagick")
const DEADLINE = 2

// grim: "hang" never returns; "shot" hands back a fixture as the screenshot.
// tesseract: "hang" never returns; "real" is the installed one.
function sandbox({ grim, tesseract = "real", deadline = DEADLINE }) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "wordtap-jobs-"))
  for (const sub of ["scripts", "bin", "log", "run", "tmp", "cfg", "data"]) fs.mkdirSync(path.join(d, sub), { mode: 0o700 })
  const src = fs.readFileSync(path.join(root, "scripts/lookup-at-cursor"), "utf8")
  fs.writeFileSync(path.join(d, "scripts/lookup-at-cursor"), src.replace(/^DEADLINE=\d+/m, `DEADLINE=${deadline}`)
    .replace(/^export PATH=.*$/m, `export PATH=${path.join(d, "bin")}:/usr/bin:/bin`)
    .replace(/^LOCK_HELPER=.*$/m, `LOCK_HELPER=${path.join(d, "no-lock-helper")}`), { mode: 0o755 })
  const sh = (name, body) => fs.writeFileSync(path.join(d, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  sh("scripts/summon", `printf '%s\\n' "\${1:-handoff}" >>"$WT_LOG/summon"; [ $# -eq 0 ] && cat >/dev/null; exit 0`)
  sh("bin/hyprctl", `case "$1" in
  cursorpos) echo "400, 40" ;;
  monitors) echo '[{"x":0,"y":0,"width":1920,"height":1080,"scale":1,"transform":0}]' ;;
esac`)
  sh("bin/wl-paste", "exit 0")
  sh("bin/grim", grim === "hang"
    ? `echo $$ >>"$WT_LOG/grim"; exec /usr/bin/sleep 60`
    : `echo $$ >>"$WT_LOG/grim"; cat >/dev/null; cp "${path.join(__dirname, "fixtures/phrase/light-mono.png")}" "$3"`)
  if (tesseract === "hang") sh("bin/tesseract", `echo $$ >>"$WT_LOG/tesseract"; exec /usr/bin/sleep 60`)
  // Ignores SIGTERM, and the exec keeps it ignored.
  if (tesseract === "stubborn") sh("bin/tesseract", `trap '' TERM; echo $$ >>"$WT_LOG/tesseract"; exec /usr/bin/sleep 60`)
  const env = {
    PATH: `${path.join(d, "bin")}:/usr/bin:/bin`, HOME: d, WT_LOG: path.join(d, "log"),
    XDG_RUNTIME_DIR: path.join(d, "run"), TMPDIR: path.join(d, "tmp"),
    XDG_CONFIG_HOME: path.join(d, "cfg"), XDG_DATA_HOME: path.join(d, "data"),
  }
  const script = path.join(d, "scripts/lookup-at-cursor")
  const log = (name) => {
    try { return fs.readFileSync(path.join(d, "log", name), "utf8").trim().split("\n").filter(Boolean) } catch { return [] }
  }
  const pids = () => [...log("grim"), ...log("tesseract")].map(Number)
  const done = () => {
    for (const pid of pids()) try { process.kill(pid, "SIGKILL") } catch {}
    fs.rmSync(d, { recursive: true, force: true })
  }
  return { d, env, script, log, pids, done }
}

function run(box) {
  const t0 = Date.now()
  const r = spawnSync("bash", [box.script], { env: box.env, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", timeout: 15000 })
  return { ...r, seconds: (Date.now() - t0) / 1000 }
}

// Processes still running in the session the lookup started (it leads its own; see setsid in the
// script). Zombies don't count, as in alive() below: a helper the cleanup killed is reaped by
// whoever adopts it, and in a container whose PID 1 never reaps (a CI job's `tail -f /dev/null`)
// it stays a zombie in /proc for good, holding nothing.
const inSession = (sid) => fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p)).filter((p) => {
  try {
    const [state, , , session] = fs.readFileSync(`/proc/${p}/stat`, "utf8").replace(/^.*\) /, "").split(" ")
    return session === String(sid) && state !== "Z"
  } catch { return false }
})

const alive = (pid) => {
  try { return !/^\S+ \(.*\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8")) } catch { return false }
}
async function gone(pids) {
  for (let i = 0; i < 20 && pids.some(alive); i++) await new Promise((r) => setTimeout(r, 100))
  return pids.filter(alive)
}

test("a capture that never returns is stopped at the deadline, with nothing left behind", { skip }, async () => {
  const box = sandbox({ grim: "hang" })
  try {
    const r = run(box)
    assert.equal(r.error, undefined, "the lookup must end on its own")
    assert.ok(r.seconds < DEADLINE + 3, `took ${r.seconds}s`)
    assert.equal(box.pids().length, 1)
    assert.deepEqual(await gone(box.pids()), [], "grim is stopped with it")
    assert.deepEqual(fs.readdirSync(box.env.TMPDIR), [], "the screenshot directory is removed")
  } finally { box.done() }
})

test("OCR that never returns is stopped at the deadline, and the card taken back down", { skip: skipOcr }, async () => {
  const box = sandbox({ grim: "shot", tesseract: "hang" })
  try {
    const r = run(box)
    assert.equal(r.error, undefined, "the lookup must end on its own")
    assert.ok(r.seconds < DEADLINE + 3, `took ${r.seconds}s`)
    assert.ok(box.log("tesseract").length >= 1, "tesseract ran")
    assert.deepEqual(await gone(box.pids()), [], "every tesseract run (in background pipelines) is stopped")
    assert.deepEqual(box.log("summon"), ["--reading", "--cancel"])
    assert.deepEqual(fs.readdirSync(box.env.TMPDIR), [], "the screenshot directory is removed")
  } finally { box.done() }
})

// A helper that ignores SIGTERM would otherwise outlive the lookup and keep its lock, so every
// later lookup would do nothing.
test("a helper that ignores SIGTERM is killed too, and the next lookup still runs", { skip: skipOcr }, async () => {
  const box = sandbox({ grim: "shot", tesseract: "stubborn" })
  try {
    const r = run(box)
    assert.equal(r.error, undefined, "the lookup must end on its own")
    assert.ok(r.seconds < DEADLINE + 3, `took ${r.seconds}s`)
    assert.ok(box.log("tesseract").length >= 1, "tesseract ran")
    assert.deepEqual(await gone(box.pids()), [], "the stubborn tesseract is killed")
    assert.deepEqual(fs.readdirSync(box.env.TMPDIR), [], "the screenshot directory is removed")
    const again = run(box)
    assert.equal(again.error, undefined)
    assert.equal(box.log("grim").length, 2, "the next lookup captured: the lock was released")
  } finally { box.done() }
})

test("a second lookup while one runs does nothing", { skip }, async () => {
  const box = sandbox({ grim: "hang" })
  try {
    const first = spawn("bash", [box.script], { env: box.env, stdio: "ignore" })
    const ended = new Promise((r) => first.on("exit", r))
    for (let i = 0; i < 50 && box.log("grim").length === 0; i++) await new Promise((r) => setTimeout(r, 50))
    assert.equal(box.log("grim").length, 1, "the first lookup is capturing")
    const second = run(box)
    assert.equal(second.status, 0, second.stderr)
    assert.ok(second.seconds < 1.5, `the second returned at once (${second.seconds}s)`)
    assert.equal(box.log("grim").length, 1, "the second never captured")
    first.kill("SIGKILL")
    await ended
  } finally { box.done() }
})

test("a lookup that finishes returns at once and leaves nothing running", { skip: skipOcr || (!have("tesseract") && "needs tesseract") }, async () => {
  const box = sandbox({ grim: "shot", deadline: 30 })
  try {
    const r = run(box)
    assert.equal(r.error, undefined)
    assert.equal(r.status, 0, r.stderr)
    assert.ok(r.seconds < 10, `waited ${r.seconds}s: a bare wait also waits for the deadline timer`)
    assert.equal(box.log("summon")[0], "--reading")
    assert.equal(box.log("summon").length, 2, "then the word, or the card taken down")
    assert.deepEqual(inSession(r.pid), [], "no helper or timer outlives the lookup")
    assert.deepEqual(fs.readdirSync(box.env.TMPDIR), [])
  } finally { box.done() }
})

// The Latin-script model is loaded only when its stamp from scripts/ocr-accents still matches the file.
test("an unverified or replaced Latin model is never loaded", { skip: skipOcr }, () => {
  const box = sandbox({ grim: "shot" })
  try {
    const dir = path.join(box.d, "data/wordtap/tessdata")
    fs.mkdirSync(dir, { recursive: true })
    const model = path.join(dir, "Latin.traineddata")
    fs.writeFileSync(model, "not a model")
    fs.writeFileSync(path.join(box.d, "bin/tesseract"),
      `#!/bin/sh\ncase "$*" in *Latin*) echo latin >>"$WT_LOG/latin" ;; esac\nexec /usr/bin/tesseract "$@"\n`, { mode: 0o755 })
    run(box)
    assert.deepEqual(box.log("latin"), [], "no stamp: not loaded")
    const st = fs.statSync(model)
    const stamp = path.join(dir, "Latin.verified")
    fs.writeFileSync(stamp, `${st.size} ${Math.floor(st.mtimeMs / 1000)} ${st.ino} deadbeef\n`)
    run(box)
    assert.ok(box.log("latin").length > 0, "a matching stamp: loaded")
    fs.writeFileSync(model, "swapped model!")   // same path, different size and mtime
    fs.rmSync(path.join(box.d, "log/latin"), { force: true })
    run(box)
    assert.deepEqual(box.log("latin"), [], "replaced after verification: not loaded")
  } finally { box.done() }
})

test("a lookup on the lock screen reads nothing", { skip }, () => {
  const box = sandbox({ grim: "shot" })
  try {
    fs.writeFileSync(path.join(box.d, "bin/hyprctl"), `#!/bin/sh
case "$1" in
  cursorpos) echo "400, 40" ;;
  monitors) echo '[{"x":0,"y":0,"width":1920,"height":1080,"scale":1,"transform":0,"solitaryBlockedBy":["LOCK"]}]' ;;
esac
`, { mode: 0o755 })
    run(box)
    assert.deepEqual(box.log("grim"), [])
    assert.deepEqual(box.log("summon"), [])
  } finally { box.done() }
})

test("the screenshot and OCR files live under $XDG_RUNTIME_DIR and are gone afterwards", { skip: skipOcr }, () => {
  const box = sandbox({ grim: "shot" })
  try {
    fs.writeFileSync(path.join(box.d, "bin/grim"),
      `#!/bin/sh\necho $$ >>"$WT_LOG/grim"; echo "$3" >>"$WT_LOG/shotpath"; cat >/dev/null; cp "${path.join(__dirname, "fixtures/phrase/light-mono.png")}" "$3"\n`, { mode: 0o755 })
    run(box)
    const [shot] = box.log("shotpath")
    assert.ok(shot && shot.startsWith(path.join(box.d, "run/wordtap/shot.")), shot)
    assert.deepEqual(fs.readdirSync(path.join(box.d, "run/wordtap")).filter((f) => f !== "lookup.lock"), [])
    assert.deepEqual(fs.readdirSync(path.join(box.d, "tmp")), [])
  } finally { box.done() }
})

test("lookup-at-cursor's cleanup never signals the processes it shares a pipeline with", { skip: skipOcr }, () => {
  const box = sandbox({ grim: "shot" })
  try {
    const shot = path.join(__dirname, "fixtures/phrase/light-mono.png")
    const r = spawnSync("bash", ["-c", `set -m; bash ${JSON.stringify(box.script)} 100 30 ${JSON.stringify(shot)} </dev/null | cat >/dev/null; echo "\${PIPESTATUS[*]}"`],
      { env: box.env, encoding: "utf8", timeout: 15000 })
    assert.equal(r.stdout.trim(), "0 0", r.stderr)
  } finally { box.done() }
})
