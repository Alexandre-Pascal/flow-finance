import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROFILE_SETTINGS,
  normalizeProfileSettings,
} from "./profile-settings";

describe("normalizeProfileSettings", () => {
  it("returns mode A defaults for empty input", () => {
    expect(normalizeProfileSettings({})).toEqual(DEFAULT_PROFILE_SETTINGS);
  });

  it("keeps module toggles and trims keywords", () => {
    const settings = normalizeProfileSettings({
      modules: { savings: false, investments: true },
      payroll: { keyword: "  ACME  ", budgetShiftMonths: 0 },
      trackedPerson: { keyword: "MARTIN CLAIRE", label: " Claire " },
    });

    expect(settings.modules.savings).toBe(false);
    expect(settings.modules.investments).toBe(true);
    expect(settings.modules.payroll).toBe(true);
    expect(settings.payroll.keyword).toBe("ACME");
    expect(settings.payroll.budgetShiftMonths).toBe(0);
    expect(settings.trackedPerson.label).toBe("Claire");
  });
});
