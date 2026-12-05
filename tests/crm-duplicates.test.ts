import { test } from "node:test";
import assert from "node:assert/strict";
import {
  duplicatesCsv,
  findDuplicates,
  mergeBlocker,
  nameKey,
  siteKey,
  sourceOf,
  type DupAccount,
} from "@/lib/crm/duplicates";

/**
 * The Possible duplicates report. The matching only has to be good enough to
 * put the right accounts in front of a person; the safety rule has to be
 * exactly right, because getting it wrong is undone by the next Salesforce
 * import - deals on one copy, projects on the other.
 */

const EXPORT = new Date("2026-12-01T00:00:00Z");
const BEFORE = new Date("2026-11-01T00:00:00Z");

let n = 0;
function account(name: string, over: Partial<DupAccount> = {}): DupAccount {
  n++;
  return {
    id: `c${String(n).padStart(3, "0")}`,
    name,
    legalName: null,
    website: null,
    accountType: "CURRENT_CUSTOMER",
    sfdcId: null,
    sfdcSeenAt: null,
    archived: false,
    createdAt: new Date(2026, 0, n),
    domains: [],
    counts: { projects: 0, deals: 0, contacts: 0, mail: 0 },
    ...over,
  };
}
const inSf = (id: string) => ({ sfdcId: id, sfdcSeenAt: EXPORT });
const goneFromSf = (id: string) => ({ sfdcId: id, sfdcSeenAt: BEFORE });

// ------------------------------------------------------------------ matching

test("names that differ by spacing, punctuation and legal words match", () => {
  assert.equal(nameKey("Factory Fix"), "factoryfix");
  assert.equal(nameKey("FactoryFix, LLC"), "factoryfix");
  assert.equal(nameKey("The Acme Company"), "acme");
  assert.equal(nameKey("Acme, Inc."), "acme");
  assert.equal(nameKey("Apollo.io"), "apollo");
  assert.equal(nameKey("Smith & Sons Ltd"), "smithandsons");
  assert.equal(nameKey("Café Société"), "cafesociete");
});

test("the import's (2) suffix is ignored, so the pair it made is found", () => {
  assert.equal(nameKey("Skaled (2)"), nameKey("Skaled"));
});

test("a name that is only a legal word, or too short, matches nothing", () => {
  assert.equal(nameKey("Inc"), "inc");
  assert.equal(nameKey("AB"), null);
  assert.equal(nameKey("--"), null);
});

test("websites reduce to their host", () => {
  assert.equal(siteKey("https://www.Acme.com/about?x=1"), "acme.com");
  assert.equal(siteKey("acme.com"), "acme.com");
  assert.equal(siteKey("http://acme.com:8080"), "acme.com");
  assert.equal(siteKey("n/a"), null);
  assert.equal(siteKey(""), null);
  assert.equal(siteKey(null), null);
});

test("somebody else's site is not a company's", () => {
  assert.equal(siteKey("https://www.linkedin.com/company/acme"), null);
  assert.equal(siteKey("acme.notion.site"), null);
});

// ---------------------------------------------------------------- the source

test("where an account stands against Salesforce", () => {
  assert.equal(sourceOf({ sfdcId: null, sfdcSeenAt: null }, EXPORT), "onespace");
  assert.equal(sourceOf(inSf("001A"), EXPORT), "salesforce");
  assert.equal(sourceOf(goneFromSf("001A"), EXPORT), "gone");
  // Imported before sfdcSeenAt existed and not since: unknown, so still there.
  assert.equal(sourceOf({ sfdcId: "001A", sfdcSeenAt: null }, null), "salesforce");
  // Not seen by the latest whole export.
  assert.equal(sourceOf({ sfdcId: "001A", sfdcSeenAt: null }, EXPORT), "gone");
});

// -------------------------------------------------------------- safety rule

test("an account Salesforce still has is never merged away here", () => {
  const kept = { id: "a", name: "Acme", source: "salesforce" as const };
  const merged = { id: "b", name: "Acme Inc", source: "salesforce" as const };
  assert.match(mergeBlocker(kept, merged)!, /still in Salesforce/);
});

test("a hand-typed account, or one gone from Salesforce, can be merged", () => {
  const kept = { id: "a", name: "Acme", source: "salesforce" as const };
  assert.equal(mergeBlocker(kept, { id: "b", name: "acme", source: "onespace" }), null);
  assert.equal(mergeBlocker(kept, { id: "c", name: "Acme Inc", source: "gone" }), null);
});

test("an account gone from Salesforce isn't the one to keep", () => {
  const kept = { id: "a", name: "Acme", source: "gone" as const };
  assert.match(mergeBlocker(kept, { id: "b", name: "Acme", source: "onespace" })!, /isn't the one to keep/);
});

test("an account isn't merged into itself", () => {
  const a = { id: "a", name: "Acme", source: "onespace" as const };
  assert.match(mergeBlocker(a, a)!, /itself/);
});

// ------------------------------------------------------------------ grouping

test("a hand-typed client and its Salesforce account: ready, keeping Salesforce's", () => {
  const typed = account("Factory Fix", { counts: { projects: 2, deals: 0, contacts: 0, mail: 4 } });
  const sf = account("FactoryFix, LLC", inSf("001FF"));
  const [g] = findDuplicates([typed, sf, account("Unrelated")], EXPORT);

  assert.equal(g.status, "ready");
  assert.equal(g.keep, sf.id);
  assert.deepEqual(
    g.members.map((m) => [m.name, m.status]),
    [
      ["FactoryFix, LLC", "keep"],
      ["Factory Fix", "merge"],
    ],
  );
});

test("two accounts Salesforce still has: merge in Salesforce first", () => {
  const a = account("Skaled", { ...inSf("001S1"), counts: { projects: 0, deals: 3, contacts: 9, mail: 0 } });
  const b = account("Skaled (2)", inSf("001S2"));
  const [g] = findDuplicates([a, b], EXPORT);

  assert.equal(g.status, "salesforce");
  assert.equal(g.keep, a.id, "the one with more attached is suggested");
  assert.equal(g.members[1].status, "salesforce");
  assert.match(g.members[1].blocker!, /still in Salesforce/);
});

test("after Salesforce merges them and the export is re-imported, the leftover is ready", () => {
  const kept = account("Skaled", inSf("001S1"));
  const leftover = account("Skaled (2)", {
    ...goneFromSf("001S2"),
    counts: { projects: 1, deals: 0, contacts: 0, mail: 2 },
  });
  const [g] = findDuplicates([leftover, kept], EXPORT);
  assert.equal(g.status, "ready");
  assert.equal(g.keep, kept.id);
});

test("two Salesforce accounts and a hand-typed one: partly ready", () => {
  const a = account("Muck Rack", inSf("001M1"));
  const b = account("MuckRack Inc", inSf("001M2"));
  const c = account("muckrack");
  const [g] = findDuplicates([a, b, c], EXPORT);

  assert.equal(g.status, "partly");
  assert.deepEqual(
    g.members.map((m) => m.status).sort(),
    ["keep", "merge", "salesforce"],
  );
  assert.equal(g.members.find((m) => m.id === c.id)!.status, "merge");
});

test("a shared website or email domain groups accounts whose names differ", () => {
  const a = account("Globex", { ...inSf("001G"), website: "https://www.globex.com" });
  const b = account("Globex Holdings Group", { domains: ["globex.com"] });
  const [g] = findDuplicates([a, b], EXPORT);
  assert.ok(g);
  assert.deepEqual(g.reasons, ["Same website or email domain: globex.com"]);
});

test("grouping is transitive", () => {
  const a = account("Initech", { website: "initech.com" });
  const b = account("Initech Software", { website: "https://initech.com" });
  const c = account("Initech Software, Inc.");
  const groups = findDuplicates([a, b, c], EXPORT);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].members.length, 3);
});

test("an archived account is not suggested over a live one", () => {
  const old = account("Hooli", { archived: true, counts: { projects: 5, deals: 0, contacts: 0, mail: 0 } });
  const live = account("Hooli Inc");
  const [g] = findDuplicates([old, live], EXPORT);
  assert.equal(g.keep, live.id);
});

test("accounts on their own aren't reported", () => {
  assert.deepEqual(findDuplicates([account("Alpha"), account("Beta")], EXPORT), []);
});

test("ready groups come first", () => {
  const groups = findDuplicates(
    [
      account("Aardvark", inSf("001A1")),
      account("Aardvark Inc", inSf("001A2")),
      account("Zebra", inSf("001Z")),
      account("zebra"),
    ],
    EXPORT,
  );
  assert.deepEqual(
    groups.map((g) => g.status),
    ["ready", "salesforce"],
  );
});

test("the group key is the same whichever account is kept", () => {
  const a = account("Vandelay", { ...inSf("001V"), website: "vandelay.com" });
  const b = account("Vandelay Industries Inc", { domains: ["vandelay.com"] });
  const c = account("Vandelay Industries");
  const [g] = findDuplicates([c, b, a], EXPORT);
  assert.equal(g.members.length, 3);
  assert.equal(g.keep, a.id);
  assert.equal(g.key, [a.id, b.id, c.id].sort()[0]);
});

// ----------------------------------------------------------------------- CSV

test("the CSV has a row per account, with the Salesforce id to look it up by", () => {
  const groups = findDuplicates(
    [account("Factory Fix"), account("FactoryFix, LLC", { ...inSf("001FF"), website: "factoryfix.com, inc" })],
    EXPORT,
  );
  const lines = duplicatesCsv(groups).trim().split("\r\n");
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^Group,Account,Suggested action,Source,Salesforce id/);
  assert.match(lines[1], /^1,"FactoryFix, LLC",Keep,In Salesforce,001FF,Customer,/);
  assert.match(lines[2], /^1,Factory Fix,Can merge in OneSpace now,OneSpace only,,/);
});
