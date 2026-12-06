import { describe, expect, it } from "vitest";
import { computeMenuPosition } from "./menuPosition";

const WINDOW = { left: 0, top: 0, right: 1000, bottom: 800 };
// A chat pane inset from the window (rail + sidebar + padding/gaps).
const PANE = { left: 340, top: 12, right: 900, bottom: 700 };

describe("computeMenuPosition", () => {
  it("anchors the menu's top-left at the cursor by default", () => {
    expect(computeMenuPosition(200, 150, 240, 320, WINDOW)).toEqual({ x: 200, y: 150 });
  });

  it("flips left of the cursor near the right edge", () => {
    expect(computeMenuPosition(900, 150, 240, 320, WINDOW)).toEqual({ x: 660, y: 150 });
  });

  it("flips above the cursor near the bottom edge", () => {
    expect(computeMenuPosition(200, 700, 240, 320, WINDOW)).toEqual({ x: 200, y: 380 });
  });

  it("flips on both axes in the bottom-right corner", () => {
    expect(computeMenuPosition(950, 750, 240, 320, WINDOW)).toEqual({ x: 710, y: 430 });
  });

  it("clamps inside a pane that starts away from the window origin", () => {
    // Cursor at the pane's left edge: menu stays at the pane edge, not x=340-240.
    expect(computeMenuPosition(345, 100, 240, 320, PANE)).toEqual({ x: 348, y: 100 });
    // Cursor at pane's right edge: flips, still inside the pane.
    expect(computeMenuPosition(880, 100, 240, 320, PANE)).toEqual({ x: 640, y: 100 });
  });

  it("pins to the bounds' top-left when the menu is larger than the bounds", () => {
    const tiny = { left: 100, top: 50, right: 300, bottom: 250 };
    expect(computeMenuPosition(280, 230, 240, 320, tiny)).toEqual({ x: 108, y: 58 });
  });
});
