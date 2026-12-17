"use strict"
// scripts/touchpad-access runs nothing as root: it reports access and prints the two commands that
// add or remove the udev rule, which the user runs with sudo. The README carries the same rule.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const path = require("path")
const { spawnSync } = require("child_process")

const root = path.join(__dirname, "..")
const file = path.join(root, "scripts", "touchpad-access")
const src = fs.readFileSync(file, "utf8")
const RULE = 'SUBSYSTEM=="input", KERNEL=="event*", ENV{ID_INPUT_TOUCHPAD}=="1", TAG+="uaccess"'
const RULE_FILE = "/etc/udev/rules.d/70-wordtap-touchpad-uaccess.rules"
const code = (s) => s.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n")

test("no plugin file elevates privileges itself", () => {
  const files = ["scripts", "tools"].flatMap((d) => fs.readdirSync(path.join(root, d)).map((f) => path.join(d, f)))
    .concat(["WordTap.qml", "Service.qml", "WordTapModel.js"])
  for (const f of files) {
    const body = code(fs.readFileSync(path.join(root, f), "utf8"))
    assert.doesNotMatch(body, /\bpkexec\b/, f)
    // sudo only inside text printed for the user, never run.
    for (const line of body.split("\n").filter((l) => /\bsudo\b/.test(l)))
      assert.ok(f === "scripts/touchpad-access" && /^\s*(echo '\$rule'|sudo rm|reload=)/.test(line), `${f}: ${line}`)
  }
})

test("enable prints the fixed rule and commands; README carries the same rule", () => {
  const r = spawnSync("bash", [file, "enable"], { encoding: "utf8" })
  assert.equal(r.status, 0)
  if (!fs.existsSync(RULE_FILE)) {
    assert.ok(r.stdout.includes(`echo '${RULE}' | sudo tee ${RULE_FILE}`), r.stdout)
    assert.ok(r.stdout.includes("sudo udevadm control --reload && sudo udevadm trigger --subsystem-match=input --action=change"))
  } else assert.match(r.stdout, /already (installed|exists)/)
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8")
  assert.ok(readme.includes(`echo '${RULE}' | sudo tee ${RULE_FILE}`))
  assert.ok(readme.includes(`sudo rm ${RULE_FILE}`))
})

test("disable prints the removal commands only for the Word Tap rule, and changes nothing", () => {
  const r = spawnSync("bash", [file, "disable"], { encoding: "utf8" })
  if (!fs.existsSync(RULE_FILE)) { assert.equal(r.status, 0); assert.match(r.stdout, /No Word Tap rule/); return }
  const ours = fs.readFileSync(RULE_FILE, "utf8").split("\n").includes(RULE)
  assert.equal(r.status, ours ? 0 : 3)
  assert.equal(r.stdout.includes(`sudo rm ${RULE_FILE}`), ours)
})
