// Hand-curated vocabulary for claim analysis. Every list here is small, reviewable
// and documented in docs/METHODOLOGY.md. Nothing is learned or inferred at runtime.

/**
 * Synonym groups: each inner list names the SAME concept (lay term, clinical term,
 * abbreviation). Entries are exact equivalents or near-equivalents used
 * interchangeably in the literature; broader/narrower terms are deliberately NOT
 * included (e.g. "cancer" is not a synonym of "liver cancer", and "processed meat"
 * is not a synonym of "red meat"). Single-letter abbreviations are avoided because
 * they collide with ordinary words. The pairs are common medical knowledge, written
 * by hand for this project; no vocabulary file (such as MeSH) was copied (DECISIONS D18).
 * A list with one member has no synonym: it keeps a phrase together, so that
 * "weight gain" is one concept and the "control" in "birth control" is not a verb.
 */
export const SYNONYM_GROUPS                      = [
  ['heart attack', 'myocardial infarction', 'myocardial infarct'],
  ['liver cancer', 'hepatocellular carcinoma', 'hepatic cancer', 'hepatoma', 'hcc'],
  ['high blood pressure', 'hypertension'],
  ['stroke', 'cerebrovascular accident'],
  ['common cold', 'upper respiratory tract infection', 'upper respiratory infection', 'rhinovirus infection'],
  ['vitamin c', 'ascorbic acid', 'ascorbate'],
  ['vitamin d', 'cholecalciferol', 'ergocalciferol', '25 hydroxyvitamin d'],
  ['aspirin', 'acetylsalicylic acid'],
  ['mmr', 'measles mumps rubella', 'measles mumps and rubella'],
  ['autism', 'autism spectrum disorder', 'autistic disorder', 'asd'],
  ['adhd', 'attention deficit hyperactivity disorder'],
  ['kidney', 'renal'],
  ['breast cancer', 'breast carcinoma', 'breast neoplasm'],
  ['lung cancer', 'lung carcinoma', 'lung neoplasm'],
  ['colorectal cancer', 'colon cancer', 'colorectal carcinoma', 'bowel cancer'],
  ['type 2 diabetes', 'type 2 diabetes mellitus', 't2dm', 'non insulin dependent diabetes'],
  ['type 1 diabetes', 'type 1 diabetes mellitus', 't1dm'],
  ['dementia'],
  ['alzheimers disease', 'alzheimer disease'],
  ['depression', 'depressive disorder', 'major depressive disorder'],
  ['obesity', 'obese'],
  ['smoking', 'tobacco use', 'cigarette smoking'],
  ['alcohol', 'ethanol consumption', 'alcohol consumption', 'alcohol drinking'],
  ['exercise', 'physical activity'],
  ['flu', 'influenza'],
  ['covid 19', 'covid', 'sars cov 2'],
  ['red meat'],
  ['processed meat'],
  ['omega 3', 'fish oil', 'n 3 fatty acids'],
  ['mobile phone', 'cell phone', 'mobile telephone', 'cellular telephone'],
  ['fluoride', 'fluoridation'],
  ['sugar', 'sucrose'],
  ['salt', 'sodium intake', 'dietary sodium'],
  ['blood clot', 'thrombosis', 'venous thromboembolism'],
  ['gum disease', 'periodontitis', 'periodontal disease'],
  ['pregnancy', 'pregnant', 'gestation'],
  // Phrases whose words mean something else on their own, with their usual clinical names.
  ['heart disease', 'cardiovascular disease', 'cardiac disease'],
  ['heart failure', 'cardiac failure'],
  ['kidney disease', 'renal disease'],
  ['mental health', 'mental wellbeing'],
  ['blood pressure'],
  ['blood sugar', 'blood glucose'],
  ['high cholesterol', 'hypercholesterolemia', 'hypercholesterolaemia'],
  ['weight loss', 'weight reduction'],
  ['weight gain'],
  ['hearing loss', 'hearing impairment'],
  ['stomach cancer', 'gastric cancer', 'gastric carcinoma'],
  ['skin cancer'],
  ['cervical cancer', 'cervical carcinoma'],
  ['prostate cancer', 'prostate carcinoma'],
  ['brain tumour', 'brain tumor', 'brain cancer'],
  ['helicobacter pylori', 'h pylori'],
  ['hpv', 'human papillomavirus'],
  ['whooping cough', 'pertussis'],
  ['chickenpox', 'varicella'],
  ['shingles', 'herpes zoster'],
  ['hay fever', 'allergic rhinitis'],
  ['ear infection', 'otitis media'],
  ['urinary tract infection', 'uti'],
  ['tooth decay', 'dental caries', 'caries'],
  ['diarrhoea', 'diarrhea'],
  ['anaemia', 'anemia'],
  ['fibre', 'fiber'],
  ['paracetamol', 'acetaminophen'],
  ['painkillers', 'analgesics', 'nsaids'],
  ['proton pump inhibitors', 'ppis'],
  ['statins', 'statin therapy'],
  ['birth control pills', 'birth control pill', 'oral contraceptives', 'the pill'],
  ['birth control', 'contraception'],
  ['e cigarettes', 'electronic cigarettes', 'vaping'],
  ['quit smoking', 'smoking cessation', 'quitting smoking', 'stop smoking', 'stopping smoking'],
  ['intermittent fasting', 'time restricted eating', 'intermittent energy restriction'],
  ['calorie restriction', 'caloric restriction', 'energy restriction'],
  ['sugary drinks', 'sugar sweetened beverages', 'soft drinks'],
  ['air pollution', 'particulate matter'],
  ['social media'],
  ['face masks', 'facemasks'],
  ['hand washing', 'handwashing', 'washing hands', 'hand hygiene'],
  ['strength training', 'resistance training'],
  ['blue light'],
];

/**
 * Words that appear in a large share of all biomedical titles and abstracts, so a
 * match on them says little about topic. They do not count towards coverage.
 */
export const GENERIC_TERMS = new Set(
  (
    'risk risks rate rates level levels effect effects affect impact chance likelihood odds factor factors health ' +
    'healthy outcome outcomes people person population disease diseases condition conditions use using used ' +
    'patient patients human humans case cases result results group groups change changes body new year years ' +
    'good bad high low more less amount many much way ways time times effective significant significantly ' +
    'associated association link linked ' +
    // General claim language (verbs, adverbs, evaluative adjectives) that names no topic. Added after the
    // SciFact train-split error analysis (eval/README.md); deliberately dataset-neutral English words.
    'possess possesses possessed involve involves involved require requires required play plays played role roles ' +
    'act acts remain remains found observed observe observes occur occurs occurred show shows shown showed exhibit ' +
    'exhibits contain contains depend depends dependent due specific capable able ability important importance key ' +
    'major minor main primary directly indirectly very difficult proper properly efficiently efficient typical ' +
    'certain various several different similar same multiple likely unlikely known unknown mechanism mechanisms ' +
    'process processes function functions activity generate generates generated produce produces produced make ' +
    'makes made allow allows enable enables relevant responsible strongly highly greatly largely partly mainly'
  ).split(/\s+/),
);

/** Exposure modifiers: they qualify the exposure but are rarely needed to identify it. */
export const MODIFIER_TERMS = new Set(
  (
    'drinking drink drinks consumption consume consuming intake eating eat eats supplement supplements ' +
    'supplementation supplemented taking take takes daily regular regularly dose doses dosage exposure exposed ' +
    'therapy treatment use user users usage habitual'
  ).split(/\s+/),
);

/** Population words. A claim that names one is checked against the record's population. */
export const POPULATION_CLASSES                                    = {
  children: ['child', 'children', 'childhood', 'kid', 'kids', 'paediatric', 'pediatric', 'infant', 'infants', 'toddler', 'toddlers', 'adolescent', 'adolescents', 'teenager', 'teenagers', 'schoolchildren', 'newborn', 'newborns', 'neonate', 'neonates', 'boys', 'girls'],
  adults: ['adult', 'adults', 'men', 'women', 'elderly', 'older adults', 'aged'],
  pregnancy: ['pregnant', 'pregnancy', 'maternal', 'prenatal', 'antenatal'],
  animals: ['mice', 'mouse', 'murine', 'rat', 'rats', 'rodent', 'rodents', 'animal model', 'animal models', 'porcine', 'piglets', 'bovine', 'canine', 'zebrafish', 'drosophila'],
  laboratory: ['in vitro', 'cell line', 'cell lines', 'cultured cells', 'cell culture'],
};

/** Evidence that a record studies people (used only to rule out an animal-only reading). */
export const HUMAN_TERMS = [
  'participant', 'participants', 'patient', 'patients', 'adult', 'adults', 'children', 'child', 'women', 'men', 'people',
  'volunteers', 'cohort', 'population based', 'individuals', 'subjects', 'trial', 'trials', 'humans', 'human',
];

                                                                                          

function directedAssociations(adjectives          , adverbs          , direction                         ) {
  const verbs = ['associated with', 'linked to', 'linked with', 'correlated with', 'related to'];
  return verbs.flatMap((v) => [
    ...adjectives.flatMap((x) => [`${v} ${x}`, `${v} a ${x}`, `${v} an ${x}`]),
    ...adverbs.map((x) => `${x} ${v}`),
  ]).map((phrase) => ({ phrase, direction }));
}

/**
 * Claim predicates, matched as whole words on the raw claim. The first match in
 * the claim is taken as the predicate; words before it are the subject
 * (exposure), words after it the object (outcome).
 */
export const PREDICATES                                                                        = [
  ...['reduce', 'reduces', 'reduced', 'reducing', 'lower', 'lowers', 'lowered', 'lowering', 'decrease', 'decreases',
    'decreased', 'prevent', 'prevents', 'prevented', 'preventing', 'protect against', 'protects against', 'protects',
    'cut', 'cuts', 'lessen', 'lessens', 'inhibit', 'inhibits', 'slows', 'slow', 'suppress', 'suppresses', 'attenuate',
    'attenuates', 'impair', 'impairs', 'block', 'blocks', 'downregulate', 'downregulates', 'deactivate', 'deactivates',
    'antagonize', 'antagonizes', 'diminish', 'diminishes', 'protective against', 'inhibited by', 'suppressed by',
    'blocked by', 'impaired by', 'attenuated by', 'prevented by', 'protect', 'relieve', 'relieves', 'ease', 'eases']
    .map((phrase) => ({ phrase, direction: 'decrease'          })),
  ...['increase', 'increases', 'increased', 'increasing', 'raise', 'raises', 'raised', 'cause', 'causes', 'caused',
    'causing', 'lead to', 'leads to', 'trigger', 'triggers', 'worsen', 'worsens', 'promote', 'promotes', 'elevate',
    'elevates', 'boost', 'boosts', 'induce', 'induces', 'give', 'gives', 'enhance', 'enhances', 'activate', 'activates',
    'stimulate', 'stimulates', 'upregulate', 'upregulates', 'exacerbate', 'exacerbates', 'aggravate', 'aggravates',
    'accelerate', 'accelerates', 'risk factor for', 'contributes to', 'contribute to', 'results in', 'result in',
    'induced by', 'caused by', 'enhanced by', 'activated by', 'stimulated by', 'promoted by', 'triggered by']
    .map((phrase) => ({ phrase, direction: 'increase'          })),
  ...['improve', 'improves', 'improved', 'help', 'helps', 'treat', 'treats', 'cure', 'cures', 'is effective', 'are effective',
    'effective against', 'effective for', 'benefit', 'benefits', 'is good for', 'are good for', 'is beneficial', 'are beneficial']
    .map((phrase) => ({ phrase, direction: 'benefit'          })),
  ...['linked to', 'linked with', 'associated with', 'related to', 'correlated with', 'affects', 'affect', 'influences',
    'influence', 'effect on', 'impact on', 'link between', 'association between', 'connection between', 'regulate',
    'regulates', 'control', 'controls', 'mediate', 'mediates', 'modulate', 'modulates', 'required for',
    'necessary for', 'role in', 'involved in', 'predicts', 'predictive of', 'depends on', 'interacts with',
    'regulated by', 'mediated by', 'modulated by', 'controlled by']
    .map((phrase) => ({ phrase, direction: 'association'          })),
  // Associations with a stated direction ("is linked to a higher risk of", "inversely associated with").
  ...directedAssociations(['increased', 'higher', 'greater', 'elevated'], ['positively'], 'increase'),
  ...directedAssociations(['reduced', 'lower', 'decreased'], ['negatively', 'inversely'], 'decrease'),
  // "helps prevent" states a decrease, not just a benefit.
  ...['help', 'helps'].flatMap((h) => ['prevent', 'reduce', 'lower'].map((v) => ({ phrase: `${h} ${v}`, direction: 'decrease'          }))),
];

/** Negation words that turn a claim predicate into a "no effect" claim when within 3 words before it. */
export const CLAIM_NEGATORS = ['not', 'no', 'never', 'doesn', 'don', 'didn', 'isn', 'aren', 'cannot', 'nor', 'neither', 'without'];


//# sourceURL=core/lexicon.ts