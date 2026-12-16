"use strict"
// Dictionary and Wikipedia fields, OCR'd words and typed queries all reach the popup's Text items. A
// Text left on Qt's default (AutoText) renders anything that looks like markup as rich text, and rich
// text can load resources (<img src=...>) from anywhere. So every Text states its format: PlainText,
// or RichText built only by the model's formatters, which escape the source text first.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const path = require("path")

const root = path.join(__dirname, "..")
const RICH_BUILDERS = /^Model\.(fmtInline|fmtDefinition)\(/

// Every `Text { ... }` block in QML source, with its line number: at the start of a line or after
// `:`, `;` or `{`, so one-line items such as `delegate: Text { text: modelData }` count too.
function textBlocks(src) {
  const blocks = []
  const re = /(^|[:;{])[ \t]*Text[ \t]*\{/gm
  let m
  while ((m = re.exec(src)) !== null) {
    const start = m.index + m[1].length
    let depth = 0, i = m.index + m[0].length - 1
    for (; i < src.length; i++) {
      if (src[i] === "{") depth++
      else if (src[i] === "}" && --depth === 0) break
    }
    blocks.push({ line: src.slice(0, start).split("\n").length, body: src.slice(start, i + 1) })
    re.lastIndex = m.index + m[0].length
  }
  return blocks
}

// What is wrong with each Text in `src` (named `name` in the messages).
function problems(src, name) {
  const bad = []
  for (const { line, body } of textBlocks(src)) {
    const where = `${name}:${line}`
    const format = /(?:^|[{;])[ \t]*textFormat:[ \t]*Text\.(\w+)/m.exec(body)
    if (!format) { bad.push(`${where}: no textFormat (Qt's default may read the text as markup)`); continue }
    if (format[1] === "PlainText") continue
    const text = /(?:^|[{;])[ \t]*text:[ \t]*([^;\n]*)/m.exec(body)
    if (format[1] !== "RichText" || !text || !RICH_BUILDERS.test(text[1].trim()))
      bad.push(`${where}: Text.${format[1]} is only allowed as RichText from Model.fmtInline/fmtDefinition`)
  }
  return bad
}

const qmlFiles = fs.readdirSync(root).filter((f) => f.endsWith(".qml")).map((f) => path.join(root, f))
const read = (f) => fs.readFileSync(f, "utf8")

test("the plugin has Text items to check", () => {
  assert.ok(qmlFiles.flatMap((f) => textBlocks(read(f))).length > 10)
})

test("every Text states its format: PlainText, or RichText from the escaping formatters", () => {
  assert.deepEqual(qmlFiles.flatMap((f) => problems(read(f), path.basename(f))), [])
})

test("the check finds a Text anywhere on a line, not only where a line starts", () => {
  const src = [
    "ListView {",
    "  delegate: Text { text: modelData }",
    "  header: Item { Text { textFormat: Text.PlainText; text: modelData.title } }",
    "  footer: Text { textFormat: Text.RichText; text: modelData.html }",
    "  Text { textFormat: Text.RichText; text: Model.fmtInline(modelData.text) }",
    "  Text { textFormat: Text.AutoText; text: modelData }",
    "}",
  ].join("\n")
  const lines = problems(src, "fixture.qml").map((p) => Number(p.split(":")[1]))
  assert.deepEqual(lines, [2, 4, 6])
})

// Load WordTapModel.js the way tests/model.test.js does.
function load(file) {
  const src = fs.readFileSync(path.join(root, file), "utf8").replace(/^\.pragma library\s*$/m, "")
  const mod = { exports: {} }
  new Function("module", src)(mod)
  return mod.exports
}
const Model = load("WordTapModel.js")

test("the rich text formatters emit only <i>, <b> and <br>, whatever the source holds", () => {
  const hostile = [
    '<img src="https://example.invalid/x.png"> a word',
    "[<img src=x>] 1. <a href='https://example.invalid'>link</a> 2. Note: <style>*{}</style>",
    "&lt;img src=x&gt; already escaped",
    "<b onmouseover=x>bold</b> Syn. <br/> Usage: <i>[",
  ]
  for (const s of hostile) {
    for (const fmt of ["fmtInline", "fmtDefinition"]) {
      const out = Model[fmt](s)
      const left = out.replace(/<\/?(i|b)>|<br>/g, "")
      assert.ok(!left.includes("<") && !left.includes(">"), `${fmt}(${JSON.stringify(s)}) -> ${out}`)
    }
  }
})
