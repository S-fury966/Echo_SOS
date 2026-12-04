"""Tests for the rule-based extraction across en / hi / kn."""

from backend.app.extraction import extract


def test_english_road_accident_with_count():
    r = extract("Car accident on the highway, 2 injured", "en")
    assert r["incident_type"] == "road_accident"
    assert r["injured_count"] == 2
    assert r["urgency"] == "medium"


def test_english_fire_trapped_high():
    r = extract("There is a fire in the building, people trapped", "en")
    assert r["incident_type"] == "fire"
    assert r["urgency"] == "high"


def test_english_medical_unconscious_high():
    r = extract("My father had a heart attack, he is unconscious", "en")
    assert r["incident_type"] == "medical"
    assert r["urgency"] == "high"


def test_english_crime_bleeding_high():
    r = extract("A man was stabbed and is bleeding badly", "en")
    assert r["incident_type"] == "crime"
    assert r["urgency"] == "high"


def test_english_digit_count_fire():
    r = extract("fire broke out, 3 people trapped inside", "en")
    assert r["incident_type"] == "fire"
    assert r["injured_count"] == 3
    assert r["urgency"] == "high"


def test_english_sick_is_at_least_medium():
    # Category floor (step 19): a medical incident is never LOW.
    r = extract("someone is sick near the market", "en")
    assert r["incident_type"] == "medical"
    assert r["urgency"] == "medium"
    assert r["urgency_reason"] == "medium: medical reported"
    assert r["injured_count"] is None


def test_hindi_devanagari_accident_count():
    r = extract("सड़क दुर्घटना, दो लोग घायल", "hi")
    assert r["incident_type"] == "road_accident"
    assert r["injured_count"] == 2
    assert r["urgency"] == "medium"


def test_hindi_romanized_fire_high():
    r = extract("ghar me aag lag gayi", "hi")
    assert r["incident_type"] == "fire"
    assert r["urgency"] == "high"


def test_hindi_romanized_crime_khoon_high():
    r = extract("hatya ho gayi, khoon hi khoon", "hi")
    assert r["incident_type"] == "crime"
    assert r["urgency"] == "high"


def test_hindi_injured_default_one():
    r = extract("ek aadmi ghayal hai", "hi")
    assert r["injured_count"] == 1
    # An injury indication alone (even with no known incident type) is MEDIUM.
    assert r["urgency"] == "medium"


def test_kannada_script_accident_count():
    r = extract("ಅಪಘಾತ ಆಗಿದೆ, ಎರಡು ಜನ ಗಾಯ", "kn")
    assert r["incident_type"] == "road_accident"
    assert r["injured_count"] == 2
    assert r["urgency"] == "medium"


def test_kannada_romanized_fire_high():
    r = extract("benki, hoge barthide ella kade", "kn")
    assert r["incident_type"] == "fire"
    assert r["urgency"] == "high"


def test_kannada_romanized_medical_is_at_least_medium():
    # Category floor (step 19): a medical incident is never LOW.
    r = extract("ambulance beku, anarogya ide", "kn")
    assert r["incident_type"] == "medical"
    assert r["urgency"] == "medium"
    assert r["urgency_reason"] == "medium: medical reported"
    assert r["injured_count"] is None


def test_mixed_kannada_example():
    # The required example case.
    r = extract(
        "accident aagide, bus stand hattira, bike and lorry, "
        "ondu vyakti rakta barthide",
        "kn",
    )
    assert r["incident_type"] == "road_accident"
    assert r["injured_count"] == 1
    assert r["urgency"] == "high"


def test_real_indicconformer_kannada_transcript():
    # Exact IndicConformer output for kn_1.m4a.
    r = extract(
        "ಬಸ್ ನಿಲ್ದಾಣದ ಬಳಿ ಅಪಘಾತ ಸಂಭವಿಸಿದೆ ಇಬ್ಬರು ವ್ಯಕ್ತಿಗಳಿಗೆ "
        "ಗಾಯಗಳಾಗಿವೆ ದಯವಿಟ್ಟು ಆಂಬ್ಯುಲೆನ್ಸ್ ಕಳುಹಿಸಿ",
        "kn",
    )
    assert r["incident_type"] == "road_accident"
    assert r["injured_count"] == 2
    assert r["urgency"] == "medium"  # accident + injury, no critical words


def test_real_indicconformer_hindi_transcript():
    # Exact IndicConformer output for hi_1.m4a.
    r = extract(
        "यहाँ एक एक्सीडेंट हुआ है मेरे सामने बस स्टैंड के सामने "
        "दो लोग घायल है एक एम्बुलेंस भेजना",
        "hi",
    )
    assert r["incident_type"] == "road_accident"
    assert r["injured_count"] == 2  # "दो लोग" wins over the earlier "एक"
    assert r["urgency"] == "medium"


def test_summary_is_templated_not_invented():
    r = extract("Car accident, 2 injured", "en")
    assert r["summary"] == "Road accident, 2 injured, urgency MEDIUM"
    # No count mentioned -> count stays out of the summary (not invented).
    r2 = extract("building on fire, people trapped", "en")
    assert "injured" not in r2["summary"]
    assert r2["summary"].endswith("urgency HIGH")


# --------------------------------------------------------------------------
# Step 11: explainable urgency policy + urgency_reason
# --------------------------------------------------------------------------

def test_urgency_accident_two_boys_injured_medium():
    r = extract("There is an accident near me. Two boys are injured.", "en")
    assert r["incident_type"] == "road_accident"
    assert r["injured_count"] == 2
    assert r["urgency"] == "medium"
    assert r["urgency_reason"] == "medium: injuries reported, no critical words"


def test_urgency_bleeding_is_high_with_reason():
    r = extract(
        "There is an accident near me. Two boys are injured. One boy is bleeding.",
        "en",
    )
    assert r["urgency"] == "high"
    assert "bleeding" in r["urgency_reason"]
    assert r["urgency_reason"].startswith("high: matched")


def test_urgency_three_injured_no_critical_is_high():
    r = extract("Accident on the road, 3 people injured.", "en")
    assert r["injured_count"] == 3
    assert r["urgency"] == "high"
    assert r["urgency_reason"] == "high: 3 or more injured"


def test_urgency_negation_no_one_injured_not_high():
    r = extract("There was an accident but no one is injured.", "en")
    assert r["urgency"] != "high"
    assert r["injured_count"] is None
    assert r["urgency"] == "low"
    assert r["urgency_reason"] == "low: no injury or danger words"


def test_urgency_fire_message_high():
    r = extract("There is a fire in the building.", "en")
    assert r["incident_type"] == "fire"
    assert r["urgency"] == "high"
    assert "fire" in r["urgency_reason"]


def test_urgency_low_no_injury_no_danger():
    r = extract("A tree has fallen and is blocking the road.", "en")
    assert r["urgency"] == "low"
    assert r["urgency_reason"] == "low: no injury or danger words"


def test_urgency_hindi_critical_gambhir_high():
    # "serious" (गंभीर) is a critical word.
    r = extract("दुर्घटना हुई है, हालत गंभीर है", "hi")
    assert r["urgency"] == "high"
    assert "गंभीर" in r["urgency_reason"]


def test_urgency_hindi_negation_not_high():
    r = extract("सड़क दुर्घटना हुई लेकिन कोई घायल नहीं है", "hi")
    assert r["urgency"] != "high"
    assert r["injured_count"] is None


def test_urgency_kannada_critical_blood_high():
    r = extract("ಅಪಘಾತ ಆಗಿದೆ, ರಕ್ತ ಬರುತ್ತಿದೆ", "kn")
    assert r["urgency"] == "high"
    assert "ರಕ್ತ" in r["urgency_reason"]


def test_urgency_kannada_negation_not_high():
    r = extract("ಅಪಘಾತ ಆಗಿದೆ ಆದರೆ ಯಾರಿಗೂ ಗಾಯವಾಗಿಲ್ಲ", "kn")
    assert r["urgency"] != "high"
    assert r["injured_count"] is None


def test_real_transcripts_have_urgency_reason():
    # The two real transcripts stay MEDIUM and now carry a reason.
    kn = extract(
        "ಬಸ್ ನಿಲ್ದಾಣದ ಬಳಿ ಅಪಘಾತ ಸಂಭವಿಸಿದೆ ಇಬ್ಬರು ವ್ಯಕ್ತಿಗಳಿಗೆ "
        "ಗಾಯಗಳಾಗಿವೆ ದಯವಿಟ್ಟು ಆಂಬ್ಯುಲೆನ್ಸ್ ಕಳುಹಿಸಿ",
        "kn",
    )
    assert kn["urgency"] == "medium"
    assert kn["urgency_reason"] == "medium: injuries reported, no critical words"


# --------------------------------------------------------------------------
# Follow-up: injury indication alone is MEDIUM, regardless of incident type
# --------------------------------------------------------------------------

def test_urgency_injury_no_type_english_medium():
    r = extract("A man is injured", "en")
    assert r["incident_type"] == "other"
    assert r["injured_count"] == 1
    assert r["urgency"] == "medium"
    assert r["urgency_reason"] == "medium: injuries reported, no critical words"
    assert r["summary"] == "Injury reported, 1 injured, urgency MEDIUM"


def test_urgency_injury_no_type_hindi_medium():
    r = extract("ek aadmi ghayal hai", "hi")
    assert r["injured_count"] == 1
    assert r["urgency"] == "medium"
    assert r["summary"] == "Injury reported, 1 injured, urgency MEDIUM"


def test_urgency_injury_no_type_kannada_medium():
    r = extract("ಒಬ್ಬರಿಗೆ ಗಾಯವಾಗಿದೆ", "kn")
    assert r["injured_count"] == 1
    assert r["urgency"] == "medium"


def test_urgency_negation_no_one_injured_still_not_medium():
    r = extract("There was an accident but no one is injured", "en")
    assert r["injured_count"] is None
    assert r["urgency"] not in ("medium", "high")
    assert r["urgency"] == "low"


# --------------------------------------------------------------------------
# Step 17: folded matching + fuzzy critical words (ASR mis-spellings)
# --------------------------------------------------------------------------

# The real transcript whose blood word the ASR model spelled with a short vowel.
_EXACT = "एक एक्सीडेंट हुआ है मेरे सामने और दो लोगों का खुन बह रहा है"


def test_exact_hindi_transcript_short_vowel_blood_is_high():
    r = extract(_EXACT, "hi")
    assert r["incident_type"] == "road_accident"
    assert r["injured_count"] == 2
    assert r["urgency"] == "high"
    assert r["urgency_reason"].startswith("high: matched")
    # Names the matched blood word (shown in its canonical long-vowel spelling).
    assert "खून" in r["urgency_reason"]
    # It was an exact (folded) match, not a fuzzy one.
    assert "(approximate)" not in r["urgency_reason"]


def test_same_sentence_long_vowel_blood_is_high():
    r = extract(_EXACT.replace("खुन", "खून"), "hi")
    assert r["urgency"] == "high"
    assert "खून" in r["urgency_reason"]


def test_same_sentence_nukta_variant_blood_is_high():
    # ख़ून: KHA + nukta; folding strips the nukta so it still matches खून.
    r = extract(_EXACT.replace("खुन", "ख़ून"), "hi")
    assert r["urgency"] == "high"
    assert "खून" in r["urgency_reason"]


def test_kannada_blood_rakta_is_high():
    r = extract("ಅಪಘಾತ ಆಗಿದೆ, ರಕ್ತ ಬರುತ್ತಿದೆ", "kn")
    assert r["urgency"] == "high"
    assert "ರಕ್ತ" in r["urgency_reason"]


def test_kannada_long_vowel_critical_variant_is_high():
    # ಗಂಭೀರ ("serious") carries a long ೀ; folding maps it to the short form.
    r = extract("ಅಪಘಾತ ಆಗಿದೆ, ಸ್ಥಿತಿ ಗಂಭೀರ ಇದೆ", "kn")
    assert r["urgency"] == "high"
    assert "ಗಂಭೀರ" in r["urgency_reason"]


def test_english_bleeding_typo_is_high_approximate():
    r = extract("he is bleding", "en")
    assert r["urgency"] == "high"
    assert "bleeding" in r["urgency_reason"]
    assert "(approximate)" in r["urgency_reason"]


def test_english_bloding_typo_is_high_approximate():
    r = extract("bloding everywhere after the crash", "en")
    assert r["urgency"] == "high"
    assert r["urgency_reason"].startswith("high: matched")
    assert "(approximate)" in r["urgency_reason"]


def test_hindi_injured_no_critical_stays_medium():
    r = extract("दो लोग घायल हैं", "hi")
    assert r["injured_count"] == 2
    assert r["urgency"] == "medium"
    assert "(approximate)" not in r["urgency_reason"]


def test_english_no_one_injured_stays_not_high():
    r = extract("There was an accident but no one is injured", "en")
    assert r["urgency"] != "high"


def test_flood_does_not_fuzzy_match_blood():
    # "flood" is one edit from "blood" but is stoplisted, so no false HIGH.
    r = extract("there is a flood in the area, water everywhere", "en")
    assert r["urgency"] != "high"


def test_fold_text_is_idempotent_and_display_text_untouched():
    from backend.app.extraction import fold_text

    folded = fold_text("खून बह रहा है।")
    assert fold_text(folded) == folded  # folding twice changes nothing
    # The danda is gone and whitespace is collapsed.
    assert "।" not in folded
    # extract() never mutates the caller's text (display stays original).
    original = "खुन बह रहा है"
    extract(original, "hi")
    assert original == "खुन बह रहा है"


# --------------------------------------------------------------------------
# Step 19: crime under-triage — category floors + violence/scream triggers
# --------------------------------------------------------------------------

def test_crime_with_screaming_hindi_is_high():
    # The exact reported sentence: theft in the next house + screaming heard.
    r = extract(
        "मेरे बगल वाले घर में चोरी हो रहा है और चिल्लाने की आवाज आ रही है",
        "hi",
    )
    assert r["incident_type"] == "crime"
    assert r["urgency"] == "high"
    assert r["urgency_reason"].startswith("high: matched")


def test_break_in_with_screaming_english_is_high():
    r = extract(
        "someone is breaking into the house next door and I hear screaming",
        "en",
    )
    assert r["incident_type"] == "crime"  # "breaking into" is a crime word
    assert r["urgency"] == "high"
    assert r["urgency_reason"].startswith("high: matched")


def test_crime_with_screaming_kannada_is_high():
    # Theft in the neighbouring house and people are screaming.
    r = extract(
        "ಪಕ್ಕದ ಮನೆಯಲ್ಲಿ ಕಳ್ಳತನ ಆಗುತ್ತಿದೆ ಮತ್ತು ಕೂಗುತ್ತಿದ್ದಾರೆ",
        "kn",
    )
    assert r["incident_type"] == "crime"
    assert r["urgency"] == "high"
    assert r["urgency_reason"].startswith("high: matched")


def test_theft_only_is_medium_not_high():
    # Property crime, no violence words -> floored to MEDIUM, not HIGH.
    r = extract("my phone was stolen yesterday", "en")
    assert r["incident_type"] == "crime"
    assert r["urgency"] == "medium"
    assert r["urgency_reason"] == "medium: crime reported"


def test_negated_screaming_theft_report_is_medium():
    # The scream is explicitly negated; still a crime, so MEDIUM (not HIGH).
    r = extract("there is no screaming, only a theft report", "en")
    assert r["incident_type"] == "crime"
    assert r["urgency"] == "medium"
    assert r["urgency_reason"] == "medium: crime reported"


def test_other_no_danger_is_low():
    r = extract("I want to report a broken streetlight on our street", "en")
    assert r["incident_type"] == "other"
    assert r["urgency"] == "low"
    assert r["urgency_reason"] == "low: no injury or danger words"


# --------------------------------------------------------------------------
# Step 19 follow-up 1: break-in / robbery / snatching are crime category words
# --------------------------------------------------------------------------

def test_break_in_without_danger_word_is_crime_medium():
    # Classify as crime; MEDIUM floor, HIGH only if a danger word is also there.
    r = extract("someone is breaking into the house next door", "en")
    assert r["incident_type"] == "crime"
    assert r["urgency"] == "medium"
    assert r["urgency_reason"] == "medium: crime reported"


def test_new_crime_words_classify_as_crime():
    for text in [
        "there was a robbery at the shop",
        "an intruder is in the building",
        "chain snatching near the bus stop",
        "report of mugging in the lane",
        "घर में घुसपैठ हुई है",          # Hindi: a break-in happened
        "ಮನೆಗೆ ಕಳ್ಳರು ನುಗ್ಗಿದ್ದಾರೆ",      # Kannada: thieves broke into the house
    ]:
        assert extract(text, "en")["incident_type"] == "crime", text


# --------------------------------------------------------------------------
# Step 19 follow-up 2: HIGH danger words + fuzzy matcher must not over-triage.
# These harmless sentences must NOT be HIGH.
# --------------------------------------------------------------------------

def test_children_shouting_playing_is_not_high():
    r = extract("the kids are shouting and playing in the park", "en")
    assert r["urgency"] != "high"


def test_noisy_neighbour_shout_is_not_high():
    r = extract(
        "I want to report a noisy neighbour, they shout every night", "en"
    )
    assert r["urgency"] != "high"


def test_movie_knife_fight_scene_is_medium_not_high():
    # Bare weapon mention, no threat/presence cue -> crime floor, MEDIUM.
    r = extract("the movie had a knife fight scene", "en")
    assert r["urgency"] == "medium"
    assert r["urgency_reason"] == "medium: crime reported"


def test_lost_kitchen_knife_is_medium_not_high():
    r = extract("I lost my kitchen knife", "en")
    assert r["urgency"] == "medium"
    assert r["urgency_reason"] == "medium: crime reported"


def test_gunsmith_licence_is_low_not_crime():
    # Whole-token matching: "gun" is not read out of "gunsmith", so this is not
    # even classified as a crime (previously the substring "gun" made it a crime
    # -> MEDIUM floor). A shop-licence request is a LOW, non-emergency report.
    r = extract(
        "my cousin is a gunsmith, please update his shop licence", "en"
    )
    assert r["incident_type"] == "other"
    assert r["urgency"] == "low"
    assert r["urgency_reason"] == "low: no injury or danger words"


# --------------------------------------------------------------------------
# Step 19 follow-up 3: armed presence / threat = HIGH (weapon + cue, in a crime)
# --------------------------------------------------------------------------

def test_man_with_a_gun_outside_is_high():
    r = extract("a man with a gun is outside our house", "en")
    assert r["incident_type"] == "crime"
    assert r["urgency"] == "high"
    assert r["urgency_reason"].startswith("high: matched")
    assert "gun" in r["urgency_reason"]  # weapon quoted


def test_threatening_with_a_knife_is_high():
    r = extract("he is threatening us with a knife", "en")
    assert r["urgency"] == "high"
    assert "knife" in r["urgency_reason"]


def test_armed_robbery_is_high():
    r = extract("armed robbery at the petrol bunk", "en")
    assert r["incident_type"] == "crime"
    assert r["urgency"] == "high"
    assert r["urgency_reason"].startswith("high: matched")


def test_armed_presence_hindi_is_high():
    # एक आदमी बंदूक लेकर घर के बाहर खड़ा है — a man stands outside with a gun.
    r = extract("एक आदमी बंदूक लेकर घर के बाहर खड़ा है", "hi")
    assert r["incident_type"] == "crime"
    assert r["urgency"] == "high"
    assert "बंदूक" in r["urgency_reason"]


def test_armed_presence_kannada_is_high():
    # ಒಬ್ಬ ವ್ಯಕ್ತಿ ಕತ್ತಿ ಹಿಡಿದು ಮನೆ ಮುಂದೆ ನಿಂತಿದ್ದಾನೆ — a man holding a knife
    # stands in front of the house.
    r = extract("ಒಬ್ಬ ವ್ಯಕ್ತಿ ಕತ್ತಿ ಹಿಡಿದು ಮನೆ ಮುಂದೆ ನಿಂತಿದ್ದಾನೆ", "kn")
    assert r["incident_type"] == "crime"
    assert r["urgency"] == "high"
    assert "ಕತ್ತಿ" in r["urgency_reason"]


def test_negated_gun_theft_report_stays_medium():
    # "does not have a gun" -> weapon negated; still a crime, so MEDIUM.
    r = extract("he does not have a gun, it is only a theft report", "en")
    assert r["incident_type"] == "crime"
    assert r["urgency"] == "medium"
    assert r["urgency_reason"] == "medium: crime reported"


def test_children_shouting_playing_hindi_is_not_high():
    # बच्चे पार्क में चिल्ला रहे हैं और खेल रहे हैं — kids shouting & playing.
    r = extract("बच्चे पार्क में चिल्ला रहे हैं और खेल रहे हैं", "hi")
    assert r["urgency"] != "high"


def test_children_shouting_playing_kannada_is_not_high():
    # ಮಕ್ಕಳು ಪಾರ್ಕ್‌ನಲ್ಲಿ ಕೂಗುತ್ತಾ ಆಟವಾಡುತ್ತಿದ್ದಾರೆ — kids shouting & playing.
    r = extract("ಮಕ್ಕಳು ಪಾರ್ಕ್‌ನಲ್ಲಿ ಕೂಗುತ್ತಾ ಆಟವಾಡುತ್ತಿದ್ದಾರೆ", "kn")
    assert r["urgency"] != "high"
