import { describe, expect, it } from "vitest";
import {
  duplicatePaymentBlock,
  googleReviewProblem,
  floorAllows,
  filterRestaurantDashboardTabs,
  hearsTableCall,
  hearsStaffRequest,
  pickWaiterForCall,
  computeBill,
  extrasOnBill,
  parseGstLines,
  PUBLIC_ORDER_LIMIT,
  PUBLIC_REQUEST_LIMIT,
  categoryOwnershipError,
  claimQrToken,
  menuLocationMatches,
  noticeRecordMissing,
  takeRateLimit,
} from "./restaurant-ops";

describe("restaurant floor completion rules", () => {
  it("blocks a repeated payment reference and only a fast empty-reference double click", () => {
    expect(duplicatePaymentBlock(null)).toBeNull();
    expect(duplicatePaymentBlock({ reference: "UPI123", ageMs: 60_000 })).toMatch(/reference/);
    expect(duplicatePaymentBlock({ reference: "", ageMs: 5_000 })).toMatch(/just recorded/);
    expect(duplicatePaymentBlock({ reference: "", ageMs: 21_000 })).toBeNull();
  });

  it("warns when the Google review link is missing or not https", () => {
    expect(googleReviewProblem("")).toMatch(/QR Settings/);
    expect(googleReviewProblem("http://maps.google.com")).toMatch(/https/);
    expect(googleReviewProblem("https://g.page/r/abc")).toBeNull();
  });

  it("gives floor logins their own account page and keeps it off the admin sidebar", () => {
    const tabs = ["Overview", "Settings", "My Account", "Staff"];
    expect(filterRestaurantDashboardTabs("admin", tabs)).not.toContain("My Account");
    expect(filterRestaurantDashboardTabs("resto_manager", tabs)).toContain("My Account");
    expect(filterRestaurantDashboardTabs("resto_manager", tabs)).toContain("Settings");
    expect(filterRestaurantDashboardTabs("resto_waiter", ["Overview", "Live Orders", "Requests", "Reviews"])).toEqual([
      "Live Orders",
      "Requests",
    ]);
    expect(filterRestaurantDashboardTabs("resto_floor", tabs)).toContain("My Account");
    expect(floorAllows("resto_manager", "account.self")).toBe(true);
    expect(floorAllows("resto_manager", "sales")).toBe(true);
    expect(floorAllows("resto_manager", "team")).toBe(true);
    expect(floorAllows("admin", "account.self")).toBe(false);
    expect(floorAllows("resto_floor", "orders.write")).toBe(false);
    expect(floorAllows("resto_waiter", "overview")).toBe(false);
    expect(floorAllows("resto_manager", "billing")).toBe(true);
    expect(floorAllows("resto_waiter", "billing")).toBe(false);
    expect(filterRestaurantDashboardTabs("resto_manager", ["Billing Setup", "Sales"])).toEqual([
      "Billing Setup",
      "Sales",
    ]);
  });

  it("rings a table call only for the person covering that table", () => {
    expect(hearsTableCall("", "waiter-1")).toBe(true);
    expect(hearsTableCall(null, "waiter-1")).toBe(true);
    expect(hearsTableCall("waiter-1", "waiter-1")).toBe(true);
    expect(hearsTableCall("waiter-1", "waiter-2")).toBe(false);
    expect(hearsTableCall("waiter-1", "admin-1")).toBe(false);
  });

  it("assigns a waiter call to a free waiter and alerts only that waiter", () => {
    expect(hearsStaffRequest("waiter", "", "waiter-1")).toBe(false);
    expect(hearsStaffRequest("waiter", "waiter-1", "waiter-2")).toBe(false);
    expect(hearsStaffRequest("waiter", "waiter-1", "waiter-1")).toBe(true);
    expect(hearsStaffRequest("water", "", "waiter-1")).toBe(true);
    expect(
      pickWaiterForCall({
        tableWaiterId: "waiter-1",
        waiters: [
          { id: "waiter-1", openCalls: 0 },
          { id: "waiter-2", openCalls: 0 },
        ],
      }),
    ).toBe("waiter-1");
    expect(
      pickWaiterForCall({
        tableWaiterId: "waiter-1",
        waiters: [
          { id: "waiter-1", openCalls: 2 },
          { id: "waiter-2", openCalls: 0 },
        ],
      }),
    ).toBe("waiter-2");
    expect(
      pickWaiterForCall({
        tableWaiterId: "manager-1",
        waiters: [
          { id: "waiter-2", openCalls: 3 },
          { id: "waiter-1", openCalls: 1 },
        ],
      }),
    ).toBe("waiter-1");
    expect(pickWaiterForCall({ tableWaiterId: null, waiters: [] })).toBeNull();
  });

  it("adds named GST lines instead of one tax rate", () => {
    const bill = computeBill({
      subtotalMinor: 20000,
      serviceHundredths: 0,
      taxHundredths: 1800,
      discountMinor: 0,
      taxes: [
        { name: "CGST", hundredths: 250 },
        { name: "SGST", hundredths: 250 },
      ],
    });
    expect(bill.taxLines).toEqual([
      { name: "CGST", minor: 500 },
      { name: "SGST", minor: 500 },
    ]);
    expect(bill.taxMinor).toBe(1000);
    expect(bill.totalMinor).toBe(21000);
    expect(parseGstLines('[{"name":"IGST","hundredths":500}]')).toEqual([
      { name: "IGST", hundredths: 500 },
    ]);
  });
});

describe("restaurant audit fixes", () => {
  it("returns the saved QR token when another caller wins the empty write", async () => {
    let saved: string | null = null;
    const winner = await claimQrToken({
      read: () => saved,
      writeIfEmpty: (proposed) => {
        if (saved) return false;
        saved = proposed;
        return true;
      },
      propose: () => "saved-token",
    });
    const loser = await claimQrToken({
      read: () => saved,
      writeIfEmpty: () => false,
      propose: () => "unsaved-token",
    });
    expect(winner).toBe("saved-token");
    expect(loser).toBe("saved-token");
    expect(loser).not.toBe("unsaved-token");
  });

  it("does not return a token that was never saved", async () => {
    const result = await claimQrToken({
      read: () => null,
      writeIfEmpty: () => false,
      propose: () => "never-saved",
    });
    expect(result).toBeNull();
  });

  it("allows an empty category and refuses a missing or foreign one", () => {
    expect(categoryOwnershipError(null, null, "tenant-a")).toBeNull();
    expect(categoryOwnershipError("cat-1", "tenant-a", "tenant-a")).toBeNull();
    expect(categoryOwnershipError("cat-1", null, "tenant-a")).toMatch(/not on this menu/);
    expect(categoryOwnershipError("cat-1", "tenant-b", "tenant-a")).toMatch(/not on this menu/);
  });

  it("caps guest orders at 6 and guest requests at 20 per table token window", () => {
    let orders: number[] = [];
    for (let n = 0; n < PUBLIC_ORDER_LIMIT.max; n += 1) {
      const decision = takeRateLimit(
        orders,
        1_000,
        PUBLIC_ORDER_LIMIT.max,
        PUBLIC_ORDER_LIMIT.windowMs,
      );
      expect(decision.allowed).toBe(true);
      orders = decision.hits;
    }
    expect(
      takeRateLimit(orders, 1_000, PUBLIC_ORDER_LIMIT.max, PUBLIC_ORDER_LIMIT.windowMs).allowed,
    ).toBe(false);
    expect(
      takeRateLimit(
        orders,
        1_000 + PUBLIC_ORDER_LIMIT.windowMs,
        PUBLIC_ORDER_LIMIT.max,
        PUBLIC_ORDER_LIMIT.windowMs,
      ).allowed,
    ).toBe(true);

    let requests: number[] = [];
    for (let n = 0; n < PUBLIC_REQUEST_LIMIT.max; n += 1) {
      const decision = takeRateLimit(
        requests,
        5_000,
        PUBLIC_REQUEST_LIMIT.max,
        PUBLIC_REQUEST_LIMIT.windowMs,
      );
      expect(decision.allowed).toBe(true);
      requests = decision.hits;
    }
    expect(
      takeRateLimit(requests, 5_000, PUBLIC_REQUEST_LIMIT.max, PUBLIC_REQUEST_LIMIT.windowMs)
        .allowed,
    ).toBe(false);
  });

  it("keeps a branch order on that branch menu and the primary menu on the primary menu", () => {
    expect(menuLocationMatches(null, null)).toBe(true);
    expect(menuLocationMatches("branch-1", "branch-1")).toBe(true);
    expect(menuLocationMatches(null, "branch-1")).toBe(false);
    expect(menuLocationMatches("branch-1", null)).toBe(false);
    expect(menuLocationMatches("branch-1", "branch-2")).toBe(false);
  });

  it("names the desk when a notice record is gone and stays quiet when it is present", () => {
    expect(noticeRecordMissing("order", true)).toBeNull();
    expect(noticeRecordMissing("order", false)).toBe("This order is no longer on this desk");
    expect(noticeRecordMissing("request", false)).toBe("This request is no longer on this desk");
  });

  it("adds menu extras onto a bill with service and named tax, and keeps the discount", () => {
    const next = extrasOnBill({
      subtotalMinor: 20_000,
      serviceMinor: 1_000,
      taxMinor: 1_050,
      discountMinor: 500,
      totalMinor: 21_550,
      paidMinor: 10_000,
      taxLines: [{ name: "CGST", minor: 1_050 }],
      addedSubtotalMinor: 10_000,
      serviceHundredths: 500,
      taxHundredths: 0,
      taxes: [{ name: "CGST", hundredths: 500 }],
    });
    expect(typeof next).not.toBe("string");
    if (typeof next === "string") return;
    expect(next.subtotalMinor).toBe(30_000);
    expect(next.serviceMinor).toBe(1_500);
    expect(next.taxLines).toEqual([{ name: "CGST", minor: 1_575 }]);
    expect(next.discountMinor).toBe(500);
    expect(next.totalMinor).toBe(32_575);
    expect(next.balanceMinor).toBe(22_575);
  });

  it("refuses extras that would price the bill below what is already paid", () => {
    expect(
      extrasOnBill({
        subtotalMinor: 1_000,
        serviceMinor: 0,
        taxMinor: 0,
        discountMinor: 0,
        totalMinor: 1_000,
        paidMinor: 5_000,
        taxLines: [],
        addedSubtotalMinor: 100,
        serviceHundredths: 0,
        taxHundredths: 0,
      }),
    ).toMatch(/already paid/);
  });
});
