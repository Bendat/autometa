// THROWAWAY spike. The script every document the test opens runs first (`context.addInitScript`). It is serialised by
// Playwright, so it must not use anything from outside its own body.
//
// What it does:
//  - on load, and on every client-side route change, it takes an inventory of the visible interactive elements;
//  - on every trusted click, change, input and submit, it records what was acted on, by accessible role and name, and
//    takes the inventory again (so what a disclosure revealed is counted once it is shown);
//  - it queues both in sessionStorage, which survives a same-origin navigation, until the recorder drains it at the end
//    of the step (an AfterStep hook), where the record can be attributed to the step.
//
// The role and name rules below are a small stand-in for the accessible-name algorithm. A real build would use one
// shared computation for the inventory and the actions (Playwright's own, or dom-accessibility-api); the spike's
// `identity-check` measures how often this stand-in agrees with Playwright's `getByRole`.
export function captureScript(): void {
  const KEY = "__autometaUi";
  const w = window as unknown as { __autometaUiInstalled?: boolean };
  if (w.__autometaUiInstalled) return;
  w.__autometaUiInstalled = true;

  const INTERACTIVE =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], ' +
    '[role="checkbox"], [role="radio"], [role="tab"], [role="menuitem"], [role="switch"], [role="combobox"], ' +
    '[role="textbox"], [role="option"], [tabindex]:not([tabindex="-1"])';

  const squash = (text: string | null | undefined): string => (text ?? "").replace(/\s+/g, " ").trim();

  const roleOf = (el: Element): string | undefined => {
    const explicit = el.getAttribute("role");
    if (explicit) return explicit.split(" ")[0];
    const tag = el.tagName.toLowerCase();
    if (tag === "a") return el.hasAttribute("href") ? "link" : undefined;
    if (tag === "button" || tag === "summary") return "button";
    if (tag === "select") return (el as HTMLSelectElement).multiple ? "listbox" : "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "input") {
      const type = ((el as HTMLInputElement).type || "text").toLowerCase();
      if (["button", "submit", "reset", "image"].includes(type)) return "button";
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "search") return "searchbox";
      if (type === "number") return "spinbutton";
      if (type === "range") return "slider";
      if (type === "password") return "password"; // no ARIA role: Playwright finds these by label, not role
      return "textbox";
    }
    return (el as HTMLElement).tabIndex >= 0 ? "generic" : undefined;
  };

  const labelText = (label: Element): string => {
    const copy = label.cloneNode(true) as Element;
    copy.querySelectorAll("input, select, textarea").forEach((c) => c.remove());
    return squash(copy.textContent);
  };

  const nameOf = (el: Element): string => {
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      return squash(labelledBy.split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" "));
    }
    const aria = el.getAttribute("aria-label");
    if (aria) return squash(aria);
    const tag = el.tagName.toLowerCase();
    if (tag === "input" || tag === "select" || tag === "textarea") {
      const input = el as HTMLInputElement;
      if (["button", "submit", "reset"].includes(input.type)) return squash(input.value);
      const labels = input.labels ? Array.from(input.labels) : [];
      if (labels.length > 0) return squash(labels.map(labelText).join(" "));
      return squash(input.placeholder || input.title);
    }
    return squash((el as HTMLElement).innerText || el.textContent || el.getAttribute("title"));
  };

  // The landmark an element sits in, when it is page furniture shared by many routes (a nav, a header, a footer). Such
  // controls are counted once for the region, not once per route, so the site's chrome does not swamp each route.
  const SHARED: Record<string, string> = { nav: "navigation", header: "banner", footer: "contentinfo" };
  const regionOf = (el: Element): string | undefined => {
    for (let at: Element | null = el.parentElement; at; at = at.parentElement) {
      const role = at.getAttribute("role") ?? SHARED[at.tagName.toLowerCase()];
      if (role && ["navigation", "banner", "contentinfo"].includes(role)) {
        if (role !== "navigation" && at.closest("main, article, section")) return undefined;
        const name = at.getAttribute("aria-label");
        return name ? `${role} "${name}"` : role;
      }
      if (at.tagName === "MAIN") return undefined;
    }
    return undefined;
  };

  const visible = (el: Element): boolean => {
    const check = (el as Element & { checkVisibility?: () => boolean }).checkVisibility;
    return check ? check.call(el) : (el as HTMLElement).offsetParent !== null;
  };

  // Where the page is, as a route: the path, and a hash only when it is a hash route ("#/..."). Never the query.
  const where = (): string => location.pathname + (location.hash.startsWith("#/") ? location.hash : "");

  const describe = (el: Element) => {
    const region = regionOf(el);
    return { role: roleOf(el) ?? "generic", name: nameOf(el), ...(region ? { region } : {}) };
  };

  const inventory = (): { role: string; name: string; region?: string }[] =>
    Array.from(document.querySelectorAll(INTERACTIVE)).filter(visible).map(describe);

  const push = (entry: Record<string, unknown>): void => {
    const queue = JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as unknown[];
    queue.push({ ...entry, at: Date.now() });
    sessionStorage.setItem(KEY, JSON.stringify(queue));
  };

  const view = (how: string): void => push({ t: "view", how, url: where(), title: document.title, elements: inventory() });

  const filled = new WeakSet<Element>();
  const act = (action: string, allowUntrusted = false) => (event: Event) => {
    // Only what the browser was driven to do, never a page's own synthetic events. Except: Playwright's selectOption
    // sets the value and dispatches untrusted input/change events, so a select's change is taken either way.
    if (!event.isTrusted && !allowUntrusted) return;
    const target = event.target instanceof Element ? event.target : undefined;
    const el = target?.closest(INTERACTIVE);
    if (!el) return;
    if (action === "fill") {
      if (filled.has(el)) return; // one fill per field per page, not one per key
      filled.add(el);
    }
    push({ t: "act", action, ...describe(el), url: where(), elements: inventory() });
  };

  document.addEventListener("click", act("click"), true);
  document.addEventListener("input", act("fill"), true);
  document.addEventListener(
    "change",
    (event) => {
      const el = event.target as HTMLInputElement;
      if (el.type === "checkbox" || el.type === "radio") act("check")(event);
      else if (el.tagName === "SELECT") act("select", true)(event);
    },
    true
  );

  // Client-side route changes: the page wraps history, and the view is taken after the app has rendered.
  const later = (how: string) => () => setTimeout(() => view(how), 0);
  for (const method of ["pushState", "replaceState"] as const) {
    const original = history[method].bind(history);
    history[method] = (...args: Parameters<History["pushState"]>) => {
      original(...args);
      later(method)();
    };
  }
  addEventListener("popstate", later("popstate"));
  addEventListener("hashchange", later("hashchange"));
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", () => view("load"));
  else view("load");
}
