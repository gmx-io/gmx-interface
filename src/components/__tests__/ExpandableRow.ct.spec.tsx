import { expect, test } from "@playwright/experimental-ct-react";

import { ExpandableRow } from "../ExpandableRow";

test("clips execution details until the row finishes expanding (TRD-188)", async ({ mount }) => {
  const row = (open: boolean) => (
    <ExpandableRow title="Execution details" open={open} onToggle={() => undefined} contentClassName="details-content">
      Execution fee
    </ExpandableRow>
  );
  const component = await mount(row(false));
  const overflowDuringExpansion = component.evaluate(async (root) => {
    const observed = new Set<string>();
    for (;;) {
      await new Promise(requestAnimationFrame);
      const content = root.querySelector<HTMLElement>(".details-content");
      const panel = content?.parentElement;
      if (!content || !panel) continue;
      if (panel.clientHeight >= content.clientHeight) return [...observed];
      observed.add(getComputedStyle(panel).overflow);
    }
  });
  await component.update(row(true));

  expect(await overflowDuringExpansion).toEqual(["hidden"]);
  await expect(component.getByText("Execution fee").locator("..")).toHaveCSS("overflow", "visible");
});
