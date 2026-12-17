"use strict"
// scripts/lookup-at-cursor in its testing mode (a screenshot stands in for the screen, stdin for the
// highlight): which word, or highlighted phrase, a tap at a point looks up. Needs tesseract and magick.
const test = require("node:test")
const assert = require("node:assert/strict")
const path = require("path")
const { spawnSync } = require("child_process")

const root = path.join(__dirname, "..")
const os = require("os")
const fs = require("fs")
const latin = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local/share"), "wordtap/tessdata/Latin.traineddata")
// The model is used only with the stamp scripts/ocr-accents writes after verifying it.
const latinReady = fs.existsSync(latin) && fs.existsSync(path.join(path.dirname(latin), "Latin.verified"))
const have = (cmd) => spawnSync("sh", ["-c", `command -v ${cmd}`]).status === 0
const skip = !(have("tesseract") && have("magick")) && "needs tesseract and imagemagick"

function tap(shot, [x, y], highlight = "") {
  const r = spawnSync("bash", [path.join(root, "scripts/lookup-at-cursor"), String(x), String(y),
    path.join(__dirname, "fixtures/phrase", shot)], { input: highlight, encoding: "utf8" })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.trim()
}

// Word centres in each fixture (px). "New York City" is highlighted in both.
const AT = {
  "light-mono.png": { moved: [399, 9], York: [500, 11], City: [540, 10], Berlin: [748, 8] },
  "dark-sans.png": { moved: [551, 8], York: [633, 8], City: [662, 10], Berlin: [804, 8] },
}

for (const [shot, at] of Object.entries(AT)) {
  test(`${shot}: a tap on a highlighted phrase looks up the phrase`, { skip }, () => {
    assert.equal(tap(shot, at.York, "New York City"), "New York City")
    assert.equal(tap(shot, at.City, "New York\nCity "), "New York City")
  })

  test(`${shot}: with no highlight, or one elsewhere, a tap looks up its word`, { skip }, () => {
    assert.equal(tap(shot, at.moved), "moved")
    assert.equal(tap(shot, at.moved, "New York City"), "moved")
    assert.equal(tap(shot, at.Berlin, "New York City"), "Berlin")
    assert.equal(tap(shot, at.York, "York"), "York")
  })

  test(`${shot}: the phrase must read the same on screen`, { skip }, () => {
    assert.equal(tap(shot, at.Berlin, "the Berlin Wall"), "the Berlin Wall")
    assert.equal(tap(shot, at.Berlin, "the Berlin Airlift"), "Berlin")
  })

  // The primary selection is seat-wide: only text that is on screen at the tap may be looked up.
  test(`${shot}: a highlight that differs by even one real word is never looked up`, { skip }, () => {
    assert.equal(tap(shot, at.York, "New York Cityx"), "York")
    assert.equal(tap(shot, at.York, "Old York City"), "York")
    assert.equal(tap(shot, at.York, "New York secret"), "York")
    assert.equal(tap(shot, at.York, "my secret password New York City"), "York")
    assert.equal(tap(shot, at.York, "新 York City"), "York")
    assert.equal(tap(shot, at.York, "NEW york, city"), "NEW york, city")
  })
}

test("accents.png: an accented phrase, read without its accent, still matches", { skip }, () => {
  const at = { Hotel: [48, 8], de: [75, 8], Ville: [98, 8], Limoges: [153, 10] }
  for (const w of ["Hotel", "de", "Ville"]) assert.equal(tap("accents.png", at[w], "Hôtel de Ville"), "Hôtel de Ville", w)
  assert.equal(tap("accents.png", at.Limoges, "Hôtel de Ville"), "Limoges")
})

test("german.png: with the Latin-script model, taps keep umlauts and ß", { skip: skip || (!latinReady && "needs scripts/ocr-accents enable") }, () => {
  const at = { schön: [115, 9], grün: [213, 10], Brücke: [296, 8], Fluß: [392, 8], Wetter: [55, 8] }
  for (const [w, xy] of Object.entries(at)) assert.equal(tap("german.png", xy), w)
})

// A plain tap hands the card the English reading at once and, only if the Latin model then finds
// accents, a corrected query. WORDTAP_STAGED=1 prints each query the staged path would send.
function staged(shot, [x, y]) {
  const r = spawnSync("bash", [path.join(root, "scripts/lookup-at-cursor"), String(x), String(y),
    path.join(__dirname, "fixtures/phrase", shot)], { input: "", encoding: "utf8", env: { ...process.env, WORDTAP_STAGED: "1" } })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.trim().split("\n")
}
const haveLatin = skip || (!latinReady && "needs scripts/ocr-accents enable")

test("staged: a plain word is sent once", { skip: haveLatin }, () => {
  assert.deepEqual(staged("light-mono.png", [399, 9]), ["moved"])
})

test("staged: an accent the English reading lost is sent as a second, corrected query", { skip: haveLatin }, () => {
  const q = staged("german.png", [213, 10])
  assert.ok(q.length === 2 && q[1] === "grün" && q[0] !== "grün", JSON.stringify(q))
})
