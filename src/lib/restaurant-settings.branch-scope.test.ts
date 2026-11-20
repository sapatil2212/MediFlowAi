/**
 * restaurant-settings.branch-scope.test.ts
 *
 * A branch (sub-location) has its own Restaurant Profile, Operating Hours and
 * Booking Rules. A new branch starts empty (no profile, every day closed,
 * default rules) and never reads or writes the main restaurant's values.
 */
import { describe, expect, it, vi } from "vitest";

import { resolveFeatureAccess, type AccountContext } from "./feature-access";
import { DEFAULT_SETTINGS, type ServiceSettings } from "./restaurant-availability";
import {
  normaliseRestaurantProfile,
  type DayHours,
  type RestaurantProfile,
} from "./restaurant-settings-model";
import {
  createRestaurantBookingRulesService,
  createRestaurantOperatingHoursService,
  createRestaurantProfileService,
  type AuthenticatedRestaurantSettingsContext,
} from "./restaurant-settings";
import type { StoredRestaurantHours, StoredRestaurantProfile } from "./restaurant-settings.server";

const TENANT = "tenant-a";
const BRANCH = "branch-1";

/** An operate-level context scoped to the main restaurant (null) or a branch. */
function contextFor(locationId: string | null): AuthenticatedRestaurantSettingsContext {
  const role = locationId ? "location" : "admin";
  const accountId = locationId ?? "owner-a";
  const featureContext: AccountContext = {
    role,
    profession: "Restaurant and dining",
    subscriptionPlan: "Premium",
    subscriptionStatus: "Active",
    subscriptionExpiresAt: "2027-01-01T00:00:00.000Z",
    isActive: true,
    now: new Date("2026-04-01T00:00:00.000Z"),
  };
  return {
    session: { id: accountId, tenantId: TENANT, role, subscriptionPlan: "Premium", locationId },
    accountId,
    tenantId: TENANT,
    role,
    featureContext,
    access: resolveFeatureAccess(featureContext),
    scope: { tenantId: TENANT, locationId },
  } as AuthenticatedRestaurantSettingsContext;
}

const MAIN_PROFILE: StoredRestaurantProfile = {
  id: "profile-main",
  tenantId: TENANT,
  ...normaliseRestaurantProfile({
    restaurantName: "Main Kitchen",
    address: "1 Main Road",
    contactNumber: "+91 90000 00000",
  }),
};

const MAIN_HOURS: StoredRestaurantHours[] = Array.from({ length: 7 }, (_, dayOfWeek) => ({
  id: `main-${dayOfWeek}`,
  tenantId: TENANT,
  dayOfWeek,
  openTime: "09:00",
  closeTime: "23:00",
  isClosed: false,
}));

function profileDeps(locationId: string | null) {
  const branchRows = new Map<string, StoredRestaurantProfile>();
  return {
    resolveContext: vi.fn(async () => contextFor(locationId)),
    getTenantProfile: vi.fn(async () => ({ ...MAIN_PROFILE })),
    getAccountSecurity: vi.fn(async () => null),
    saveProfile: vi.fn(async (_tenantId: string, profile: RestaurantProfile) => ({
      ...MAIN_PROFILE,
      ...profile,
    })),
    getOnboardingProfile: vi.fn(async () => ({ restaurantName: "Signup Name" })),
    getBranchProfile: vi.fn(async (_tenantId: string, id: string) => branchRows.get(id) ?? null),
    saveBranchProfile: vi.fn(async (tenantId: string, id: string, profile: RestaurantProfile) => {
      const stored = { id: `branch-profile-${id}`, tenantId, ...profile };
      branchRows.set(id, stored);
      return stored;
    }),
  };
}

describe("branch Restaurant Profile", () => {
  it("starts empty for a new branch and never shows the main or signup profile", async () => {
    const deps = profileDeps(BRANCH);
    const view = await createRestaurantProfileService(deps).read({});

    expect(deps.getBranchProfile).toHaveBeenCalledWith(TENANT, BRANCH);
    expect(deps.getTenantProfile).not.toHaveBeenCalled();
    expect(deps.getOnboardingProfile).not.toHaveBeenCalled();
    // The branch's booking link preselects the branch on the public page.
    expect(view.bookingPath).toBe(`/book/${TENANT}?branch=${BRANCH}`);
    expect(view.profile.restaurantName).toBe("");
    expect(view.profile.address).toBe("");
    expect(view.profile.contactNumber).toBe("");
  });

  it("saves to the branch's own row and leaves the main profile untouched", async () => {
    const deps = profileDeps(BRANCH);
    const service = createRestaurantProfileService(deps);
    const saved = await service.save({
      profile: normaliseRestaurantProfile({
        restaurantName: "Warje Branch",
        address: "Ridhi sadan apartment",
      }),
    });

    expect(deps.saveBranchProfile).toHaveBeenCalledTimes(1);
    expect(deps.saveBranchProfile.mock.calls[0][1]).toBe(BRANCH);
    expect(deps.saveProfile).not.toHaveBeenCalled();
    expect(saved.profile.restaurantName).toBe("Warje Branch");

    // Reading again returns the branch's own values.
    const reread = await service.read({});
    expect(reread.profile.restaurantName).toBe("Warje Branch");
  });

  it("keeps the main restaurant reading and saving its own profile", async () => {
    const deps = profileDeps(null);
    const service = createRestaurantProfileService(deps);
    const view = await service.read({});
    expect(view.profile.restaurantName).toBe("Main Kitchen");
    expect(deps.getBranchProfile).not.toHaveBeenCalled();

    await service.save({
      profile: normaliseRestaurantProfile({ restaurantName: "Main Kitchen 2" }),
    });
    expect(deps.saveProfile).toHaveBeenCalledTimes(1);
    expect(deps.saveBranchProfile).not.toHaveBeenCalled();
  });
});

describe("branch Operating Hours", () => {
  function hoursDeps(locationId: string | null) {
    return {
      resolveContext: vi.fn(async () => contextFor(locationId)),
      // Only the main restaurant has stored hours.
      getTenantHours: vi.fn(async (_tenantId: string, loc?: string | null) =>
        loc ? [] : MAIN_HOURS.map((h) => ({ ...h })),
      ),
      replaceTenantHours: vi.fn(
        async (_tenantId: string, _days: readonly DayHours[], _loc?: string | null) => {},
      ),
    };
  }

  it("shows every day closed for a new branch instead of the main restaurant's hours", async () => {
    const deps = hoursDeps(BRANCH);
    const view = await createRestaurantOperatingHoursService(deps).read({});

    expect(deps.getTenantHours).toHaveBeenCalledWith(TENANT, BRANCH);
    expect(view.days).toHaveLength(7);
    expect(view.days.every((d) => d.isClosed)).toBe(true);
  });

  it("saves the branch's hours under the branch", async () => {
    const deps = hoursDeps(BRANCH);
    const days: DayHours[] = Array.from({ length: 7 }, (_, dayOfWeek) => ({
      dayOfWeek,
      openTime: "11:00",
      closeTime: "22:00",
      isClosed: dayOfWeek === 1,
    }));
    const result = await createRestaurantOperatingHoursService(deps).save({ days });

    expect(result.status).toBe("saved");
    expect(deps.replaceTenantHours).toHaveBeenCalledTimes(1);
    expect(deps.replaceTenantHours.mock.calls[0][2]).toBe(BRANCH);
  });

  it("keeps the main restaurant on its own hours", async () => {
    const deps = hoursDeps(null);
    const view = await createRestaurantOperatingHoursService(deps).read({});
    expect(deps.getTenantHours).toHaveBeenCalledWith(TENANT, null);
    expect(view.days.every((d) => !d.isClosed)).toBe(true);
  });
});

describe("branch Booking Rules", () => {
  const MAIN_RULES: ServiceSettings = { ...DEFAULT_SETTINGS, slotInterval: 45, maxPartySize: 20 };

  function rulesDeps(locationId: string | null) {
    return {
      resolveContext: vi.fn(async () => contextFor(locationId)),
      // A branch without its own row resolves to the documented defaults.
      getRules: vi.fn(async (_tenantId: string, loc: string | null) =>
        loc ? { ...DEFAULT_SETTINGS } : { ...MAIN_RULES },
      ),
      saveRules: vi.fn(async (_t: string, _r: ServiceSettings, _loc: string | null) => {}),
    };
  }

  it("reads defaults for a new branch, not the main restaurant's rules", async () => {
    const deps = rulesDeps(BRANCH);
    const view = await createRestaurantBookingRulesService(deps).read({});

    expect(deps.getRules).toHaveBeenCalledWith(TENANT, BRANCH);
    expect(view.settings.slotInterval).toBe(DEFAULT_SETTINGS.slotInterval);
    expect(view.settings.maxPartySize).toBe(DEFAULT_SETTINGS.maxPartySize);
    expect(view.canSave).toBe(true);
  });

  it("saves the branch's rules under the branch", async () => {
    const deps = rulesDeps(BRANCH);
    const rules = { ...DEFAULT_SETTINGS, slotInterval: 15, turnTime: 15, maxPartySize: 8 };
    const result = await createRestaurantBookingRulesService(deps).save({ rules });

    expect(result.settings.slotInterval).toBe(15);
    expect(deps.saveRules).toHaveBeenCalledTimes(1);
    expect(deps.saveRules.mock.calls[0][2]).toBe(BRANCH);
  });

  it("rejects invalid rules without saving", async () => {
    const deps = rulesDeps(BRANCH);
    await expect(
      createRestaurantBookingRulesService(deps).save({
        rules: { ...DEFAULT_SETTINGS, maxPartySize: 0 },
      }),
    ).rejects.toThrow();
    expect(deps.saveRules).not.toHaveBeenCalled();
  });

  it("keeps the main restaurant on its own rules", async () => {
    const deps = rulesDeps(null);
    const view = await createRestaurantBookingRulesService(deps).read({});
    expect(deps.getRules).toHaveBeenCalledWith(TENANT, null);
    expect(view.settings.slotInterval).toBe(45);
  });
});
