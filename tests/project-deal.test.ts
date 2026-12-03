import test from "node:test";
import assert from "node:assert/strict";
import {
  dealsToOffer,
  resolveDealLink,
  type DealChoice,
  type DealOnFile,
} from "../src/lib/crm/project-deal";

const choice = (over: Partial<DealChoice>): DealChoice => ({
  id: "d",
  name: "Deal",
  clientId: "acme",
  clientName: "Acme",
  partnerId: null,
  stage: "CLOSED_WON",
  closeDate: "2026-11-01",
  amount: null,
  hoursSold: null,
  ...over,
});

const TODAY = "2026-12-03";

test("with an account picked, every one of its unlinked deals is offered, however old", () => {
  const deals = [
    choice({ id: "old", closeDate: "2021-01-01" }),
    choice({ id: "other", clientId: "globex" }),
    choice({ id: "lost", stage: "CLOSED_LOST" }),
  ];
  assert.deepEqual(
    dealsToOffer(deals, "acme", TODAY).map((d) => d.id),
    ["old"],
  );
});

test("with no account picked, only open deals and recent wins are offered", () => {
  const deals = [
    choice({ id: "recent", closeDate: "2026-10-01" }),
    choice({ id: "stale", closeDate: "2024-01-01" }),
    choice({ id: "open", stage: "PROPOSAL", closeDate: null }),
    choice({ id: "lost", stage: "CLOSED_LOST" }),
  ];
  assert.deepEqual(
    dealsToOffer(deals, "", TODAY).map((d) => d.id),
    ["open", "recent"],
  );
});

test("open deals come first, then the newest wins", () => {
  const deals = [
    choice({ id: "won-old", closeDate: "2026-07-01" }),
    choice({ id: "won-new", closeDate: "2026-11-20" }),
    choice({ id: "open", stage: "CONTRACT", closeDate: "2026-12-15" }),
  ];
  assert.deepEqual(
    dealsToOffer(deals, "acme", TODAY).map((d) => d.id),
    ["open", "won-new", "won-old"],
  );
});

const onFile = (over: Partial<DealOnFile>): DealOnFile => ({
  id: "d",
  name: "Acme Q4",
  clientId: "acme",
  clientName: "Acme",
  partnerId: "outreach",
  stage: "CLOSED_WON",
  projectId: null,
  projectName: null,
  ...over,
});

test("a blank account takes the deal's account, and its partner", () => {
  assert.deepEqual(resolveDealLink(onFile({}), { clientId: null, partnerId: null }), {
    ok: true,
    clientId: "acme",
    partnerId: "outreach",
  });
});

test("a partner picked on the form is kept over the deal's", () => {
  const link = resolveDealLink(onFile({}), { clientId: "acme", partnerId: "salesloft" });
  assert.equal(link.ok && link.partnerId, "salesloft");
});

test("a deal on a different account is refused, not quietly re-filed", () => {
  const link = resolveDealLink(onFile({}), { clientId: "globex", partnerId: null });
  assert.equal(link.ok, false);
  assert.match(!link.ok ? link.error : "", /belongs to Acme/);
});

test("a deal already linked to a project is refused and names it", () => {
  const link = resolveDealLink(
    onFile({ projectId: "p1", projectName: "Acme rollout" }),
    { clientId: "acme", partnerId: null },
  );
  assert.equal(link.ok, false);
  assert.match(!link.ok ? link.error : "", /Acme rollout/);
});

test("a lost deal or a missing one is refused", () => {
  assert.equal(
    resolveDealLink(onFile({ stage: "CLOSED_LOST" }), { clientId: null, partnerId: null }).ok,
    false,
  );
  assert.equal(resolveDealLink(null, { clientId: null, partnerId: null }).ok, false);
});
