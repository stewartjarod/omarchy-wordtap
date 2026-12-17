# Kaikki.org (machine-readable Wiktionary) JSONL -> Look Up entries.
#
#   WORDTAP_WORD=<word> jq -cs -f kaikki.jq < word.jsonl
#
# The word comes from the environment, not --arg, so it never appears on jq's command line.
#
# Input is the slurped array of per-POS records for one headword, in any language
# (Kaikki's all-languages edition). English records win; without any, the other
# language's records are used, the most common language that has one, and their
# headwords name it ("schön · German adj"). Output is a JSON array of {headword,text}
# entries: Word parts, then one entry per part of speech (with its first IPA, when there is one),
# then Etymology (one per distinct etymology).

def strip_tree($w):
  # Long etymologies start with a rendered "Etymology tree" (one ancestor per
  # line, ending at "English <word>"). Keep only the prose that follows it.
  if startswith("Etymology tree") then
    (split("\n")) as $l
    | ([range(0; $l|length) | select($l[.] == "English " + $w)] | first) as $i
    | if $i == null then $l[1:] else $l[($i + 1):] end
    | join(" ")
  else gsub("\n"; " ") end;

def parts:
  # Morpheme breakdown from the affix/compound templates Wiktionary editors use,
  # falling back to the "By surface analysis, x + y." sentence.
  ([.etymology_templates[]?
    | select(.name | IN("affix","af","prefix","pre","suffix","suf","compound","com","confix","con","surf","blend"))
    | .expansion | sub("^By surface analysis, "; "") | select(length > 0 and length < 120)] | first)
  // ((.etymology_text // "") | capture("By surface analysis, (?<p>[^.]+)\\.").p? // empty);

def dedupe: reduce .[] as $x ([]; if index([$x]) then . else . + [$x] end);

def english: (.lang // "English") == "English";

# The records to show: English ones, else one other language's, preferring common languages
# (none with WORDTAP_ENGLISH_ONLY=1).
def pick_lang:
  ["German", "French", "Spanish", "Italian", "Portuguese", "Dutch", "Latin", "Swedish", "Danish",
   "Norwegian Bokmål", "Polish", "Czech", "Russian", "Ukrainian", "Greek", "Turkish", "Japanese",
   "Chinese", "Korean", "Arabic", "Hindi"] as $common
  | (map(select(english))) as $en
  | if ($en | length) > 0 or $ENV.WORDTAP_ENGLISH_ONLY == "1" then $en
    else to_entries
      | sort_by((.value.lang as $l | $common | index($l)) // 99, .key)
      | map(.value)
      | .[0].lang as $first | map(select(.lang == $first))
    end;

# The first pronunciation Wiktionary gives, as written (/.../ or [...]).
def ipa: ([.sounds[]? | .ipa? // empty | select(type == "string" and length > 0 and length < 80)] | first);

def senses:
  [.senses[]? | select((.tags // []) | index("no-gloss") | not) | .glosses[-1]? // empty]
  | map(.[:500]) | dedupe | .[:6];

($ENV.WORDTAP_WORD // "") as $word
| pick_lang as $recs
| [ ($recs | map(parts) | first // empty | {headword: "Word parts", text: .}) ]
+ [ $recs[]
    | (senses) as $s | select($s | length > 0)
    | {headword: (($word + " · " + (if english then "" else .lang + " " end) + .pos)[:200]),
       text: ([$s | to_entries[] | "\(.key + 1). \(.value)"] | join(" "))}
    + (ipa as $i | if $i then {ipa: $i} else {} end) ][:5]
+ ( [ $recs[] | .etymology_text // empty | strip_tree($word) | select(length > 0) | .[:2000] ] | dedupe | .[:3] as $e
    | [ range(0; $e|length) as $i
        | {headword: (if ($e|length) > 1 then "Etymology \($i + 1)" else "Etymology" end),
           text: $e[$i]} ] )
