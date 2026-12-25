import { describe, expect, it } from "vitest";
import { DEMO_STEPS } from "./script";
import { demoStateForStep } from "./step-state";

const indexOf = (id: string) => DEMO_STEPS.findIndex((step) => step.id === id);
const fixtures = (id: string) => JSON.parse(demoStateForStep(indexOf(id), 1_000_000).fixtures ?? "null");

describe("demoStateForStep", () => {
  it("starts the walkthrough with nothing filled in", () => {
    expect(demoStateForStep(0)).toEqual({ fixtures: null, form: null, clipboard: null });
  });

  it("fills in the setup answers from every earlier step", () => {
    expect(demoStateForStep(indexOf("schools")).form).toEqual({
      max_budget: 750000,
      main_transport_mode: "BOTH",
      priorities: ["AFFORDABILITY", "SPACE", "PUBLIC_TRANSPORT"],
      important_location: expect.objectContaining({ label: "Work", formatted_address: "Raffles Place, Singapore" }),
    });
    expect(demoStateForStep(indexOf("schools")).fixtures).toBeNull();
  });

  it("has the saved profile and the first copied listing when landing on the paste step", () => {
    const state = demoStateForStep(indexOf("paste-flat-1"));
    expect(state.clipboard).toContain("Blk 214 Bishan Street 23");
    const saved = JSON.parse(state.fixtures ?? "null");
    expect(saved.profile_saved).toBe(true);
    expect(saved.buyer_profile).toMatchObject({
      max_budget: 750000,
      priorities: [{ priority_type: "AFFORDABILITY" }, { priority_type: "SPACE" }, { priority_type: "PUBLIC_TRANSPORT" }],
      schools_matter: true,
      named_schools: ["Ang Mo Kio Primary School"],
    });
    expect(saved.listings).toEqual([]);
  });

  it("adds each flat once it has been confirmed", () => {
    expect(fixtures("confirm-flat-1").listings).toHaveLength(0);
    expect(fixtures("copy-flat-2").listings.map((listing: { listing_id: string }) => listing.listing_id)).toEqual(["demo-flat-1"]);
    expect(fixtures("run").listings).toHaveLength(2);
    expect(demoStateForStep(indexOf("paste-flat-2")).clipboard).toContain("Blk 206 Serangoon Central");
  });

  it("marks the comparison as already prepared on the results steps", () => {
    expect(fixtures("results-loading").job_started).toBe(false);
    expect(fixtures("results-price")).toMatchObject({ job_started: true, job_started_at: 1_000_000 - 60_000 });
  });
});
