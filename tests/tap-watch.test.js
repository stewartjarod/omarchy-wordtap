"use strict"
// Feeds synthetic evdev frames to scripts/tap-watch's gesture tracker (via python3).
const test = require("node:test")
const assert = require("node:assert/strict")
const { execFileSync } = require("child_process")
const path = require("path")

const script = path.join(__dirname, "..", "scripts", "tap-watch")
const harness = `
import importlib.machinery, importlib.util, json, sys
loader = importlib.machinery.SourceFileLoader("tapwatch", sys.argv[1])
spec = importlib.util.spec_from_loader("tapwatch", loader)
m = importlib.util.module_from_spec(spec); loader.exec_module(m)

class P(m.Pad):
    def __init__(self):  # no device: 10 units per mm
        self.res_x = self.res_y = 10.0; self.slot = 0; self.pos = {}; self.reset()

KEY, ABS = m.EV_KEY, m.EV_ABS
def touch(fingers, move_units=0, ms=100, click=False):
    p, t, out = P(), 0.0, None
    for s in range(fingers):
        p.feed(ABS, m.ABS_MT_SLOT, s, t); p.feed(ABS, m.ABS_MT_TRACKING_ID, s, t)
        p.feed(ABS, m.ABS_MT_POSITION_X, 100 * s, t); p.feed(ABS, m.ABS_MT_POSITION_Y, 100, t)
    p.feed(KEY, m.BTN_TOUCH, 1, t)
    p.feed(KEY, {1: 0x145, 2: 0x14D, 3: 0x14E, 4: 0x14F}[fingers], 1, t)
    p.feed(ABS, m.ABS_MT_SLOT, 0, t); p.feed(ABS, m.ABS_MT_POSITION_X, move_units, t)
    if click: p.feed(KEY, m.BTN_LEFT, 1, t)
    return p.feed(KEY, m.BTN_TOUCH, 0, ms / 1000)

cfg = {"fingers": 3, "max_ms": 250, "max_move_mm": 2.5}
print(json.dumps({
  "tap": m.is_tap(touch(3), cfg),
  "two": m.is_tap(touch(2), cfg),
  "swipe": m.is_tap(touch(3, move_units=300), cfg),
  "slow": m.is_tap(touch(3, ms=600), cfg),
  "press": m.is_tap(touch(3, click=True), cfg),
}))
`

test("only a quick, still, unclicked three-finger touch is a tap", () => {
  const r = JSON.parse(execFileSync("python3", ["-I", "-B", "-c", harness, script], { encoding: "utf8" }))
  assert.deepEqual(r, { tap: true, two: false, swipe: false, slow: false, press: false })
})

// The watcher keeps touchpads open, and an open device stays readable after another user switches
// in. It asks logind whether our session is the active one, and anything short of a clear "yes" (no
// logind, no answer, an error) counts as inactive: it lets go of the pads.
test("session_active is true only when logind confirms our session is active", () => {
  const fs = require("fs"), os = require("os")
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "wordtap-loginctl-"))
  try {
    const script2 = `
import importlib.machinery, importlib.util, json, os, sys
loader = importlib.machinery.SourceFileLoader("tapwatch", sys.argv[1])
spec = importlib.util.spec_from_loader("tapwatch", loader)
m = importlib.util.module_from_spec(spec); loader.exec_module(m)
print(json.dumps(m.session_active()))
`
    // body: the fake loginctl's shell script; "none" leaves no loginctl on PATH at all.
    const run = (body, env = {}) => {
      fs.rmSync(path.join(bin, "loginctl"), { force: true })
      if (body !== "none") fs.writeFileSync(path.join(bin, "loginctl"), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
      return JSON.parse(execFileSync("/usr/bin/python3", ["-I", "-B", "-c", script2, script], {
        encoding: "utf8", env: { PATH: bin, ...env } }))
    }
    const answer = (sid, active) => `[ "$1 $2 $3 $4 $5" = "show-session ${sid} -p Active --value" ] && echo ${active}`
    assert.equal(run(answer(9, "yes"), { XDG_SESSION_ID: "9" }), true)
    assert.equal(run(answer(9, "no"), { XDG_SESSION_ID: "9" }), false)
    // No session id in the environment: ask logind for the caller's (or the user's display) session.
    assert.equal(run(answer("auto", "yes")), true)
    assert.equal(run(answer("auto", "no")), false)
    assert.equal(run(answer(9, "yes")), false, "without a session id, session 9 is not ours")
    assert.equal(run("none", { XDG_SESSION_ID: "9" }), false, "no loginctl: cannot confirm")
    assert.equal(run("exit 1", { XDG_SESSION_ID: "9" }), false, "loginctl fails: cannot confirm")
    assert.equal(run("echo yes; exit 1", { XDG_SESSION_ID: "9" }), false, "an answer with an error is no answer")
    assert.equal(run("echo maybe", { XDG_SESSION_ID: "9" }), false, "an unknown answer is no answer")
    assert.equal(run("exec /usr/bin/sleep 10", { XDG_SESSION_ID: "9" }), false, "a hung loginctl: cannot confirm")
  } finally { fs.rmSync(bin, { recursive: true, force: true }) }
})

// Runs the real main loop against a FIFO standing in for a touchpad. session_active answers from a
// script ("y"/"n" per call), taps are written as evdev frames, and lookups are counted instead of run.
const loop = `
import importlib.machinery, importlib.util, json, os, struct, sys, tempfile
loader = importlib.machinery.SourceFileLoader("tapwatch", sys.argv[1])
spec = importlib.util.spec_from_loader("tapwatch", loader)
m = importlib.util.module_from_spec(spec); loader.exec_module(m)
plan = json.loads(sys.argv[2])
d = tempfile.mkdtemp(); pad = os.path.join(d, "event0"); os.mkfifo(pad)
writer = os.open(pad, os.O_RDWR | os.O_NONBLOCK)   # keeps the FIFO open, so reads never see EOF
answers = iter(plan["active"])
m.session_active = lambda: next(answers, "n") == "y"
m.find_pads = lambda names: [pad]
m.RESCAN_S = 0
fired, opened, closed = [], [], []
m.launch = lambda: fired.append(1)
m.COMMAND = ["/bin/true"]   # never the real lookup, whatever the code under test calls
real_open, real_close = os.open, os.close
def spy_open(path, *a):
    fd = real_open(path, *a)
    if path == pad: opened.append(fd)
    return fd
def spy_close(fd):
    if fd in opened: closed.append(fd)
    real_close(fd)
m.os.open, m.os.close = spy_open, spy_close
loops = iter(range(plan["loops"] + 1))   # main() asks once before its first scan
parent = m.os.getppid()
m.os.getppid = lambda: parent if next(loops, None) is not None else -1
E = m.EVENT.pack
tap = b"".join([E(0, 0, m.EV_KEY, m.BTN_TOUCH, 1), E(0, 0, m.EV_KEY, 0x14E, 1), E(0, 0, m.EV_KEY, m.BTN_TOUCH, 0)])
os.write(writer, tap * plan["taps"])
m.main()
print(json.dumps({"fired": len(fired), "opened": len(opened), "closed": len(closed)}))
`
function watch(plan) {
  const out = execFileSync("python3", ["-I", "-B", "-c", loop, script, JSON.stringify(plan)], { encoding: "utf8" })
  const lines = out.trim().split("\n").map((l) => JSON.parse(l))
  return { result: lines.pop(), status: lines }
}

test("a pad opened while the session was active is closed when it stops being active", () => {
  // Scan 1: active, the pad opens. Scan 2: inactive, it must close and the status say so.
  const { result, status } = watch({ active: ["y", "n"], loops: 3, taps: 0 })
  assert.deepEqual(result, { fired: 0, opened: 1, closed: 1 })
  assert.deepEqual(status.at(-1), { enabled: true, touchpads: 0, readable: 0 })
})

test("a tap that arrives after a user switch closes the pads and looks nothing up", () => {
  // Scan: active, the pad opens. The tap's own check: inactive. The pad closes at once, not at
  // the next rescan, and the lookup never runs.
  const { result } = watch({ active: ["y", "n"], loops: 1, taps: 1 })
  assert.deepEqual(result, { fired: 0, opened: 1, closed: 1 })
})

test("a tap in the active session looks the word up", () => {
  const { result } = watch({ active: ["y", "y"], loops: 1, taps: 1 })
  assert.deepEqual(result, { fired: 1, opened: 1, closed: 0 })
})
