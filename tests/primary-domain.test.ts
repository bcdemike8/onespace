import { test } from "node:test";
import assert from "node:assert/strict";
import { addedMessage, primaryFirst } from "@/lib/domains";

const d = (domain: string, iso: string) => ({ domain, createdAt: new Date(iso) });
const names = (r: ReturnType<typeof primaryFirst>) => [
  r.primary?.domain ?? null,
  ...r.others.map((o) => o.domain),
];

test("no domains, no primary", () => {
  assert.deepEqual(primaryFirst("https://acme.com", []), { primary: null, others: [] });
});

test("the website's domain is primary, however it is written", () => {
  const domains = [d("acme.io", "2026-01-01"), d("acme.com", "2026-06-01")];
  for (const site of ["acme.com", "https://www.acme.com/about", "go.acme.com"]) {
    assert.deepEqual(names(primaryFirst(site, domains)), ["acme.com", "acme.io"], site);
  }
});

test("with no website, the first one added is primary", () => {
  const domains = [d("zeta.com", "2026-01-01"), d("alpha.com", "2026-06-01"), d("beta.com", "2026-03-01")];
  assert.deepEqual(names(primaryFirst(null, domains)), ["zeta.com", "alpha.com", "beta.com"]);
});

test("a website on none of them falls back to the first added", () => {
  const domains = [d("pacrimcap.com", "2026-12-01"), d("pacrim.com", "2026-02-01")];
  assert.deepEqual(names(primaryFirst("linkedin.com/company/pacrim", domains)), [
    "pacrim.com",
    "pacrimcap.com",
  ]);
});

test("a lookalike is not a subdomain", () => {
  // notacme.com does not end with ".acme.com".
  const domains = [d("acme.com", "2026-06-01"), d("other.com", "2026-01-01")];
  assert.equal(primaryFirst("notacme.com", domains).primary?.domain, "other.com");
});

test("adding to an account that has a domain says it went alongside", () => {
  assert.equal(
    addedMessage("pacrimcap.com", "Pacific Rim Capital", ["pacrim.com"], false),
    "pacrimcap.com added to Pacific Rim Capital alongside pacrim.com.",
  );
  assert.equal(
    addedMessage("c.com", "Acme", ["a.com", "b.com"], false),
    "c.com added to Acme alongside a.com and b.com.",
  );
  assert.equal(
    addedMessage("e.com", "Acme", ["a.com", "b.com", "c.com", "d.com"], false),
    "e.com added to Acme alongside a.com, b.com and 2 more.",
  );
});

test("an account with no domains, and a new account", () => {
  assert.equal(
    addedMessage("acme.com", "Acme", [], false),
    "acme.com added to Acme - its first email domain.",
  );
  assert.equal(
    addedMessage("acme.com", "Acme", [], true),
    "Acme created, with acme.com as its email domain.",
  );
});
