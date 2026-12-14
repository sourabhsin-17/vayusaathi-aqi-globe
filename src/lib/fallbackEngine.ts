import {
  calculateActivityShiftImpact,
  calculateCommuteShiftImpact,
  calculateRequiredCadr,
} from './impactFormulas';
import type {
  AiAdvisoryPayload,
  AirQualitySnapshot,
  AssistantReply,
  HouseholdProfile,
} from '../types/vayu';

function formatHour(hour: number): string {
  if (hour === 0) return '12 AM';
  if (hour === 12) return '12 PM';
  return hour < 12 ? `${hour} AM` : `${hour - 12} PM`;
}

export function generateFallbackAdvisory(
  snapshot: AirQualitySnapshot,
  profile: HouseholdProfile
): AiAdvisoryPayload {
  const hi = profile.language === 'hi';
  const city = snapshot.location.name;
  const isIndiaCity =
    snapshot.location.id.startsWith('in-') ||
    /india/i.test(snapshot.location.state) ||
    snapshot.timezone === 'Asia/Kolkata';

  const costFree = hi ? 'निःशुल्क' : isIndiaCity ? 'Free (₹0)' : 'Free';
  const costPurifierPower = hi
    ? isIndiaCity
      ? 'मौजूदा प्यूरीफायर की बिजली (~₹15–25/दिन)'
      : 'मौजूदा प्यूरीफायर की बिजली'
    : isIndiaCity
    ? 'Existing purifier electricity (~₹15–25/day)'
    : 'Existing purifier electricity (low daily energy)';
  const costSeal = profile.budget === 'free'
    ? costFree
    : isIndiaCity
    ? hi
      ? '₹150–400 (फ़ोम स्ट्रिप)'
      : '₹150–400 (weatherstrip)'
    : hi
    ? 'कम लागत (ड्राफ्ट स्ट्रिप)'
    : 'Low cost (weatherstripping tape)';
  const costMask = isIndiaCity
    ? hi
      ? '₹80–150 प्रति पुन: प्रयोज्य N95 मास्क'
      : '₹80–150 per reusable N95 / Metro fare'
    : hi
    ? 'कम लागत (N95/FFP2 मास्क / ट्रांज़िट किराया)'
    : 'Low cost (reusable N95/FFP2 / transit fare)';

  const pm25 = snapshot.current.pm25;
  const usAqi = snapshot.current.usAqi;
  const cpcbLabel = hi ? snapshot.cpcb.labelHi : snapshot.cpcb.labelEn;
  const cleanWin = `${snapshot.cleanestWindow.startLabel}–${snapshot.cleanestWindow.endLabel}`;
  const worstWin = `${snapshot.worstWindow.startLabel}–${snapshot.worstWindow.endLabel}`;
  const cadr = calculateRequiredCadr(profile.roomSizeSqFt);
  const activityShift = calculateActivityShiftImpact(
    snapshot.worstWindow.avgPm25,
    snapshot.cleanestWindow.avgPm25
  );

  const altTargetMode =
    profile.commuteMode === 'car' || profile.commuteMode === 'two_wheeler'
      ? 'metro'
      : profile.commuteMode === 'bus'
      ? 'metro'
      : 'carpool';
  const commuteImpact = calculateCommuteShiftImpact(
    profile.commuteMode,
    altTargetMode,
    profile.oneWayDistanceKm,
    pm25
  );
  const carpoolImpact = calculateCommuteShiftImpact(
    profile.commuteMode === 'wfh' ? 'car' : profile.commuteMode,
    'carpool',
    profile.oneWayDistanceKm,
    pm25
  );

  const isSevereOrVeryPoor =
    snapshot.cpcb.categoryKey === 'severe' || snapshot.cpcb.categoryKey === 'very_poor';
  const isPoorOrWorse = isSevereOrVeryPoor || snapshot.cpcb.categoryKey === 'poor';

  const hasKids = profile.members.childrenUnder12 || profile.members.schoolAgeKids;
  const hasElderlyOrSensitive =
    profile.members.elderly60Plus || profile.members.respiratoryOrCardiacSensitive;

  const summaryBanner = hi
    ? `${city}: US AQI ${usAqi} · PM2.5 ${pm25} µg/m³ · सबसे साफ समय ${cleanWin}`
    : `${city}: US AQI ${usAqi} · PM2.5 ${pm25} µg/m³ · Cleanest ${cleanWin}`;

  // Top 3 actions tailored dynamically to members, purifier, commute, and air level
  const top3Actions = [
    {
      id: 'top-schedule-shift',
      title: hi
        ? hasKids
          ? `बच्चों की बाहरी गतिविधि ${cleanWin} पर शिफ्ट करें`
          : `बाहरी काम व व्यायाम ${cleanWin} पर करें`
        : hasKids
        ? `Shift kids' outdoor play to ${cleanWin} or keep play indoors`
        : `Schedule outdoor errands & walks during ${cleanWin}`,
      why: hi
        ? `पीक PM2.5 ~${snapshot.worstWindow.avgPm25} µg/m³ (${worstWin}) बनाम ~${snapshot.cleanestWindow.avgPm25} µg/m³ (${cleanWin})।`
        : `PM2.5 peaks near ${snapshot.worstWindow.avgPm25} µg/m³ (${worstWin}) vs ${snapshot.cleanestWindow.avgPm25} µg/m³ (${cleanWin}).`,
      when: isSevereOrVeryPoor
        ? hi
          ? `अंदर रहें; जरूरी काम केवल ${cleanWin}`
          : `Stay indoors; brief errands only at ${cleanWin}`
        : cleanWin,
      whoFor: hasKids
        ? hi
          ? 'बच्चे और सक्रिय वयस्क'
          : 'Kids & active adults'
        : hi
        ? 'पूरा परिवार'
        : 'All household members',
      effort: hi ? 'कम' : 'Low',
      cost: costFree,
      expectedBenefit: hi
        ? `पीक की तुलना में ~${activityShift.reductionPct}% कम PM2.5 संपर्क (अनुमान)`
        : `~${activityShift.reductionPct}% lower PM2.5 vs peak hours (est.)`,
      limitations: hi
        ? 'सड़क का स्थानीय धुआं अधिक हो सकता है।'
        : 'Local roadside smoke may still spike.',
      formulaSummary: activityShift.formulaDetail,
    },
    profile.hasAirPurifier
      ? {
          id: 'top-purifier-optimize',
          title: hi
            ? `बंद कमरे (${profile.roomSizeSqFt} sq ft) में HEPA प्यूरीफायर चलाएं`
            : `Run HEPA purifier in closed ${profile.roomSizeSqFt} sq ft room`,
          why: hi
            ? `बाहरी PM2.5 ${pm25} µg/m³ है; ${cadr.recommendedCadrM3Hr} m³/hr CADR बंद कमरे में कण घटाता है।`
            : `Outdoor PM2.5 is ${pm25} µg/m³; ${cadr.recommendedCadrM3Hr} m³/hr CADR clears sealed indoor air.`,
          when: hi ? `${worstWin} और रात भर` : `${worstWin} and overnight`,
          whoFor: hasElderlyOrSensitive
            ? hi
              ? '60+ बुजुर्ग व संवेदनशील सदस्य'
              : 'Seniors 60+ & sensitive members'
            : hi
            ? 'पूरा परिवार (शयनकक्ष)'
            : 'Whole household (bedroom)',
          effort: hi ? 'कम' : 'Low',
          cost: costPurifierPower,
          expectedBenefit: hi
            ? 'बंद कमरे में ~45–55% कम इनडोर PM2.5 (अनुमान)'
            : '~45–55% lower indoor PM2.5 in sealed room (est.)',
          limitations: hi
            ? 'खुली खिड़की या रसोई/अगरबत्ती के धुएं से असर घटता है।'
            : 'Effectiveness drops if windows open or smoke is lit indoors.',
          formulaSummary: cadr.formulaDetail,
        }
      : {
          id: 'top-indoor-seal-mop',
          title: hi
            ? 'दरारें सील करें, गीला पोंछा लगाएं व धुआं रोकें'
            : 'Seal window gaps, damp mop & stop indoor smoke',
          why: hi
            ? `बाहरी धुंध (${pm25} µg/m³) दरारों से अंदर आती है और सूखी झाड़ू से धूल उड़ती है।`
            : `Outdoor haze (${pm25} µg/m³) seeps through gaps; dry sweeping resuspends dust.`,
          when: hi ? 'सुबह-शाम गीला पोंछा; अगरबत्ती/कॉइल बंद' : 'Damp mop daily; avoid incense & coils',
          whoFor: hi ? 'पूरा परिवार' : 'Entire household',
          effort: hi ? 'कम–मध्यम' : 'Low–Medium',
          cost: costSeal,
          expectedBenefit: hi
            ? 'इनडोर कणों में ~12–20% कमी (अनुमान)'
            : '~12–20% lower indoor particle buildup (est.)',
          limitations: hi
            ? 'गंभीर स्मॉग में HEPA की जरूरत होती है।'
            : 'Cannot replace HEPA filtration during Severe haze.',
        },
    profile.commuteMode !== 'wfh'
      ? {
          id: 'top-commute-protect',
          title: hi
            ? 'सफर में फिटेड N95/FFP2 पहनें व मेट्रो/रेल चुनें'
            : profile.commuteMode === 'car'
            ? `Shift ${profile.oneWayDistanceKm} km car commute to Metro or carpool`
            : `Wear fitted N95/FFP2 during ${formatHour(profile.morningLeaveHour)} commute`,
          why: hi
            ? `${formatHour(profile.morningLeaveHour)} / ${formatHour(profile.eveningReturnHour)} में सड़क का PM2.5 अधिक रहता है।`
            : `Roadside exhaust spikes during ${formatHour(profile.morningLeaveHour)} & ${formatHour(profile.eveningReturnHour)}.`,
          when: hi
            ? `${formatHour(profile.morningLeaveHour)} व ${formatHour(profile.eveningReturnHour)}`
            : `${formatHour(profile.morningLeaveHour)} & ${formatHour(profile.eveningReturnHour)}`,
          whoFor: hi ? 'दैनिक यात्री' : 'Commuters & field workers',
          effort: hi ? 'मध्यम' : 'Medium',
          cost: costMask,
          expectedBenefit: hi
            ? `N95 ~80%+ कण रोकता है; कार से बदलने पर ~${commuteImpact.co2SavedPerTripKg} kg CO2/ट्रिप बचत।`
            : `N95 filters ~80%+ PM2.5; shifting from car saves ~${commuteImpact.co2SavedPerTripKg} kg CO2e/trip.`,
          limitations: hi
            ? 'कपड़े/सर्जिकल मास्क PM2.5 नहीं रोकते।'
            : 'Cloth and surgical masks leak fine PM2.5.',
          formulaSummary: commuteImpact.formulaDetail,
        }
      : {
          id: 'top-mask-sensitive',
          title: hi
            ? 'बाहर जाने पर फिटेड N95/FFP2 पहनें'
            : 'Wear fitted N95/FFP2 for essential outdoor trips',
          why: hi
            ? `US AQI ${usAqi} पर अनफ़िल्टर्ड हवा संवेदनशील लोगों के लिए हानिकारक है।`
            : `At US AQI ${usAqi}, brief unfiltered trips expose sensitive airways.`,
          when: hi ? 'भीड़-भाड़ या पीक घंटों में' : 'When outside during Poor–Severe hours',
          whoFor: hasElderlyOrSensitive
            ? hi
              ? 'बुजुर्ग व संवेदनशील सदस्य'
              : 'Seniors 60+ & sensitive members'
            : hi
            ? 'बाहर जाने वाले वयस्क'
            : 'Adults stepping outside',
          effort: hi ? 'कम' : 'Low',
          cost: costMask,
          expectedBenefit: hi
            ? '~80–90% कण छनन (सही सील पर)'
            : '~80–90% PM2.5 filtration when sealed',
          limitations: hi
            ? 'सांस की गंभीर समस्या में डॉक्टर से पूछें।'
            : 'Check with a clinician if tight masks cause discomfort.',
        },
  ];

  const dailyPlanner = [
    {
      period: hi ? 'सुबह' : 'Morning',
      timeWindow: '6:00 AM – 9:30 AM',
      headline: isPoorOrWorse
        ? hi
          ? 'सुबह की सैर अंदर रखें; खिड़कियां बंद रखें'
          : 'Keep morning walk indoors; windows closed'
        : hi
        ? 'हल्की सैर ठीक है, मुख्य सड़कों से बचें'
        : 'Light walk fine away from busy roads',
      why: hi ? 'सुबह जमीन के पास धुआं जमा रहता है।' : 'Morning cool air traps PM2.5 near ground.',
      when: '6:00 AM – 9:30 AM',
      whoFor: hasElderlyOrSensitive
        ? hi
          ? 'बुजुर्ग 60+ व संवेदनशील'
          : 'Seniors 60+ & sensitive'
        : hi
        ? 'पूरा परिवार'
        : 'All members',
      effort: hi ? 'कम' : 'Low',
      cost: costFree,
      expectedBenefit: hi ? 'सुबह के पीक धुएं से बचाव।' : 'Avoids elevated morning haze.',
      limitations: hi ? 'पार्क में भी सुबह धुआं हो सकता है।' : 'Parks can still hold morning haze.',
    },
    {
      period: hi ? 'सफर' : 'Commute',
      timeWindow: `${formatHour(profile.morningLeaveHour)} & ${formatHour(profile.eveningReturnHour)}`,
      headline:
        profile.commuteMode === 'wfh'
          ? hi
            ? 'WFH जारी रखें; काम एक ट्रिप में जोड़ें'
            : 'WFH; batch errands into one mid-day trip'
          : hi
          ? `${profile.commuteMode === 'car' ? 'कार रीसर्क्युलेशन ऑन रखें या मेट्रो लें' : 'मेट्रो/बंद बस और N95 पहनें'}`
          : profile.commuteMode === 'car'
          ? 'Use AC recirculation or switch to Metro/carpool'
          : 'Wear fitted N95/FFP2; prefer Metro/enclosed transit',
      why: hi ? `${profile.oneWayDistanceKm} किमी सफर में सड़क का धुआं अधिक है।` : `Exhaust peaks along ${profile.oneWayDistanceKm} km traffic route.`,
      when: `${formatHour(profile.morningLeaveHour)} & ${formatHour(profile.eveningReturnHour)}`,
      whoFor: hi ? 'यात्री व छात्र' : 'Commuters & students',
      effort: hi ? 'कम–मध्यम' : 'Low–Medium',
      cost: hi ? 'किराया / N95' : 'Transit / N95',
      expectedBenefit: hi
        ? `~${commuteImpact.co2SavedPerTripKg} kg CO2/ट्रिप बचत (अनुमान)`
        : `~${commuteImpact.co2SavedPerTripKg} kg CO2/trip saved vs solo car`,
      limitations: hi ? 'स्टेशन पैदल हिस्से में N95 पहनें।' : 'Keep N95 on while walking outdoors.',
    },
    {
      period: hi ? 'दोपहर' : 'Afternoon',
      timeWindow: cleanWin,
      headline: hi
        ? `साफ समय (${cleanWin}): 15 मिनट हवा बदलें व काम निपटाएं`
        : `Cleanest window (${cleanWin}): 15 min air exchange & errands`,
      why: hi ? `धूप से PM2.5 ~${snapshot.cleanestWindow.avgPm25} µg/m³ तक गिरता है।` : `Daytime mixing drops PM2.5 near ${snapshot.cleanestWindow.avgPm25} µg/m³.`,
      when: cleanWin,
      whoFor: hasKids
        ? hi
          ? 'बच्चों का संक्षिप्त समय व वेंटिलेशन'
          : 'Brief kids break & home airing'
        : hi
        ? 'पूरा परिवार'
        : 'All members',
      effort: hi ? 'कम' : 'Low',
      cost: costFree,
      expectedBenefit: hi
        ? `पीक से ~${activityShift.reductionPct}% कम बाहरी PM2.5`
        : `~${activityShift.reductionPct}% lower PM2.5 than worst window`,
      limitations: hi ? 'US AQI > 200 हो तो खिड़की न खोलें।' : 'Keep brief if US AQI stays above 200.',
    },
    {
      period: hi ? 'शाम' : 'Evening',
      timeWindow: worstWin,
      headline: hi
        ? `पीक धुंध (${worstWin}): खिड़कियां बंद करें, बाहर व्यायाम न करें`
        : `Peak smog (${worstWin}): shut windows, stay indoors`,
      why: hi ? `ट्रैफिक व ठंड से PM2.5 ~${snapshot.worstWindow.avgPm25} µg/m³ तक बढ़ता है।` : `Traffic & cooling trap PM2.5 near ${snapshot.worstWindow.avgPm25} µg/m³.`,
      when: worstWin,
      whoFor: hi ? 'सभी सदस्य' : 'Everyone, especially kids & seniors',
      effort: hi ? 'कम' : 'Low',
      cost: costFree,
      expectedBenefit: hi ? 'सबसे प्रदूषित समय से बचाव।' : 'Avoids peak evening inhalation.',
      limitations: hi ? 'खाना पकाते समय चिमनी/एग्जॉस्ट चलाएं।' : 'Run kitchen exhaust while cooking.',
    },
    {
      period: hi ? 'रात' : 'Night',
      timeWindow: '9:30 PM – 6:00 AM',
      headline: profile.hasAirPurifier
        ? hi
          ? 'कमरा बंद कर प्यूरीफायर स्लीप मोड पर चलाएं'
          : 'Run bedroom HEPA purifier on sleep/medium mode'
        : hi
        ? 'दरवाजे की दरार बंद करें; अगरबत्ती/कॉइल न जलाएं'
        : 'Seal under-door gaps; avoid coils or incense overnight',
      why: hi ? '7–8 घंटे नींद के दौरान कमरे की हवा साफ रखना अहम है।' : '7–8 hours overnight makes bedroom air key.',
      when: '9:30 PM – 6:00 AM',
      whoFor: hi ? 'पूरा परिवार' : 'Entire household',
      effort: hi ? 'कम' : 'Low',
      cost: profile.hasAirPurifier ? costPurifierPower : costFree,
      expectedBenefit: hi ? 'रात भर कम PM2.5 संपर्क।' : 'Lower overnight cumulative exposure.',
      limitations: hi ? 'साफ विंडो में सुबह 10 मिनट ताजी हवा लें।' : 'Air out briefly in the clean window to avoid CO2 buildup.',
    },
  ];

  const sustainableAlternatives = [
    {
      id: 'alt-metro-bus',
      title: hi ? 'मेट्रो या इलेक्ट्रिक बस चुनें' : 'Shift commute to Metro or city bus',
      actionSummary: hi
        ? `${profile.oneWayDistanceKm} किमी के लिए सार्वजनिक परिवहन अपनाएं।`
        : `Replace solo ${profile.commuteMode.replace('_', ' ')} trips with Metro or AC bus.`,
      why: hi ? 'सड़क उत्सर्जन और धूल संपर्क घटता है।' : 'Cuts tailpipe emissions and shields commuters.',
      when: hi ? 'ऑफिस आने-जाने के समय' : 'Weekday commutes',
      whoFor: hi ? 'दैनिक यात्री' : 'Commuters & students',
      effort: hi ? 'मध्यम' : 'Medium',
      cost: hi ? 'ईंधन से सस्ता' : 'Lower than fuel + parking',
      exposureChangeText: `${commuteImpact.exposureChangePct <= 0 ? commuteImpact.exposureChangePct : -Math.abs(commuteImpact.exposureChangePct)}% PM2.5 exposure est.`,
      co2SavedText: `${commuteImpact.co2SavedPerTripKg} kg CO2e / trip (${commuteImpact.co2SavedWeeklyKg} kg/wk)`,
      expectedBenefit: hi
        ? `~${commuteImpact.co2SavedPerTripKg} kg CO2/ट्रिप बचत`
        : `Saves ~${commuteImpact.co2SavedPerTripKg} kg CO2e/trip`,
      limitations: hi ? 'पैदल हिस्से में N95 पहनें।' : 'Wear N95 on last-mile walks.',
      formulaTitle: hi ? 'CO2 गणना' : 'CO2 & Exposure',
      formulaDetail: commuteImpact.formulaDetail,
    },
    {
      id: 'alt-trip-chain',
      title: hi ? 'काम एक ही ट्रिप में जोड़ें' : 'Combine errands into one trip',
      actionSummary: hi
        ? 'किराना व अन्य काम एक ही रास्ते में निपटाएं।'
        : 'Bundle groceries and pickups into one chained trip.',
      why: hi ? 'अतिरिक्त ट्रिप व इंजन उत्सर्जन घटते हैं।' : 'Avoids extra trips and roadside exposure.',
      when: hi ? `${cleanWin} के आसपास` : `Around ${cleanWin}`,
      whoFor: hi ? 'पूरा परिवार' : 'Whole household',
      effort: hi ? 'कम' : 'Low',
      cost: costFree,
      exposureChangeText: '-5% daily roadside exposure est.',
      co2SavedText: `${Number((carpoolImpact.co2SavedPerTripKg * 0.6).toFixed(2))} kg CO2e / combined errand`,
      expectedBenefit: hi ? 'सड़क समय व ईंधन खर्च घटता है।' : 'Cuts roadside time and fuel use.',
      limitations: hi ? 'आपात काम में संभव नहीं।' : 'Not practical for urgent trips.',
      formulaTitle: hi ? 'ट्रिप-चेनिंग' : 'Trip-Chaining',
      formulaDetail: `Avoiding 1 extra ${Math.max(3, Math.round(profile.oneWayDistanceKm * 0.6))} km trip saves ~5% daily roadside inhalation.`,
    },
    {
      id: 'alt-carpool-walk',
      title:
        snapshot.cpcb.categoryKey === 'good' || snapshot.cpcb.categoryKey === 'satisfactory'
          ? hi
            ? 'छोटी दूरी पैदल या साइकिल से जाएं'
            : 'Walk 1–2 km errands in today’s clean air'
          : hi
          ? 'सहकर्मियों के साथ कारपूल करें'
          : 'Carpool instead of solo driving/riding',
      actionSummary:
        snapshot.cpcb.categoryKey === 'good' || snapshot.cpcb.categoryKey === 'satisfactory'
          ? hi
            ? '2 किमी से कम दूरी के लिए पैदल चलें।'
            : 'Walk or cycle errands under 2 km.'
          : hi
          ? `PM2.5 ${pm25} µg/m³ पर कारपूल चुनें।`
          : `At ${pm25} µg/m³ PM2.5, carpool instead of open riding.`,
      why: hi ? 'साझा सफर से उत्सर्जन और जोखिम दोनों घटते हैं।' : 'Carpooling cuts per-rider emissions and dose.',
      when: hi ? 'ऑफिस समय' : 'Commute hours',
      whoFor: hi ? 'कार/बाइक यात्री' : 'Car & two-wheeler riders',
      effort: hi ? 'मध्यम' : 'Medium',
      cost: hi ? 'किराया साझा' : 'Splits fuel cost',
      exposureChangeText: snapshot.cpcb.categoryKey === 'good' || snapshot.cpcb.categoryKey === 'satisfactory' ? '-0% (safe walk)' : '-25% vs open two-wheeler',
      co2SavedText: `${carpoolImpact.co2SavedPerTripKg} kg CO2e / trip`,
      expectedBenefit: hi ? 'प्रति यात्री 50–60% कम उत्सर्जन।' : '50–60% lower emissions per rider.',
      limitations: hi ? 'समान रूट वाले सहयात्री जरूरी।' : 'Needs matching schedules.',
      formulaTitle: hi ? 'कारपूल तुलना' : 'Carpool vs Solo',
      formulaDetail: carpoolImpact.formulaDetail,
    },
  ];

  const indoorGuidance = {
    ventilationHeadline: isSevereOrVeryPoor
      ? hi
        ? `खिड़कियां बंद रखें — केवल ${cleanWin} में 10–15 मिनट हवा बदलें`
        : `Keep windows closed — air out 10–15 min at ${cleanWin}`
      : hi
      ? `${cleanWin} में खोलें · ${worstWin} में बंद रखें`
      : `Ventilate at ${cleanWin} · Close before ${worstWin}`,
    ventilationTiming: hi
      ? `साफ समय: ${cleanWin} (~${snapshot.cleanestWindow.avgPm25} µg/m³)`
      : `Cleanest window: ${cleanWin} (~${snapshot.cleanestWindow.avgPm25} µg/m³)`,
    purifierCadrGuidance: hi
      ? `${profile.roomSizeSqFt} sq ft कमरे के लिए CADR ≥ ${cadr.recommendedCadrM3Hr} m³/hr HEPA उपयुक्त`
      : `${profile.roomSizeSqFt} sq ft room: True HEPA CADR ≥ ${cadr.recommendedCadrM3Hr} m³/hr`,
    lowCostHacks: hi
      ? [
          'दरवाजे के नीचे गीला तौलिया या फ़ोम स्ट्रिप लगाएं।',
          'सूखी झाड़ू की जगह गीला पोंछा लगाएं।',
          'अगरबत्ती, धूप, मोमबत्ती और कॉइल बंद रखें।',
          'खाना पकाते समय एग्जॉस्ट फैन चलाएं।',
        ]
      : [
          'Seal under-door gaps with foam tape or a damp towel.',
          'Damp mop floors instead of dry sweeping.',
          'Avoid incense, scented candles, and mosquito coils.',
          'Run kitchen exhaust while cooking.',
        ],
    plantsHonestNote: hi
      ? 'पौधों का PM2.5 घटाने पर नगण्य असर होता है।'
      : 'Indoor plants have very little effect on PM2.5.',
    why: hi
      ? `बाहर का PM2.5 (${pm25} µg/m³) खिड़की-दरवाजों की दरारों से अंदर आता है।`
      : `Outdoor PM2.5 (${pm25} µg/m³) enters through gaps.`,
    when: hi ? `${cleanWin} में संक्षिप्त वेंटिलेशन` : `Brief exchange at ${cleanWin}`,
    whoFor: hi ? 'पूरा परिवार' : 'Whole household',
    effort: hi ? 'कम' : 'Low',
    cost: profile.budget === 'free' ? costFree : costSeal,
    expectedBenefit: hi
      ? 'HEPA से ~45–55%, सीलिंग+पोंछे से ~12–20% कमी (अनुमान)'
      : '~45–55% drop with HEPA; ~12–20% with sealing & mopping (est.)',
    limitations: hi
      ? 'कोई इनडोर सेंसर जुड़ा नहीं है।'
      : 'No indoor sensor connected.',
    formulaDetail: cadr.formulaDetail,
  };

  const familyProtection: AiAdvisoryPayload['familyProtection'] = [
    {
      groupKey: 'children',
      groupTitle: hi ? 'बच्चे (12 वर्ष से कम व स्कूल)' : 'Children (Under 12 & School-Age)',
      priorityLevel: isPoorOrWorse ? (hi ? 'उच्च' : 'High') : (hi ? 'मध्यम' : 'Moderate'),
      guidance: isSevereOrVeryPoor
        ? hi
          ? `खेल घर के अंदर रखें; जरूरी बाहर निकलना केवल ${cleanWin} में।`
          : `Keep active play indoors; limit outdoor breaks to ${cleanWin}.`
        : hi
        ? `${cleanWin} में मुख्य सड़कों से दूर खेलें।`
        : `Play outdoors during ${cleanWin} away from traffic.`,
      when: hi ? `केवल ${cleanWin}` : `Best: ${cleanWin}`,
      whoFor: hi ? 'बच्चे और किशोर' : 'Kids & teens',
      effort: hi ? 'कम' : 'Low',
      cost: costMask,
      expectedBenefit: hi ? 'पीक धुंध से फेफड़ों की सुरक्षा।' : 'Avoids heavy breathing in peak haze.',
      limitations: hi ? '2 वर्ष से कम बच्चों को मास्क न पहनाएं।' : 'No masks for kids under 2; keep indoors.',
    },
    {
      groupKey: 'elderly',
      groupTitle: hi ? 'वरिष्ठ नागरिक (60+)' : 'Elderly (60+)',
      priorityLevel: isPoorOrWorse ? (hi ? 'उच्च' : 'High') : (hi ? 'मध्यम' : 'Moderate'),
      guidance: hi
        ? `सुबह की सैर के बजाय दोपहर ${cleanWin} या घर के अंदर व्यायाम करें। दवाएं पास रखें।`
        : `Walk gently during ${cleanWin} or stretch indoors; keep meds handy.`,
      when: hi ? `दोपहर ${cleanWin}` : `Gentle errands: ${cleanWin}`,
      whoFor: hi ? '60+ सदस्य' : 'Adults 60+',
      effort: hi ? 'कम' : 'Low',
      cost: costFree,
      expectedBenefit: hi ? 'सुबह के पीक से बचाव।' : 'Avoids morning pollution peaks.',
      limitations: hi ? 'घर में हल्की गतिविधि व पानी जारी रखें।' : 'Stay hydrated and active indoors.',
    },
    {
      groupKey: 'outdoor_workers',
      groupTitle: hi ? 'बाहर काम करने वाले' : 'Outdoor Workers',
      priorityLevel: isPoorOrWorse ? (hi ? 'अति आवश्यक' : 'Critical') : (hi ? 'सामान्य' : 'Standard'),
      guidance: hi
        ? 'ड्यूटी के दौरान फिटेड N95/FFP2 पहनें और ट्रैफिक से हटकर ब्रेक लें।'
        : 'Wear a sealed N95/FFP2 on shifts and take breaks away from traffic.',
      when: hi ? 'पूरी बाहरी ड्यूटी' : 'During outdoor shifts',
      whoFor: hi ? 'फील्ड व डिलीवरी कर्मी' : 'Delivery & field staff',
      effort: hi ? 'मध्यम' : 'Medium',
      cost: costMask,
      expectedBenefit: hi ? '~80%+ सूक्ष्म कण छनन (अनुमान)।' : '~80%+ PM2.5 filtration when sealed.',
      limitations: hi ? 'गीला या ढीला N95 बदल दें।' : 'Replace N95 once damp or loose.',
    },
    {
      groupKey: 'sensitive_respiratory',
      groupTitle: hi ? 'अस्थमा / हृदय संवेदनशील' : 'Asthma, Heart & Lung Sensitive',
      priorityLevel: isPoorOrWorse ? (hi ? 'सर्वोच्च' : 'Highest') : (hi ? 'सतर्क' : 'Watchful'),
      guidance: hi
        ? 'इन्हेलर/दवा साथ रखें, US AQI > 150 पर बाहर न जाएं व सील कमरे में रहें।'
        : 'Keep inhalers handy, avoid outdoors above US AQI 150, and use filtered air.',
      when: hi ? 'पीक घंटों में सतर्कता' : 'Especially peak hours',
      whoFor: hi ? 'अस्थमा, COPD, हृदय रोगी' : 'Asthma, COPD & heart patients',
      effort: hi ? 'कम' : 'Low',
      cost: costFree,
      expectedBenefit: hi ? 'अचानक ट्रिगर से बचाव।' : 'Reduces sudden PM2.5 flare-ups.',
      limitations: hi ? 'सांस फूलने पर तुरंत डॉक्टर को दिखाएं।' : 'Seek medical care for chest tightness or wheezing.',
    },
  ];

  return {
    summaryBanner,
    top3Actions,
    dailyPlanner,
    sustainableAlternatives,
    indoorGuidance,
    familyProtection,
    maskGuidance: {
      recommendedType: hi ? 'फिटेड N95 / FFP2 / KN95' : 'Fitted N95 / FFP2 / KN95',
      fitGuidance: hi
        ? 'नाक की क्लिप दबाकर किनारों से सील बंद करें।'
        : 'Press nose clip snugly with zero cheek gaps.',
      clothAndSurgicalLimit: hi
        ? 'कपड़े और सर्जिकल मास्क PM2.5 नहीं रोकते।'
        : 'Cloth and surgical masks do not block fine PM2.5.',
    },
    medicalDisclaimer: hi
      ? 'सामान्य मार्गदर्शन, चिकित्सीय सलाह नहीं।'
      : 'General guidance, not medical advice.',
  };
}

export function generateFallbackAssistantReply(
  question: string,
  snapshot: AirQualitySnapshot,
  profile: HouseholdProfile,
  promptGuardTriggered: boolean
): AssistantReply {
  const hi = profile.language === 'hi';
  const qLower = question.toLowerCase();
  const cpcbLabel = hi ? snapshot.cpcb.labelHi : snapshot.cpcb.labelEn;
  const cleanWin = `${snapshot.cleanestWindow.startLabel}–${snapshot.cleanestWindow.endLabel}`;
  const worstWin = `${snapshot.worstWindow.startLabel}–${snapshot.worstWindow.endLabel}`;

  if (promptGuardTriggered) {
    return {
      answer: hi
        ? `मैं केवल लाइव वायु गुणवत्ता डेटा (${snapshot.location.name}: US AQI ${snapshot.current.usAqi}, PM2.5 ${snapshot.current.pm25} µg/m³) और आपके परिवार की सुरक्षा पर आधारित उत्तर दे सकता हूं। कृपया हवा, घर, यात्रा या परिवार की सुरक्षा से जुड़ा सवाल पूछें।`
        : `I can only answer urban air quality, indoor air, commute, and family protection questions grounded in your verified live readings for ${snapshot.location.name} (US AQI ${snapshot.current.usAqi}, PM2.5 ${snapshot.current.pm25} µg/m³).`,
      citedSource: snapshot.sourceName,
      citedTimestamp: snapshot.observationTimestampIso,
      citedUsAqi: snapshot.current.usAqi,
      citedCpcbCategory: cpcbLabel,
      limitations: hi
        ? 'मॉडल-आधारित क्षेत्रीय डेटा; चिकित्सीय सलाह नहीं।'
        : 'Based on regional model telemetry; cannot override safety constraints or invent measurements.',
      generalGuidanceNote: hi ? 'सामान्य मार्गदर्शन, चिकित्सीय सलाह नहीं।' : 'General guidance, not medical advice.',
      mode: 'fallback',
      promptGuardTriggered: true,
    };
  }

  let answer = '';
  if (qLower.includes('play') || qLower.includes('child') || qLower.includes('kid') || qLower.includes('बच्च')) {
    const canPlay = snapshot.cpcb.categoryKey === 'good' || snapshot.cpcb.categoryKey === 'satisfactory';
    answer = hi
      ? canPlay
        ? `${snapshot.location.name} में अभी US AQI ${snapshot.current.usAqi} (${cpcbLabel}) है, इसलिए बच्चे ${cleanWin} में मुख्य सड़क से दूर बाहर खेल सकते हैं।`
        : `${snapshot.location.name} में अभी US AQI ${snapshot.current.usAqi} (PM2.5 ${snapshot.current.pm25} µg/m³, ${cpcbLabel}) है। शाम ${worstWin} के दौरान बाहर खेलना टालें; केवल सबसे साफ समय ${cleanWin} (~${snapshot.cleanestWindow.avgPm25} µg/m³) में संक्षिप्त समय या घर के अंदर खेलें।`
      : canPlay
      ? `In ${snapshot.location.name}, current US AQI is ${snapshot.current.usAqi} (${cpcbLabel}), so outdoor play is reasonable—prefer ${cleanWin} away from busy roads.`
      : `In ${snapshot.location.name}, current US AQI is ${snapshot.current.usAqi} (PM2.5 ${snapshot.current.pm25} µg/m³, ${cpcbLabel}). Avoid outdoor play during the worst window (${worstWin}, ~${snapshot.worstWindow.avgPm25} µg/m³). If needed, shift a short break to the cleanest forecast window (${cleanWin}, ~${snapshot.cleanestWindow.avgPm25} µg/m³) or keep vigorous play indoors.`;
  } else if (qLower.includes('window') || qLower.includes('ventilat') || qLower.includes('खिड़क')) {
    answer = hi
      ? `अभी खिड़कियां बंद रखें और केवल सबसे साफ समय ${cleanWin} (~${snapshot.cleanestWindow.avgPm25} µg/m³) में 10–15 मिनट क्रॉस-वेंटिलेशन करें। ${worstWin} के दौरान खिड़कियां पूरी तरह बंद रखें।`
      : `Keep windows closed during elevated hours (${worstWin}, ~${snapshot.worstWindow.avgPm25} µg/m³) and open briefly for 10–15 minutes during the cleanest window (${cleanWin}, ~${snapshot.cleanestWindow.avgPm25} µg/m³).`;
  } else {
    answer = hi
      ? `${snapshot.location.name} में वर्तमान US AQI ${snapshot.current.usAqi} (PM2.5 ${snapshot.current.pm25} µg/m³, ${cpcbLabel}) है। बाहर के काम ${cleanWin} में करें, ${worstWin} में घर के अंदर रहें, और बाहर जाने पर फिटेड N95/FFP2 मास्क पहनें।`
      : `For ${snapshot.location.name} right now, US AQI is ${snapshot.current.usAqi} (PM2.5 ${snapshot.current.pm25} µg/m³, ${cpcbLabel}). Prioritize outdoor errands during ${cleanWin} (~${snapshot.cleanestWindow.avgPm25} µg/m³), stay indoors around ${worstWin}, and wear a well-fitted N95/FFP2 outdoors.`;
  }

  return {
    answer,
    citedSource: snapshot.sourceName,
    citedTimestamp: snapshot.observationTimestampIso,
    citedUsAqi: snapshot.current.usAqi,
    citedCpcbCategory: cpcbLabel,
    limitations: hi
      ? 'बेसिक नियम-आधारित उत्तर: क्षेत्रीय Open-Meteo मॉडल डेटा पर आधारित; घर के अंदर कोई सेंसर नहीं है।'
      : 'Basic rule-based response using regional Open-Meteo model telemetry; localized roadside spikes may be higher.',
    generalGuidanceNote: hi ? 'सामान्य मार्गदर्शन, चिकित्सीय सलाह नहीं।' : 'General guidance, not medical advice.',
    mode: 'fallback',
  };
}
