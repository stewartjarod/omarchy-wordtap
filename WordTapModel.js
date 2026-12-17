.pragma library

// Pure helpers for WordTap.qml: no QML, no IO, so node --test can load them.

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

// A dictionary entry's plain text -> lightly styled rich text.
// Derived from Look Up's Webster formatter (keegan-sucks, MIT).
function fmtDefinition(s) {
  if (!s) return ""
  var t = escapeHtml(s)
  t = t.replace(/Defn:\s*/g, "")
  // etymology / cross-references in [ ... ] -> italic
  t = t.replace(/\[([^\]]{1,160})\]/g, "<i>[$1]</i>")
  // Sense numbers -> bold headings, but only genuine ones. Webster's text is
  // full of incidental numbers (scripture citations like "Heb. xi. 6.",
  // quantities) that must not be mistaken for senses. A real sense number is
  // either the next in sequence, or a "1." restarting numbering for a new part
  // of speech. The trailing space is a lookahead so it is not consumed.
  var next = 1
  function promote(n) {
    if (n === next) { next += 1; return true }
    if (n === 1) { next = 2; return true }
    return false
  }
  t = t.replace(/^\s*(\d{1,2})\.(?=\s)/, function (m, n) {
    return promote(parseInt(n, 10)) ? "<b>" + n + ".</b>" : m
  })
  t = t.replace(/(\s+)(?:--\s+)?(\d{1,2})\.(?=\s)/g, function (m, ws, n) {
    return promote(parseInt(n, 10)) ? "<br><br><b>" + n + ".</b>" : m
  })
  // editorial labels onto their own line
  t = t.replace(/\s+(Note:|Syn\.|Usage:)\s*/g, "<br><i>$1</i> ")
  t = t.replace(/[ \t]{2,}/g, " ")
  return t.trim()
}

// Bracketed etymology and editorial labels -> light rich text (no sense numbers: see parseSenses).
function fmtInline(s) {
  if (!s) return ""
  var t = escapeHtml(s).replace(/Defn:\s*/g, "")
  t = t.replace(/\[([^\]]{1,160})\]/g, "<i>[$1]</i>")
  t = t.replace(/\s+(Note:|Syn\.|Usage:)\s*/g, "<br><i>$1</i> ")
  return t.replace(/[ \t]{2,}/g, " ").trim()
}

// "1. First. 2. Second." -> [{n: 1, text: "First."}, {n: 2, text: "Second."}]. The same rule as
// fmtDefinition: a number is a sense only when it is the next in sequence (or a fresh "1." for a new
// part of speech), so citations like "Heb. xi. 6." stay inside their sense. Unnumbered text is one
// sense with n = 0, which the popup draws without a numeral.
function parseSenses(s) {
  var t = String(s || "").replace(/Defn:\s*/g, "").replace(/[ \t]{2,}/g, " ").trim()
  if (!t) return []
  var next = 1
  function promote(n) {
    if (n === next) { next += 1; return true }
    if (n === 1) { next = 2; return true }
    return false
  }
  var out = [], cur = null, last = 0, re = /(^|\s)(?:--\s+)?(\d{1,2})\.(?=\s)/g, m
  while ((m = re.exec(t)) !== null) {
    var n = parseInt(m[2], 10)
    if (!promote(n)) continue
    var start = m.index + m[1].length
    if (cur === null && start > 0 && t.slice(0, start).trim()) out.push({ n: 0, text: t.slice(0, start).trim() })
    else if (cur !== null) cur.text = t.slice(last, start).trim()
    cur = { n: n, text: "" }
    out.push(cur)
    last = re.lastIndex
  }
  if (cur === null) out.push({ n: 0, text: t })
  else cur.text = t.slice(last).trim()
  return out.filter(function (x) { return x.text.length > 0 }).map(splitNote)
}

// Webster's runs long editorial paragraphs ("Note: When applied to any particular department of
// knowledge, ...") into a sense. The sense keeps its definition; the note moves to .note, which the
// popup shows when asked.
function splitNote(sense) {
  var m = /\s(Note|Usage):\s/.exec(sense.text)
  if (!m || m.index === 0) return sense
  var out = { n: sense.n, text: sense.text.slice(0, m.index).trim() }
  out.note = sense.text.slice(m.index + 1).trim()
  return out
}

// The lookup result -> what the popup draws. One tab per source that has entries, then one
// "Etymology" tab gathering every source's etymologies (so Tab reaches it like a source). Each tab is a
// list of blocks, in reading order:
//   {kind: "parts", text}                            "philo- + -sophy"
//   {kind: "pos", label, senses: [{n, text}]}        a part of speech (label: "noun", "German adj")
//   {kind: "article", title, subtitle, senses}       a Wikipedia summary
//   {kind: "plain", label, senses}                   a Webster's entry
//   {kind: "etymology", label, text, source}        only in the Etymology tab
// ipa is the first pronunciation any entry carries.
function buildView(result) {
  var r = result || {}
  var tabs = [], ipa = "", etymology = []
  var sections = r.found ? (r.sections || []) : []
  sections.forEach(function (sec) {
    var entries = sec.entries || []
    if (!entries.length) return
    var blocks = []
    entries.forEach(function (e) {
      var head = String(e.headword || ""), text = String(e.text || "")
      if (e.ipa && !ipa) ipa = String(e.ipa)
      if (sec.id === "wikipedia") {
        var i = head.indexOf(" · ")
        blocks.push({ kind: "article", title: i < 0 ? head : head.slice(0, i), subtitle: i < 0 ? "" : head.slice(i + 3),
                      senses: [{ n: 0, text: text }] })
      } else if (head === "Word parts") {
        blocks.push({ kind: "parts", text: text })
      } else if (/^Etymology( \d+)?$/.test(head)) {
        etymology.push({ kind: "etymology", label: head, text: text, source: String(sec.name || sec.id || "") })
      } else if (sec.id === "wiktionary") {
        var j = head.indexOf(" · ")
        blocks.push({ kind: "pos", label: j < 0 ? head : head.slice(j + 3), senses: parseSenses(text) })
      } else {
        blocks.push({ kind: "plain", label: "", senses: parseSenses(text) })
      }
    })
    if (blocks.length) tabs.push({ id: String(sec.id || ""), name: String(sec.name || sec.id || ""), blocks: blocks })
  })
  if (etymology.length) tabs.push({ id: "etymology", name: "Etymology", blocks: etymology })
  return { word: String(r.word || ""), ipa: ipa, tabs: tabs }
}

// A tab as plain text, for the clipboard.
function plainText(word, ipa, tab) {
  if (!tab) return ""
  var lines = [word + (ipa ? "  " + ipa : "")]
  tab.blocks.forEach(function (b) {
    if (b.kind === "parts") lines.push(b.text)
    else if (b.kind === "etymology") lines.push("", b.label + ": " + b.text)
    else {
      if (b.label) lines.push("", b.label)
      else if (b.title) lines.push("", b.title + (b.subtitle ? " (" + b.subtitle + ")" : ""))
      b.senses.forEach(function (x) { lines.push((x.n ? x.n + ". " : "") + x.text + (x.note ? " " + x.note : "")) })
    }
  })
  return lines.join("\n")
}

// The empty-state hint, given the tap watcher's last status line
// ({enabled, touchpads, readable}) or null when it has not reported yet.
function tapHint(status) {
  var fallback = "Type a word above, or select text and press your Word Tap shortcut."
  if (!status || status.enabled === false) return fallback
  if (status.touchpads === 0) return "No touchpad found. " + fallback
  if (status.readable < status.touchpads)
    return "Three-finger tap needs touchpad access: run scripts/touchpad-access enable in the plugin folder."
  return "Tap any word with three fingers, or type one above."
}

if (typeof module !== "undefined") module.exports = { escapeHtml: escapeHtml, fmtDefinition: fmtDefinition, fmtInline: fmtInline,
  parseSenses: parseSenses, buildView: buildView, plainText: plainText, tapHint: tapHint }
