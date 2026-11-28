-- Match interview domain schema, installed by fresh db:setup.
-- Six tables, three shapes: facts; requirements/preferences; three notes tables.
-- Fields collect interview knowledge; deterministic matching policy remains deferred.
--
-- Revision lifecycle matches Pitch: lock the current row, stamp superseded_at,
-- then insert a full replacement with a new id and supersedes = the old id,
-- committing both changes atomically. Never overwrite prior content/evidence.
-- Current snapshots have superseded_at IS NULL. No updated_at or deleted_at.
-- One current snapshot per client per table, including each notes category.
-- Notes cardinality matches pitch.summary.
--
-- The Summarizer reads/writes all six tables. Domain writers must validate
-- evidence ownership, Match mode, source eligibility, and predecessor currency,
-- as Pitch does; UUID array elements cannot enforce transcript foreign keys.
-- Access descriptions below are semantics, not SQL grants or RLS policies.
-- Requires the initialized match.clients table; participant IDs equal auth.users.id.
-- ============================================================================
-- Extensions
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public;
SET search_path TO match, public;


-- ============================================================================
-- Scalar domains
-- ============================================================================

-- Syntactically constrains language codes to ISO-639-1 form.
-- Membership in the actual ISO-639-1 code set is validated at the application
-- boundary. Keeping this as a domain avoids a ~180-member PostgreSQL enum.
CREATE DOMAIN language_code AS varchar(2)
  CHECK (VALUE ~ '^[a-z]{2}$');


-- ============================================================================
-- Enumerations
-- ============================================================================

CREATE TYPE sex AS ENUM (
  'female',
  'male',
  'intersex'
);

CREATE TYPE gender AS ENUM (
  'woman',
  'man',
  'nonbinary',
  'other'
);

CREATE TYPE relationship_status AS ENUM (
  'single',
  'separated',
  'divorced',
  'widowed',
  'married',
  'partnered'
);

CREATE TYPE relationship_model AS ENUM (
  'monogamous',
  'open',
  'polyamorous'
);

CREATE TYPE relationship_goal AS ENUM (
  'marriage',
  'long-term',
  'short-term',
  'casual',
  'friendship'
);

CREATE TYPE body_build AS ENUM (
  'very-slim',
  'slim',
  'average',
  'athletic',
  'muscular',
  'stocky',
  'heavy'
);

CREATE TYPE smoking_level AS ENUM (
  'none',
  'occasional',
  'light',
  'heavy'
);

CREATE TYPE alcohol_use AS ENUM (
  'none',
  'occasional',
  'moderate',
  'frequent'
);

CREATE TYPE recreational_drug_use AS ENUM (
  'none',
  'occasional',
  'regular'
);

CREATE TYPE religion AS ENUM (
  'none',
  'spiritual',
  'buddhist',
  'christian',
  'hindu',
  'jewish',
  'muslim',
  'sikh',
  'traditional-folk',
  'other'
);

CREATE TYPE religious_observance AS ENUM (
  'none',
  'cultural',
  'occasional',
  'observant',
  'strict'
);

CREATE TYPE education_level AS ENUM (
  'primary',
  'secondary',
  'vocational',
  'some-college',
  'bachelors',
  'masters',
  'doctorate'
);

CREATE TYPE employment_status AS ENUM (
  'student',
  'employed',
  'self-employed',
  'not-employed',
  'homemaker',
  'semi-retired',
  'retired'
);

CREATE TYPE marriage_goal AS ENUM (
  'want',
  'open',
  'do-not-want'
);

CREATE TYPE cohabitation_goal AS ENUM (
  'want',
  'open',
  'do-not-want'
);

CREATE TYPE relocation_scope AS ENUM (
  'none',
  'local',
  'domestic',
  'international'
);

CREATE TYPE exercise_frequency AS ENUM (
  'none',
  'occasional',
  'regular',
  'frequent'
);

CREATE TYPE diet AS ENUM (
  'omnivore',
  'pescatarian',
  'vegetarian',
  'vegan',
  'halal',
  'kosher',
  'other'
);

CREATE TYPE pet_kind AS ENUM (
  'none',
  'dog',
  'cat',
  'bird',
  'fish',
  'reptile',
  'small-mammal',
  'other'
);

CREATE TYPE living_with_children AS ENUM (
  'none',
  'some',
  'all'
);

CREATE TYPE caregiving_responsibility AS ENUM (
  'none',
  'children',
  'parent',
  'partner',
  'other-adult'
);

CREATE TYPE work_schedule AS ENUM (
  'standard-weekday',
  'evenings',
  'nights',
  'weekends',
  'rotating',
  'irregular',
  'flexible'
);

CREATE TYPE housing_status AS ENUM (
  'with-family',
  'shared',
  'independent'
);

CREATE TYPE income_band AS ENUM (
  'low',
  'lower-middle',
  'middle',
  'upper-middle',
  'high'
);

CREATE TYPE financial_position AS ENUM (
  'dependent',
  'self-supporting',
  'comfortable',
  'affluent'
);

CREATE TYPE mobility AS ENUM (
  'unrestricted',
  'somewhat-limited',
  'substantially-limited'
);


-- Clients are provisioned by database/setup.ts.

-- ============================================================================
-- Client facts: NULL means unknown / not yet collected.
-- ============================================================================
CREATE TABLE match.facts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id text NOT NULL REFERENCES match.clients(id) ON DELETE NO ACTION,
  created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  superseded_at timestamp,
  supersedes uuid UNIQUE,
  reason text NOT NULL CHECK (length(reason) > 0),
  from_transcript uuid[] NOT NULL
    CHECK (cardinality(from_transcript) > 0 AND array_position(from_transcript, NULL) IS NULL),
  -- --------------------------------------------------------------------------
  -- Necessary
  -- --------------------------------------------------------------------------

  birth_year integer,
  sex sex,
  gender gender,
  location geography(Point, 4326),
  relationship_status relationship_status,
  relationship_model relationship_model,
  relationship_goal relationship_goal[],
  number_of_children integer,
  -- Inclusive application semantics.
  -- PostgreSQL canonical representation for 0..2 is [0,3).
  more_children_wanted int4range,
  -- --------------------------------------------------------------------------
  -- Helpful
  -- --------------------------------------------------------------------------

  height_cm integer,
  build body_build,
  smoking smoking_level,
  alcohol alcohol_use,
  recreational_drug_use recreational_drug_use,
  religion religion[],
  religious_observance religious_observance,
  languages language_code[],
  education_level education_level,
  employment_status employment_status,
  marriage_goal marriage_goal,
  cohabitation_goal cohabitation_goal,
  willingness_to_relocate relocation_scope,
  -- --------------------------------------------------------------------------
  -- Optional
  -- --------------------------------------------------------------------------

  exercise_frequency exercise_frequency,
  diet diet[],
  pets pet_kind[],
  living_with_children living_with_children,
  caregiving_responsibilities caregiving_responsibility[],
  work_schedule work_schedule[],
  housing_status housing_status,
  income_band income_band,
  financial_position financial_position,
  mobility mobility,

  CONSTRAINT facts_number_of_children_ck
    CHECK (
      number_of_children IS NULL
      OR number_of_children >= 0
    ),
  CONSTRAINT facts_more_children_wanted_ck
    CHECK (
      more_children_wanted IS NULL
      OR (
        NOT isempty(more_children_wanted)
        AND (
          lower_inf(more_children_wanted)
          OR lower(more_children_wanted) >= 0
        )
      )
    ),
  CONSTRAINT facts_height_cm_ck
    CHECK (
      height_cm IS NULL
      OR height_cm > 0
    ),
  CONSTRAINT facts_not_self_superseded_ck CHECK (supersedes IS NULL OR supersedes <> id),
  CONSTRAINT facts_client_id_id_uq UNIQUE (client_id, id),
  CONSTRAINT facts_supersedes_fk
    FOREIGN KEY (client_id, supersedes)
    REFERENCES match.facts(client_id, id) ON DELETE NO ACTION
);

CREATE UNIQUE INDEX facts_current_client_uq
  ON match.facts (client_id) WHERE superseded_at IS NULL;
CREATE INDEX facts_client_id_idx ON match.facts (client_id);

CREATE INDEX facts_current_location_gix
  ON match.facts USING GIST (location)
  WHERE superseded_at IS NULL AND location IS NOT NULL;

-- Both criteria tables have identical columns and constraints. Requirements
-- are hard eligibility filters; preferences guide compatibility. NULL means
-- unknown, not an explicit no-preference answer. Numeric criteria use ranges;
-- enum criteria use sets. Final matching/readiness rules remain application policy.

-- ============================================================================
-- Client requirements: hard eligibility criteria.
-- ============================================================================
CREATE TABLE match.requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id text NOT NULL REFERENCES match.clients(id) ON DELETE NO ACTION,
  created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  superseded_at timestamp,
  supersedes uuid UNIQUE,
  reason text NOT NULL CHECK (length(reason) > 0),
  from_transcript uuid[] NOT NULL
    CHECK (cardinality(from_transcript) > 0 AND array_position(from_transcript, NULL) IS NULL),
  -- --------------------------------------------------------------------------
  -- Necessary dimensions
  -- --------------------------------------------------------------------------

  birth_year int4range,
  sex sex[],
  gender gender[],
  -- Stored in kilometers; multiply by 1000 for geography distance queries.
  max_distance_km integer,
  relationship_status relationship_status[],
  relationship_model relationship_model[],
  relationship_goal relationship_goal[],
  number_of_children int4range,
  -- Candidate fact is itself a range; matching should normally use range
  -- overlap rather than scalar containment.
  more_children_wanted int4range,
  -- --------------------------------------------------------------------------
  -- Helpful dimensions
  -- --------------------------------------------------------------------------

  height_cm int4range,
  build body_build[],
  smoking smoking_level[],
  alcohol alcohol_use[],
  recreational_drug_use recreational_drug_use[],
  religion religion[],
  religious_observance religious_observance[],
  languages language_code[],
  education_level education_level[],
  employment_status employment_status[],
  marriage_goal marriage_goal[],
  cohabitation_goal cohabitation_goal[],
  willingness_to_relocate relocation_scope[],
  -- --------------------------------------------------------------------------
  -- Optional dimensions
  -- --------------------------------------------------------------------------

  exercise_frequency exercise_frequency[],
  diet diet[],
  pets pet_kind[],
  living_with_children living_with_children[],
  caregiving_responsibilities caregiving_responsibility[],
  work_schedule work_schedule[],
  housing_status housing_status[],
  income_band income_band[],
  financial_position financial_position[],
  mobility mobility[],

  CONSTRAINT requirements_birth_year_ck
    CHECK (
      birth_year IS NULL
      OR NOT isempty(birth_year)
    ),
  CONSTRAINT requirements_max_distance_km_ck
    CHECK (
      max_distance_km IS NULL
      OR max_distance_km >= 0
    ),
  CONSTRAINT requirements_number_of_children_ck
    CHECK (
      number_of_children IS NULL
      OR (
        NOT isempty(number_of_children)
        AND (
          lower_inf(number_of_children)
          OR lower(number_of_children) >= 0
        )
      )
    ),
  CONSTRAINT requirements_more_children_wanted_ck
    CHECK (
      more_children_wanted IS NULL
      OR (
        NOT isempty(more_children_wanted)
        AND (
          lower_inf(more_children_wanted)
          OR lower(more_children_wanted) >= 0
        )
      )
    ),
  CONSTRAINT requirements_height_cm_ck
    CHECK (
      height_cm IS NULL
      OR (
        NOT isempty(height_cm)
        AND (
          lower_inf(height_cm)
          OR lower(height_cm) > 0
        )
      )
    ),
  CONSTRAINT requirements_not_self_superseded_ck CHECK (supersedes IS NULL OR supersedes <> id),
  CONSTRAINT requirements_client_id_id_uq UNIQUE (client_id, id),
  CONSTRAINT requirements_supersedes_fk
    FOREIGN KEY (client_id, supersedes)
    REFERENCES match.requirements(client_id, id) ON DELETE NO ACTION
);

CREATE UNIQUE INDEX requirements_current_client_uq
  ON match.requirements (client_id) WHERE superseded_at IS NULL;
CREATE INDEX requirements_client_id_idx ON match.requirements (client_id);

-- ============================================================================
-- Client preferences: soft compatibility criteria.
-- ============================================================================
CREATE TABLE match.preferences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id text NOT NULL REFERENCES match.clients(id) ON DELETE NO ACTION,
  created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  superseded_at timestamp,
  supersedes uuid UNIQUE,
  reason text NOT NULL CHECK (length(reason) > 0),
  from_transcript uuid[] NOT NULL
    CHECK (cardinality(from_transcript) > 0 AND array_position(from_transcript, NULL) IS NULL),
  -- --------------------------------------------------------------------------
  -- Necessary dimensions
  -- --------------------------------------------------------------------------

  birth_year int4range,
  sex sex[],
  gender gender[],
  -- Stored in kilometers; multiply by 1000 for geography distance queries.
  max_distance_km integer,
  relationship_status relationship_status[],
  relationship_model relationship_model[],
  relationship_goal relationship_goal[],
  number_of_children int4range,
  -- Candidate fact is itself a range; matching should normally use range
  -- overlap rather than scalar containment.
  more_children_wanted int4range,
  -- --------------------------------------------------------------------------
  -- Helpful dimensions
  -- --------------------------------------------------------------------------

  height_cm int4range,
  build body_build[],
  smoking smoking_level[],
  alcohol alcohol_use[],
  recreational_drug_use recreational_drug_use[],
  religion religion[],
  religious_observance religious_observance[],
  languages language_code[],
  education_level education_level[],
  employment_status employment_status[],
  marriage_goal marriage_goal[],
  cohabitation_goal cohabitation_goal[],
  willingness_to_relocate relocation_scope[],
  -- --------------------------------------------------------------------------
  -- Optional dimensions
  -- --------------------------------------------------------------------------

  exercise_frequency exercise_frequency[],
  diet diet[],
  pets pet_kind[],
  living_with_children living_with_children[],
  caregiving_responsibilities caregiving_responsibility[],
  work_schedule work_schedule[],
  housing_status housing_status[],
  income_band income_band[],
  financial_position financial_position[],
  mobility mobility[],

  CONSTRAINT preferences_birth_year_ck
    CHECK (
      birth_year IS NULL
      OR NOT isempty(birth_year)
    ),
  CONSTRAINT preferences_max_distance_km_ck
    CHECK (
      max_distance_km IS NULL
      OR max_distance_km >= 0
    ),
  CONSTRAINT preferences_number_of_children_ck
    CHECK (
      number_of_children IS NULL
      OR (
        NOT isempty(number_of_children)
        AND (
          lower_inf(number_of_children)
          OR lower(number_of_children) >= 0
        )
      )
    ),
  CONSTRAINT preferences_more_children_wanted_ck
    CHECK (
      more_children_wanted IS NULL
      OR (
        NOT isempty(more_children_wanted)
        AND (
          lower_inf(more_children_wanted)
          OR lower(more_children_wanted) >= 0
        )
      )
    ),
  CONSTRAINT preferences_height_cm_ck
    CHECK (
      height_cm IS NULL
      OR (
        NOT isempty(height_cm)
        AND (
          lower_inf(height_cm)
          OR lower(height_cm) > 0
        )
      )
    ),
  CONSTRAINT preferences_not_self_superseded_ck CHECK (supersedes IS NULL OR supersedes <> id),
  CONSTRAINT preferences_client_id_id_uq UNIQUE (client_id, id),
  CONSTRAINT preferences_supersedes_fk
    FOREIGN KEY (client_id, supersedes)
    REFERENCES match.preferences(client_id, id) ON DELETE NO ACTION
);

CREATE UNIQUE INDEX preferences_current_client_uq
  ON match.preferences (client_id) WHERE superseded_at IS NULL;
CREATE INDEX preferences_client_id_idx ON match.preferences (client_id);

-- ============================================================================
-- Consultant Notes: available to the client's own Consultant.
-- ============================================================================
CREATE TABLE match.consultant_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id text NOT NULL REFERENCES match.clients(id) ON DELETE NO ACTION,
  created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  superseded_at timestamp,
  supersedes uuid UNIQUE,
  reason text NOT NULL CHECK (length(reason) > 0),
  from_transcript uuid[] NOT NULL
    CHECK (cardinality(from_transcript) > 0 AND array_position(from_transcript, NULL) IS NULL),
  notes text NOT NULL,
  CONSTRAINT consultant_notes_not_self_superseded_ck CHECK (supersedes IS NULL OR supersedes <> id),
  CONSTRAINT consultant_notes_client_id_id_uq UNIQUE (client_id, id),
  CONSTRAINT consultant_notes_supersedes_fk
    FOREIGN KEY (client_id, supersedes)
    REFERENCES match.consultant_notes(client_id, id) ON DELETE NO ACTION
);

CREATE UNIQUE INDEX consultant_notes_current_client_uq
  ON match.consultant_notes (client_id) WHERE superseded_at IS NULL;
CREATE INDEX consultant_notes_client_id_idx ON match.consultant_notes (client_id);

-- ============================================================================
-- Matcher Notes: private to the Matcher, apart from the Summarizer.
-- ============================================================================
CREATE TABLE match.matcher_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id text NOT NULL REFERENCES match.clients(id) ON DELETE NO ACTION,
  created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  superseded_at timestamp,
  supersedes uuid UNIQUE,
  reason text NOT NULL CHECK (length(reason) > 0),
  from_transcript uuid[] NOT NULL
    CHECK (cardinality(from_transcript) > 0 AND array_position(from_transcript, NULL) IS NULL),
  notes text NOT NULL,
  CONSTRAINT matcher_notes_not_self_superseded_ck CHECK (supersedes IS NULL OR supersedes <> id),
  CONSTRAINT matcher_notes_client_id_id_uq UNIQUE (client_id, id),
  CONSTRAINT matcher_notes_supersedes_fk
    FOREIGN KEY (client_id, supersedes)
    REFERENCES match.matcher_notes(client_id, id) ON DELETE NO ACTION
);

CREATE UNIQUE INDEX matcher_notes_current_client_uq
  ON match.matcher_notes (client_id) WHERE superseded_at IS NULL;
CREATE INDEX matcher_notes_client_id_idx ON match.matcher_notes (client_id);

-- ============================================================================
-- Public Notes: other authorized Consultants may disclose these to their clients.
-- Public does not mean Internet-public; Match lifecycle visibility still applies.
-- ============================================================================
CREATE TABLE match.public_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id text NOT NULL REFERENCES match.clients(id) ON DELETE NO ACTION,
  created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  superseded_at timestamp,
  supersedes uuid UNIQUE,
  reason text NOT NULL CHECK (length(reason) > 0),
  from_transcript uuid[] NOT NULL
    CHECK (cardinality(from_transcript) > 0 AND array_position(from_transcript, NULL) IS NULL),
  notes text NOT NULL,
  CONSTRAINT public_notes_not_self_superseded_ck CHECK (supersedes IS NULL OR supersedes <> id),
  CONSTRAINT public_notes_client_id_id_uq UNIQUE (client_id, id),
  CONSTRAINT public_notes_supersedes_fk
    FOREIGN KEY (client_id, supersedes)
    REFERENCES match.public_notes(client_id, id) ON DELETE NO ACTION
);

CREATE UNIQUE INDEX public_notes_current_client_uq
  ON match.public_notes (client_id) WHERE superseded_at IS NULL;
CREATE INDEX public_notes_client_id_idx ON match.public_notes (client_id);

RESET search_path;

