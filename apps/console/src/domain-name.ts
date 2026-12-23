/** The rule for a Domain's name, for every form that asks for one, and what to say when refused. */
import { domainName } from "@haku/contract/domains";
import { Schema } from "effect";

/** Whether the management API may take this as a Domain's name. It has the last word. */
export const isDomainName = Schema.is(domainName);

/** What to do about a name it refuses. */
export const domainNameMistake = "Enter a domain name, such as example.com.";

/** What to say about a name that is taken. It never says by whom. */
export const domainInUse = "This domain is already in use on this server. Enter another one.";
