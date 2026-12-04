// First-aid "what to do until help arrives" tips, shown to a sender only AFTER
// the control room acknowledges their alert. Short imperative lines, plain
// words, max 6 per set.
//
// Guidance adapted from public first-aid advice from the Red Cross, NHS,
// St John Ambulance, and the American Heart Association (for CPR).
// This is generic, prototype guidance only — not medical advice.
//
// TODO: the Hindi (hi) and Kannada (kn) translations below are first-pass and
// MUST be checked by a native speaker before any real use.

export type TipSetId =
  | 'general'
  | 'road_accident'
  | 'bleeding'
  | 'burn_fire'
  | 'collapse_cpr'

export type TipLang = 'en' | 'hi' | 'kn'

export interface TipSet {
  id: TipSetId
  title: string
  lines: string[]
}

type TipTable = Record<TipLang, Record<TipSetId, TipSet>>

export const FIRST_AID: TipTable = {
  en: {
    general: {
      id: 'general',
      title: 'While you wait',
      lines: [
        'Stay calm and keep yourself safe.',
        'Stay where you are with your phone on and charged.',
        'Keep the injured person still, warm and comfortable.',
        'Do not give food or drink.',
        'If you can, also call 112.',
      ],
    },
    road_accident: {
      id: 'road_accident',
      title: 'Road accident',
      lines: [
        'Move away from traffic and switch off engines; no smoking or flames near vehicles.',
        'Do not move injured people unless there is immediate danger such as fire.',
        "Do not remove a motorcyclist's helmet unless essential.",
        'Keep them warm and talk to them.',
        'If someone is bleeding heavily, see the bleeding tips.',
      ],
    },
    bleeding: {
      id: 'bleeding',
      title: 'Heavy bleeding',
      lines: [
        'Press firmly on the wound with a clean cloth or your hand and do not let go.',
        'If blood soaks through, add more cloth on top; do not remove the first.',
        'If an object is stuck in the wound, do not pull it out; press around it.',
        'Lay the person down and keep them warm.',
        'Keep pressing until help arrives.',
      ],
    },
    burn_fire: {
      id: 'burn_fire',
      title: 'Burns and fire',
      lines: [
        'Get away from the fire or heat and do not use lifts.',
        'Cool a burn under cool running water for 20 minutes.',
        'Never apply ice, butter, toothpaste or creams.',
        'Remove rings and tight items near the burn, but not clothing stuck to the skin.',
        'Cover loosely with a clean cloth.',
      ],
    },
    collapse_cpr: {
      id: 'collapse_cpr',
      title: 'Not breathing (CPR)',
      lines: [
        'Only for an adult or teenager who does not respond and is not breathing normally.',
        'Ask someone to call 112 and bring a defibrillator if available.',
        'Push hard and fast in the centre of the chest, about 100 to 120 pushes a minute, about 5 cm deep.',
        'Do not stop until help arrives or the person recovers.',
        'This is not for children or babies.',
      ],
    },
  },
  hi: {
    general: {
      id: 'general',
      title: 'मदद आने तक',
      lines: [
        'शांत रहें और खुद को सुरक्षित रखें।',
        'अपने फ़ोन को चालू और चार्ज रखते हुए वहीं रुके रहें।',
        'घायल व्यक्ति को स्थिर, गर्म और आरामदायक रखें।',
        'कुछ भी खाने या पीने को न दें।',
        'यदि हो सके, तो 112 पर भी कॉल करें।',
      ],
    },
    road_accident: {
      id: 'road_accident',
      title: 'सड़क दुर्घटना',
      lines: [
        'ट्रैफ़िक से दूर हटें और इंजन बंद कर दें; वाहनों के पास धूम्रपान या आग न हो।',
        'जब तक आग जैसा तुरंत ख़तरा न हो, घायल लोगों को न हिलाएं।',
        'ज़रूरी न हो तो मोटरसाइकिल चालक का हेलमेट न हटाएं।',
        'उन्हें गर्म रखें और उनसे बात करते रहें।',
        'यदि किसी से अधिक खून बह रहा है, तो खून बहने के सुझाव देखें।',
      ],
    },
    bleeding: {
      id: 'bleeding',
      title: 'अधिक खून बहना',
      lines: [
        'साफ़ कपड़े या अपने हाथ से घाव पर मज़बूती से दबाएं और छोड़ें नहीं।',
        'यदि खून रिसने लगे, तो ऊपर और कपड़ा रखें; पहला न हटाएं।',
        'यदि घाव में कोई चीज़ धंसी हो, तो उसे न निकालें; उसके चारों ओर दबाएं।',
        'व्यक्ति को लिटाएं और गर्म रखें।',
        'मदद आने तक दबाते रहें।',
      ],
    },
    burn_fire: {
      id: 'burn_fire',
      title: 'जलना और आग',
      lines: [
        'आग या गर्मी से दूर हटें और लिफ्ट का उपयोग न करें।',
        'जले हुए हिस्से को 20 मिनट तक ठंडे बहते पानी के नीचे रखें।',
        'कभी भी बर्फ़, मक्खन, टूथपेस्ट या क्रीम न लगाएं।',
        'जले के पास की अंगूठियां और कसी चीज़ें हटाएं, पर त्वचा से चिपके कपड़े नहीं।',
        'साफ़ कपड़े से ढीला ढककर रखें।',
      ],
    },
    collapse_cpr: {
      id: 'collapse_cpr',
      title: 'सांस नहीं (सीपीआर)',
      lines: [
        'केवल ऐसे वयस्क या किशोर के लिए जो जवाब नहीं देता और सामान्य रूप से सांस नहीं ले रहा।',
        'किसी को 112 पर कॉल करने और हो सके तो डिफ़िब्रिलेटर लाने को कहें।',
        'छाती के बीच में ज़ोर से और तेज़ी से दबाएं, लगभग 100 से 120 बार प्रति मिनट, लगभग 5 सेमी गहरा।',
        'मदद आने तक या व्यक्ति के ठीक होने तक न रुकें।',
        'यह बच्चों या शिशुओं के लिए नहीं है।',
      ],
    },
  },
  kn: {
    general: {
      id: 'general',
      title: 'ಸಹಾಯ ಬರುವವರೆಗೆ',
      lines: [
        'ಶಾಂತವಾಗಿರಿ ಮತ್ತು ನಿಮ್ಮನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ಇಟ್ಟುಕೊಳ್ಳಿ.',
        'ನಿಮ್ಮ ಫೋನ್ ಆನ್ ಮತ್ತು ಚಾರ್ಜ್ ಇಟ್ಟುಕೊಂಡು ಅಲ್ಲಿಯೇ ಇರಿ.',
        'ಗಾಯಗೊಂಡ ವ್ಯಕ್ತಿಯನ್ನು ಸ್ಥಿರವಾಗಿ, ಬೆಚ್ಚಗೆ ಮತ್ತು ಆರಾಮವಾಗಿ ಇಡಿ.',
        'ಆಹಾರ ಅಥವಾ ಪಾನೀಯ ನೀಡಬೇಡಿ.',
        'ಸಾಧ್ಯವಾದರೆ, 112 ಗೆ ಕರೆ ಮಾಡಿ.',
      ],
    },
    road_accident: {
      id: 'road_accident',
      title: 'ರಸ್ತೆ ಅಪಘಾತ',
      lines: [
        'ಸಂಚಾರದಿಂದ ದೂರ ಸರಿಯಿರಿ ಮತ್ತು ಇಂಜಿನ್ ಆಫ್ ಮಾಡಿ; ವಾಹನಗಳ ಬಳಿ ಧೂಮಪಾನ ಅಥವಾ ಬೆಂಕಿ ಬೇಡ.',
        'ಬೆಂಕಿಯಂತಹ ತಕ್ಷಣದ ಅಪಾಯವಿಲ್ಲದ ಹೊರತು ಗಾಯಗೊಂಡವರನ್ನು ಅಲುಗಾಡಿಸಬೇಡಿ.',
        'ಅಗತ್ಯವಿಲ್ಲದ ಹೊರತು ಮೋಟಾರ್‌ಸೈಕಲ್ ಸವಾರನ ಹೆಲ್ಮೆಟ್ ತೆಗೆಯಬೇಡಿ.',
        'ಅವರನ್ನು ಬೆಚ್ಚಗೆ ಇಡಿ ಮತ್ತು ಅವರೊಂದಿಗೆ ಮಾತನಾಡಿ.',
        'ಯಾರಾದರೂ ಹೆಚ್ಚು ರಕ್ತಸ್ರಾವವಾಗುತ್ತಿದ್ದರೆ, ರಕ್ತಸ್ರಾವದ ಸಲಹೆಗಳನ್ನು ನೋಡಿ.',
      ],
    },
    bleeding: {
      id: 'bleeding',
      title: 'ಹೆಚ್ಚು ರಕ್ತಸ್ರಾವ',
      lines: [
        'ಸ್ವಚ್ಛ ಬಟ್ಟೆ ಅಥವಾ ನಿಮ್ಮ ಕೈಯಿಂದ ಗಾಯದ ಮೇಲೆ ಗಟ್ಟಿಯಾಗಿ ಒತ್ತಿ, ಬಿಡಬೇಡಿ.',
        'ರಕ್ತ ಒಳನುಸುಳಿದರೆ, ಮೇಲೆ ಇನ್ನಷ್ಟು ಬಟ್ಟೆ ಹಾಕಿ; ಮೊದಲಿನದನ್ನು ತೆಗೆಯಬೇಡಿ.',
        'ಗಾಯದಲ್ಲಿ ವಸ್ತು ಸಿಕ್ಕಿದ್ದರೆ, ಅದನ್ನು ಎಳೆಯಬೇಡಿ; ಅದರ ಸುತ್ತ ಒತ್ತಿ.',
        'ವ್ಯಕ್ತಿಯನ್ನು ಮಲಗಿಸಿ ಬೆಚ್ಚಗೆ ಇಡಿ.',
        'ಸಹಾಯ ಬರುವವರೆಗೆ ಒತ್ತುತ್ತಲೇ ಇರಿ.',
      ],
    },
    burn_fire: {
      id: 'burn_fire',
      title: 'ಸುಟ್ಟಗಾಯ ಮತ್ತು ಬೆಂಕಿ',
      lines: [
        'ಬೆಂಕಿ ಅಥವಾ ಶಾಖದಿಂದ ದೂರ ಸರಿಯಿರಿ ಮತ್ತು ಲಿಫ್ಟ್ ಬಳಸಬೇಡಿ.',
        'ಸುಟ್ಟಗಾಯವನ್ನು 20 ನಿಮಿಷ ತಣ್ಣನೆಯ ಹರಿಯುವ ನೀರಿನ ಅಡಿಯಲ್ಲಿ ತಂಪಾಗಿಸಿ.',
        'ಎಂದಿಗೂ ಮಂಜುಗಡ್ಡೆ, ಬೆಣ್ಣೆ, ಟೂತ್‌ಪೇಸ್ಟ್ ಅಥವಾ ಕ್ರೀಮ್ ಹಚ್ಚಬೇಡಿ.',
        'ಸುಟ್ಟಗಾಯದ ಬಳಿಯ ಉಂಗುರ ಮತ್ತು ಬಿಗಿ ವಸ್ತುಗಳನ್ನು ತೆಗೆಯಿರಿ, ಆದರೆ ಚರ್ಮಕ್ಕೆ ಅಂಟಿದ ಬಟ್ಟೆ ಅಲ್ಲ.',
        'ಸ್ವಚ್ಛ ಬಟ್ಟೆಯಿಂದ ಸಡಿಲವಾಗಿ ಮುಚ್ಚಿ.',
      ],
    },
    collapse_cpr: {
      id: 'collapse_cpr',
      title: 'ಉಸಿರಾಟವಿಲ್ಲ (ಸಿಪಿಆರ್)',
      lines: [
        'ಪ್ರತಿಕ್ರಿಯಿಸದ ಮತ್ತು ಸಾಮಾನ್ಯವಾಗಿ ಉಸಿರಾಡದ ವಯಸ್ಕ ಅಥವಾ ಹದಿಹರೆಯದವರಿಗೆ ಮಾತ್ರ.',
        'ಯಾರಾದರೂ 112 ಗೆ ಕರೆ ಮಾಡಿ, ಸಾಧ್ಯವಾದರೆ ಡಿಫಿಬ್ರಿಲೇಟರ್ ತರಲು ಕೇಳಿ.',
        'ಎದೆಯ ಮಧ್ಯದಲ್ಲಿ ಗಟ್ಟಿಯಾಗಿ ಮತ್ತು ವೇಗವಾಗಿ ಒತ್ತಿ, ನಿಮಿಷಕ್ಕೆ ಸುಮಾರು 100 ರಿಂದ 120 ಬಾರಿ, ಸುಮಾರು 5 ಸೆಂ.ಮೀ ಆಳ.',
        'ಸಹಾಯ ಬರುವವರೆಗೆ ಅಥವಾ ವ್ಯಕ್ತಿ ಚೇತರಿಸುವವರೆಗೆ ನಿಲ್ಲಿಸಬೇಡಿ.',
        'ಇದು ಮಕ್ಕಳು ಅಥವಾ ಶಿಶುಗಳಿಗೆ ಅಲ್ಲ.',
      ],
    },
  },
}

export const FIRST_AID_FOOTER: Record<TipLang, string> = {
  en: 'General guidance only. It does not replace medical help. If you can, also call 112.',
  hi: 'यह केवल सामान्य मार्गदर्शन है। यह चिकित्सा सहायता का विकल्प नहीं है। यदि हो सके, तो 112 पर भी कॉल करें।',
  kn: 'ಇದು ಕೇವಲ ಸಾಮಾನ್ಯ ಮಾರ್ಗದರ್ಶನ. ಇದು ವೈದ್ಯಕೀಯ ಸಹಾಯಕ್ಕೆ ಪರ್ಯಾಯವಲ್ಲ. ಸಾಧ್ಯವಾದರೆ, 112 ಗೆ ಕರೆ ಮಾಡಿ.',
}

// Danger ordering: most acute first. pickTipSets returns at most 3 in this order.
const DANGER_ORDER: TipSetId[] = [
  'collapse_cpr',
  'bleeding',
  'burn_fire',
  'road_accident',
  'general',
]

// Backend category slugs (backend/app/extraction.py INCIDENT_TYPE_KEYWORDS):
// road_accident | fire | medical | crime | disaster | other (| null).
const ROAD_CATEGORIES = new Set(['road_accident'])
const FIRE_OR_BURN_CATEGORIES = new Set(['fire'])
// collapse_cpr is driven ONLY by the critical-word flags (unconscious /
// not_breathing). A bare "medical" category — which spans everything from a
// fever to a seizure — does not imply someone needs CPR, so it is not mapped
// here: it gets `general` only unless an acute flag also fires.

/**
 * Choose which tip sets to show. Always includes `general`; adds others from
 * the category and the generic critical-word flags. At most 3, most dangerous
 * first. Pure: no side effects.
 */
export function pickTipSets(
  category: string | null | undefined,
  flags: readonly string[] = [],
): TipSetId[] {
  const flagSet = new Set(flags)
  const chosen = new Set<TipSetId>(['general'])

  if (category && ROAD_CATEGORIES.has(category)) chosen.add('road_accident')
  if (flagSet.has('bleeding')) chosen.add('bleeding')
  if (
    (category && FIRE_OR_BURN_CATEGORIES.has(category)) ||
    flagSet.has('fire') ||
    flagSet.has('burn')
  ) {
    chosen.add('burn_fire')
  }
  if (flagSet.has('unconscious') || flagSet.has('not_breathing')) {
    chosen.add('collapse_cpr')
  }

  return DANGER_ORDER.filter((id) => chosen.has(id)).slice(0, 3)
}

/** Resolve the tip sets for a language (falls back to English). */
export function tipSetsFor(lang: string, ids: TipSetId[]): TipSet[] {
  const table = FIRST_AID[(lang as TipLang)] ?? FIRST_AID.en
  return ids.map((id) => table[id])
}

export function firstAidFooter(lang: string): string {
  return FIRST_AID_FOOTER[(lang as TipLang)] ?? FIRST_AID_FOOTER.en
}
