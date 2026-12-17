# Changelog

All notable changes to this plugin are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the plugin follows
[Semantic Versioning](https://semver.org/). `manifest.json` holds the current version.

## [Unreleased]

## [0.6.0] - 2026-12-17

### Added
- **lookup:** look words up offline; online sources only on confirmation (**breaking**)
- **lookup:** confirmOnline setting to send lookups online without asking
- **popup:** etymology gets its own tab; faster online lookups

### Fixed
- **tap:** apply the device name filter only to udev-classified touchpads
- **lookup:** bound each lookup and keep nothing it looked up on disk
- **tap:** ignore taps while the screen is locked
- **tap:** verify the OCR model before use, and keep lookup files private
- **popup:** a tap-opened card takes no typing until its search box is clicked
- **webster:** pin the dictionary text to Project Gutenberg's own file
- **touchpad:** write only the fixed udev rule as root, never a foreign file
- **accents:** bound the model download and stamp the verified model
- **touchpad:** run nothing as root; print the rule's sudo commands instead
- **popup:** wait for a click before tap-card shortcuts; show all that is sent
- **popup:** a stray Ctrl+C copies nothing from a tap-opened card
- **lookup:** lead a session of our own so cleanup never reaches other processes
- **lookup:** let dict-lookup decide, per lookup, whether confirmation is off
- **popup:** typing stays offline; docs say what confirmOnline sends

## [0.5.4] - 2026-12-16

### Fixed
- **tap:** read touchpads only while logind confirms the session is active
- **tap:** run one lookup at a time, with a deadline that stops all it started
- **popup:** render dictionary, Wikipedia and query text as plain text
- **tap:** kill lookup helpers that ignore SIGTERM, so none keeps the lock

## [0.5.3] - 2026-12-04

### Fixed
- **popup:** look the motion helper up by name so the 4.0.4 token check passes

## [0.5.2] - 2026-12-04

### Fixed
- **popup:** run on Omarchy 4.0.4, which has no Style.duration

## [0.5.1] - 2026-12-04

### Fixed
- **popup:** satisfy the newer qmllint, one Behavior for the card's rise and fade

## [0.5.0] - 2026-12-04

### Added
- **popup:** read like a dictionary, with motion, tabs, IPA and copy
- **popup:** show the word at once, soft scroll edges, Alt+number tabs

### Changed
- **lookup:** open the card on tap, show Webster's first, cache answers
- **ocr:** hand the card the word as soon as English has read it

## [0.4.3] - 2026-12-04

### Fixed
- **repo:** stop tracking Python bytecode

## [0.4.2] - 2026-12-04

### Fixed
- **lookup:** only look up a highlight that reads the same on screen
- **tap-watch:** let go of the touchpads while the login session is inactive
- **data:** rebuild Webster's 1913 from the Gutenberg text with our own parser

## [0.4.1] - 2026-10-19

### Fixed
- keep files private and the tap position off command lines

## [0.4.0] - 2026-10-19

### Added
- read accents with an opt-in Latin model, restore lost ones online

## [0.3.0] - 2026-10-19

### Added
- other languages: foreign words and accented OCR

## [0.2.1] - 2026-10-19

### Fixed
- look up accented words and phrases

## [0.2.0] - 2026-10-19

### Added
- look up a highlighted phrase by tapping on it

## [0.1.2] - 2026-10-19

### Fixed
- show the word just tapped, not the previous one or nothing

## [0.1.1] - 2026-10-19

### Fixed
- keep looked-up text off command lines

## [0.1.0] - 2026-10-16

### Added
- three-finger tap word lookup with Wiktionary, Wikipedia and Webster's 1913

### Fixed
- pick the right word on scaled outputs and exit the watcher with the shell
- **ci:** keep the repo URL out of curl calls and ignore unresolved Quickshell types in qmllint

[Unreleased]: https://github.com/stewartjarod/omarchy-wordtap/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/stewartjarod/omarchy-wordtap/compare/v0.5.4...v0.6.0
[0.5.4]: https://github.com/stewartjarod/omarchy-wordtap/compare/v0.5.3...v0.5.4
[0.5.3]: https://github.com/stewartjarod/omarchy-wordtap/compare/v0.5.2...v0.5.3
[0.5.2]: https://github.com/stewartjarod/omarchy-wordtap/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/stewartjarod/omarchy-wordtap/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/stewartjarod/omarchy-wordtap/compare/v0.4.3...v0.5.0
[0.4.3]: https://github.com/stewartjarod/omarchy-wordtap/compare/v0.4.2...v0.4.3
[0.4.2]: https://github.com/stewartjarod/omarchy-wordtap/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/stewartjarod/omarchy-wordtap/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/stewartjarod/omarchy-wordtap/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/stewartjarod/omarchy-wordtap/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/stewartjarod/omarchy-wordtap/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/stewartjarod/omarchy-wordtap/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/stewartjarod/omarchy-wordtap/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/stewartjarod/omarchy-wordtap/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/stewartjarod/omarchy-wordtap/releases/tag/v0.1.0
