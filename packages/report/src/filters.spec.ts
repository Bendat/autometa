// The Features tab's tag and group/module pickers in the built report app: a real run of
// `examples/modules-examples`, with a project listing whose modules arrive after all the groups.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { manualScheduler, openReport } from "./__tests__/open.js";
import type { ProjectInput } from "./model/project.js";

const PROJECT: ProjectInput = {
  nodes: [
    { id: "root", kind: "root", name: "root" },
    { id: "backoffice", kind: "group", name: "backoffice", title: "Back Office", parent: "root" },
    { id: "brew-buddy", kind: "group", name: "brew-buddy", parent: "root" },
    { id: "brew-buddy/menu", kind: "module", name: "menu", parent: "brew-buddy" },
    { id: "backoffice/orders", kind: "module", name: "orders", title: "Order Desk", parent: "backoffice" },
    { id: "brew-buddy/orders", kind: "module", name: "orders", parent: "brew-buddy" },
    { id: "backoffice/reports", kind: "module", name: "reports", parent: "backoffice" },
    { id: "backoffice/orders/cancellations", kind: "module", name: "cancellations", parent: "backoffice/orders" },
  ],
  features: (
    [
      ["backoffice/orders", "backoffice/orders"],
      ["backoffice/orders/cancellations", "backoffice/orders/cancellations"],
      ["backoffice/reports", "backoffice/reports"],
      ["brew-buddy/menu", "brew-buddy/menu"],
      ["brew-buddy/orders", "brew-buddy/orders"],
    ] as const
  ).map(([folder, node]) => ({
    uri: `src/groups/${folder}/.features/discovery.feature`,
    node,
  })),
};

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "autometa-report-filters-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
let restore = (): void => undefined;
afterEach(() => restore());

/** The Features tab with the filter bar open, and what the report asked to focus. */
async function open() {
  const scheduler = manualScheduler();
  const document = await openReport(
    dir,
    "modules-run",
    "#/features",
    undefined,
    { project: PROJECT },
    scheduler
  );
  const window = document.defaultView as unknown as {
    Event: typeof Event;
    HTMLElement: { prototype: { focus?: () => void } };
  };
  const proto = window.HTMLElement.prototype;
  const own = Object.getOwnPropertyDescriptor(proto, "focus");
  const focused: string[] = [];
  proto.focus = function (this: HTMLElement) {
    focused.push(this.getAttribute("id") ?? "");
  };
  restore = () => {
    if (own) {
      Object.defineProperty(proto, "focus", own);
    } else {
      delete proto.focus;
    }
  };
  const byId = (id: string) => document.getElementById(id) as HTMLElement | null;
  const fire = async (
    target: unknown,
    type: string,
    init: Record<string, unknown> = {}
  ): Promise<Event> => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, init);
    (target as EventTarget).dispatchEvent(event);
    await scheduler.flush();
    return event;
  };
  const click = (id: string) => fire(byId(id), "click");
  await click("filters-toggle");
  const options = (picker: string): HTMLElement[] => [
    ...(document.querySelectorAll(`#${picker}-list [role=option]`) as unknown as HTMLElement[]),
  ];
  return {
    document,
    byId,
    fire,
    click,
    focused,
    options,
    values: (picker: string) =>
      options(picker).map((option) => option.getAttribute("data-value")),
    type: async (picker: string, query: string) => {
      const input = byId(`${picker}-input`) as unknown as HTMLInputElement;
      input.value = query;
      await fire(input, "input");
    },
    key: (picker: string, key: string) =>
      fire(byId(`${picker}-input`), "keydown", { key }),
    active: (picker: string): string | null | undefined => {
      const id = byId(`${picker}-input`)?.getAttribute("aria-activedescendant");
      return id ? byId(id)?.getAttribute("data-value") : undefined;
    },
    rows: (): string =>
      [...(document.querySelectorAll("[role=treeitem]") as unknown as HTMLElement[])]
        .map((row) => row.textContent ?? "")
        .join("\n"),
    count: (): string => document.querySelector(".count")?.textContent ?? "",
  };
}

describe("the group and module picker", () => {
  it("replaces the select, closed until asked", async () => {
    const report = await open();
    expect(report.document.querySelector("#filters select")).toBeNull();
    const trigger = report.byId("nodepick");
    expect(trigger?.getAttribute("aria-expanded")).toBe("false");
    expect(trigger?.getAttribute("aria-haspopup")).toBe("listbox");
    expect(trigger?.textContent).toContain("Any group or module");
    expect(report.byId("nodepick-list")).toBeNull();
  });

  it("opens with the search focused, and lists each module under its own group, by title", async () => {
    const report = await open();
    await report.click("nodepick");
    const input = report.byId("nodepick-input");
    expect(input?.getAttribute("role")).toBe("combobox");
    expect(input?.getAttribute("aria-controls")).toBe("nodepick-list");
    expect(input?.getAttribute("aria-expanded")).toBe("true");
    expect(report.focused.at(-1)).toBe("nodepick-input");
    expect(report.values("nodepick")).toEqual([
      "",
      "backoffice",
      "backoffice/orders",
      "backoffice/orders/cancellations",
      "backoffice/reports",
      "brew-buddy",
      "brew-buddy/menu",
      "brew-buddy/orders",
    ]);
    const text = report.options("nodepick").map((option) => option.textContent);
    expect(text[1]).toContain("Back Office");
    expect(text[1]).toContain("backoffice");
    expect(text[2]).toContain("Order Desk");
    expect(text[2]).toContain("in Back Office");
    expect(report.active("nodepick")).toBe("");
  });

  it("searches by title or id, pointing at the first match and not its context", async () => {
    const report = await open();
    await report.click("nodepick");
    await report.type("nodepick", "desk");
    expect(report.values("nodepick")).toEqual(["backoffice", "backoffice/orders"]);
    expect(report.active("nodepick")).toBe("backoffice/orders");
    await report.type("nodepick", "brew-buddy/o");
    expect(report.values("nodepick")).toEqual(["brew-buddy", "brew-buddy/orders"]);
    await report.type("nodepick", "zzz");
    expect(report.values("nodepick")).toEqual([]);
    expect(report.byId("nodepick-input")?.getAttribute("aria-activedescendant")).toBeFalsy();
    expect(report.document.querySelector(".picker-pop [role=status]")?.textContent).toBe("No matches");
  });

  it("moves with the arrows, filters on Enter, and hands focus back", async () => {
    const report = await open();
    await report.click("nodepick");
    await report.key("nodepick", "ArrowDown");
    await report.key("nodepick", "ArrowDown");
    await report.key("nodepick", "ArrowDown");
    await report.key("nodepick", "ArrowUp");
    expect(report.active("nodepick")).toBe("backoffice/orders");
    const enter = await report.key("nodepick", "Enter");
    expect(enter.defaultPrevented).toBe(true);
    expect(report.byId("nodepick-list")).toBeNull();
    expect(report.focused.at(-1)).toBe("nodepick");
    expect(report.byId("nodepick")?.textContent).toContain("Order Desk");
    expect(report.count()).toContain("2 of 6 scenarios");
    expect(report.rows()).not.toContain("brew-buddy");

    // Opening again points at the filter in use; "Any" lifts it.
    await report.click("nodepick");
    expect(report.active("nodepick")).toBe("backoffice/orders");
    await report.fire(report.options("nodepick")[0], "click");
    expect(report.count()).toBe("");
    expect(report.rows()).toContain("brew-buddy");
  });

  it("closes on Escape and on Tab without changing the filter", async () => {
    const report = await open();
    for (const key of ["Escape", "Tab"]) {
      await report.click("nodepick");
      await report.key("nodepick", "ArrowDown");
      const event = await report.key("nodepick", key);
      // Tab goes on from the trigger, as it would from any control.
      expect(event.defaultPrevented).toBe(key === "Escape");
      expect(report.byId("nodepick-list")).toBeNull();
      expect(report.focused.at(-1)).toBe("nodepick");
      expect(report.count()).toBe("");
    }
  });

  it("opens from the trigger with an arrow key, and closes on a press elsewhere", async () => {
    const report = await open();
    await report.fire(report.byId("nodepick"), "keydown", { key: "ArrowDown" });
    expect(report.byId("nodepick-list")).not.toBeNull();
    await report.fire(report.document.querySelector(".tree"), "pointerdown");
    expect(report.byId("nodepick-list")).toBeNull();
  });
});

describe("the tag picker", () => {
  it("lists each tag with its count, searches, filters, and stops offering what is chosen", async () => {
    const report = await open();
    await report.click("tagpick");
    expect(report.values("tagpick")).toEqual([
      "@owner:brew-team",
      "@owner:orders-team",
      "@owner:finance-team",
    ]);
    expect(report.options("tagpick")[0]?.textContent).toContain("3");
    await report.type("tagpick", "ORDERS");
    expect(report.values("tagpick")).toEqual(["@owner:orders-team"]);
    await report.key("tagpick", "Enter");
    expect(report.focused.at(-1)).toBe("tagpick");
    expect(report.count()).toContain("2 of 6 scenarios");
    await report.click("tagpick");
    expect(report.values("tagpick")).toEqual([
      "@owner:brew-team",
      "@owner:finance-team",
    ]);
    // The chosen tag is still the chip that removes it.
    const chip = report.document.querySelector<HTMLElement>('[title="Remove tag filter"]');
    expect(chip?.textContent).toContain("@owner:orders-team");
  });
});
