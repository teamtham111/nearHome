// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { floorTones, LaundryBlocks, type Block, type Floor } from "./blocks";
import { priorityResult, PriorityResults } from "./priority-results";

const blocks: Block[] = [
  { id: "a", name: "470 Segar Road", type: "4-room", head: null },
  { id: "b", name: "206 Serangoon Central", type: "3-room", head: null },
];
const floor = (values: Array<number | null>, extra: Partial<Floor> = {}): Floor => ({
  key: "space", label: "Space", priority: "SPACE", rank: 0, text: values.map((value) => (value === null ? "Not available" : `${value} sqm`)),
  note: values.map(() => null), score: values, values, higherIsBetter: true, ...extra,
});

afterEach(cleanup);

describe("floorTones", () => {
  it("marks the best and the weakest flat, and leaves the middle grey", () => {
    expect(floorTones(floor([90, 64, 80]))).toEqual(["better", "weaker", "even"]);
    expect(floorTones(floor([90, 64], { higherIsBetter: false }))).toEqual(["weaker", "better"]);
  });
});

describe("priorityResult", () => {
  it("says whether the best match wins or loses the priority", () => {
    expect(priorityResult(floor([90, 64]), blocks, 0)).toMatchObject({ tone: "won", winner: 0, text: "470 Segar Road wins" });
    expect(priorityResult(floor([90, 64]), blocks, 1)).toMatchObject({ tone: "lost", winner: 0, text: "Loses to 470 Segar Road" });
  });

  it("claims nothing for a tie or a missing result", () => {
    expect(priorityResult(floor([90, 90]), blocks, 0)).toMatchObject({ winner: -1, text: "No clear winner" });
    expect(priorityResult(floor([90, null]), blocks, 0)).toMatchObject({ winner: -1, text: "Some results are missing" });
    expect(priorityResult(undefined, blocks, 0).winner).toBe(-1);
  });
});

describe("LaundryBlocks", () => {
  it("puts the sign and the legend on the best match only", () => {
    render(<LaundryBlocks blocks={blocks} floors={[floor([90, 64])]} best={0} />);
    expect(screen.getAllByText("Best match")).toHaveLength(1);
    expect(screen.getByText("Each laundry shirt is 1 point out of 10.")).toBeTruthy();
    cleanup();
    render(<LaundryBlocks blocks={blocks} floors={[floor([90, 64])]} best={-1} />);
    expect(screen.queryByText("Best match")).toBeNull();
  });

  it("hangs one shirt for each point, and none without a score", () => {
    const { container } = render(<LaundryBlocks blocks={blocks} floors={[floor([70, null])]} best={0} />);
    const poles = container.querySelectorAll(".ld-pole");
    expect(poles).toHaveLength(1);
    expect(poles[0].getAttribute("aria-label")).toBe("7 out of 10");
  });
});

describe("PriorityResults", () => {
  it("changes nothing until the new priorities are confirmed", () => {
    const onPick = vi.fn();
    render(<PriorityResults blocks={blocks} floors={[floor([90, 64])]} best={0} choice={{ chosen: ["SPACE"], all: ["SPACE", "LEASE"], names: { SPACE: "Space", LEASE: "Remaining lease" }, onPick }} />);
    fireEvent.click(screen.getByRole("button", { name: "Change priorities" }));
    fireEvent.click(screen.getByRole("button", { name: /Remaining lease/ }));
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use these" }));
    expect(onPick).toHaveBeenCalledWith(["SPACE", "LEASE"]);
  });
});
