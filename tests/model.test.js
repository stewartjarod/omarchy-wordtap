"use strict"
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const path = require("path")

// `.pragma library` is not valid JavaScript for node; strip that line before evaluating.
function load(file) {
  const src = fs.readFileSync(path.join(__dirname, "..", file), "utf8").replace(/^\.pragma library\s*$/m, "")
  const mod = { exports: {} }
  new Function("module", src)(mod)
  return mod.exports
}

const Model = load("WordTapModel.js")

test("fmtDefinition escapes markup before styling it", () => {
  assert.equal(Model.fmtDefinition("<b>x</b> & y"), "&lt;b&gt;x&lt;/b&gt; &amp; y")
})

test("fmtDefinition bolds sense numbers in sequence only", () => {
  assert.equal(Model.fmtDefinition("1. Not to be believed. 2. Amazing."),
    "<b>1.</b> Not to be believed.<br><br><b>2.</b> Amazing.")
  // "6." out of sequence (a citation) stays plain
  assert.equal(Model.fmtDefinition("1. A word. Heb. xi 6. More."), "<b>1.</b> A word. Heb. xi 6. More.")
})

test("fmtDefinition italicises bracketed etymology", () => {
  assert.equal(Model.fmtDefinition("[L. basis] a base"), "<i>[L. basis]</i> a base")
})

test("tapHint explains missing access and missing touchpads", () => {
  assert.match(Model.tapHint({ enabled: true, touchpads: 2, readable: 0 }), /touchpad-access enable/)
  assert.match(Model.tapHint({ enabled: true, touchpads: 0, readable: 0 }), /No touchpad found/)
  assert.match(Model.tapHint({ enabled: true, touchpads: 1, readable: 1 }), /three fingers/)
  assert.doesNotMatch(Model.tapHint(null), /three fingers/)
  assert.doesNotMatch(Model.tapHint({ enabled: false, touchpads: 1, readable: 1 }), /three fingers/)
})

test("parseSenses splits numbered senses and keeps citations inside their sense", () => {
  assert.deepEqual(Model.parseSenses("1. Not to be believed. 2. Amazing."),
    [{ n: 1, text: "Not to be believed." }, { n: 2, text: "Amazing." }])
  assert.deepEqual(Model.parseSenses("1. A word. Heb. xi 6. More."), [{ n: 1, text: "A word. Heb. xi 6. More." }])
  assert.deepEqual(Model.parseSenses("Suicide."), [{ n: 0, text: "Suicide." }])
  assert.deepEqual(Model.parseSenses(""), [])
})

test("parseSenses restarts at 1 for a new part of speech and keeps a lead-in", () => {
  const s = Model.parseSenses("1. To cast out. 2. To leave. -- n. 1. Abandonment. 2. Freedom.")
  assert.deepEqual(s.map((x) => x.n), [1, 2, 1, 2])
  assert.equal(Model.parseSenses("(Med.) 1. A whitlow. 2. A felon.")[0].n, 0)
})

const wiki = { id: "wiktionary", name: "Wiktionary", entries: [
  { headword: "Word parts", text: "philo- + -sophy" },
  { headword: "philosophy · noun", text: "1. A discipline. 2. A view.", ipa: "/fɪˈlɒs.ə.fi/" },
  { headword: "philosophy · verb", text: "1. To philosophize." },
  { headword: "Etymology", text: "From Greek." }] }

test("buildView makes one tab per source with entries, blocks in reading order, and the first IPA", () => {
  const v = Model.buildView({ found: true, word: "philosophy", sections: [wiki,
    { id: "wikipedia", name: "Wikipedia", entries: [{ headword: "Philosophy · Study of questions", text: "Philosophy is…" }] },
    { id: "webster1913", name: "Webster's 1913", entries: [] }] })
  assert.equal(v.word, "philosophy")
  assert.equal(v.ipa, "/fɪˈlɒs.ə.fi/")
  assert.deepEqual(v.tabs.map((t) => t.id), ["wiktionary", "wikipedia", "etymology"])
  assert.deepEqual(v.tabs[0].blocks.map((b) => b.kind), ["parts", "pos", "pos"])
  assert.deepEqual(v.tabs[2].blocks.map((b) => [b.kind, b.source]), [["etymology", "Wiktionary"]])
  assert.equal(v.tabs[0].blocks[1].label, "noun")
  assert.equal(v.tabs[0].blocks[1].senses.length, 2)
  assert.deepEqual([v.tabs[1].blocks[0].title, v.tabs[1].blocks[0].subtitle], ["Philosophy", "Study of questions"])
})

test("buildView of nothing found has no tabs", () => {
  assert.deepEqual(Model.buildView({ found: false, word: "x", sections: [wiki] }).tabs, [])
  assert.deepEqual(Model.buildView(null).tabs, [])
})

test("plainText gives a readable copy of a tab", () => {
  const v = Model.buildView({ found: true, word: "philosophy", sections: [wiki] })
  assert.equal(Model.plainText(v.word, v.ipa, v.tabs[0]),
    "philosophy  /fɪˈlɒs.ə.fi/\nphilo- + -sophy\n\nnoun\n1. A discipline.\n2. A view.\n\nverb\n1. To philosophize.")
  assert.equal(Model.plainText(v.word, v.ipa, v.tabs[1]), "philosophy  /fɪˈlɒs.ə.fi/\n\nEtymology: From Greek.")
})

test("parseSenses moves a long editorial Note: out of the sense", () => {
  const s = Model.parseSenses("1. Literally, the love of wisdom. Note: When applied to any department of knowledge, it denotes laws. 2. A system.")
  assert.deepEqual(s[0], { n: 1, text: "Literally, the love of wisdom.", note: "Note: When applied to any department of knowledge, it denotes laws." })
  assert.deepEqual(s[1], { n: 2, text: "A system." })
  assert.equal("note" in Model.parseSenses("1. Plain.")[0], false)
})

test("plainText keeps the notes", () => {
  const v = Model.buildView({ found: true, word: "x", sections: [{ id: "webster1913", name: "W",
    entries: [{ headword: "x", text: "1. Def. Note: more." }] }] })
  assert.match(Model.plainText("x", "", v.tabs[0]), /1\. Def\. Note: more\./)
})
