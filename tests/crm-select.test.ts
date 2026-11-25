import { test } from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CLEAR } from "@/lib/crm/form";
import { PRESENT_FIELD } from "@/lib/crm/edit";

/**
 * The edit-form dropdown always shows what is stored.
 *
 * Before this, a dropdown whose list didn't contain the stored value - an
 * inactive owner, an archived account - rendered with nothing selected, the
 * browser picked the first option, "— none —", and Save erased the value.
 */

// The test runner compiles JSX the classic way, which needs React in scope.
(globalThis as { React?: typeof React }).React = React;

const render = async (props: Record<string, unknown>) => {
  const { Select } = await import("@/components/crm/FormFields");
  return renderToStaticMarkup(
    React.createElement(Select, { label: "Owner", name: "ownerId", options: [], ...props } as never),
  );
};

test("a stored value missing from the list is still offered, and selected", async () => {
  const html = await render({
    value: "u-former",
    options: [{ value: "u-1", label: "Current Person" }],
    currentLabel: "Former Colleague (former colleague)",
  });
  assert.match(html, /<option value="u-former" selected="">Former Colleague \(former colleague\)<\/option>/);
});

test("a stored picklist value outside the fixed list is shown as itself", async () => {
  const html = await render({
    name: "businessType",
    value: "Renewal - legacy",
    options: [{ value: "New Business", label: "New Business" }],
  });
  assert.match(html, /<option value="Renewal - legacy" selected="">Renewal - legacy \(current value\)<\/option>/);
});

test("“— none —” submits the explicit clear token, never an empty string", async () => {
  const html = await render({ options: [{ value: "u-1", label: "Current Person" }] });
  assert.match(html, new RegExp(`<option value="${CLEAR}" selected="">— none —</option>`));
  assert.doesNotMatch(html, /<option value="">/);
});

test("a value already in the list isn't duplicated", async () => {
  const html = await render({ value: "u-1", options: [{ value: "u-1", label: "Current Person" }] });
  assert.equal(html.match(/value="u-1"/g)?.length, 1);
});

test("a checkbox declares that it was rendered", async () => {
  const { Check } = await import("@/components/crm/FormFields");
  const html = renderToStaticMarkup(
    React.createElement(Check, { label: "Subcontract", name: "subcontract", value: false }),
  );
  assert.match(html, new RegExp(`<input type="hidden" name="${PRESENT_FIELD}" value="subcontract"/>`));
});
