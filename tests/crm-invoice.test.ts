import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SENT_BEFORE_ONESPACE,
  invoiceSentText,
  isInvoiced,
  parseMark,
  safeBack,
  withParams,
} from "@/lib/crm/invoice";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const TODAY = new Date(Date.UTC(2026, 10, 30, 18, 45));

test("a deal is invoiced with a sent date or the label, and not otherwise", () => {
  assert.equal(isInvoiced({ invoiceSentAt: null, invoiceSentBeforeOneSpace: false }), false);
  assert.equal(isInvoiced({ invoiceSentAt: TODAY, invoiceSentBeforeOneSpace: false }), true);
  assert.equal(isInvoiced({ invoiceSentAt: null, invoiceSentBeforeOneSpace: true }), true);
});

test("the field reads the date when there is one, the label when there isn't", () => {
  assert.equal(
    invoiceSentText({ invoiceSentAt: null, invoiceSentBeforeOneSpace: true }, iso),
    SENT_BEFORE_ONESPACE,
  );
  assert.equal(
    invoiceSentText({ invoiceSentAt: TODAY, invoiceSentBeforeOneSpace: true }, iso),
    "2026-11-30",
  );
  assert.equal(invoiceSentText({ invoiceSentAt: null, invoiceSentBeforeOneSpace: false }, iso), null);
});

test("Sent before OneSpace sets the label and no date", () => {
  assert.deepEqual(parseMark("before", "2026-10-01", TODAY), {
    invoiceSentAt: null,
    invoiceSentBeforeOneSpace: true,
  });
});

test("Mark sent uses the typed date, or today at midnight when there isn't a real one", () => {
  const typed = parseMark("date", "2026-10-08", TODAY);
  assert.equal(iso(typed.invoiceSentAt!), "2026-10-08");
  assert.equal(typed.invoiceSentBeforeOneSpace, false);

  for (const bad of [null, "", "yesterday", "2026-13-45"]) {
    const m = parseMark("date", bad, TODAY);
    assert.equal(m.invoiceSentAt!.toISOString(), "2026-11-30T00:00:00.000Z", String(bad));
  }
});

test("coming back only goes to the report or a deal page", () => {
  const fallback = "/crm/deals/uninvoiced";
  assert.equal(safeBack("/crm/deals/uninvoiced?since=all", fallback), "/crm/deals/uninvoiced?since=all");
  assert.equal(safeBack("/crm/deals/abc123", fallback), "/crm/deals/abc123");
  for (const bad of [null, "", "https://evil.example", "//evil.example/crm/deals/", "/admin", "/\\evil"]) {
    assert.equal(safeBack(bad, fallback), fallback, String(bad));
  }
});

test("params are added, replaced and removed without disturbing the rest", () => {
  assert.equal(
    withParams("/crm/deals/uninvoiced?since=all&marked=old", { marked: "new", bulk: null }),
    "/crm/deals/uninvoiced?since=all&marked=new",
  );
  assert.equal(withParams("/crm/deals/uninvoiced?confirm=before", { confirm: null }), "/crm/deals/uninvoiced");
});
