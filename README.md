# Word Tap

Tap any word on screen with three fingers and get a macOS-style lookup popup with its definition,
from the bundled Webster's 1913, offline. Turn on Wiktionary (word parts, etymology, other
languages) and Wikipedia (names, places, companies) if you want them; each online lookup waits for
you to confirm it, unless you turn that off. Themed to your Omarchy theme.

![Word Tap showing "philosophy"](preview.png)

- **Three-finger tap, anywhere.** Works in any app: the word under the pointer is read off the
  screen (OCR), so nothing is clicked or selected in the app underneath. Tap-to-click can stay off;
  swipes and three-finger clicks are ignored. Taps do nothing while the screen is locked.
- **Offline by default.** The bundled Webster's 1913 answers every lookup on the machine, with
  "did you mean" suggestions. Nothing is sent anywhere unless you turn on an online source (below)
  and then confirm each lookup (or turn confirmation off with `confirmOnline`).
- **Online sources, opt-in and confirmed.** Add `wiktionary` and/or `wikipedia` to `sources`
  (see Settings). The card then shows a "Search online for “…”" row naming the exact text and every
  host it would go to; press `Ctrl+Enter` or click it to send that text. A tap, a hotkey or typing
  never sends anything by itself, unless you set `confirmOnline` to `false`: then a tap, the
  hotkey or `Enter` sends at once (typing alone still never does).
  - **Wiktionary** (via [Kaikki.org](https://kaikki.org)'s machine-readable extracts): word parts
    (`un- + believable`), pronunciation (IPA), etymology, inflections followed to their lemma
    (`berries` also shows `berry`), proper nouns first for capitalised words (`Paris` the city
    before `paris` the plant), and words in other languages, named (`schön` is *German adj:
    beautiful, lovely*). When nothing is found it also asks Wiktionary's search (en.wiktionary.org)
    for the same letters with accents (`Letzebuergesch` → `Lëtzebuergesch`).
  - **Wikipedia** summaries for what dictionaries miss: companies, cities, people.
- **Accents.** The English OCR that ships with Omarchy drops or garbles accents (`schön` becomes
  `schon`). For accurate reading of accented text in any Latin-alphabet language (é ô ö ë ñ ø ß ...),
  run `scripts/ocr-accents enable` once. It downloads Tesseract's Latin-script model (89 MB, pinned
  and checksummed), and taps use it only while it still matches what was verified.
  `ocr-accents disable` deletes it.
- **Phrases too.** Highlight a few words (up to 8), then tap on them to look up the whole phrase:
  `New York City`, `carpe diem`. A highlight somewhere else is ignored; the tap still looks up its
  own word.
- **Reads like a dictionary.** The word with its parts, then each part of speech with numbered
  senses. The first three senses show; the rest are one click away. Each source is a tab, and
  the word's etymology, from every source that has one, is its own tab. A tap opens the card beside the pointer, on the monitor you tapped,
  below it or above when it would not fit; a hotkey lookup centres it. Motion is short and follows
  the shell's reduced-motion setting.
- **Copy** the open tab as plain text with the Copy button or `Ctrl+Shift+C`.
- **Recent words** (opt-in, see `history` below) show in the empty popup.
- Type into the search box to look up anything else. A card opened by a tap takes typing only after
  you click its search box, so keys still on their way to the app underneath are dropped, never
  shown or looked up. Keyboard: `Enter` look up, `Ctrl+Enter` search online (when offered),
  `Tab` / `Shift+Tab` next / previous source (`Alt+1`…`Alt+9` jump to one), `Ctrl+E` to the Etymology tab and back to the first source (when there is one),
  `Ctrl+M` all definitions (shown only when some are folded away), `Ctrl+Shift+C` copy, `↑↓ PgUp PgDn` scroll, `Esc` clear / close.

Requires Omarchy 4.0.4 or newer (`OMARCHY_MIN_VERSION`).

## Requirements

All ship with Omarchy; nothing to install on a stock system.

| Needed for | Packages |
|---|---|
| Popup and dictionary engine | `jq`, `sqlite`, `xz`, `util-linux`, `curl` (online sources only) |
| Reading the word under the pointer | `grim`, `imagemagick`, `tesseract`, `tesseract-data-eng`, `wl-clipboard`, `util-linux` (optional: the Latin-script model, see Accents) |
| Tap detection | `python3` (standard library only) and read access to your touchpad (below) |

### Touchpad access (once)

Tap-to-click off means the compositor never reports a three-finger tap, so Word Tap reads the
touchpad itself. Grant your login session read access to **touchpads only** (keyboards and other
input devices are untouched) with one udev rule. Word Tap runs nothing as root; you run these
commands yourself. First check the file isn't there already (this should say "No such file"; if it
exists, it isn't Word Tap's, so stop and leave it alone):

```sh
ls /etc/udev/rules.d/70-wordtap-touchpad-uaccess.rules
```

Then add the rule and apply it:

```sh
echo 'SUBSYSTEM=="input", KERNEL=="event*", ENV{ID_INPUT_TOUCHPAD}=="1", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/70-wordtap-touchpad-uaccess.rules
sudo udevadm control --reload && sudo udevadm trigger --subsystem-match=input --action=change
```

The rule tags devices udev classifies as touchpads with `uaccess`, which gives the user at the
active seat read access to them. `scripts/touchpad-access status` shows what is readable and whether the
rule is installed (`touchpad-access enable` / `disable` print these commands). Without it,
everything else works and the popup tells you taps are not available yet.

## Install

```sh
omarchy plugin add https://github.com/stewartjarod/omarchy-wordtap.git --enable
```

Then add the touchpad rule (above) for the tap gesture.

Optional hotkeys in `~/.config/hypr/bindings.lua`:

```lua
local wordtap = os.getenv("HOME") .. "/.config/omarchy/plugins/stewartjarod.wordtap/scripts/"
o.bind("SUPER + ALT + D", "Look up word under pointer", wordtap .. "lookup-at-cursor")
o.bind("SUPER + ALT + SHIFT + D", "Look up selected text", wordtap .. "lookup-selection")
```

## Remove

```sh
~/.config/omarchy/plugins/stewartjarod.wordtap/scripts/touchpad-access disable   # checks the rule is ours
sudo rm /etc/udev/rules.d/70-wordtap-touchpad-uaccess.rules   # the touchpad rule, if you added it
sudo udevadm control --reload && sudo udevadm trigger --subsystem-match=input --action=change
~/.config/omarchy/plugins/stewartjarod.wordtap/scripts/ocr-accents disable   # if you enabled it
omarchy plugin remove stewartjarod.wordtap
rm -rf "${XDG_CONFIG_HOME:-$HOME/.config}/wordtap" "${XDG_CACHE_HOME:-$HOME/.cache}/wordtap" \
  "${XDG_DATA_HOME:-$HOME/.local/share}/wordtap" "${XDG_STATE_HOME:-$HOME/.local/state}/wordtap" \
  "$XDG_RUNTIME_DIR/wordtap"
```

Then delete the two Word Tap lines from `~/.config/hypr/bindings.lua` if you added the hotkeys.

## Settings

Put only what you change in `~/.config/wordtap/config.json`; it is re-read automatically. Defaults
live in the plugin's `defaults.json`.

```json
{
  "sources": ["webster1913", "wiktionary", "wikipedia"],
  "tap": { "fingers": 3, "maxMs": 250, "maxMoveMm": 2.5 }
}
```

| Setting | Default | What it does |
|---|---|---|
| `sources` | `["webster1913"]` | Sources shown, top to bottom. `webster1913` is bundled and offline. Add `wiktionary` (kaikki.org, en.wiktionary.org) and/or `wikipedia` (en.wikipedia.org) to be offered online lookups; each one is sent only when you confirm it on the card, unless `confirmOnline` is `false`. |
| `confirmOnline` | `true` | With an online source in `sources`, each lookup waits for `Ctrl+Enter` or a click on the "Search online" row. Set `false` to send every tap, hotkey and `Enter` lookup to your online sources at once, without showing it first: tapped or highlighted text (which could be a password) then leaves the machine as soon as it is read. Lookups typing runs on each pause stay offline either way. |
| `history` | `false` | Keep your last 8 looked-up words and show them as "Recent" in the empty popup. Off by default because a lookup can be a highlighted password; only short words and phrases of letters are ever kept, never anything with digits or symbols. `scripts/history clear` forgets them. |
| `ocrLanguages` | `["eng"]` | Tesseract languages that read the word under the pointer (at most four, run in parallel; the most confident reading wins). `"auto"` uses every installed pack. For accented Latin letters use `scripts/ocr-accents` instead; extra packs are for other scripts, e.g. `["eng", "rus"]`. |
| `tap.enabled` | `true` | Turn the tap gesture off (hotkeys keep working). |
| `tap.fingers` | `3` | Fingers in the tap. |
| `tap.maxMs` | `250` | Longest touch, first finger down to lift, that still counts as a tap. |
| `tap.maxMoveMm` | `2.5` | How far any finger may travel. Larger is more forgiving, but swipes may trigger it. |
| `tap.cooldownMs` | `400` | Minimum gap between two lookups. |
| `tap.devices` | `[]` | Name substrings that narrow which touchpads are watched (e.g. `["Magic Trackpad"]`); empty watches every touchpad. Only devices udev classifies as touchpads are ever opened. |
| `tap.debug` | `false` | Log every touch (fingers, duration, travel) to the shell's log, for tuning: `journalctl --user -f \| grep wordtap`. |

## Where things are stored

| What | Where | Notes |
|---|---|---|
| Your settings | `~/.config/wordtap/config.json` | Optional. |
| Webster's database | `~/.cache/wordtap/webster1913.sqlite` | The bundled dictionary, unpacked on first use. Nothing you look up is kept here: no answers, no online responses. (Caches left by versions before 0.6 are deleted on the next lookup.) Mode 0600 in a 0700 directory. Safe to delete. |
| Hand-off and work files | `$XDG_RUNTIME_DIR/wordtap/` | The tapped text and position on their way to the card (deleted once read), the one-lookup-at-a-time lock, and each lookup's screenshot, OCR output, results and online responses, deleted when it ends (any a killed lookup left are swept by a later lookup after 10 minutes). Memory-backed, mode 0700, gone at logout. |
| Recent words | `~/.local/state/wordtap/history` | Only with `"history": true`. Mode 0600 in a 0700 directory. |
| Accents model | `~/.local/share/wordtap/tessdata/` | Only after `scripts/ocr-accents enable` (89 MB), with `Latin.verified`, a stamp written once its SHA-256 matched; taps use the model only while the file still matches that stamp. `ocr-accents status` re-checks the SHA-256; `ocr-accents disable` removes both. |

## Privacy

- **Offline by default.** With the shipped settings nothing leaves the machine. With `wiktionary`
  or `wikipedia` in `sources`, the text on the card goes over HTTPS to the hosts named on its
  "Search online" row (kaikki.org and en.wiktionary.org for Wiktionary, en.wikipedia.org for
  Wikipedia), and only when you press `Ctrl+Enter` or click that row, or, if you set
  `confirmOnline` to `false`, at once for every tap, hotkey or `Enter` lookup (on a card a tap opened,
  `Ctrl+Enter` works only once you click its search box). To find an entry, forms of that text go too: its base
  word (`running` → `run`), its lowercase and Title Case forms, the lemma Wiktionary names for an
  inflection, and, when nothing is found, the same letters with accents from Wiktionary's search. No account, no API key, no
  analytics. Requests carry a `WordTap/<version>` User-Agent with this repository's URL.
- Nothing you look up is written to disk (unless you turn on `history`): answers and online
  responses are not cached. While a lookup runs they sit in its private, memory-backed directory
  under `$XDG_RUNTIME_DIR/wordtap/`, removed when it ends.
- Where you tapped (a screen position, not text) travels the same private way, in a second file that the
  popup deletes once read. It is used only to place the card.
- The text you look up never appears on a command line, where other users on the machine could read it:
  it reaches the popup through a private file under `$XDG_RUNTIME_DIR/wordtap/` (deleted once read) and the
  lookup helpers through their environment or input.
- Reading the word under the pointer takes a 500×70 px screenshot around it into
  `$XDG_RUNTIME_DIR/wordtap/`, runs OCR locally, and deletes it when the lookup ends.
- Each tap also reads your highlighted text (the primary selection, not the clipboard) to check
  whether you tapped on it. It is only used when it spells exactly
  the words on screen under the pointer (ignoring case, punctuation and accents). A stale highlight
  from another window is ignored. Like the tapped word, it is then looked up offline, or sent to
  your online sources only as described above.
- A card opened by a tap takes no typing until you click its search box, so keystrokes meant for
  the app underneath never land in it.
- The tap watcher reads touch positions from touchpads only (devices udev classifies as touchpads;
  `tap.devices` can only narrow that); it never reads keyboards and keeps no record of touches
  (debug mode, off by default, logs counts and distances, not positions). It reads the touchpads only
  while logind confirms your login session is the active one: after a user switch, or when logind
  cannot answer, it lets go of them until it can. Taps are ignored while the screen is locked.
- Each lookup is bounded: at most one at a time (plus, while one goes online, an offline one that
  shows Webster's meanwhile), and each stops, with every helper it started,
  after 15 s (reading the screen) or 8 s (the dictionary lookup).

## Credits

- The popup and dictionary engine started as [Look Up](https://github.com/keegan-sucks/omarchy-lookup)
  by keegan-sucks (MIT).
- Webster's Revised Unabridged Dictionary (1913), public domain, from the Project Gutenberg text of
  [Webster's Unabridged Dictionary](https://www.gutenberg.org/ebooks/29765) (ebook #29765, under the
  Project Gutenberg License). The bytes are Project Gutenberg's own plain-text file,
  `https://www.gutenberg.org/cache/epub/29765/pg29765.txt` (the same file on its mirror
  `gutenberg.pglaf.org`, as updated 2025-07-06), and `tools/build-webster-db.sh` pins them by SHA-256
  (`86fb9c28c32008ea288ca4bcf34f4f0d3d11ccf9e0898294d98b73671497f1d3`): it refuses any other bytes. It
  rebuilds the bundled database from that one file with our own parser (`tools/build-webster-db.py`);
  no other dictionary data or code is used.
- The optional accents model (`scripts/ocr-accents`) is `script/Latin.traineddata` from
  [tesseract-ocr/tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast) at commit
  `87416418657359cb625c412a48b6e1d6d41c29bd`, Apache-2.0, downloaded only on request and pinned by SHA-256.
- Wiktionary and Wikipedia content is CC BY-SA 4.0; Wiktionary data via Kaikki.org (Tatu Ylonen,
  wiktextract).

## Development

```sh
tests/run-all.sh        # lint, theme + token checks, unit tests (no desktop needed)
tests/smoke.sh          # live check against the running shell
scripts/release.sh      # cut a release from Conventional Commits
```

`scripts/lookup-at-cursor X Y` looks at a fixed screen point instead of the pointer, for testing.
See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).
