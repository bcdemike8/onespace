"use client";

/**
 * A <select> inside a form that posts the moment the value changes.
 *
 * Keyed on `defaultValue`, so it's drawn afresh whenever the saved value
 * changes - by this menu or by some other route, such as ticking a task's
 * done box, which sets its status. Without the key the menu kept whatever it
 * first loaded with: a mounted select ignores a new defaultValue, and React
 * resets an action form's fields after it submits, so the status read "To do"
 * beside a ticked box, and even snapped back to "To do" right after you
 * picked "Done". (A controlled select doesn't help: that reset moves the
 * menu without React noticing.)
 */
export function AutoSubmitSelect({
  name,
  defaultValue,
  options,
  ariaLabel,
  className = "input",
}: {
  name: string;
  defaultValue: string;
  options: { value: string; label: string }[];
  ariaLabel: string;
  className?: string;
}) {
  return (
    <select
      key={defaultValue}
      name={name}
      aria-label={ariaLabel}
      defaultValue={defaultValue}
      className={className}
      onChange={(e) => e.currentTarget.form?.requestSubmit()}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
