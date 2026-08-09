import { describe, expect, it } from "vitest";
import {
  descriptionMatchesGeneralPattern,
  generalRecurringMatchPattern,
  recurringGroupKey,
} from "./recurring-labels";

describe("recurring label normalization", () => {
  it("strips AXA contract / invoice ids from the pattern", () => {
    const a =
      "PRELEVEMENT AXA FRANCE VIE SA I0000737254466-CONTRAT0000008413985334 I0000737254466 ++AX000000000001985337 FR14ZZZ391832";
    const b =
      "PRELEVEMENT AXA FRANCE VIE SA I0000734692325-CONTRAT0000008413985334 I0000734692325 ++AX000000000001985337 FR14ZZZ391832";

    expect(recurringGroupKey(a)).toBe("AXA FRANCE VIE SA");
    expect(recurringGroupKey(b)).toBe("AXA FRANCE VIE SA");
    expect(generalRecurringMatchPattern(recurringGroupKey(a))).toBe(
      "AXA FRANCE VIE SA",
    );
    expect(
      descriptionMatchesGeneralPattern(
        b,
        "AXA FRANCE VIE SA I0000737254466",
      ),
    ).toBe(true);
  });

  it("still groups Free Mobile invoice variants", () => {
    const a =
      "PRELEVEMENT FREE MOBILE fmpmt-8929571848 ++FM-43459881-1 FR07ZZZ591778";
    const b =
      "PRELEVEMENT FREE MOBILE fmpmt-8155768427 ++FM-43459881-1 FR07ZZZ591778";

    expect(recurringGroupKey(a)).toBe(recurringGroupKey(b));
    expect(
      descriptionMatchesGeneralPattern(b, generalRecurringMatchPattern(recurringGroupKey(a))),
    ).toBe(true);
  });
});
