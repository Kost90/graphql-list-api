import { describe, expect, it } from "vitest";
import {
  moveTaskInputSchema,
  titleSchema,
  updateTaskInputSchema,
} from "../../src/schema/validations.js";
import { LIST_B, TASK_ID } from "../helpers/fixtures.js";

describe("titleSchema", () => {
  it("trims surrounding whitespace", () => {
    expect(titleSchema.parse("  Buy milk  ")).toBe("Buy milk");
  });

  it.each([
    ["an empty string", ""],
    ["only whitespace", "   "],
    ["more than 200 characters", "a".repeat(201)],
  ])("rejects %s", (_label, title) => {
    expect(titleSchema.safeParse(title).success).toBe(false);
  });

  it("accepts exactly 200 characters", () => {
    expect(titleSchema.safeParse("a".repeat(200)).success).toBe(true);
  });
});

describe("moveTaskInputSchema", () => {
  it("accepts a move within the same list (taskListId omitted or null)", () => {
    expect(moveTaskInputSchema.safeParse({ id: TASK_ID, position: 0 }).success).toBe(true);
    expect(
      moveTaskInputSchema.safeParse({ id: TASK_ID, taskListId: null, position: 0 }).success,
    ).toBe(true);
  });

  it("accepts a move into another list", () => {
    const result = moveTaskInputSchema.safeParse({ id: TASK_ID, taskListId: LIST_B, position: 3 });

    expect(result.success).toBe(true);
  });

  it.each([
    ["negative", -1],
    ["fractional", 1.5],
    ["NaN", Number.NaN],
  ])("rejects a %s position", (_label, position) => {
    const result = moveTaskInputSchema.safeParse({ id: TASK_ID, position });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([["position"]]);
  });

  it.each([
    ["id", { id: "not-a-uuid", position: 0 }],
    ["taskListId", { id: TASK_ID, taskListId: "123", position: 0 }],
  ])("rejects a non-UUID %s", (field, input) => {
    const result = moveTaskInputSchema.safeParse(input);

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([[field]]);
  });
});

describe("updateTaskInputSchema", () => {
  it("accepts a title-only update", () => {
    const result = updateTaskInputSchema.safeParse({ id: TASK_ID, title: "New title" });

    expect(result.success).toBe(true);
  });

  it("treats completed: false as a provided field", () => {
    const result = updateTaskInputSchema.safeParse({ id: TASK_ID, completed: false });

    expect(result.success).toBe(true);
  });

  it.each([
    ["omitted", { id: TASK_ID }],
    ["null", { id: TASK_ID, title: null, completed: null }],
  ])("rejects an update where title and completed are both %s", (_label, input) => {
    const result = updateTaskInputSchema.safeParse(input);

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(
      "At least one field (title or completed) must be provided",
    );
  });

  it("rejects a whitespace-only title instead of storing an empty one", () => {
    const result = updateTaskInputSchema.safeParse({ id: TASK_ID, title: "   " });

    expect(result.success).toBe(false);
  });
});
