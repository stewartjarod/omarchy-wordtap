// Word Tap: a macOS Dictionary-style lookup popup for Omarchy.
//
// Summoned with {handoff:true} by scripts/summon, on behalf of scripts/lookup-at-cursor
// (three-finger tap, run by Service.qml's tap watcher) or scripts/lookup-selection (a hotkey);
// the text itself waits in a private file, never on a command line. It asks
// scripts/dict-lookup to consult the configured sources in order and renders
// each as its own section. Every lookup is offline (the bundled Webster's); online sources, when
// configured, are asked only after the user confirms on a row that shows the exact text and every
// host it goes to (searchOnline, the one place that allows it). Everything is drawn with the shell's theme tokens,
// so it follows the active Omarchy theme. Esc, click-away and right-click
// dismiss it.
//
// Reading order: the word (with its IPA and morphemes), one tab per source, then each part of
// speech with its senses. Etymology stays folded until asked for. Motion is one authored moment:
// the card rises in, the content settles when a result arrives, and both honour reduced motion.
//
// Derived from Look Up by keegan-sucks (MIT).

import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Wayland
import qs.Commons
import qs.Ui
import "WordTapModel.js" as Model

Item {
  id: root

  // Wired up by the shell host.
  property var shell: null
  property var manifest: null
  property var service: null

  property bool opened: false
  property string query: ""
  property bool loading: false
  property var result: emptyResult()
  property int resultSerial: 0          // bumps when a result arrives: the content re-settles
  property int tabIndex: 0              // which source's tab is showing
  property bool showAllSenses: false
  property bool closing: false
  property bool reading: false          // the card is up while OCR reads the word under the pointer
  // A card a tap opened takes no typing until the user clicks its search box: keys still on their way
  // to the app underneath (a password, a message) are dropped, never shown or looked up.
  property bool typingArmed: true
  property bool userTab: false          // the user picked a source themselves
  property var anchor: null             // {x, y, mx, my, mw, mh}: where the tap was; null = centre
  property var recents: []              // opt-in (see scripts/history); empty when off
  readonly property var view: Model.buildView(result)
  readonly property var tab: view.tabs.length > 0 ? view.tabs[Math.min(tabIndex, view.tabs.length - 1)] : null

  readonly property string pluginId: (manifest && manifest.id) || "stewartjarod.wordtap"
  readonly property string scriptPath: decodeURIComponent(
    Qt.resolvedUrl("scripts/dict-lookup").toString().replace(/^file:\/\//, ""))
  readonly property string historyPath: decodeURIComponent(
    Qt.resolvedUrl("scripts/history").toString().replace(/^file:\/\//, ""))
  readonly property string summonPath: decodeURIComponent(
    Qt.resolvedUrl("scripts/summon").toString().replace(/^file:\/\//, ""))

  // --- theme tokens (share the [menu] surface, like the emoji/clipboard popups)
  property color background: Color.menu.background
  property color foreground: Color.menu.text
  property color border: Color.menu.border
  property var borderSpec: Border.surfaceSpec("menu", "border", border, Math.max(1, Style.space(2)))
  property color scrim: Color.menu.scrim
  property color selectedBackground: Color.menu.selectedBackground
  property color accent: Color.accent
  readonly property int cornerRadius: Style.cornerRadius
  property string fontFamily: Style.font.menuFamily
  readonly property int contentMargin: Style.spacing.panelPadding
  readonly property int gap: Style.spacing.md

  readonly property int cardWidth: Math.min(Style.space(560), panel.width - Style.gapsOut * 4)
  readonly property int cardHeight: Math.min(Style.space(620), panel.height - Style.gapsOut * 4)
  readonly property int senseFold: 3    // senses shown per part of speech before "more"
  // What the open tab folds away, so the key legend offers only keys that do something there.
  readonly property var _posBlocks: root.tab ? root.tab.blocks.filter(function (b) { return b.kind === "pos" || b.kind === "article" || b.kind === "plain" }) : []
  readonly property int hiddenSenses: root._posBlocks.reduce(function (n, b) {
    return n + Math.max(0, (b.senses || []).length - root.senseFold) }, 0)
  readonly property bool hasNotes: root._posBlocks.some(function (b) { return (b.senses || []).some(function (x) { return !!x.note }) })
  readonly property int etymologyTab: root.view.tabs.findIndex(function (t) { return t.id === "etymology" })
  // Ctrl+E: to the Etymology tab, and from it back to the first source.
  function toggleEtymology() {
    if (root.etymologyTab < 0) return
    root.userTab = true
    root.tabIndex = root.tabIndex === root.etymologyTab ? 0 : root.etymologyTab
  }

  // Motion time, zero under the shell's reduced-motion setting. That helper arrived after the
  // minimum Omarchy version (4.0.4); without it, animations just run at full length. Looked up by
  // name so the token check does not demand it of the older shell.
  function dur(ms) { const f = Style["duration"]; return typeof f === "function" ? f(ms) : ms }

  function emptyResult() {
    return { query: "", word: "", found: false, sections: [], suggestions: [] }
  }

  // --- lifecycle (called by the shell host) --------------------------------
  function open(payloadJson) {
    var p = ({})
    try { p = JSON.parse(payloadJson || "{}") } catch (e) { p = ({}) }
    // A tap that found no word takes its "Reading..." card back down; a card the user has since
    // typed into (reading is false by then) stays.
    if (p.cancel === true) { if (root.reading && root.opened) root.dismiss(); return }
    closeTimer.stop()
    root.closing = false
    if (!root.reading) root.anchor = null    // already placed at the tap: the word arriving must not move it
    // A tap: no typing until a click. A hotkey or the selection opening a closed card: typing at once.
    // A hand-off to a card already open (the tapped word, its accented reading) changes nothing.
    if (p.reading === true) root.typingArmed = false
    else if (!root.opened) root.typingArmed = true
    if (p.reading === true) {
      root.reading = true
      root.query = ""
      root.result = emptyResult()
      root.loading = false
      root.userTab = false
      root.opened = true
      if (cardLoader.item) cardLoader.item.setText("")
      takePosition()
      Qt.callLater(function () { if (cardLoader.item) cardLoader.item.focusSearch() })
      return
    }
    root.opened = true
    loadRecents()
    if (p.handoff === true) { takeHandoff(); takePosition() }
    else setQuery(String(p.query || "").slice(0, 400))
    Qt.callLater(function () {
      if (cardLoader.item) cardLoader.item.focusSearch()
    })
  }

  function close() { root.opened = false }

  // Take the text scripts/summon left in $XDG_RUNTIME_DIR/wordtap/query (`summon --take` prints it
  // and deletes the file). A fresh process each time: a cached file read can return the previous word.
  property bool _takeAgain: false
  function takeHandoff() {
    if (handoffProc.running) { root._takeAgain = true; return }
    handoffProc.running = true
  }

  Process {
    id: handoffProc
    command: ["/usr/bin/bash", root.summonPath, "--take"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: if (text.length > 0) root.setQuery(String(text).slice(0, 400))
    }
    onRunningChanged: {
      if (!running && root._takeAgain) { root._takeAgain = false; running = true }
    }
  }

  // Fade out, then hide: the shell's hide() is immediate, so it waits for the fade.
  function dismiss() {
    if (root.closing || !root.opened) return
    root.closing = true
    closeTimer.interval = root.dur(110)
    closeTimer.restart()
  }
  function _hideNow() {
    root.closing = false
    root.reading = false
    root.close()
    if (root.shell && typeof root.shell.hide === "function")
      root.shell.hide(root.pluginId)
  }
  Timer { id: closeTimer; repeat: false; onTriggered: root._hideNow() }

  function toggle() {
    if (root.opened) root.dismiss()
    else root.open("{}")
  }

  function setQuery(q) {
    root.reading = false
    root.userTab = false
    root.query = q
    root.showAllSenses = false
    root.tabIndex = 0
    if (cardLoader.item) cardLoader.item.setText(q)
    if (q.trim().length > 0) runLookup(q)
    else { root.result = emptyResult(); root.loading = false }
  }

  // --- where the tap was ---------------------------------------------------
  // scripts/lookup-at-cursor leaves "x y monitorX monitorY width height" (logical px) next to the
  // text; the card opens beside the pointer on that monitor, else it is centred.
  Process {
    id: posProc
    command: ["/usr/bin/bash", root.summonPath, "--pos"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        var v = String(text).trim().split(/\s+/).map(Number)
        if (v.length === 6 && v.every(isFinite))
          root.anchor = { x: v[0], y: v[1], mx: v[2], my: v[3], mw: v[4], mh: v[5] }
      }
    }
  }
  function takePosition() { posProc.running = true }

  // --- copy ------------------------------------------------------------------
  property bool copied: false
  Process {
    id: copyProc
    command: ["/usr/bin/bash", "-c", "printf '%s' \"$WORDTAP_COPY\" | /usr/bin/wl-copy"]
    onRunningChanged: if (!running) { root.copied = true; copiedTimer.restart() }
  }
  Timer { id: copiedTimer; interval: 1400; onTriggered: root.copied = false }
  function copyDefinition() {
    if (!root.tab) return
    copyProc.environment = ({ WORDTAP_COPY: Model.plainText(root.view.word || root.query, root.view.ipa, root.tab) })
    copyProc.running = true
  }

  // --- recents (opt-in: "history": true in config; see scripts/history) -----------
  Process {
    id: recentsProc
    command: ["/usr/bin/bash", root.historyPath, "list"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        var a = []
        try { a = JSON.parse(text || "[]") } catch (e) { a = [] }
        root.recents = Array.isArray(a) ? a.slice(0, 8) : []
      }
    }
  }
  function loadRecents() { if (!recentsProc.running) recentsProc.running = true }
  Process {
    id: rememberProc
    command: ["/usr/bin/bash", root.historyPath, "add"]
  }
  function rememberWord(w) {
    if (!w || rememberProc.running) return
    rememberProc.environment = ({ WORDTAP_QUERY: w })   // the environment, never a command line
    rememberProc.running = true
  }

  // --- lookup process ------------------------------------------------------
  property string _pending: ""
  property bool _relaunch: false
  // Bound the helper so a hung or oversized subprocess can never wedge or
  // exhaust the shell process.
  readonly property int lookupTimeoutMs: 10000
  readonly property int maxOutputChars: 2000000

  property string _pendingMode: "auto"  // "1" confirmed, "auto" dict-lookup decides, "" offline

  // Look q up. online: also ask the configured online sources; only searchOnline passes it.
  // A hint from the last answer: the user turned confirmation off ("confirmOnline": false), so a
  // lookup will go online and the offline answer is worth showing meanwhile. Only a hint: whether a
  // lookup goes online is decided by dict-lookup, from the config as it is at that moment.
  property bool autoOnline: false

  // online: true only from searchOnline (the user confirmed); "offline" for the lookups typing runs
  // on every pause, so a half-typed word never leaves the machine. Anything else (a tap, the
  // hotkey, Enter) passes "auto", which goes online only if the user turned confirmation off.
  function runLookup(q, online) {
    root._pending = q
    root._pendingMode = online === true ? "1" : (online === "offline" ? "" : "auto")
    root.loading = true
    if (lookupProc.running) root._relaunch = true
    else _launch()
  }

  // The configured online sources, when the answer on screen is the offline one for this exact
  // text. The offer row names them, with their hosts, next to the text.
  readonly property var onlineSources: root.result.online || []
  readonly property bool onlineOffer: root.query.trim().length > 0 && !root.loading && !root.reading
    && root.result.query === root.query && !root.result.onlineUsed && root.onlineSources.length > 0
  function onlineHosts() {
    var h = []
    root.onlineSources.forEach(function (s) { (s.hosts || []).forEach(function (x) { if (h.indexOf(x) < 0) h.push(x) }) })
    return h
  }
  // The user confirmed sending the text shown in the offer row (Ctrl+Enter or a click on it).
  function searchOnline() {
    if (root.onlineOffer) runLookup(root.query, true)
  }

  // The lookup's whole environment: the text, and whether it may go online. Only this decides:
  // control variables the shell itself may have inherited are unset (null).
  // mode: "1" (the user confirmed), "auto" (dict-lookup decides from the config) or null (offline).
  function _env(mode) {
    var env = ({ WORDTAP_QUERY: root._pending, WORDTAP_ONLY: null, WORDTAP_ACCENT_RETRY: null, WORDTAP_SETSID: null })
    env.WORDTAP_ONLINE = mode === "1" || mode === "auto" ? mode : null
    return env
  }

  function _launch() {
    if (root._pending.trim().length === 0) { root.loading = false; return }
    // Absolute interpreter path: never resolve `bash` through an inherited PATH. The query goes in the
    // environment, which only this user can read; any local user can read a command line.
    lookupProc.environment = _env(root._pendingMode)
    lookupProc.command = ["/usr/bin/bash", root.scriptPath]
    watchdog.restart()
    lookupProc.running = true
    // Going online takes a second; the offline answer takes a fraction of one. Show it meanwhile.
    if ((root._pendingMode === "1" || (root._pendingMode === "auto" && root.autoOnline)) && !previewProc.running) {
      previewProc.environment = _env(null)
      previewProc.command = lookupProc.command
      previewProc.running = true
    }
  }

  // The offline answer, shown only while the full one for the same text is still on its way.
  function _onPreview(txt) {
    if (!lookupProc.running || !txt || txt.length > root.maxOutputChars) return
    var r
    try { r = JSON.parse(txt) } catch (e) { return }
    if (!r.found || r.query !== root._pending || root.result.query === r.query) return
    root.result = r
    root.tabIndex = 0
    root.resultSerial += 1
  }

  // The answer. If the user chose a source, stay on it (by id, since more tabs may have appeared
  // beside it) instead of flipping the page under them.
  function _finish(r) {
    watchdog.stop()
    var keep = root.userTab && root.tab ? root.tab.id : ""
    root.result = r
    root.tabIndex = 0
    const tabs = Model.buildView(r).tabs
    for (let i = 0; keep && i < tabs.length; i++) if (tabs[i].id === keep) root.tabIndex = i
    root.resultSerial += 1
    if (r.confirmOnline !== undefined) root.autoOnline = r.confirmOnline === false && (r.online || []).length > 0
    if (r.found) rememberWord(r.word || r.query || "")
    if (root._pending && root._pending !== (r.query || "")) root._relaunch = true
    else {
      root.loading = false
    }
  }

  function _onResult(txt) {
    if (txt && txt.length > root.maxOutputChars) { _finish(emptyResult()); return }
    var r
    try { r = JSON.parse(txt) } catch (e) { r = emptyResult() }
    _finish(r)
  }

  Process {
    id: lookupProc
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root._onResult(text)
    }
    onRunningChanged: {
      if (!running && root._relaunch) { root._relaunch = false; root._launch() }
    }
  }

  Process {
    id: previewProc
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root._onPreview(text)
    }
  }

  // Terminates a lookup that runs too long and clears the UI. Cancelling
  // _relaunch first means the async termination won't respawn it.
  Timer {
    id: watchdog
    interval: root.lookupTimeoutMs
    repeat: false
    onTriggered: {
      root._relaunch = false
      root.loading = false
      root.result = root.emptyResult()
      if (lookupProc.running) lookupProc.running = false
      if (previewProc.running) previewProc.running = false
    }
  }

  // ------------------------------------------------------------------------
  PanelWindow {
    id: panel
    visible: root.opened
    // The monitor the tap was on, when we know it; otherwise the shell's default.
    screen: {
      const a = root.anchor
      if (!a) return null
      for (let i = 0; i < Quickshell.screens.length; i++) {
        const s = Quickshell.screens[i]
        if (s.x === a.mx && s.y === a.my) return s
      }
      return null
    }
    anchors { top: true; bottom: true; left: true; right: true }
    color: "transparent"
    WlrLayershell.namespace: "wordtap"
    WlrLayershell.layer: WlrLayer.Overlay
    WlrLayershell.keyboardFocus: WlrKeyboardFocus.OnDemand
    exclusionMode: ExclusionMode.Ignore

    // dimmed backdrop; click to dismiss
    Rectangle {
      anchors.fill: parent
      color: root.scrim
      opacity: root.opened && !root.closing ? 1 : 0
      Behavior on opacity { NumberAnimation { duration: root.dur(150); easing.type: Easing.OutCubic } }
      MouseArea {
        anchors.fill: parent
        acceptedButtons: Qt.LeftButton | Qt.RightButton
        onClicked: root.dismiss()
      }
    }

    // The card (and its text field) only exists while the popup is open, so no
    // text input lingers in the shell listening to clipboard changes.
    Loader {
      id: cardLoader
      active: root.opened
      sourceComponent: cardComponent

      // Beside the pointer when the tap position is known (below it, or above when that does not
      // fit), centred otherwise. The side is decided from the tallest the card can get, so it
      // never flips as results arrive.
      readonly property real edge: Style.gapsOut * 2
      readonly property real h: item ? item.height : 0
      readonly property bool above: root.anchor
        && (root.anchor.y - root.anchor.my + root.pointerGap + root.cardHeight > panel.height - edge)
        && (root.anchor.y - root.anchor.my - root.pointerGap - root.cardHeight >= edge)
      x: root.anchor
        ? Math.max(edge, Math.min(panel.width - root.cardWidth - edge,
            root.anchor.x - root.anchor.mx - root.cardWidth / 2))
        : Math.round((panel.width - root.cardWidth) / 2)
      y: root.anchor
        ? Math.max(edge, Math.min(panel.height - h - edge,
            above ? root.anchor.y - root.anchor.my - root.pointerGap - h
                  : root.anchor.y - root.anchor.my + root.pointerGap))
        : Math.round((panel.height - h) / 2)
    }
  }

  readonly property int pointerGap: Style.space(22)

  // A hover/press pill used for tabs, actions and suggestions.
  component Pill: Rectangle {
    id: pill
    property string label: ""
    property bool active: false
    property bool muted: true
    property bool link: false     // bare text that lines up with the text above it
    signal clicked()
    radius: Style.cornerRadius
    color: pill.link ? "transparent" : (active ? root.selectedBackground
         : (hover.containsMouse ? Qt.alpha(root.selectedBackground, 0.6) : "transparent"))
    implicitWidth: pillText.implicitWidth + (pill.link ? 0 : Style.spacing.xl * 2)
    implicitHeight: pillText.implicitHeight + (pill.link ? Style.spacing.sm : Style.spacing.md) * 2
    Behavior on color { ColorAnimation { duration: root.dur(90) } }
    Text {
      id: pillText
      textFormat: Text.PlainText
      anchors.centerIn: parent
      text: pill.label
      color: pill.link ? root.accent : root.foreground
      font.underline: pill.link && hover.containsMouse
      opacity: pill.active ? 1 : (hover.containsMouse ? 1 : (pill.muted ? 0.72 : 0.92))
      Behavior on opacity { NumberAnimation { duration: root.dur(90) } }
      font.family: root.fontFamily
      font.pixelSize: Style.font.bodySmall
      font.bold: pill.active
    }
    MouseArea {
      id: hover
      anchors.fill: parent
      hoverEnabled: true
      cursorShape: Qt.PointingHandCursor
      onClicked: pill.clicked()
    }
  }

  Component {
    id: cardComponent

    BorderSurface {
      id: card
      width: root.cardWidth
      readonly property real insets: contentTopInset + contentBottomInset
      readonly property real fixedH: searchRow.height + sep.height + tabsRow.height + legendRow.height
        + root.gap * (tabsRow.visible ? 4 : 3)
      readonly property real bodyMax: Math.max(Style.space(120), root.cardHeight - insets - fixedH)
      readonly property real bodyH: root.query.trim().length === 0 && !root.reading && root.recents.length === 0
        ? Style.space(70)
        : Math.min(Math.max(body.implicitHeight, Style.space(70)), bodyMax)
      height: Math.round(insets + fixedH + bodyH)
      Behavior on height { NumberAnimation { duration: root.dur(180); easing.type: Easing.OutCubic } }
      radius: root.cornerRadius
      color: root.background
      borderSpec: root.borderSpec
      padding: root.contentMargin

      // Rise in, settle out. Opacity and a short translate; the scale is nearly imperceptible but
      // stops the card looking pasted on.
      // The card is "shown" from the moment it exists; summoned again mid-fade (closing goes false)
      // it comes back in. One Behavior drives both directions: out is the same rise, quicker.
      property bool shown: false
      property real enter: shown && !root.closing ? 1 : 0
      Behavior on enter {
        NumberAnimation {
          duration: root.dur(root.closing ? 110 : 220)
          easing.type: root.closing ? Easing.InCubic : Easing.OutExpo
        }
      }
      opacity: enter
      scale: 0.97 + 0.03 * enter
      transform: Translate { y: (1 - card.enter) * Style.space(8) }
      transformOrigin: Item.Top
      Component.onCompleted: { setText(root.query); shown = true }

      function focusSearch() {
        searchField.forceActiveFocus()
        if (root.typingArmed) searchField.selectAll()   // nothing selected for a stray Ctrl+C to copy
      }
      function setText(q) { if (searchField.text !== q) searchField.text = q }
      function scrollBy(dy) {
        var maxY = Math.max(0, scroller.contentHeight - scroller.height)
        scroller.contentY = Math.max(0, Math.min(maxY, scroller.contentY + dy))
      }
      function cycleTab(step) {
        var n = root.view.tabs.length
        if (n > 1) { root.userTab = true; root.tabIndex = (root.tabIndex + step + n) % n }
      }

      // Swallow clicks on the card so they don't fall through to the backdrop.
      MouseArea {
        anchors.fill: parent
        acceptedButtons: Qt.RightButton
        onClicked: root.dismiss()
      }

      Column {
        id: column
        anchors.fill: parent
        anchors.topMargin: card.contentTopInset
        anchors.rightMargin: card.contentRightInset
        anchors.bottomMargin: card.contentBottomInset
        anchors.leftMargin: card.contentLeftInset
        spacing: root.gap

        // --- search row ------------------------------------------------
        Item {
          id: searchRow
          width: parent.width
          height: searchField.implicitHeight

          Text {
            id: glyph
            textFormat: Text.PlainText
            anchors.left: parent.left
            anchors.verticalCenter: parent.verticalCenter
            text: root.loading || root.reading ? "󰦖" : "󰍉"
            color: root.foreground
            opacity: 0.7
            font.family: root.fontFamily
            font.pixelSize: Style.font.heading
            RotationAnimator on rotation {
              running: (root.loading || root.reading) && root.dur(1) > 0
              from: 0; to: 360; duration: 900; loops: Animation.Infinite
              onRunningChanged: if (!running) glyph.rotation = 0
            }
          }

          TextField {
            id: searchField
            anchors.left: glyph.right
            anchors.leftMargin: Style.spacing.sm
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            placeholderText: root.reading ? "Reading…" : "Look up a word…"
            readOnly: !root.typingArmed
            onPressed: { root.typingArmed = true }
            foreground: root.foreground
            accent: root.accent
            font.family: root.fontFamily
            font.pixelSize: Style.font.heading

            onTextChanged: {
              if (text === root.query) return
              root.reading = false
              root.query = text
              debounce.restart()
            }
            onAccepted: {
              debounce.stop()
              if (text.trim().length > 0) root.runLookup(text)
            }
            Keys.onEscapePressed: function (e) {
              if (searchField.text.length > 0) root.setQuery("")
              else root.dismiss()
              e.accepted = true
            }
            Keys.onUpPressed: card.scrollBy(-Style.space(48))
            Keys.onDownPressed: card.scrollBy(Style.space(48))
            Keys.onTabPressed: function (e) { card.cycleTab(1); e.accepted = true }
            Keys.onBacktabPressed: function (e) { card.cycleTab(-1); e.accepted = true }
            Keys.onPressed: function (e) {
              var ctrl = e.modifiers & Qt.ControlModifier
              // A tap-opened card: a Ctrl+C meant for the app underneath must not replace the clipboard.
              if (!root.typingArmed && (e.matches(StandardKey.Copy) || e.matches(StandardKey.Cut))) { e.accepted = true; return }
              if (e.key === Qt.Key_PageUp) { card.scrollBy(-scroller.height * 0.9); e.accepted = true }
              else if (e.key === Qt.Key_PageDown) { card.scrollBy(scroller.height * 0.9); e.accepted = true }
              else if ((e.modifiers & Qt.AltModifier) && e.key >= Qt.Key_1 && e.key <= Qt.Key_9) {
                const n = e.key - Qt.Key_1
                if (n < root.view.tabs.length) { root.userTab = true; root.tabIndex = n }
                e.accepted = true
              }
              // On a tap-opened card, keys may still be meant for the app underneath (Ctrl+Enter sends a
              // chat message): the shortcuts that send or copy wait for a click, like typing.
              else if (ctrl && (e.key === Qt.Key_Return || e.key === Qt.Key_Enter)) { if (root.typingArmed) root.searchOnline(); e.accepted = true }
              else if (ctrl && e.key === Qt.Key_E) { root.toggleEtymology(); e.accepted = true }
              else if (ctrl && e.key === Qt.Key_M) { root.showAllSenses = !root.showAllSenses; e.accepted = true }
              else if (ctrl && (e.modifiers & Qt.ShiftModifier) && e.key === Qt.Key_C) { if (root.typingArmed) root.copyDefinition(); e.accepted = true }
            }
          }

          Timer {
            id: debounce
            interval: 250
            onTriggered: {
              if (searchField.text.trim().length > 0) root.runLookup(searchField.text, "offline")
              else { root.result = root.emptyResult(); root.loading = false }
            }
          }
        }

        PanelSeparator { id: sep; width: parent.width }

        // --- source tabs (only when more than one source answered) ----------
        Row {
          id: tabsRow
          visible: root.view.tabs.length > 1
          height: visible ? implicitHeight : 0
          spacing: Style.spacing.sm
          Repeater {
            model: root.view.tabs
            Pill {
              required property var modelData
              required property int index
              label: modelData.name
              active: index === Math.min(root.tabIndex, root.view.tabs.length - 1)
              onClicked: { root.userTab = true; root.tabIndex = index }
            }
          }
        }

        // --- results body ---------------------------------------------
        Item {
          id: bodyBox
          width: parent.width
          height: card.bodyH

        Flickable {
          id: scroller
          anchors.fill: parent
          clip: true
          contentWidth: width
          contentHeight: body.implicitHeight
          boundsBehavior: Flickable.StopAtBounds
          flickableDirection: Flickable.VerticalFlick

          // A new result or tab settles in: fade and a few px of rise, nothing more.
          property real settle: 1
          NumberAnimation { id: settleAnim; target: scroller; property: "settle"; from: 0; to: 1
            duration: root.dur(160); easing.type: Easing.OutCubic }
          Connections {
            target: root
            function onResultSerialChanged() { scroller.contentY = 0; settleAnim.restart() }
            function onTabIndexChanged() { scroller.contentY = 0; settleAnim.restart() }
          }

          Column {
            id: body
            width: scroller.width
            spacing: Style.spacing.xxl
            opacity: scroller.settle
            transform: Translate { y: (1 - scroller.settle) * Style.space(5) }

            // --- online offer: the exact text, and every host it would go to ---------
            Column {
              id: onlineRow
              width: parent.width
              spacing: Style.spacing.xs
              visible: root.onlineOffer
              // The whole text, wrapped (up to 400 characters): what is shown is what is sent.
              Text {
                id: offerLabel
                textFormat: Text.PlainText
                width: parent.width
                wrapMode: Text.WrapAnywhere
                text: "Search online for “" + root.query.trim() + "”" + (root.typingArmed ? " (Ctrl+Enter)" : "")
                color: root.accent
                font.underline: offerHover.containsMouse
                font.family: root.fontFamily
                font.pixelSize: Style.font.bodySmall
                MouseArea {
                  id: offerHover
                  anchors.fill: parent
                  hoverEnabled: true
                  cursorShape: Qt.PointingHandCursor
                  onClicked: root.searchOnline()
                }
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                wrapMode: Text.Wrap
                text: "Sends this text, and forms of it (the base word, other casing, an accented spelling), to "
                  + root.onlineHosts().join(", ") + " ("
                  + root.onlineSources.map(function (s) { return s.name }).join(", ") + "). Nothing is sent until you do."
                color: root.foreground
                opacity: 0.6
                font.family: root.fontFamily
                font.pixelSize: Style.font.caption
              }
            }

            // --- word, pronunciation, morphemes -----------------------
            Column {
              width: parent.width
              spacing: Style.spacing.sm
              visible: !!root.tab

              Item {
                width: parent.width
                height: wordTitle.implicitHeight
                Text {
                  id: wordTitle
                  textFormat: Text.PlainText
                  text: root.view.word
                  color: root.foreground
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.display
                  font.bold: true
                }
                Text {
                  id: ipaText
                  textFormat: Text.PlainText
                  visible: root.view.ipa.length > 0
                  anchors.left: wordTitle.right
                  anchors.leftMargin: Style.spacing.xl
                  anchors.baseline: wordTitle.baseline
                  text: root.view.ipa
                  color: root.foreground
                  opacity: 0.6
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.subtitle
                }
              }
              Repeater {
                model: root.tab ? root.tab.blocks.filter(function (b) { return b.kind === "parts" }) : []
                Text {
                  textFormat: Text.PlainText
                  required property var modelData
                  width: body.width
                  wrapMode: Text.Wrap
                  text: modelData.text
                  color: root.accent
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.body
                }
              }
            }

            // --- blocks ----------------------------------------------------
            Repeater {
              model: root.tab ? root.tab.blocks.filter(function (b) {
                return b.kind !== "parts" && b.kind !== "etymology" }) : []

              Column {
                id: blockCol
                required property var modelData
                width: body.width
                spacing: Style.spacing.lg

                Text {
                  textFormat: Text.PlainText
                  visible: text.length > 0
                  text: modelData.kind === "pos" ? modelData.label
                      : (modelData.kind === "article" ? modelData.title : "")
                  color: modelData.kind === "pos" ? root.accent : root.foreground
                  font.family: root.fontFamily
                  font.pixelSize: modelData.kind === "pos" ? Style.font.subtitle : Style.font.title
                  font.italic: modelData.kind === "pos"
                  font.bold: modelData.kind === "article"
                }
                Text {
                  textFormat: Text.PlainText
                  visible: modelData.kind === "article" && modelData.subtitle.length > 0
                  width: parent.width
                  wrapMode: Text.Wrap
                  text: modelData.subtitle || ""
                  color: root.foreground
                  opacity: 0.6
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.bodySmall
                }

                Repeater {
                  model: root.showAllSenses ? modelData.senses : modelData.senses.slice(0, root.senseFold)

                  Row {
                    required property var modelData
                    width: blockCol.width
                    spacing: Style.spacing.lg
                    Text {
                      textFormat: Text.PlainText
                      visible: modelData.n > 0
                      width: visible ? Style.space(20) : 0
                      horizontalAlignment: Text.AlignRight
                      text: modelData.n + "."
                      color: root.foreground
                      opacity: 0.58
                      font.family: root.fontFamily
                      font.pixelSize: Style.font.subtitle
                      font.features: { "tnum": 1 }
                    }
                    Text {
                      width: parent.width - (modelData.n > 0 ? Style.space(20) + Style.spacing.lg : 0)
                      textFormat: Text.RichText
                      wrapMode: Text.Wrap
                      text: Model.fmtInline(modelData.text + (root.showAllSenses && modelData.note ? " " + modelData.note : ""))
                      color: root.foreground
                      opacity: 0.94
                      font.family: root.fontFamily
                      font.pixelSize: Style.font.subtitle
                      lineHeight: 1.25
                    }
                  }
                }

                Pill {
                  readonly property bool hasNotes: modelData.senses.some(function (x) { return !!x.note })
                  visible: modelData.senses.length > root.senseFold || hasNotes
                  link: true
                  label: root.showAllSenses ? "Show fewer definitions"
                       : (modelData.senses.length > root.senseFold
                          ? "Show " + (modelData.senses.length - root.senseFold) + " more definitions"
                          : "Show notes")
                  onClicked: root.showAllSenses = !root.showAllSenses
                }
              }
            }

            // --- etymology: the Etymology tab, one paragraph per origin, with its source ----------
            Column {
              id: etyCol
              width: parent.width
              spacing: Style.spacing.xl
              readonly property var items: root.tab ? root.tab.blocks.filter(function (b) { return b.kind === "etymology" }) : []
              visible: items.length > 0
              Repeater {
                model: etyCol.items
                Column {
                  required property var modelData
                  width: body.width
                  spacing: Style.spacing.sm
                  Text {
                    textFormat: Text.PlainText
                    text: (etyCol.items.length > 1 ? modelData.label + " · " : "") + modelData.source
                    color: root.accent
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.bodySmall
                    font.italic: true
                  }
                  Text {
                    textFormat: Text.PlainText
                    width: parent.width
                    wrapMode: Text.Wrap
                    text: modelData.text
                    color: root.foreground
                    opacity: 0.94
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.subtitle
                    lineHeight: 1.3
                  }
                }
              }
            }

            // --- loading skeleton ----------------------------------------------
            Column {
              id: skeleton
              width: parent.width
              spacing: Style.spacing.lg
              visible: (root.loading || root.reading) && !root.tab && (root.reading || root.query.trim().length > 0)
              property real pulse: 0.4
              SequentialAnimation on pulse {
                running: skeleton.visible && root.dur(1) > 0
                loops: Animation.Infinite
                NumberAnimation { to: 0.18; duration: 650; easing.type: Easing.InOutSine }
                NumberAnimation { to: 0.4; duration: 650; easing.type: Easing.InOutSine }
              }
              // The word is known the moment OCR returns it: show it now, and leave only the
              // body to the skeleton (a pronunciation line, then a few lines of senses).
              Text {
                textFormat: Text.PlainText
                visible: root.query.trim().length > 0
                width: parent.width
                elide: Text.ElideRight
                text: root.query.trim()
                color: root.foreground
                font.family: root.fontFamily
                font.pixelSize: Style.font.display
                font.bold: true
              }
              Repeater {
                model: root.query.trim().length > 0 ? [0.3, 1.0, 0.92, 0.7] : [0.42, 1.0, 0.92, 0.7]
                Rectangle {
                  required property var modelData
                  required property int index
                  width: skeleton.width * modelData
                  height: index === 0 && root.query.trim().length === 0 ? Style.font.display : Style.font.subtitle
                  radius: Style.cornerRadius
                  color: root.foreground
                  opacity: skeleton.pulse
                }
              }
            }

            // --- nothing found ------------------------------------------------
            Column {
              width: parent.width
              spacing: Style.spacing.lg
              visible: !root.tab && !root.loading && !root.reading && root.query.trim().length > 0

              Text {
                textFormat: Text.PlainText
                width: parent.width
                wrapMode: Text.Wrap
                text: "No entry for “" + root.query.trim() + "”."
                color: root.foreground
                font.family: root.fontFamily
                font.pixelSize: Style.font.title
                font.bold: true
              }
              Text {
                textFormat: Text.PlainText
                width: parent.width
                wrapMode: Text.Wrap
                visible: (root.result.suggestions || []).length === 0
                text: "Check the spelling, or try the base form of the word."
                color: root.foreground
                opacity: 0.65
                font.family: root.fontFamily
                font.pixelSize: Style.font.body
              }
              Text {
                textFormat: Text.PlainText
                visible: (root.result.suggestions || []).length > 0
                text: "Did you mean"
                color: root.foreground
                opacity: 0.6
                font.family: root.fontFamily
                font.pixelSize: Style.font.bodySmall
              }
              Flow {
                width: parent.width
                spacing: Style.spacing.sm
                visible: (root.result.suggestions || []).length > 0
                Repeater {
                  model: root.result.suggestions || []
                  Pill {
                    required property var modelData
                    muted: false
                    label: modelData
                    onClicked: root.setQuery(modelData)
                  }
                }
              }
            }

            // --- empty: hint, and recent words when that is switched on -------------
            Column {
              width: parent.width
              spacing: Style.spacing.lg
              visible: root.query.trim().length === 0 && !root.reading

              Text {
                textFormat: Text.PlainText
                width: parent.width
                wrapMode: Text.Wrap
                text: Model.tapHint(root.service ? root.service.tapStatus : null)
                color: root.foreground
                opacity: 0.65
                font.family: root.fontFamily
                font.pixelSize: Style.font.body
                lineHeight: 1.2
              }
              Text {
                textFormat: Text.PlainText
                visible: root.recents.length > 0
                text: "Recent"
                color: root.foreground
                opacity: 0.6
                font.family: root.fontFamily
                font.pixelSize: Style.font.bodySmall
              }
              Flow {
                width: parent.width
                spacing: Style.spacing.sm
                visible: root.recents.length > 0
                Repeater {
                  model: root.recents
                  Pill {
                    required property var modelData
                    muted: false
                    label: modelData
                    onClicked: root.setQuery(modelData)
                  }
                }
              }
            }
          }
        }

          // Soft edges where the text runs on past the top or bottom, so it fades instead of being cut.
          readonly property real fade: Style.space(18)
          Rectangle {
            anchors { left: parent.left; right: parent.right; top: parent.top }
            height: bodyBox.fade
            opacity: scroller.contentY > 1 ? 1 : 0
            Behavior on opacity { NumberAnimation { duration: root.dur(120) } }
            gradient: Gradient {
              GradientStop { position: 0; color: root.background }
              GradientStop { position: 1; color: Qt.alpha(root.background, 0) }
            }
          }
          Rectangle {
            anchors { left: parent.left; right: parent.right; bottom: parent.bottom }
            height: bodyBox.fade
            opacity: scroller.contentY < scroller.contentHeight - scroller.height - 1 ? 1 : 0
            Behavior on opacity { NumberAnimation { duration: root.dur(120) } }
            gradient: Gradient {
              GradientStop { position: 0; color: Qt.alpha(root.background, 0) }
              GradientStop { position: 1; color: root.background }
            }
          }

          // A thin scrollbar in the theme's colours, only while there is more to scroll.
          Rectangle {
            readonly property real track: scroller.height
            readonly property real ratio: scroller.height / Math.max(1, scroller.contentHeight)
            visible: scroller.contentHeight > scroller.height + 1
            width: Style.space(3)
            radius: width / 2
            x: parent.width - width
            height: Math.max(Style.space(24), track * ratio)
            y: (scroller.contentY / Math.max(1, scroller.contentHeight - scroller.height)) * (track - height)
            color: root.foreground
            opacity: 0.28
          }
        }

        // --- key legend and copy ---------------------------------------------------
        Item {
          id: legendRow
          width: parent.width
          height: Math.max(legend.implicitHeight, copyPill.implicitHeight)

          Text {
            id: legend
            textFormat: Text.PlainText
            anchors.left: parent.left
            anchors.right: copyPill.visible ? copyPill.left : parent.right
            anchors.rightMargin: Style.spacing.lg
            anchors.verticalCenter: parent.verticalCenter
            elide: Text.ElideRight
            text: {
              var k = []
              if (!root.typingArmed) k.push("Click to type")
              if (root.onlineOffer && root.typingArmed) k.push("Ctrl+Enter search online")
              if (root.view.tabs.length > 1) k.push("Tab next source")
              else k.push("Enter look up")
              if (root.tab && (root.hiddenSenses > 0 || root.hasNotes))
                k.push("Ctrl+M " + (root.showAllSenses ? "fewer definitions"
                  : (root.hiddenSenses > 0 ? root.hiddenSenses + " more definitions" : "notes")))
              if (root.etymologyTab >= 0) k.push("Ctrl+E " + (root.tabIndex === root.etymologyTab ? "definitions" : "etymology"))
              k.push("Esc close")
              return k.join(" · ")
            }
            color: root.foreground
            opacity: 0.5
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
          }
          Pill {
            id: copyPill
            visible: !!root.tab
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            label: root.copied ? "Copied" : "Copy"
            onClicked: root.copyDefinition()
          }
        }
      }
    }
  }
}
