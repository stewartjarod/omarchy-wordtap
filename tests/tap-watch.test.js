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
m.LOGINCTL = "loginctl"   # the stub on PATH below, instead of /usr/bin/loginctl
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
// script ("y"/"n" per call) and taps are written as evdev frames. Lookups are counted instead of run,
// or with plan.job, run as a stand-in that never finishes (with no cooldown between taps).
const loop = `
import importlib.machinery, importlib.util, json, os, shutil, struct, sys, tempfile
loader = importlib.machinery.SourceFileLoader("tapwatch", sys.argv[1])
spec = importlib.util.spec_from_loader("tapwatch", loader)
m = importlib.util.module_from_spec(spec); loader.exec_module(m)
plan = json.loads(sys.argv[2])
d = tempfile.mkdtemp(); pad = os.path.join(d, "event0"); os.mkfifo(pad)
writer = os.open(pad, os.O_RDWR | os.O_NONBLOCK)   # keeps the FIFO open, so reads never see EOF
answers = iter(plan["active"])
m.session_active = lambda: next(answers, "n") == "y"
m.screen_locked = lambda: plan.get("locked", False)
m.find_pads = lambda names: [pad]
m.RESCAN_S = 0
fired, opened, closed, jobs = [], [], [], []
m.COMMAND = ["/bin/true"]   # never the real lookup, whatever the code under test calls
if plan.get("job"):
    log, job = os.path.join(d, "jobs"), os.path.join(d, "job")
    with open(job, "w") as f:
        f.write("#!/bin/sh\\necho $$ >>" + log + "\\nexec /usr/bin/sleep 60\\n")
    os.chmod(job, 0o755)
    m.COMMAND = [job]
    real_launch = m.launch
    def spy_launch():
        j = real_launch(); jobs.append(j); fired.append(1); return j
    m.launch = spy_launch
    cfg = m.load_config(); cfg["cooldown_ms"] = 0
    m.load_config = lambda: cfg
    if "deadline" in plan: m.JOB_DEADLINE_S = plan["deadline"]
else:
    m.launch = lambda: fired.append(1)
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
out = {"fired": len(fired), "opened": len(opened), "closed": len(closed)}
if plan.get("job"):
    codes = []
    for j in jobs:
        if j is None: codes.append(None); continue
        try:
            j.wait(timeout=3); codes.append(j.returncode)
        except Exception:
            j.kill(); j.wait(); codes.append("still running")
    out = {"fired": len(fired), "codes": codes}
m.os.open, m.os.close = real_open, real_close
os.close(writer)
shutil.rmtree(d)
print(json.dumps(out))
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

test("a tap while the screen is locked does nothing", () => {
  const { result } = watch({ active: ["y", "y"], loops: 1, taps: 1, locked: true })
  assert.equal(result.fired, 0)
})

// A tap while a lookup still runs does nothing: one lookup at a time, whatever the cooldown.
// When the watcher exits it stops the lookup it started (SIGTERM to its process group).
test("one lookup at a time, and the watcher stops it when it exits", () => {
  const { result } = watch({ active: ["y", "y", "y", "y"], loops: 1, taps: 3, job: true })
  assert.deepEqual(result, { fired: 1, codes: [-15] })
})

// A lookup stops itself at its own deadline; one still running past the watcher's is killed.
test("a lookup still running past the deadline is killed", () => {
  const { result } = watch({ active: ["y", "y"], loops: 3, taps: 1, job: true, deadline: 0.3 })
  assert.deepEqual(result, { fired: 1, codes: [-9] })
})

// tap.devices narrows the watch to touchpads whose name matches; it can never add a device udev does
// not classify as a touchpad, so a filter like ["Apple"] does not pull in an Apple keyboard.
test("a device name filter only narrows the touchpads udev reports", () => {
  const probe = `
import importlib.machinery, importlib.util, io, json, sys
loader = importlib.machinery.SourceFileLoader("tapwatch", sys.argv[1])
spec = importlib.util.spec_from_loader("tapwatch", loader)
m = importlib.util.module_from_spec(spec); loader.exec_module(m)
devs = {"event0": ("Apple Magic Trackpad", True), "event1": ("Apple Magic Keyboard", False),
        "event2": ("SynPS/2 Synaptics TouchPad", True), "mice": ("", False)}
m.os.listdir = lambda d: list(devs)
m.is_touchpad = lambda ev: devs[ev][1]
def fake_open(p, *a, **k):
    ev = p.split("/")[4]
    return io.StringIO(devs[ev][0] + "\\n")
m.open = fake_open
print(json.dumps({"all": m.find_pads([]), "apple": m.find_pads(["apple"]),
                  "keyboard": m.find_pads(["Keyboard"])}))
`
  const r = JSON.parse(execFileSync("python3", ["-I", "-B", "-c", probe, script], { encoding: "utf8" }))
  assert.deepEqual(r, {
    all: ["/dev/input/event0", "/dev/input/event2"],
    apple: ["/dev/input/event0"],
    keyboard: [],
  })
})

// A tap on the lock screen does nothing: no screenshot, no selection read, no card behind the lock.
test("screen_locked lets a tap through only when the compositor confirms it is unlocked", () => {
  const fs = require("fs"), os = require("os")
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "wordtap-lock-"))
  try {
    const probe = `
import importlib.machinery, importlib.util, json, sys
loader = importlib.machinery.SourceFileLoader("tapwatch", sys.argv[1])
spec = importlib.util.spec_from_loader("tapwatch", loader)
m = importlib.util.module_from_spec(spec); loader.exec_module(m)
m.LOCK_HELPER, m.HYPRCTL = sys.argv[2], sys.argv[3]
print(json.dumps(m.screen_locked()))
`
    const helper = path.join(bin, "locked"), hypr = path.join(bin, "hyprctl")
    const run = (helperBody, hyprBody) => {
      fs.rmSync(helper, { force: true }); fs.rmSync(hypr, { force: true })
      if (helperBody !== null) fs.writeFileSync(helper, `#!/bin/sh\n${helperBody}\n`, { mode: 0o755 })
      if (hyprBody !== null) fs.writeFileSync(hypr, `#!/bin/sh\n${hyprBody}\n`, { mode: 0o755 })
      return JSON.parse(execFileSync("/usr/bin/python3", ["-I", "-B", "-c", probe, script, helper, hypr], { encoding: "utf8" }))
    }
    assert.equal(run("exit 1", null), false, "helper: unlocked")
    assert.equal(run("exit 0", null), true, "helper: locked")
    assert.equal(run("exit 2", null), true, "helper: undetermined")
    assert.equal(run("exec /usr/bin/sleep 10", null), true, "helper hangs")
    const mons = (b) => `echo '${JSON.stringify(b.map((x) => ({ solitaryBlockedBy: x })))}'`
    assert.equal(run(null, mons([["WINDOWS"], []])), false, "no helper, hyprctl: unlocked")
    assert.equal(run(null, mons([["LOCK"]])), true, "no helper, hyprctl: locked")
    assert.equal(run(null, mons([["WORKSPACE"]])), true, "no helper, hyprctl: undetermined")
    assert.equal(run(null, "exit 1"), true, "no helper, hyprctl fails")
    assert.equal(run(null, null), true, "neither")
  } finally { fs.rmSync(bin, { recursive: true, force: true }) }
})
