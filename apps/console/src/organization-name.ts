/** The rule for an Organization's name, for every form that asks for one. */
import { organizationName } from "@haku/contract/organizations";
import { Schema } from "effect";

/** Whether the management API takes this as an Organization's name. */
export const isOrganizationName = Schema.is(organizationName);

/** What to do about a name it refuses. */
export const organizationNameMistake =
  "Enter a name for the organization, in up to 200 characters.";
