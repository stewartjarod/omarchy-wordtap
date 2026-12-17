"use strict"
// A tap opens the card while the user may still be typing into the app underneath. That typing must
// not land in the card's search box (where it would show, and be looked up): a tap-opened card is
// read-only until the user clicks the box. Hotkey and selection lookups take typing at once.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("fs")
const path = require("path")

const qml = fs.readFileSync(path.join(__dirname, "..", "WordTap.qml"), "utf8")

test("a tap-opened card takes no typing until the search box is clicked", () => {
  assert.match(qml, /property bool typingArmed: true/)
  assert.match(qml, /if \(p\.reading === true\) root\.typingArmed = false\s*\n\s*else if \(!root\.opened\) root\.typingArmed = true/)
  assert.match(qml, /readOnly: !root\.typingArmed/)
  assert.match(qml, /onPressed: \{ root\.typingArmed = true \}/)
  // The shortcuts that send online or overwrite the clipboard wait for that click too.
  assert.match(qml, /Key_Enter\)\) \{ if \(root\.typingArmed\) root\.searchOnline\(\)/)
  assert.match(qml, /Key_C\) \{ if \(root\.typingArmed\) root\.copyDefinition\(\)/)
  // A stray Ctrl+C copies nothing: no selection, and copy/cut are swallowed until the click.
  assert.match(qml, /if \(root\.typingArmed\) searchField\.selectAll\(\)/)
  assert.match(qml, /if \(!root\.typingArmed && \(e\.matches\(StandardKey\.Copy\) \|\| e\.matches\(StandardKey\.Cut\)\)\)/)
  // Nothing else arms typing.
  assert.equal((qml.match(/typingArmed = true/g) || []).length, 2)
})
