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

// Every `Text { ... }` block in a QML file, with its line number.
function textBlocks(file) {
  const src = fs.readFileSync(file, "utf8")
  const blocks = []
  const re = /^[ \t]*Text[ \t]*\{/gm
  let m
  while ((m = re.exec(src)) !== null) {
    let depth = 0, i = m.index + m[0].length - 1
    for (; i < src.length; i++) {
      if (src[i] === "{") depth++
      else if (src[i] === "}" && --depth === 0) break
    }
    blocks.push({ line: src.slice(0, m.index).split("\n").length, body: src.slice(m.index, i + 1) })
  }
  return blocks
}

const qmlFiles = fs.readdirSync(root).filter((f) => f.endsWith(".qml")).map((f) => path.join(root, f))

test("the plugin has Text items to check", () => {
  assert.ok(qmlFiles.flatMap(textBlocks).length > 10)
})

test("every Text states its format: PlainText, or RichText from the escaping formatters", () => {
  const bad = []
  for (const file of qmlFiles) {
    for (const { line, body } of textBlocks(file)) {
      const where = `${path.basename(file)}:${line}`
      const format = /^\s*textFormat:\s*Text\.(\w+)\s*$/m.exec(body)
      if (!format) { bad.push(`${where}: no textFormat (Qt's default may read the text as markup)`); continue }
      if (format[1] === "PlainText") continue
      const text = /^\s*text:\s*(.*)$/m.exec(body)
      if (format[1] !== "RichText" || !text || !RICH_BUILDERS.test(text[1].trim()))
        bad.push(`${where}: Text.${format[1]} is only allowed as RichText from Model.fmtInline/fmtDefinition`)
    }
  }
  assert.deepEqual(bad, [])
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
