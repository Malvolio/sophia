import { Schema } from "effect";
import { TranscriptId } from "./transcripts";

const integer = Schema.Int.check(Schema.isBetween({ minimum: -2147483648, maximum: 2147483646 }));
const nonnegative = integer.check(Schema.isGreaterThanOrEqualTo(0));
const positive = integer.check(Schema.isGreaterThan(0));
const range = (bound: typeof integer) => Schema.Struct({ lower: Schema.NullOr(bound), upper: Schema.NullOr(bound) }).check(Schema.makeFilter(({ lower, upper }) => lower === null || upper === null || lower <= upper));
/** Inclusive endpoints; null endpoints are unbounded, null field is unknown. */
const IntegerRange = range(integer);
const ChildrenRange = range(nonnegative);
const HeightRange = range(positive);
const Location = Schema.Struct({ longitude: Schema.Number.check(Schema.isBetween({ minimum: -180, maximum: 180 })), latitude: Schema.Number.check(Schema.isBetween({ minimum: -90, maximum: 90 })) });
const Language = Schema.Literals("aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu".split(" "));
const sex = Schema.Literals(["female", "male", "intersex"]);
const gender = Schema.Literals(["woman", "man", "nonbinary", "other"]);
const relationship_status = Schema.Literals(["single", "separated", "divorced", "widowed", "married", "partnered"]);
const relationship_model = Schema.Literals(["monogamous", "open", "polyamorous"]);
const relationship_goal = Schema.Literals(["marriage", "long-term", "short-term", "casual", "friendship"]);
const body_build = Schema.Literals(["very-slim", "slim", "average", "athletic", "muscular", "stocky", "heavy"]);
const smoking_level = Schema.Literals(["none", "occasional", "light", "heavy"]);
const alcohol_use = Schema.Literals(["none", "occasional", "moderate", "frequent"]);
const recreational_drug_use = Schema.Literals(["none", "occasional", "regular"]);
const religion = Schema.Literals(["none", "spiritual", "buddhist", "christian", "hindu", "jewish", "muslim", "sikh", "traditional-folk", "other"]);
const religious_observance = Schema.Literals(["none", "cultural", "occasional", "observant", "strict"]);
const education_level = Schema.Literals(["primary", "secondary", "vocational", "some-college", "bachelors", "masters", "doctorate"]);
const employment_status = Schema.Literals(["student", "employed", "self-employed", "not-employed", "homemaker", "semi-retired", "retired"]);
const marriage_goal = Schema.Literals(["want", "open", "do-not-want"]);
const cohabitation_goal = Schema.Literals(["want", "open", "do-not-want"]);
const relocation_scope = Schema.Literals(["none", "local", "domestic", "international"]);
const exercise_frequency = Schema.Literals(["none", "occasional", "regular", "frequent"]);
const diet = Schema.Literals(["omnivore", "pescatarian", "vegetarian", "vegan", "halal", "kosher", "other"]);
const pet_kind = Schema.Literals(["none", "dog", "cat", "bird", "fish", "reptile", "small-mammal", "other"]);
const living_with_children = Schema.Literals(["none", "some", "all"]);
const caregiving_responsibility = Schema.Literals(["none", "children", "parent", "partner", "other-adult"]);
const work_schedule = Schema.Literals(["standard-weekday", "evenings", "nights", "weekends", "rotating", "irregular", "flexible"]);
const housing_status = Schema.Literals(["with-family", "shared", "independent"]);
const income_band = Schema.Literals(["low", "lower-middle", "middle", "upper-middle", "high"]);
const financial_position = Schema.Literals(["dependent", "self-supporting", "comfortable", "affluent"]);
const mobility = Schema.Literals(["unrestricted", "somewhat-limited", "substantially-limited"]);
export const FactsFields = {
  birth_year: Schema.NullOr(integer),
  sex: Schema.NullOr(sex),
  gender: Schema.NullOr(gender),
  location: Schema.NullOr(Location),
  relationship_status: Schema.NullOr(relationship_status),
  relationship_model: Schema.NullOr(relationship_model),
  relationship_goal: Schema.NullOr(Schema.Array(relationship_goal)),
  number_of_children: Schema.NullOr(nonnegative),
  more_children_wanted: Schema.NullOr(ChildrenRange),
  height_cm: Schema.NullOr(positive),
  build: Schema.NullOr(body_build),
  smoking: Schema.NullOr(smoking_level),
  alcohol: Schema.NullOr(alcohol_use),
  recreational_drug_use: Schema.NullOr(recreational_drug_use),
  religion: Schema.NullOr(Schema.Array(religion)),
  religious_observance: Schema.NullOr(religious_observance),
  languages: Schema.NullOr(Schema.Array(Language)),
  education_level: Schema.NullOr(education_level),
  employment_status: Schema.NullOr(employment_status),
  marriage_goal: Schema.NullOr(marriage_goal),
  cohabitation_goal: Schema.NullOr(cohabitation_goal),
  willingness_to_relocate: Schema.NullOr(relocation_scope),
  exercise_frequency: Schema.NullOr(exercise_frequency),
  diet: Schema.NullOr(Schema.Array(diet)),
  pets: Schema.NullOr(Schema.Array(pet_kind)),
  living_with_children: Schema.NullOr(living_with_children),
  caregiving_responsibilities: Schema.NullOr(Schema.Array(caregiving_responsibility)),
  work_schedule: Schema.NullOr(Schema.Array(work_schedule)),
  housing_status: Schema.NullOr(housing_status),
  income_band: Schema.NullOr(income_band),
  financial_position: Schema.NullOr(financial_position),
  mobility: Schema.NullOr(mobility),
};
export const RequirementsFields = {
  birth_year: Schema.NullOr(IntegerRange),
  sex: Schema.NullOr(Schema.Array(sex)),
  gender: Schema.NullOr(Schema.Array(gender)),
  max_distance_km: Schema.NullOr(nonnegative),
  relationship_status: Schema.NullOr(Schema.Array(relationship_status)),
  relationship_model: Schema.NullOr(Schema.Array(relationship_model)),
  relationship_goal: Schema.NullOr(Schema.Array(relationship_goal)),
  number_of_children: Schema.NullOr(ChildrenRange),
  more_children_wanted: Schema.NullOr(ChildrenRange),
  height_cm: Schema.NullOr(HeightRange),
  build: Schema.NullOr(Schema.Array(body_build)),
  smoking: Schema.NullOr(Schema.Array(smoking_level)),
  alcohol: Schema.NullOr(Schema.Array(alcohol_use)),
  recreational_drug_use: Schema.NullOr(Schema.Array(recreational_drug_use)),
  religion: Schema.NullOr(Schema.Array(religion)),
  religious_observance: Schema.NullOr(Schema.Array(religious_observance)),
  languages: Schema.NullOr(Schema.Array(Language)),
  education_level: Schema.NullOr(Schema.Array(education_level)),
  employment_status: Schema.NullOr(Schema.Array(employment_status)),
  marriage_goal: Schema.NullOr(Schema.Array(marriage_goal)),
  cohabitation_goal: Schema.NullOr(Schema.Array(cohabitation_goal)),
  willingness_to_relocate: Schema.NullOr(Schema.Array(relocation_scope)),
  exercise_frequency: Schema.NullOr(Schema.Array(exercise_frequency)),
  diet: Schema.NullOr(Schema.Array(diet)),
  pets: Schema.NullOr(Schema.Array(pet_kind)),
  living_with_children: Schema.NullOr(Schema.Array(living_with_children)),
  caregiving_responsibilities: Schema.NullOr(Schema.Array(caregiving_responsibility)),
  work_schedule: Schema.NullOr(Schema.Array(work_schedule)),
  housing_status: Schema.NullOr(Schema.Array(housing_status)),
  income_band: Schema.NullOr(Schema.Array(income_band)),
  financial_position: Schema.NullOr(Schema.Array(financial_position)),
  mobility: Schema.NullOr(Schema.Array(mobility)),
};
const evidence = Schema.Array(TranscriptId).check(Schema.isMinLength(1));
const reason = Schema.String.check(Schema.isMinLength(1));
export const matchTables = ["facts", "requirements", "preferences", "consultant_notes", "matcher_notes", "public_notes"] as const;
export const consultantTables = ["facts", "requirements", "preferences", "consultant_notes", "public_notes"] as const;
export const FactsId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("MatchFactsId"));
const FactsContent = { ...FactsFields, reason, from_transcript: evidence };
const FactsUpdate = Schema.Struct({ id: Schema.NullOr(FactsId), ...FactsContent });
const FactsRecord = Schema.Struct({ id: FactsId, ...FactsContent });
export const RequirementsId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("MatchRequirementsId"));
const RequirementsContent = { ...RequirementsFields, reason, from_transcript: evidence };
const RequirementsUpdate = Schema.Struct({ id: Schema.NullOr(RequirementsId), ...RequirementsContent });
const RequirementsRecord = Schema.Struct({ id: RequirementsId, ...RequirementsContent });
export const PreferencesId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("MatchPreferencesId"));
const PreferencesContent = { ...RequirementsFields, reason, from_transcript: evidence };
const PreferencesUpdate = Schema.Struct({ id: Schema.NullOr(PreferencesId), ...PreferencesContent });
const PreferencesRecord = Schema.Struct({ id: PreferencesId, ...PreferencesContent });
export const ConsultantNotesId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("MatchConsultantNotesId"));
const ConsultantNotesContent = { ...{ notes: Schema.String }, reason, from_transcript: evidence };
const ConsultantNotesUpdate = Schema.Struct({ id: Schema.NullOr(ConsultantNotesId), ...ConsultantNotesContent });
const ConsultantNotesRecord = Schema.Struct({ id: ConsultantNotesId, ...ConsultantNotesContent });
export const MatcherNotesId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("MatchMatcherNotesId"));
const MatcherNotesContent = { ...{ notes: Schema.String }, reason, from_transcript: evidence };
const MatcherNotesUpdate = Schema.Struct({ id: Schema.NullOr(MatcherNotesId), ...MatcherNotesContent });
const MatcherNotesRecord = Schema.Struct({ id: MatcherNotesId, ...MatcherNotesContent });
export const PublicNotesId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("MatchPublicNotesId"));
const PublicNotesContent = { ...{ notes: Schema.String }, reason, from_transcript: evidence };
const PublicNotesUpdate = Schema.Struct({ id: Schema.NullOr(PublicNotesId), ...PublicNotesContent });
const PublicNotesRecord = Schema.Struct({ id: PublicNotesId, ...PublicNotesContent });
export const MatchUpdates = Schema.Struct({
  facts: Schema.NullOr(FactsUpdate),
  requirements: Schema.NullOr(RequirementsUpdate),
  preferences: Schema.NullOr(PreferencesUpdate),
  consultant_notes: Schema.NullOr(ConsultantNotesUpdate),
  matcher_notes: Schema.NullOr(MatcherNotesUpdate),
  public_notes: Schema.NullOr(PublicNotesUpdate),
});
export const ConsultantMemoryFields = {
  facts: Schema.Array(FactsRecord),
  requirements: Schema.Array(RequirementsRecord),
  preferences: Schema.Array(PreferencesRecord),
  consultant_notes: Schema.Array(ConsultantNotesRecord),
  public_notes: Schema.Array(PublicNotesRecord),
};
export const MatchConsultantMemory = Schema.Struct(ConsultantMemoryFields);
export const MatchMemory = Schema.Struct({ ...ConsultantMemoryFields, matcher_notes: Schema.Array(MatcherNotesRecord) });
export type MatchUpdates = typeof MatchUpdates.Type;
export type MatchMemory = typeof MatchMemory.Type;
export type MatchConsultantMemory = typeof MatchConsultantMemory.Type;
export const emptyMatchMemory: MatchMemory = { facts: [], requirements: [], preferences: [], consultant_notes: [], public_notes: [], matcher_notes: [] };
