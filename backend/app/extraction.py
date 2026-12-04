"""Rule-based, dependency-free extraction from low-bit emergency text.

No LLM, no external packages. Everything is driven by the keyword tables
at the top of this file so they are easy to extend. All matching is done on
text that has been unicode-normalized (NFKC) and lowercased, and covers
English, Hindi (Devanagari + romanized) and Kannada (Kannada script +
romanized).
"""

from __future__ import annotations

import re
import string
import unicodedata
from typing import Optional

# --------------------------------------------------------------------------
# Keyword tables — extend these freely.
# --------------------------------------------------------------------------

# incident_type keywords, grouped by category. Matching is substring-based on
# normalized text. Categories are tried in PRIORITY order (see TYPE_PRIORITY).
INCIDENT_TYPE_KEYWORDS: dict[str, list[str]] = {
    "road_accident": [
        # English
        "accident", "crash", "collision", "hit and run", "road accident",
        "car crash", "bike", "lorry", "truck", "overturn",
        # Hindi (Devanagari). "एक्सीडेंट" is the code-switched English loanword.
        "दुर्घटना", "हादसा", "टक्कर", "एक्सीडेंट",
        # Hindi (romanized)
        "durghatna", "hadsa", "haadsa", "takkar",
        # Kannada (script). "ಆಕ್ಸಿಡೆಂಟ್" is the code-switched English loanword
        # ("accident" in Kannada script), common in spoken Kannada.
        "ಅಪಘಾತ", "ಡಿಕ್ಕಿ", "ಅಪಘಾತವಾಗಿದೆ", "ಆಕ್ಸಿಡೆಂಟ್",
        # Kannada (romanized)
        "apaghata", "apaghaata", "dikki", "aagide",
    ],
    "fire": [
        # English
        "fire", "burning", "blaze", "flames", "smoke", "burnt",
        # Hindi (Devanagari). "फायर" is the code-switched English loanword.
        "आग", "जलना", "धुआं", "आग लग", "फायर",
        # Hindi (romanized)
        "aag", "jal raha", "jalna", "dhuan",
        # Kannada (script). "ಫೈರ್" is the code-switched English loanword.
        "ಬೆಂಕಿ", "ಹೊಗೆ", "ಫೈರ್",
        # Kannada (romanized)
        "benki", "hoge",
    ],
    "medical": [
        # English
        "medical", "heart attack", "sick", "ill ", "ambulance",
        "chest pain", "pregnant", "hospital", "fainted", "seizure",
        # Hindi (Devanagari)
        "बीमार", "दिल का दौरा", "अस्पताल", "एम्बुलेंस", "दौरा",
        # Hindi (romanized)
        "bimar", "beemar", "dil ka daura", "aspatal", "ambulance",
        # Kannada (script)
        "ಅನಾರೋಗ್ಯ", "ಆಸ್ಪತ್ರೆ", "ಆಂಬ್ಯುಲೆನ್ಸ್",
        # Kannada (romanized)
        "anarogya", "aspatre", "ambulance",
    ],
    "crime": [
        # English
        "robbery", "theft", "murder", "assault", "assaulted", "assaulting",
        "gun", "knife", "stabbed", "shot", "fight", "rape", "kidnap", "loot",
        "stolen", "stole", "steal", "stealing", "burglary", "burgled",
        # Step 19 follow-up: break-in / intruder / robbery / snatching family.
        "break in", "breaking into", "breaking in", "break-in", "broke into",
        "broken into", "intruder", "home invasion", "burglar", "robbed",
        "mugging", "mugged", "snatching", "snatched", "chain snatch",
        "chain snatching", "dacoity",
        # Weapon nouns (so an armed report is a crime; a lone mention stays
        # MEDIUM, HIGH only with a threat/presence cue — see _matched_armed_threat).
        # "gun"/"knife" are above; add the rest, incl. non-English spellings.
        "pistol", "rifle", "sword", "firearm", "revolver", "dagger",
        # Hindi (Devanagari)
        "चोरी", "हत्या", "खून", "डकैती", "हमला", "लूट",
        "लूटपाट", "डाका", "सेंधमारी", "सेंध", "घुसपैठ", "घुसपैठिया",
        "घुस गया", "घुस गए", "घर में घुस", "छीन", "छीना", "झपटमारी",
        "चेन छीन", "गुंडागर्दी", "गुंडा",
        "बंदूक", "तलवार", "चाकू", "पिस्तौल", "छुरा", "कुल्हाड़ी", "हथियार",
        # Hindi (Devanagari) — code-switched English loanword ("police").
        "पुलिस",
        # Hindi (romanized)
        "chori", "hatya", "khoon", "khun", "dakaiti", "hamla",
        "lootpaat", "daaka", "sendhmari", "sendh", "ghuspaith", "ghus gaya",
        "ghus gaye", "ghar mein ghus", "chheen", "chhina", "jhapatmari",
        "gundagardi", "gunda", "mugging", "snatching",
        "bandook", "bandooq", "talwar", "chaku", "chaaku", "pistole", "hathiyar",
        # Kannada (script)
        "ಕಳ್ಳತನ", "ಕೊಲೆ", "ದಾಳಿ",
        "ದರೋಡೆ", "ಸುಲಿಗೆ", "ಕನ್ನ", "ಮನೆಗೆ ನುಗ್ಗಿ", "ನುಗ್ಗಿ",
        "ಸರಗಳ್ಳತನ", "ಕಿತ್ತುಕೊಂಡು", "ಗೂಂಡಾಗಿರಿ", "ಗೂಂಡಾ",
        "ಕತ್ತಿ", "ಬಂದೂಕು", "ಪಿಸ್ತೂಲ್", "ಆಯುಧ", "ಕೊಡಲಿ", "ಕಠಾರಿ",
        # Kannada (script) — code-switched English loanword ("police").
        "ಪೊಲೀಸ್",
        # Kannada (romanized)
        "kallatana", "kole", "daali",
        "darode", "darodi", "sulige", "kanna", "manege nuggi", "nuggi",
        "saragallatana", "kittukondu", "gundagiri", "gunda",
        "katti", "kodali", "kathari",
    ],
    "disaster": [
        # English
        "flood", "earthquake", "landslide", "cyclone", "tsunami",
        "storm", "building collapse", "collapsed",
        # Hindi (Devanagari)
        "बाढ़", "भूकंप", "भूस्खलन", "तूफान",
        # Hindi (romanized)
        "baadh", "bhookamp", "bhukamp", "toofan", "tufaan",
        # Kannada (script)
        "ಪ್ರವಾಹ", "ಭೂಕಂಪ",
        # Kannada (romanized)
        "pravaha", "bhukampa",
    ],
}

# Order in which categories win when several match.
TYPE_PRIORITY: list[str] = [
    "road_accident",
    "fire",
    "disaster",
    "crime",
    "medical",
]

# Human-readable labels for the summary string.
TYPE_LABELS: dict[str, str] = {
    "road_accident": "Road accident",
    "fire": "Fire",
    "medical": "Medical emergency",
    "crime": "Crime",
    "disaster": "Disaster",
    "other": "Incident",
}

# Number words -> integer, across the three languages (native + romanized).
NUMBER_WORDS: dict[str, int] = {
    # English
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    # Hindi (romanized)
    "ek": 1, "do": 2, "teen": 3, "char": 4, "chaar": 4, "paanch": 5, "panch": 5,
    # Hindi (Devanagari)
    "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5,
    # Kannada (romanized)
    "ondu": 1, "eradu": 2, "mooru": 3, "muru": 3, "naalku": 4, "aidu": 5,
    # Kannada (script) — cardinals
    "ಒಂದು": 1, "ಎರಡು": 2, "ಮೂರು": 3, "ನಾಲ್ಕು": 4, "ಐದು": 5,
    # Kannada (script) — collective "N persons" words (count on their own)
    "ಒಬ್ಬರು": 1, "ಇಬ್ಬರು": 2, "ಮೂವರು": 3, "ನಾಲ್ವರು": 4,
}

# Words meaning "people"/"person"; a number right before one of these counts
# as injured people (so "दो लोग" = 2, but "एक एम्बुलेंस" is not a people count).
PEOPLE_WORDS: list[str] = [
    # Hindi
    "लोग", "व्यक्ति", "जन", "log", "vyakti", "jan", "jana", "aadmi", "admi",
    # Kannada
    "ಜನ", "ವ್ಯಕ್ತಿ",
    # English
    "people", "person", "persons",
]

# Words that imply at least one injured person (count defaults to 1).
INJURED_WORDS: list[str] = [
    # English
    "injured", "injury", "hurt", "wounded",
    # Hindi. "इंजर्ड" is the code-switched English loanword ("injured").
    "घायल", "घायलों", "ghayal", "ghaayal", "zakhmi", "जख्मी", "इंजर्ड",
    # Kannada (script). The bare stem ಗಾಯ is only 3 folded chars, so under the
    # whole-token rule it matches an exact token only; the inflected forms are
    # listed as explicit stems (ಗಾಯವಾಗಿ, ಗಾಯಗೊಂಡ) that prefix-match their
    # suffixed tokens (ಗಾಯವಾಗಿದೆ, ಗಾಯಗೊಂಡಿದ್ದಾರೆ).
    "ಗಾಯ", "ಗಾಯಗಳು", "ಗಾಯಗಳಾಗಿವೆ", "ಗಾಯವಾಗಿ", "ಗಾಯಗೊಂಡ",
    # Kannada (script) — code-switched English loanword ("injured").
    "ಇಂಜೂರ್ಡ್",
    # Kannada (romanized) — explicit surface forms (romanized has no prefix
    # rule). NB: the bare ambiguous "gaya" is intentionally NOT listed — it
    # collides with Hindi "gaya" ("went / happened", as in "ho gaya").
    "gayagonda", "gayagondide", "gayagondiddare", "gayavagide", "gaayavagide",
]

# Critical (HIGH-urgency) indicators: life-threatening words. A match forces
# HIGH and is named in urgency_reason. Ordered so the most specific/telling
# phrases are reported first.
URGENCY_HIGH_WORDS: list[str] = [
    # English
    "bleeding", "blood", "unconscious", "not breathing", "can't breathe",
    "cant breathe", "not responding", "not moving", "trapped", "fire",
    "dying", "drowning", "critical", "severe", "serious", "head injury",
    "child injured", "baby injured",
    # Hindi (Devanagari). "ब्लीडिंग"/"फायर" are code-switched English loanwords.
    "खून", "बेहोश", "सांस नहीं", "गंभीर", "फंसा", "फंस", "आग", "मर रहा", "डूब",
    "ब्लीडिंग", "फायर",
    # Hindi (romanized)
    "khoon", "khun", "behosh", "saans nahi", "gambhir", "phasa", "phas",
    "fas", "doob", "aag",
    # Kannada (script). "ಬ್ಲೀಡಿಂಗ್"/"ಫೈರ್" are code-switched English loanwords.
    "ರಕ್ತ", "ಪ್ರಜ್ಞೆ ತಪ್ಪಿ", "ಪ್ರಜ್ಞೆ ಇಲ್ಲ", "ಉಸಿರಾಟ", "ಗಂಭೀರ",
    "ಸಿಲುಕಿ", "ಬೆಂಕಿ", "ಬ್ಲೀಡಿಂಗ್", "ಫೈರ್",
    # Kannada (romanized)
    "rakta", "usiru illa", "usiraata illa", "gambhira", "siluki", "benki",
    # --- Step 17: blood/injury variants (all folded before matching, so the
    #     short-vowel ASR spelling "खुन" is caught too). Base forms listed. ---
    # Hindi (Devanagari)
    "खुन", "रक्त", "रक्तस्राव", "खून बह", "खुन बह", "खूनखराबा",
    # Kannada (script)
    "ರಕ್ತಸ್ರಾವ", "ರಕ್ತ ಬರುತ್ತಿದೆ", "ರಕ್ತ ಸುರಿಯುತ್ತಿದೆ",
    # romanized
    "raktha", "bleed", "blood", "unconscious",
]

# Step 19: crime/violence DANGER words. These raise urgency to HIGH, but ONLY
# when the incident is already classified as a crime (see _classify_urgency) —
# "Crime plus any of these is HIGH". On their own, outside a crime, they do not
# escalate (so children "shouting" in a park, or a "knife" in a movie, stay
# calm). The match is quoted in urgency_reason and passes the negation guard.
#
# IMPORTANT, to avoid over-triage, this list holds only words that denote an
# ACTIVE attack / distress / threat. It deliberately EXCLUDES:
#   - weapon nouns (gun, knife, pistol…): a mere mention is ambiguous (kitchen
#     knife, a gunsmith, a movie scene). They live in the crime category only,
#     so an armed report is at least MEDIUM, and HIGH only with a word here.
#   - bare "shouting"/"shout": children shout while playing. Only explicit
#     calls for help ("shout for help", "crying for help", बचाओ) count.
#   - break-in / intruder words: a break-in is a crime (MEDIUM); it becomes
#     HIGH only if a danger word below is also present.
# Matching is word-boundary (whole-token) with the short-word rule in
# _matched_danger: words under 6 folded chars match exactly and never fuzzily.
DANGER_HIGH_WORDS: list[str] = [
    # --- Screaming / crying for help ---
    # English
    "screaming", "scream", "screamed", "shout for help", "shouting for help",
    "help me", "crying for help", "cries for help", "cry for help",
    # Hindi (Devanagari)
    "चिल्ला", "चिल्लाना", "चिल्लाने", "चीख", "चीख पुकार", "बचाओ", "मदद करो",
    # Hindi (romanized)
    "chillana", "chillaa", "chillane", "cheekh", "bachao", "madad karo",
    # Kannada (script)
    "ಕೂಗು", "ಕೂಗಾಟ", "ಕೂಗುತ್ತಿದ್ದಾರೆ", "ಚೀರು", "ಚೀರಾಟ", "ಸಹಾಯಕ್ಕಾಗಿ ಕೂಗು",
    # Kannada (romanized)
    "kuugu", "kugu", "kooguttiddare", "cheeru", "cheerata",
    # --- Active attack / assault / kidnap / sexual violence ---
    # English
    "attack", "attacking", "attacked", "assault", "assaulting", "assaulted",
    "beating", "beaten", "stabbing", "shooting", "gunshot", "gunfire",
    "kidnap", "kidnapping", "kidnapped", "hostage", "rape", "molest",
    "molestation", "molesting", "abducted", "abduction",
    # Hindi. "अटैक" is the code-switched English loanword ("attack").
    "हमला", "मारपीट", "मार पीट", "मार रहे", "अपहरण", "बलात्कार",
    "छेड़छाड़", "बंधक", "अटैक",
    "hamla", "maar peet", "marpeet", "maarpeet", "maar rahe", "apaharan",
    "apharan", "balatkar", "balaatkar", "chhedchhad", "chedchad", "bandhak",
    # Kannada. "ಅಟ್ಯಾಕ್" is the code-switched English loanword ("attack").
    "ದಾಳಿ", "ಹಲ್ಲೆ", "ಅಪಹರಣ", "ಅತ್ಯಾಚಾರ", "ಒತ್ತೆ", "ಹೊಡೆಯುತ್ತಿದ್ದಾರೆ",
    "ಅಟ್ಯಾಕ್",
    "daali", "halle", "hallu", "apaharana", "atyachara", "hodeyuttiddare",
    # --- Threats to life (phrases, so they never match "skill"/"skilled") ---
    # English
    "kill him", "kill her", "kill me", "kill us", "kill you", "kill them",
    "will kill", "going to kill", "threaten to kill", "threatening to kill",
    "he will kill", "she will kill", "they will kill", "wants to kill",
    "want to kill", "death threat", "threat to life",
    # --- Armed presence/robbery as a direct trigger ---
    "armed", "armed robbery", "armed man", "gunpoint", "at gunpoint",
    # Hindi
    "जान से मार", "मार डालेंगे", "जान से मारने", "धमकी", "जान को खतरा",
    "jaan se mar", "jan se mar", "maar dalenge", "dhamki", "jaan ko khatra",
    # Kannada
    "ಕೊಲ್ಲುತ್ತೇನೆ", "ಜೀವ ಬೆದರಿಕೆ", "ಬೆದರಿಕೆ", "ಕೊಲೆ ಬೆದರಿಕೆ",
    "kollutene", "jeeva bedarike", "bedarike",
]

# Kidnapping / abduction — HARD HIGH trigger. Unlike DANGER_HIGH_WORDS (which
# only escalate inside a crime), any of these forces BOTH category=crime AND
# urgency=HIGH on its own, regardless of other scoring: an abduction in progress
# is always a top-priority, potentially-moving incident. Whole-token matched
# (native-script prefix rule via _token_has_keyword), so "kidnap" is never read
# out of a larger word. Includes the common code-switched transliterations.
ABDUCTION_WORDS: list[str] = [
    # English
    "kidnap", "kidnapping", "kidnapped", "kidnapper", "kidnappers",
    "abduct", "abducted", "abducting", "abduction", "abductor",
    # Hindi (Devanagari) native + code-switched loanword ("kidnap"/"kidnapping").
    "अपहरण", "किडनैप", "किडनैपिंग", "अगवा",
    # Hindi (romanized)
    "apaharan", "apahran", "agwa", "agva",
    # Kannada (script) native + code-switched loanword.
    "ಅಪಹರಣ", "ಕಿಡ್ನ್ಯಾಪ್", "ಕಿಡ್ನ್ಯಾಪಿಂಗ್",
    # Kannada (romanized)
    "apaharana", "kidnap",
]

# Weapon nouns and the threat/presence cues that, TOGETHER in a crime message,
# mean an armed threat -> HIGH (see _matched_armed_threat). A weapon alone is
# only MEDIUM (crime floor). Weapons are matched as whole tokens (so "gun" is
# not read out of "gunsmith"); cues may be single words or short phrases.
WEAPON_WORDS: list[str] = [
    # English
    "gun", "pistol", "knife", "rifle", "sword", "axe", "firearm",
    "revolver", "dagger", "blade",
    # Hindi (Devanagari)
    "बंदूक", "पिस्तौल", "तलवार", "चाकू", "छुरा", "कुल्हाड़ी", "हथियार",
    # Hindi (romanized)
    "bandook", "bandooq", "pistol", "pistole", "talwar", "chaku", "chaaku",
    "chhura", "kulhadi", "hathiyar",
    # Kannada (script)
    "ಬಂದೂಕು", "ಪಿಸ್ತೂಲ್", "ಕತ್ತಿ", "ಚಾಕು", "ಕೊಡಲಿ", "ಆಯುಧ", "ಕಠಾರಿ",
    # Kannada (romanized)
    "katti", "kodali", "aayudha", "kathari",
]

WEAPON_CUES: list[str] = [
    # English — the specific threat/presence cues first (so the reason quotes
    # the most informative one), then the weak possessive phrases.
    "threatening", "threaten", "pointing", "pointed", "aiming", "aimed",
    "armed", "holding", "carrying", "carries", "waving", "brandishing",
    "brandished", "wielding", "outside our door", "outside our house",
    "outside our", "outside the", "at our door", "inside the house",
    "inside our", "broke in with",
    "with a", "with the", "has a", "have a",
    # Hindi
    "लेकर", "लेके", "लिए हुए", "दिखा रहा", "दिखा रहे", "तान", "तानकर",
    "घर के बाहर", "बाहर खड़ा", "अंदर", "धमकी", "मारने",
    "lekar", "leke", "liye hue", "dikha raha", "dikha rahe", "taan", "taankar",
    "ghar ke bahar", "bahar khada", "andar", "dhamki", "maarne",
    # Kannada
    "ಹಿಡಿದು", "ಹಿಡಿದುಕೊಂಡು", "ತೋರಿಸಿ", "ಬೆದರಿಸಿ", "ಬೆದರಿಕೆ", "ಮನೆ ಮುಂದೆ",
    "ಮನೆಯ ಮುಂದೆ", "ಒಳಗೆ",
    "hididu", "hididukondu", "torisi", "bedarisi", "bedaru", "maney munde",
    "mane munde",
]

# Categories that are inherently urgent: never classified LOW (minimum MEDIUM).
_MIN_MEDIUM_CATEGORIES: frozenset[str] = frozenset({"crime", "disaster", "medical"})


# --------------------------------------------------------------------------
# Scored-triage signal tables (see _classify_urgency).
#
# The urgency level is computed by adding points from the signals below, not by
# a hand-ordered if-chain. Life-threat words (URGENCY_HIGH_WORDS) and, inside a
# crime, danger/armed-threat words remain hard HIGH triggers that short-circuit
# the score (they are reported with their legacy "matched '<word>'" reason); the
# tables here are the SOFT accumulation tier that sits underneath them and can
# escalate an otherwise-ordinary report to MEDIUM/HIGH.
# --------------------------------------------------------------------------

# Severity modifiers. Worth +3 when they appear together with an indicated
# injury ("badly injured", "बुरी तरह से घायल"). A few of these ("not moving",
# "dying", "गंभीर", "ಗಂಭೀರ") are ALSO critical words, so in practice the hard
# HIGH trigger fires first — they are kept here for completeness.
SEVERITY_WORDS: list[str] = [
    # English
    "badly", "seriously", "severely", "critically", "heavily",
    "very bad", "grievously", "grievous", "not moving", "dying",
    # Hindi (Devanagari)
    "बुरी तरह", "गंभीर", "गंभीर रूप से", "बहुत ज्यादा", "जान खतरे में",
    "दम तोड़",
    # Hindi (romanized)
    "buri tarah", "buri tareh", "gambhir", "gambhir roop se",
    "bahut zyada", "bahut jyada", "jaan khatre mein", "dam tod",
    # Kannada (script)
    "ತೀವ್ರ", "ಗಂಭೀರ", "ಬಹಳ", "ಜೀವಕ್ಕೆ ಅಪಾಯ",
    # Kannada (romanized)
    "teevra", "tivra", "gambhira", "bahala", "jeevakke apaya",
]

# A vulnerable person mentioned -> +2. Whole-token matched (so "kid" is never
# read out of "kidnap"). Deliberately excludes "boy"/"girl" (not inherently
# vulnerable, and would over-triage ordinary injury reports).
VULNERABLE_WORDS: list[str] = [
    # English
    "child", "children", "baby", "babies", "infant", "infants", "toddler",
    "kid", "kids", "pregnant", "elderly", "senior citizen", "newborn",
    "old man", "old woman", "old lady",
    # Hindi (Devanagari)
    "बच्चा", "बच्चे", "बच्ची", "शिशु", "नवजात", "गर्भवती", "बुजुर्ग",
    "बूढ़ा", "बूढ़ी",
    # Hindi (romanized)
    "baccha", "bachcha", "bachche", "bacche", "bachchi", "shishu", "navjat",
    "garbhvati", "garbhavati", "bujurg", "boodha", "budha", "boodhi",
    # Kannada (script)
    "ಮಗು", "ಮಕ್ಕಳು", "ಶಿಶು", "ಗರ್ಭಿಣಿ", "ವೃದ್ಧ", "ಹಿರಿಯ", "ನವಜಾತ",
    # Kannada (romanized)
    "magu", "makkalu", "makkal", "garbhini", "vruddha", "vrudda", "hiriya",
]

# Urgency / call-for-help cues -> +1. Specific enough not to fire on an
# ordinary "please" (the Kannada "ದಯವಿಟ್ಟು"/"please send an ambulance" of the
# real transcripts must stay MEDIUM, so bare "please"/"ದಯವಿಟ್ಟು" are NOT cues).
URGENCY_CUE_WORDS: list[str] = [
    # English
    "come quickly", "come fast", "come soon", "come immediately", "hurry",
    "hurry up", "right now", "please help", "help us", "as soon as possible",
    # Hindi (Devanagari). "हेल्प" is the code-switched English loanword ("help").
    "जल्दी", "जल्दी आइए", "जल्दी आओ", "तुरंत", "जल्दी करो", "जल्दी भेजो", "हेल्प",
    # Hindi (romanized)
    "jaldi", "jaldi aaiye", "jaldi aao", "jaldi karo", "jaldi bhejo",
    "turant", "turant bhejo",
    # Kannada (script). "ಹೆಲ್ಪ್" is the code-switched English loanword ("help").
    "ಬೇಗ", "ಬೇಗ ಬನ್ನಿ", "ಬೇಗನೆ", "ಕೂಡಲೇ", "ಹೆಲ್ಪ್",
    # Kannada (romanized)
    "bega", "bega banni", "begane", "koodale", "kudale",
]


# Generic first-aid flags, mapped to the critical words (a subset of
# URGENCY_HIGH_WORDS) that imply them. Used by the public /status endpoint to
# pick safe "what to do until help arrives" tips — never exposes the raw text.
# Allowed slugs: bleeding, unconscious, not_breathing, fire, burn.
FLAG_KEYWORDS: dict[str, list[str]] = {
    "bleeding": [
        "bleeding", "blood", "bleed", "khoon", "khun", "rakta", "raktha",
        "खून", "खुन", "रक्त", "रक्तस्राव", "खून बह", "खुन बह", "खूनखराबा",
        "ರಕ್ತ", "ರಕ್ತಸ್ರಾವ", "ರಕ್ತ ಬರುತ್ತಿದೆ", "ರಕ್ತ ಸುರಿಯುತ್ತಿದೆ",
        # Code-switched English loanword ("bleeding"): Kannada + Hindi script.
        "ಬ್ಲೀಡಿಂಗ್", "ब्लीडिंग",
    ],
    "unconscious": [
        "unconscious", "not responding", "not moving", "behosh",
        "बेहोश", "ಪ್ರಜ್ಞೆ ತಪ್ಪಿ", "ಪ್ರಜ್ಞೆ ಇಲ್ಲ",
    ],
    "not_breathing": [
        "not breathing", "can't breathe", "cant breathe", "saans nahi",
        "सांस नहीं", "usiru illa", "usiraata illa", "ಉಸಿರಾಟ",
    ],
    "fire": ["fire", "aag", "आग", "benki", "ಬೆಂಕಿ", "ಫೈರ್", "फायर"],
    "burn": [
        # English
        "burn", "burnt", "burned", "scald", "scalded", "hot oil", "hot water",
        # Hindi (romanized)
        "jala", "jal gaya", "jhulas", "jhulsa", "garam tel", "garam pani",
        # Hindi (Devanagari)
        "जल गया", "जला", "झुलस", "गरम तेल", "गरम पानी",
        # Kannada (script)
        "ಸುಟ್ಟ", "ಸುಟ್ಟಗಾಯ", "ಸುಟ್ಟಿದೆ", "ಬಿಸಿ ಎಣ್ಣೆ", "ಬಿಸಿ ನೀರು",
        # Kannada (romanized)
        "sutta", "suttide", "suttu", "bisi enne", "bisi niru",
    ],
}

# Order flags are reported in (most acute first).
_FLAG_ORDER: list[str] = ["not_breathing", "unconscious", "bleeding", "fire", "burn"]

# Words that cancel a nearby flag keyword. Split by where they sit relative to
# the keyword: English/Hindi-imperative negators precede it ("no fire", "not
# burnt"); Hindi/Kannada negators follow it ("आग नहीं", "ಸುಟ್ಟಗಾಯ ಇಲ್ಲ").
_FLAG_NEG_PRE: list[str] = ["no", "not", "without", "never", "mat", "nahi", "nahin"]
_FLAG_NEG_POST: list[str] = ["nahi", "nahin", "नहीं", "नही", "illa", "ಇಲ್ಲ"]
# How many word tokens on each side of a match to scan for a negator.
_FLAG_NEG_WINDOW = 2


# Phrases that say nobody was hurt. When present, injuries are not counted and
# do not raise urgency (critical words still can).
NEGATION_PHRASES: list[str] = [
    # English
    "no one is injured", "no one injured", "no one is hurt", "no one hurt",
    "nobody is injured", "nobody injured", "nobody is hurt", "nobody hurt",
    "no injuries", "not injured", "no one was hurt", "no one was injured",
    # Hindi
    "कोई घायल नहीं", "कोई घायल नही",
    # Kannada
    "ಯಾರಿಗೂ ಗಾಯವಾಗಿಲ್ಲ", "ಯಾರಿಗೂ ಗಾಯವಿಲ್ಲ",
]


# --------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------

def _normalize(text: str) -> str:
    """Unicode-normalize (NFKC) and lowercase. Kept for callers that only want
    a light normalization; keyword matching uses fold_text() instead."""
    return unicodedata.normalize("NFKC", text).lower()


# Zero-width / invisible characters stripped during folding.
_ZERO_WIDTH = {0x200B, 0x200C, 0x200D, 0xFEFF, 0x00AD}

# Character-level folding map applied during fold_text().
_FOLD_MAP: dict[int, int] = {
    # Devanagari: long vowel signs -> short.
    0x0942: 0x0941,  # ू -> ु
    0x0940: 0x093F,  # ी -> ि
    # Devanagari: chandrabindu -> anusvara (one nasal form).
    0x0901: 0x0902,  # ँ -> ं
    # Devanagari: common vowel alternates.
    0x0911: 0x0913,  # ऑ -> ओ
    0x0949: 0x094B,  # ॉ -> ो
    # Kannada: long vowel signs -> short.
    0x0CC0: 0x0CBF,  # ೀ -> ಿ
    0x0CC2: 0x0CC1,  # ೂ -> ು
    0x0CC7: 0x0CC6,  # ೇ -> ೆ
    0x0CCB: 0x0CCA,  # ೋ -> ೊ
}

# Punctuation (incl. the Devanagari danda) -> space, so phrases still split.
_PUNCT_MAP: dict[int, int] = {ord(c): ord(" ") for c in string.punctuation}
_PUNCT_MAP[0x0964] = ord(" ")  # । danda
_PUNCT_MAP[0x0965] = ord(" ")  # ॥ double danda


def fold_text(s: str) -> str:
    """Normalize text for keyword matching ONLY (never for display).

    Steps: NFC + lowercase; decompose and drop the Devanagari nukta (U+093C) so
    e.g. ख़ == ख; strip zero-width characters; map long vowel signs to short and
    nasal/vowel alternates to one form (Devanagari + Kannada); turn punctuation
    (including the danda) into spaces; collapse whitespace.

    The same fold is applied to the incoming text and to every keyword list, so
    matching is robust to the short/long-vowel spellings an ASR model emits.
    """
    if not s:
        return ""
    s = unicodedata.normalize("NFC", s).lower()
    # Decompose to expose the combining nukta, then drop it + zero-width chars.
    s = unicodedata.normalize("NFD", s)
    s = "".join(
        ch for ch in s if ord(ch) != 0x093C and ord(ch) not in _ZERO_WIDTH
    )
    s = s.translate(_FOLD_MAP)
    s = s.translate(_PUNCT_MAP)
    return re.sub(r"\s+", " ", s).strip()


def _fold_list(words: list[str]) -> list[str]:
    """Fold each keyword, dropping blanks and preserving order (deduped)."""
    out: list[str] = []
    seen: set[str] = set()
    for w in words:
        fw = fold_text(w)
        if fw and fw not in seen:
            seen.add(fw)
            out.append(fw)
    return out


# Folded keyword tables, built once at import so matching is just a lookup.
INCIDENT_TYPE_FOLDED: dict[str, list[str]] = {
    cat: _fold_list(words) for cat, words in INCIDENT_TYPE_KEYWORDS.items()
}
NUMBER_WORDS_FOLDED: dict[str, int] = {
    fold_text(w): n for w, n in NUMBER_WORDS.items() if fold_text(w)
}
PEOPLE_WORDS_FOLDED: list[str] = _fold_list(PEOPLE_WORDS)
INJURED_WORDS_FOLDED: list[str] = _fold_list(INJURED_WORDS)
NEGATION_PHRASES_FOLDED: list[str] = _fold_list(NEGATION_PHRASES)
FLAG_KEYWORDS_FOLDED: dict[str, list[str]] = {
    flag: _fold_list(words) for flag, words in FLAG_KEYWORDS.items()
}
_FLAG_NEG_PRE_FOLDED: list[str] = _fold_list(_FLAG_NEG_PRE)
_FLAG_NEG_POST_FOLDED: list[str] = _fold_list(_FLAG_NEG_POST)

# Critical words as (folded, original) pairs so matching is on the folded form
# but urgency_reason shows the human-readable original keyword.
_CRITICAL_PAIRS: list[tuple[str, str]] = []
_seen_crit: set[str] = set()
for _kw in URGENCY_HIGH_WORDS:
    _f = fold_text(_kw)
    if _f and _f not in _seen_crit:
        _seen_crit.add(_f)
        _CRITICAL_PAIRS.append((_f, _kw))

# Split for whole-token matching: all single-token keywords, and all multi-word
# keywords as token lists (matched as a contiguous run).
_CRITICAL_SINGLES_ALL: list[tuple[str, str]] = [
    (f, o) for f, o in _CRITICAL_PAIRS if " " not in f
]
_CRITICAL_PHRASES_ALL: list[tuple[list[str], str]] = [
    (f.split(), o) for f, o in _CRITICAL_PAIRS if " " in f
]

# Fuzzy matching uses only single-word critical keywords of 6+ folded chars
# (shorter words have too many 1-edit neighbours among ordinary words; they are
# matched exactly / by prefix only). Long keywords (>= 8) tolerate 2 edits so
# realistic ASR typos like "bloding" -> "bleeding" are still caught.
_CRITICAL_SINGLE_FUZZY: list[tuple[str, str]] = [
    (f, o) for f, o in _CRITICAL_SINGLES_ALL if len(f) >= 6
]
_CRITICAL_TWOWORD: list[tuple[str, str]] = [
    (f, o) for f, o in _CRITICAL_PAIRS if f.count(" ") == 1
]

# Ordinary words close to a critical word that must NOT fuzzy-match (e.g.
# "flood" vs "blood"). Short common words are already excluded by the >= 4 rule.
FUZZY_STOPLIST: set[str] = {"flood", "blond", "brood", "wrapped", "broody"}

# Danger words as (folded, original) pairs — same structure as _CRITICAL_PAIRS,
# so matching is on the folded form while urgency_reason shows the original.
_DANGER_PAIRS: list[tuple[str, str]] = []
_seen_danger: set[str] = set()
for _dw in DANGER_HIGH_WORDS:
    _f = fold_text(_dw)
    if _f and _f not in _seen_danger:
        _seen_danger.add(_f)
        _DANGER_PAIRS.append((_f, _dw))

# Danger words split for matching (see _matched_danger):
#   - single-token keywords, matched as whole words only (word boundaries);
#   - of those, ones with >= 6 folded chars are ALSO eligible for fuzzy ASR-typo
#     matching. Shorter words (< 6) are exact-only and never fuzzy-matched, so
#     they cannot spuriously latch onto an ordinary word.
#   - multi-token phrases, matched as a contiguous run of whole tokens.
_DANGER_SINGLE: list[tuple[str, str]] = [
    (f, o) for f, o in _DANGER_PAIRS if " " not in f
]
_DANGER_SINGLE_FUZZY: list[tuple[str, str]] = [
    (f, o) for f, o in _DANGER_SINGLE if len(f) >= 6
]
_DANGER_PHRASES: list[tuple[list[str], str]] = [
    (f.split(), o) for f, o in _DANGER_PAIRS if " " in f
]

# Abduction hard-trigger words as (folded, original) pairs, split into single
# tokens / contiguous phrases for whole-token matching (same structure as the
# danger table). A match forces category=crime and urgency=HIGH (see extract /
# _classify_urgency).
_ABDUCTION_PAIRS: list[tuple[str, str]] = []
_seen_abduction: set[str] = set()
for _aw in ABDUCTION_WORDS:
    _f = fold_text(_aw)
    if _f and _f not in _seen_abduction:
        _seen_abduction.add(_f)
        _ABDUCTION_PAIRS.append((_f, _aw))

_ABDUCTION_SINGLES: list[tuple[str, str]] = [
    (f, o) for f, o in _ABDUCTION_PAIRS if " " not in f
]
_ABDUCTION_PHRASES: list[tuple[list[str], str]] = [
    (f.split(), o) for f, o in _ABDUCTION_PAIRS if " " in f
]

# Weapon and cue tables, folded as (folded, original) pairs. Weapons are whole
# tokens; cues may be single tokens or contiguous phrases.
_WEAPON_PAIRS: list[tuple[str, str]] = []
_seen_weapon: set[str] = set()
for _w in WEAPON_WORDS:
    _f = fold_text(_w)
    if _f and _f not in _seen_weapon:
        _seen_weapon.add(_f)
        _WEAPON_PAIRS.append((_f, _w))

_WEAPON_CUE_PAIRS: list[tuple[str, str]] = []
_seen_cue: set[str] = set()
for _c in WEAPON_CUES:
    _f = fold_text(_c)
    if _f and _f not in _seen_cue:
        _seen_cue.add(_f)
        _WEAPON_CUE_PAIRS.append((_f, _c))


# Soft-signal tables, folded and split into single tokens / contiguous phrases
# so matching is whole-token (never a substring of a larger word).
def _split_single_phrase(words: list[str]) -> tuple[list[str], list[list[str]]]:
    singles: list[str] = []
    phrases: list[list[str]] = []
    for f in _fold_list(words):
        parts = f.split()
        if len(parts) == 1:
            singles.append(parts[0])
        else:
            phrases.append(parts)
    return singles, phrases


_SEVERITY_SINGLES, _SEVERITY_PHRASES = _split_single_phrase(SEVERITY_WORDS)
_VULNERABLE_SINGLES, _VULNERABLE_PHRASES = _split_single_phrase(VULNERABLE_WORDS)
_URGENCY_CUE_SINGLES, _URGENCY_CUE_PHRASES = _split_single_phrase(URGENCY_CUE_WORDS)


def _tokenize(text: str) -> list[str]:
    """Split folded text into word tokens (ascii + Devanagari + Kannada)."""
    return [t for t in re.split(r"[^0-9a-zऀ-ॿಀ-೿]+", text) if t]


def _contains_subsequence(tokens: list[str], needle: list[str]) -> bool:
    """True if `needle` appears as a contiguous run of whole tokens in `tokens`."""
    if not needle:
        return False
    k = len(needle)
    for i in range(len(tokens) - k + 1):
        if tokens[i : i + k] == needle:
            return True
    return False


def _levenshtein_within(a: str, b: str, budget: int) -> bool:
    """True if the Levenshtein distance between a and b is <= budget."""
    la, lb = len(a), len(b)
    if abs(la - lb) > budget:
        return False
    prev = list(range(lb + 1))
    for i in range(1, la + 1):
        cur = [i] + [0] * lb
        best = cur[0]
        for j in range(1, lb + 1):
            cost = 0 if a[i - 1] == b[j - 1] else 1
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
            best = min(best, cur[j])
        if best > budget:
            return False  # whole row already exceeds the budget
        prev = cur
    return prev[lb] <= budget


def _contains_any(text: str, keywords: list[str]) -> bool:
    """True if any (already-folded) keyword appears as a substring of text.

    Kept only for phrase-ish tables (negations) that are safe to substring-match.
    Keyword matching against words uses whole-token matching (see
    _token_has_keyword) so short keywords cannot hide inside a larger word
    (e.g. "fire" in "fireplace", "gun" in "gunny").
    """
    return any(kw in text for kw in keywords)


def _is_native_script(s: str) -> bool:
    """True if `s` contains a Devanagari or Kannada character."""
    return any(
        0x0900 <= ord(c) < 0x0980 or 0x0C80 <= ord(c) < 0x0D00 for c in s
    )


# Folded native (Devanagari / Kannada) suffixes longer than 3 chars that may
# trail a keyword stem inside a single inflected token. Remainders of 3 chars
# or fewer are always accepted, so only the longer endings need listing.
_NATIVE_SUFFIXES: frozenset[str] = frozenset({
    # Kannada verbal / participle endings
    "ದ್ದಾರೆ", "ಿದ್ದಾರೆ", "ದ್ದಾನೆ", "ಿದ್ದಾನೆ", "ದ್ದಾಳೆ", "ಿದ್ದಾಳೆ",
    "ವಾಗಿದೆ", "ಗೊಂಡಿದೆ", "ಗೊಂಡಿದ್ದಾರೆ", "ಗಳಾಗಿವೆ", "ಗಳಿಗೆ",
    # Kannada case endings (locative, dative, …)
    "ದಲ್ಲಿ", "ಯಲ್ಲಿ", "ನಲ್ಲಿ", "ಗಳಲ್ಲಿ", "ವನ್ನು",
})


def _token_has_keyword(tok: str, kw: str) -> bool:
    """Whole-token match of a (folded) keyword against a (folded) token.

    Exact token match always counts. For native-script keywords of 4+ folded
    characters, a token that *starts* with the keyword also counts when the
    remainder is a known inflectional suffix or is at most 3 characters long
    (Hindi/Kannada suffixes and inflections). Keywords under 4 chars, and all
    romanized/ASCII keywords, must match the whole token exactly — so "fire"
    never comes out of "fireplace" and "aag" never out of "aagide".
    """
    if tok == kw:
        return True
    if len(kw) >= 4 and _is_native_script(kw) and tok.startswith(kw):
        remainder = tok[len(kw):]
        return len(remainder) <= 3 or remainder in _NATIVE_SUFFIXES
    return False


def _split_folded(items: list[str]) -> tuple[list[str], list[list[str]]]:
    """Split a list of folded keywords into single tokens and token phrases."""
    singles: list[str] = []
    phrases: list[list[str]] = []
    for f in items:
        parts = f.split()
        if len(parts) == 1:
            singles.append(parts[0])
        elif len(parts) > 1:
            phrases.append(parts)
    return singles, phrases


def _any_single(tokens: list[str], singles: list[str]) -> bool:
    """True if any single-token keyword whole-token-matches some token."""
    return any(_token_has_keyword(t, kw) for kw in singles for t in tokens)


def _any_phrase(tokens: list[str], phrases: list[list[str]]) -> bool:
    """True if any keyword phrase appears as a contiguous token run."""
    return any(_contains_subsequence(tokens, p) for p in phrases)


# Pre-split keyword tables (singles vs contiguous phrases) for whole-token use.
INCIDENT_TYPE_SPLIT: dict[str, tuple[list[str], list[list[str]]]] = {
    cat: _split_folded(words) for cat, words in INCIDENT_TYPE_FOLDED.items()
}
INJURED_SINGLES, INJURED_PHRASES = _split_folded(INJURED_WORDS_FOLDED)
FLAG_SPLIT: dict[str, tuple[list[str], list[list[str]]]] = {
    flag: _split_folded(words) for flag, words in FLAG_KEYWORDS_FOLDED.items()
}


def _classify_type(text: str) -> str:
    """Return the incident_type, honoring TYPE_PRIORITY on ties.

    Whole-token matching (with the native-script prefix rule), so a short
    keyword cannot be read out of a larger word.
    """
    tokens = _tokenize(text)
    for category in TYPE_PRIORITY:
        singles, phrases = INCIDENT_TYPE_SPLIT[category]
        if _any_single(tokens, singles) or _any_phrase(tokens, phrases):
            return category
    return "other"


def _has_injury_word(tokens: list[str]) -> bool:
    """True if a whole-token injury word is present (prefix rule for native)."""
    return _any_single(tokens, INJURED_SINGLES) or _any_phrase(
        tokens, INJURED_PHRASES
    )


def _count_injured(text: str) -> Optional[int]:
    """Extract an injured count.

    Order of precedence:
      1. explicit digits;
      2. a number word immediately followed by a people word ("दो लोग" = 2),
         which wins over earlier unrelated numbers ("एक एम्बुलेंस");
      3. any bare number word anywhere (covers collective words like ಇಬ್ಬರು);
      4. an injury word with no number -> assume 1.
    """
    # 1) Explicit digits.
    digits = re.findall(r"\d+", text)
    if digits:
        return int(digits[0])

    # Whole-token split (keeps ascii + Devanagari + Kannada).
    tokens = re.split(r"[^0-9a-zऀ-ॿಀ-೿]+", text)

    def _is_people(token: str) -> bool:
        return any(pw in token for pw in PEOPLE_WORDS_FOLDED) if token else False

    # 2) A number word directly before a people word.
    for i, token in enumerate(tokens):
        if token in NUMBER_WORDS_FOLDED:
            nxt = tokens[i + 1] if i + 1 < len(tokens) else ""
            if _is_people(nxt):
                return NUMBER_WORDS_FOLDED[token]

    # 3) Any bare number word (e.g. a collective "N persons" word on its own).
    for token in tokens:
        if token in NUMBER_WORDS_FOLDED:
            return NUMBER_WORDS_FOLDED[token]

    # 4) Injury implied but no number -> assume 1.
    if _has_injury_word(_tokenize(text)):
        return 1

    return None


def _matched_critical(text: str) -> Optional[tuple[str, bool]]:
    """Find a critical (HIGH) word. Returns (keyword, approximate) or None.

    First a whole-token match on the folded critical words (single tokens with
    the native-script prefix rule; multi-word keywords as a contiguous token
    run), so "fire" is never read out of "fireplace". If none, a fuzzy pass over
    single-word critical keywords of 6+ chars (and adjacent token pairs for
    two-word phrases) using a small Levenshtein budget, to catch ASR typos. The
    returned keyword is the human-readable original, not the user's fragment.
    """
    tokens = _tokenize(text)

    # 1) Exact whole-token match: single tokens, then contiguous phrases.
    for folded, original in _CRITICAL_SINGLES_ALL:
        if any(_token_has_keyword(t, folded) for t in tokens):
            return original, False
    for kw_tokens, original in _CRITICAL_PHRASES_ALL:
        if _contains_subsequence(tokens, kw_tokens):
            return original, False

    # 2) Fuzzy, single tokens vs single-word critical keywords (6+ chars).
    for tok in tokens:
        if len(tok) < 4 or tok in FUZZY_STOPLIST:
            continue
        for folded, original in _CRITICAL_SINGLE_FUZZY:
            budget = 2 if len(folded) >= 8 else 1
            if _levenshtein_within(tok, folded, budget):
                return original, True

    # 3) Fuzzy, adjacent token pairs vs two-word critical phrases.
    for i in range(len(tokens) - 1):
        pair = f"{tokens[i]} {tokens[i + 1]}"
        if len(pair) < 4:
            continue
        for folded, original in _CRITICAL_TWOWORD:
            if _levenshtein_within(pair, folded, 1):
                return original, True

    return None


def _has_negation(text: str) -> bool:
    """True if the text says nobody was hurt."""
    return _contains_any(text, NEGATION_PHRASES_FOLDED)


def _keyword_negated(folded: str, keyword: str, window: int = _FLAG_NEG_WINDOW) -> bool:
    """True if EVERY occurrence of `keyword` in `folded` sits next to a negator.

    Scans a window of `window` word tokens before/after each match: a "pre"
    negator before it or a "post" negator after it cancels that occurrence. If
    any occurrence has no nearby negator, the keyword stands (returns False).
    Returns False too when the keyword does not occur. A wider window is used
    for weapons so "does not have a gun" (negator three tokens back) is caught.
    """
    start = 0
    found = False
    while True:
        idx = folded.find(keyword, start)
        if idx == -1:
            break
        found = True
        before = folded[:idx].split()[-window:] if window else []
        after = folded[idx + len(keyword):].split()[:window]
        negated = any(w in _FLAG_NEG_PRE_FOLDED for w in before) or any(
            w in _FLAG_NEG_POST_FOLDED for w in after
        )
        if not negated:
            return False
        start = idx + 1
    return found


# A negator up to this many tokens before a weapon cancels it ("does not have a
# gun" = negator three tokens back).
_WEAPON_NEG_WINDOW = 3


def _matched_armed_threat(text: str) -> Optional[tuple[str, str]]:
    """Detect an armed threat: a weapon word AND a threat/presence cue together.

    Returns (weapon, cue) — both human-readable originals — or None. The weapon
    is matched as a whole token (so "gun" is not pulled from "gunsmith") and is
    rejected if negated nearby ("no gun", "does not have a gun"). Only consulted
    for crime incidents. `text` is already folded.
    """
    tokens = _tokenize(text)
    tokenset = set(tokens)

    weapon_orig: Optional[str] = None
    for folded, original in _WEAPON_PAIRS:
        kw = folded.split()
        present = (
            folded in tokenset
            if len(kw) == 1
            else _contains_subsequence(tokens, kw)
        )
        if present and not _keyword_negated(text, folded, window=_WEAPON_NEG_WINDOW):
            weapon_orig = original
            break
    if weapon_orig is None:
        return None

    for folded, original in _WEAPON_CUE_PAIRS:
        kw = folded.split()
        present = (
            folded in tokenset
            if len(kw) == 1
            else _contains_subsequence(tokens, kw)
        )
        if present:
            return weapon_orig, original
    return None


def critical_flags(text: Optional[str]) -> list[str]:
    """Generic first-aid flags implied by the critical words in `text`.

    Returns a subset of FLAG_KEYWORDS' slugs (most acute first). Derived only
    from critical-word matches on the folded text — exposes nothing else. A
    keyword that is negated nearby ("no fire", "आग नहीं", "ಸುಟ್ಟಗಾಯ ಇಲ್ಲ") does
    not raise its flag.
    """
    folded = fold_text(text or "")
    if not folded:
        return []
    tokens = _tokenize(folded)
    out: list[str] = []
    for flag in _FLAG_ORDER:
        singles, phrases = FLAG_SPLIT.get(flag, ([], []))
        matched = any(
            _token_has_keyword(t, kw) and not _keyword_negated(folded, kw)
            for kw in singles
            for t in tokens
        ) or any(
            _contains_subsequence(tokens, p)
            and not _keyword_negated(folded, " ".join(p))
            for p in phrases
        )
        if matched:
            out.append(flag)
    return out


def _matched_danger(text: str) -> Optional[tuple[str, bool]]:
    """Find a crime/violence danger word (see DANGER_HIGH_WORDS).

    Word-boundary matching (whole tokens, never substrings), so "gun" never
    hides in "gunsmith" and "scream" never hides in a larger word. Short
    keywords (< 6 folded chars) are matched exactly and never fuzzily; only
    keywords of >= 6 chars are fuzzy-matched (and only against tokens of >= 6
    chars), to tolerate ASR typos without latching onto ordinary words. Every
    match passes the negation guard, so "no screaming" does not count.

    Returns (keyword, approximate) or None. `text` is already folded. The caller
    only consults this for crime incidents ("crime plus a danger word = HIGH").
    """
    tokens = _tokenize(text)
    tokenset = set(tokens)

    # 1) Exact whole-word match: single tokens and contiguous phrases.
    for folded, original in _DANGER_SINGLE:
        if folded in tokenset and not _keyword_negated(text, folded):
            return original, False
    for kw_tokens, original in _DANGER_PHRASES:
        if _contains_subsequence(tokens, kw_tokens) and not _keyword_negated(
            text, " ".join(kw_tokens)
        ):
            return original, False

    # 2) Fuzzy ASR-typo match, long single words only (>= 6 chars, both sides).
    for tok in tokens:
        if len(tok) < 6 or tok in FUZZY_STOPLIST:
            continue
        if _keyword_negated(text, tok):
            continue
        for folded, original in _DANGER_SINGLE_FUZZY:
            budget = 2 if len(folded) >= 8 else 1
            if _levenshtein_within(tok, folded, budget):
                return original, True

    return None


def _matched_abduction(text: str) -> Optional[str]:
    """Find a kidnapping/abduction hard-trigger word. Returns the human-readable
    original keyword, or None. Whole-token matched (native-script prefix rule),
    so "kidnap" is never read out of a larger word. `text` is already folded.

    Unlike danger words, a match here is unconditional: the caller forces
    category=crime and urgency=HIGH regardless of other signals.
    """
    tokens = _tokenize(text)
    for folded, original in _ABDUCTION_SINGLES:
        if any(_token_has_keyword(t, folded) for t in tokens):
            return original
    for kw_tokens, original in _ABDUCTION_PHRASES:
        if _contains_subsequence(tokens, kw_tokens):
            return original
    return None


def _has_token_or_phrase(
    tokens: list[str],
    tokenset: set[str],
    singles: list[str],
    phrases: list[list[str]],
) -> bool:
    """True if any single token or contiguous phrase matches (whole-token)."""
    if any(s in tokenset for s in singles):
        return True
    return any(_contains_subsequence(tokens, p) for p in phrases)


def _has_severity(text: str) -> bool:
    tokens = _tokenize(text)
    return _has_token_or_phrase(
        tokens, set(tokens), _SEVERITY_SINGLES, _SEVERITY_PHRASES
    )


def _has_vulnerable(text: str) -> bool:
    tokens = _tokenize(text)
    return _has_token_or_phrase(
        tokens, set(tokens), _VULNERABLE_SINGLES, _VULNERABLE_PHRASES
    )


def _has_urgency_cue(text: str) -> bool:
    tokens = _tokenize(text)
    return _has_token_or_phrase(
        tokens, set(tokens), _URGENCY_CUE_SINGLES, _URGENCY_CUE_PHRASES
    )


# Score thresholds (points -> base level, before category/injury floors).
_HIGH_THRESHOLD = 4
_MEDIUM_THRESHOLD = 2


def _classify_urgency(
    text: str,
    incident_type: str,
    injured_count: Optional[int],
    injury_indicated: bool,
) -> tuple[str, str]:
    """Return (urgency, urgency_reason) from a SCORED triage.

    Two tiers:

    1. Hard HIGH triggers (life-threatening, short-circuit the score and keep
       their legacy "matched '<word>'" reasons so the control room sees exactly
       what fired):
         * a critical (life-threat) word (URGENCY_HIGH_WORDS); or
         * inside a CRIME, an armed threat (weapon + threat/presence cue) or a
           danger/violence word (DANGER_HIGH_WORDS).

    2. Soft scored tier — add points from the signals, then threshold:
         critical/danger already handled above (would be +4 each);
         severity modifier next to an injury ................. +3
         injured count >= 3 .................................. +4
         injured count == 2 ................................. +2
         injured count == 1 ................................. +1
         injury indicated but no count ...................... +2
         road accident ...................................... +1
         vulnerable person (child/baby/pregnant/elderly) .... +2
         urgency cue (come quickly / jaldi / bega banni) .... +1
       HIGH at >= 4, MEDIUM at >= 2, else LOW. Category floors are applied
       afterwards: crime/disaster/medical are never LOW, and an indicated
       injury is never LOW. The negation guard upstream means "no one injured"
       contributes nothing.

    The reason lists the scored contributions, e.g.
    "high: badly injured (+3), 2 injured (+2), accident (+1), urgent (+1) = 7".
    The short legacy reasons are kept for the cases that resolve purely to a
    category/injury floor, to a single hard trigger, or to injured>=3 alone.
    """
    # --- Tier 0: abduction/kidnapping is an unconditional hard HIGH trigger
    # (forces crime + HIGH regardless of category or score). ---
    abduction = _matched_abduction(text)
    if abduction is not None:
        return "high", f"high: matched '{abduction}'"

    # --- Tier 1: hard HIGH triggers (short-circuit, legacy reasons). ---
    critical = _matched_critical(text)
    if critical is not None:
        keyword, approximate = critical
        suffix = " (approximate)" if approximate else ""
        return "high", f"high: matched '{keyword}'{suffix}"
    # Danger words only escalate within a crime — a weapon noun or a shout on
    # its own (a movie, a kitchen knife, children playing) must not read HIGH.
    if incident_type == "crime":
        armed = _matched_armed_threat(text)
        if armed is not None:
            weapon, cue = armed
            return "high", f"high: matched '{weapon}' with '{cue}'"
        danger = _matched_danger(text)
        if danger is not None:
            keyword, approximate = danger
            suffix = " (approximate)" if approximate else ""
            return "high", f"high: matched '{keyword}'{suffix}"

    # --- Tier 2: soft scored accumulation. ---
    contributions: list[tuple[str, int]] = []

    severity = injury_indicated and _has_severity(text)
    if severity:
        contributions.append(("badly injured", 3))

    if injured_count is not None:
        if injured_count >= 3:
            pts = 4
        elif injured_count == 2:
            pts = 2
        else:
            pts = 1
        contributions.append((f"{injured_count} injured", pts))
    elif injury_indicated:
        contributions.append(("injury reported", 2))

    vulnerable = _has_vulnerable(text)
    if vulnerable:
        contributions.append(("vulnerable person", 2))

    if incident_type == "road_accident":
        contributions.append(("accident", 1))

    urgent = _has_urgency_cue(text)
    if urgent:
        contributions.append(("urgent", 1))

    score = sum(pts for _, pts in contributions)

    if score >= _HIGH_THRESHOLD:
        level = "high"
    elif score >= _MEDIUM_THRESHOLD:
        level = "medium"
    else:
        level = "low"

    # Floors: inherently-urgent categories and any indicated injury are >= MEDIUM.
    if level == "low" and (
        incident_type in _MIN_MEDIUM_CATEGORIES or injury_indicated
    ):
        level = "medium"

    # "Interesting" escalators that warrant the full breakdown in the reason.
    escalators = severity or vulnerable or urgent

    def _breakdown(lvl: str) -> str:
        body = ", ".join(f"{label} (+{pts})" for label, pts in contributions)
        return f"{lvl}: {body} = {score}"

    if level == "high":
        if escalators:
            return "high", _breakdown("high")
        if injured_count is not None and injured_count >= 3:
            return "high", "high: 3 or more injured"
        return "high", _breakdown("high")

    if level == "medium":
        if injury_indicated and not (vulnerable or urgent):
            return "medium", "medium: injuries reported, no critical words"
        if not injury_indicated and incident_type in _MIN_MEDIUM_CATEGORIES and not (
            vulnerable or urgent
        ):
            return "medium", f"medium: {incident_type} reported"
        return "medium", _breakdown("medium")

    return "low", "low: no injury or danger words"


def _build_summary(
    incident_type: str, injured_count: Optional[int], urgency: str
) -> Optional[str]:
    """Short template summary. Never invents unknown facts."""
    parts: list[str] = []
    label = TYPE_LABELS.get(incident_type)
    if incident_type != "other" and label:
        parts.append(label)
    elif injured_count is not None:
        # Injury reported but no known incident type.
        parts.append("Injury reported")
    if injured_count is not None:
        parts.append(f"{injured_count} injured")
    parts.append(f"urgency {urgency.upper()}")
    return ", ".join(parts) if parts else None


# --------------------------------------------------------------------------
# Public API
# --------------------------------------------------------------------------

def extract(text: str, language: str) -> dict:
    """Extract structured fields from free-text in en/hi/kn.

    Returns a dict with keys: incident_type, injured_count, urgency,
    urgency_reason, summary. `language` is accepted for future per-language
    tuning; matching currently spans all three languages so mixed-language
    text works too.
    """
    norm = fold_text(text or "")

    incident_type = _classify_type(norm)
    # Abduction/kidnapping forces category=crime regardless of what else matched
    # (it is also an unconditional HIGH trigger in _classify_urgency).
    if _matched_abduction(norm) is not None:
        incident_type = "crime"

    # Negation guard: if nobody was hurt, do not count injuries or let them
    # raise urgency (critical words such as "fire" can still raise it).
    negated = _has_negation(norm)
    injured_count = None if negated else _count_injured(norm)
    injury_indicated = (injured_count is not None) or (
        not negated and _has_injury_word(_tokenize(norm))
    )

    urgency, urgency_reason = _classify_urgency(
        norm, incident_type, injured_count, injury_indicated
    )
    summary = _build_summary(incident_type, injured_count, urgency)

    return {
        "incident_type": incident_type,
        "injured_count": injured_count,
        "urgency": urgency,
        "urgency_reason": urgency_reason,
        "summary": summary,
    }
