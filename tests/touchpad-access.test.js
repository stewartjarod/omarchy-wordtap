"use strict"
// scripts/touchpad-access runs one fixed shell script as root via pkexec. Check that it stays fixed
// (written out in the command line, nothing piped in) and that it only ever writes or removes the
// exact Word Tap rule. The behaviour checks run a copy of that script with the rules directory
// pointed at a temp dir and udevadm stubbed; the real script has no such knobs.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const os = require("os")
const path = require("path")
const { spawnSync } = require("child_process")

const file = path.join(__dirname, "..", "scripts", "touchpad-access")
const src = fs.readFileSync(file, "utf8")
const RULE_FILE = "/etc/udev/rules.d/70-wordtap-touchpad-uaccess.rules"
const RULE =
  "# Word Tap: let the active seat user read touchpads (three-finger tap lookup).\n" +
  'SUBSYSTEM=="input", KERNEL=="event*", ENV{ID_INPUT_TOUCHPAD}=="1", TAG+="uaccess"\n'

const code = src.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n")

// The script pkexec runs: the single-quoted literal after `pkexec /bin/sh -c`.
function rootScript() {
  const m = src.match(/pkexec \/bin\/sh -c '([^']*)' touchpad-access "\$1"\n/)
  assert.ok(m, "pkexec must run /bin/sh -c '<literal script>' touchpad-access \"$1\"")
  return m[1]
}

test("exactly one pkexec call, with nothing piped or redirected into it", () => {
  assert.equal(code.match(/\bpkexec\b/g).length, 1)
  assert.doesNotMatch(code, /\|\s*(\\\n\s*)?pkexec/, "nothing may be piped into pkexec")
  const line = code.split("\n").find((l) => /\bpkexec\b/.test(l))
  assert.match(line, /^\s*pkexec \/bin\/sh -c '[^']*$/, "the root script must start as a literal on the pkexec line")
  assert.doesNotMatch(src.slice(src.indexOf(rootScript()) + rootScript().length), /^'[^\n]*[<|]/, "no redirection after the literal")
})

test("the root script writes only its own fixed rule text", () => {
  const s = rootScript()
  assert.ok(s.includes("cat <<\\RULE\n" + RULE + "RULE\n"), "the rule must be a quoted here-document with the fixed text")
  // The only `cat` is that here-document: no `cat >file` copying stdin.
  assert.equal(s.match(/\bcat\b/g).length, 1)
  assert.doesNotMatch(s.replace(RULE, ""), /\btee\b|\bdd\b|\bread\b|\/dev\/stdin|\bcp\b|\binstall\b/)
  assert.ok(s.includes(`f=${RULE_FILE}\n`), "fixed target path")
  // Writes go only to the temp file it creates or the fixed path, from rule().
  for (const m of s.matchAll(/>\s*"?\$?(\w+)"?/g)) assert.equal(m[1], "t", `unexpected write: ${m[0]}`)
})

function runRoot(dir, action) {
  const stub = path.join(dir, "bin")
  fs.mkdirSync(stub, { recursive: true })
  fs.writeFileSync(path.join(stub, "udevadm"), `#!/bin/sh\necho "$*" >>"${dir}/udevadm.log"\n`, { mode: 0o755 })
  const rules = path.join(dir, "rules.d")
  fs.mkdirSync(rules, { recursive: true })
  const script = rootScript()
    .replaceAll("/etc/udev/rules.d", rules)
    .replace("PATH=/usr/bin:/bin", `PATH=${stub}:/usr/bin:/bin`)
  const r = spawnSync("/bin/sh", ["-c", script, "touchpad-access", action], { encoding: "utf8" })
  return { ...r, rule: path.join(rules, path.basename(RULE_FILE)), log: path.join(dir, "udevadm.log") }
}

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "wordtap-touchpad-"))
}

test("enable writes the rule, disable removes it, both reload udev", () => {
  const dir = tmp()
  try {
    let r = runRoot(dir, "enable")
    assert.equal(r.status, 0, r.stderr)
    assert.equal(fs.readFileSync(r.rule, "utf8"), RULE)
    assert.equal(fs.statSync(r.rule).mode & 0o777, 0o644)
    assert.equal(fs.readdirSync(path.dirname(r.rule)).length, 1, "no temp file left behind")
    assert.match(fs.readFileSync(r.log, "utf8"), /control --reload\ntrigger --subsystem-match=input --action=change\n/)
    r = runRoot(dir, "enable")
    assert.equal(r.status, 0, "enable is idempotent")
    r = runRoot(dir, "disable")
    assert.equal(r.status, 0, r.stderr)
    assert.equal(fs.existsSync(r.rule), false)
    assert.equal(runRoot(dir, "disable").status, 0, "disable with nothing installed is fine")
    assert.equal(runRoot(dir, "bogus").status, 2)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("a different file at the rule path is never overwritten or removed", () => {
  const dir = tmp()
  try {
    const rules = path.join(dir, "rules.d")
    fs.mkdirSync(rules, { recursive: true })
    const target = path.join(rules, path.basename(RULE_FILE))
    const other = RULE + "# edited by hand\n"
    fs.writeFileSync(target, other)
    let r = runRoot(dir, "enable")
    assert.equal(r.status, 3)
    assert.match(r.stderr, /other content; not touching it/)
    assert.equal(fs.readFileSync(target, "utf8"), other)
    r = runRoot(dir, "disable")
    assert.equal(r.status, 3)
    assert.match(r.stderr, /not the Word Tap rule; not removing it/)
    assert.equal(fs.readFileSync(target, "utf8"), other)
    assert.equal(fs.existsSync(path.join(dir, "udevadm.log")), false, "no reload when refusing")

    // A symlink to the exact rule text is not ours either.
    fs.rmSync(target)
    fs.writeFileSync(path.join(dir, "real.rules"), RULE)
    fs.symlinkSync(path.join(dir, "real.rules"), target)
    assert.equal(runRoot(dir, "enable").status, 3)
    assert.equal(runRoot(dir, "disable").status, 3)
    assert.ok(fs.lstatSync(target).isSymbolicLink())
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
