import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useRef, useState } from "preact/hooks";

import { fmtMs, STATUS_LABEL } from "../format.js";
import { STATUSES, type Status } from "../../model/types.js";
import {
  density,
  expanded,
  fNode,
  fStatuses,
  fTags,
  fText,
  filterActive,
  filterIsDefault,
  go,
  hasGroups,
  isNarrow,
  matchSet,
  openFromTree,
  route,
  rows,
  run,
  setTreeMode,
  tagCounts,
  treeMode,
  type Row,
} from "../state.js";
import { MiniBar } from "./bits.js";
import { Icon, StatusMark } from "./icons.js";
import { Marks } from "./Marks.js";

const rowHeight = (): number => (density.value === "compact" ? 26 : 34);
const hashFor = (row: Row): string =>
  row.node.kind === "scenario" ? `#/s/${row.id}` : `#/f/${row.id}`;
const toggle = (id: string): void => {
  const next = new Set(expanded.value);
  if (!next.delete(id)) {
    next.add(id);
  }
  expanded.value = next;
};
const selectedId = (): string | undefined =>
  route.value.scenario ?? route.value.feature;
const isLeaf = (row: Row): boolean => row.node.kind === "scenario";
const KEYWORD: Record<string, string> = {
  group: "Group",
  module: "Module",
  feature: "",
  rule: "Rule",
  outline: "Outline",
  examples: "Examples",
  scenario: "",
};

/** The statuses that make a container say how many of its scenarios are wrong, worst first. */
const WRONG: readonly Status[] = [
  "failed",
  "judge-error",
  "budget-exceeded",
  "inconclusive",
  "held",
  "pending",
];
const wrongIn = (counts: Row["counts"]): number =>
  WRONG.reduce((total, status) => total + counts[status], 0);

export function Toolbar() {
  const current = run.value;
  if (!current) {
    return null;
  }
  const tags = tagCounts.value.slice(0, 40);
  const active =
    fStatuses.value.size + fTags.value.size + (fNode.value ? 1 : 0);
  const nodes = (current.nodes ?? []).filter((node) => node.kind !== "root");
  // The default "passed hidden" filter is told by one line, not an open panel.
  const [open, setOpen] = useState(active > 0 && !filterIsDefault.peek());
  useEffect(() => {
    if (active > 0 && !filterIsDefault.peek()) {
      setOpen(true);
    }
  }, [active > 0]);
  const toggleStatus = (status: Status): void => {
    const next = new Set(fStatuses.value);
    if (!next.delete(status)) {
      next.add(status);
    }
    fStatuses.value = next;
  };
  const clear = (): void => {
    fText.value = "";
    fStatuses.value = new Set();
    fTags.value = new Set();
    fNode.value = null;
  };
  return (
    <div class="toolbar" role="search">
      <div class="searchrow">
        <label class="field">
          <span class="sr">Search scenarios, steps, tags and errors</span>
          <Icon name="search" size={14} />
          <input
            id="q"
            type="search"
            placeholder="Search scenarios, steps, errors"
            value={fText.value}
            onInput={(event) =>
              (fText.value = (event.target as HTMLInputElement).value)
            }
          />
          <kbd aria-hidden="true">/</kbd>
        </label>
        <button
          id="filters-toggle"
          class={`ibtn ${active ? "on" : ""}`}
          aria-expanded={open}
          aria-controls="filters"
          onClick={() => setOpen(!open)}
          title="Filter by status or tag"
        >
          <Icon name="filter" />
          <span class="sr">Filters</span>
          {active > 0 && <span class="dotcount">{active}</span>}
        </button>
      </div>
      {hasGroups.value && (
        <div
          class="seg treemode"
          role="group"
          aria-label="Organise the tree by"
        >
          <button
            aria-pressed={treeMode.value === "nodes"}
            onClick={() => setTreeMode("nodes")}
          >
            Groups and modules
          </button>
          <button
            aria-pressed={treeMode.value === "features"}
            onClick={() => setTreeMode("features")}
          >
            Features
          </button>
        </div>
      )}
      {open && (
        <div id="filters" class="filters">
          <div class="chips" role="group" aria-label="Filter by status">
            {STATUSES.filter((status) => current.totals[status] > 0).map(
              (status) => (
                <button
                  key={status}
                  class="chip"
                  aria-pressed={fStatuses.value.has(status)}
                  onClick={() => toggleStatus(status)}
                >
                  <StatusMark status={status} size={12} label={false} />
                  {STATUS_LABEL[status]}
                  <span class="n">{current.totals[status]}</span>
                </button>
              )
            )}
          </div>
          <div class="chips">
            <label class="sr" for="tagsel">
              Filter by tag
            </label>
            <select
              id="tagsel"
              class="chip"
              value=""
              onChange={(event) => {
                const select = event.target as HTMLSelectElement;
                if (select.value) {
                  fTags.value = new Set([...fTags.value, select.value]);
                }
                select.value = "";
              }}
            >
              <option value="">Add a tag…</option>
              {tags.map(([tag, count]) => (
                <option key={tag} value={tag}>
                  {tag} ({count})
                </option>
              ))}
            </select>
            {hasGroups.value && (
              <>
                <label class="sr" for="nodesel">
                  Filter by group or module
                </label>
                <select
                  id="nodesel"
                  class="chip"
                  value={fNode.value ?? ""}
                  onChange={(event) =>
                    (fNode.value =
                      (event.target as HTMLSelectElement).value || null)
                  }
                >
                  <option value="">Any group or module</option>
                  {nodes.map((node) => (
                    <option key={node.id} value={node.id}>
                      {node.kind === "module"
                        ? `\u00a0\u00a0${node.id}`
                        : node.id}
                    </option>
                  ))}
                </select>
              </>
            )}
            {[...fTags.value].map((tag) => (
              <button
                key={tag}
                class="chip"
                aria-pressed="true"
                title="Remove tag filter"
                onClick={() => {
                  const next = new Set(fTags.value);
                  next.delete(tag);
                  fTags.value = next;
                }}
              >
                {tag} <span aria-hidden="true">×</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div class="count" aria-live="polite">
        {filterIsDefault.value ? (
          <span class="deffilter">
            Showing {matchSet.value?.size ?? 0} not passed ·{" "}
            {
              current.scenarios.filter(
                (scenario) => scenario.done && scenario.status === "passed"
              ).length
            }{" "}
            passed hidden
            <button
              class="linkish"
              onClick={() => (fStatuses.value = new Set())}
            >
              Show all
            </button>
          </span>
        ) : matchSet.value ? (
          <>
            {matchSet.value.size} of {current.scenarios.length} scenarios
            <button class="linkish" onClick={clear}>
              Clear
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}

export function Tree() {
  const list = rows.value;
  const parent = useRef<HTMLDivElement>(null);
  const height = rowHeight();
  const virtual = useVirtualizer({
    count: list.length,
    getScrollElement: () => parent.current,
    estimateSize: () => height,
    overscan: 12,
  });
  useEffect(() => {
    virtual.measure();
  }, [height]);
  // In one column, opening a row leaves the tree, so the arrow keys only point and Enter opens the page of
  // any row (a folder opens and closes with Space, → and ←).
  const [pointed, setPointed] = useState<string>();
  const selected = selectedId() ?? pointed;
  // Updated synchronously on key presses: auto-repeat can outrun the hashchange render.
  const cursor = useRef<string | undefined>(selected);
  cursor.current = selected ?? cursor.current;
  const selectedAt = list.findIndex((row) => row.id === cursor.current);
  // Keep the selected row in view when the route changes.
  useEffect(() => {
    if (selectedAt >= 0) {
      virtual.scrollToIndex(selectedAt, { align: "auto" });
    }
  }, [selected, selectedAt >= 0]);
  // Back from a detail, in one column: focus returns to the row that was opened.
  const shown = selectedId();
  const opened = useRef<string | undefined>(undefined);
  useEffect(() => {
    const id = shown ?? opened.current;
    opened.current = shown;
    if (shown || !id || !isNarrow()) {
      return;
    }
    setPointed(id);
    // A filter may have hidden the row: the tree then takes the focus.
    const row = document.getElementById(`row-${id}`);
    row?.setAttribute("tabindex", "-1");
    (row ?? parent.current)?.focus({ preventScroll: true });
  }, [shown]);
  const move = (to: number): void => {
    const row = list[Math.max(0, Math.min(list.length - 1, to))];
    if (row) {
      cursor.current = row.id;
      if (isNarrow()) {
        // The tree holds the focus while pointing: a focused row would be lost when scrolled away.
        parent.current?.focus({ preventScroll: true });
        setPointed(row.id);
      } else {
        go(hashFor(row));
      }
      virtual.scrollToIndex(list.indexOf(row));
    }
  };
  const onKey = (event: KeyboardEvent): void => {
    const at = list.findIndex((row) => row.id === cursor.current);
    const row = list[at];
    if (event.key === "ArrowDown") {
      event.preventDefault();
      move(at < 0 ? 0 : at + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      move(at - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      move(0);
    } else if (event.key === "End") {
      event.preventDefault();
      move(list.length - 1);
    } else if (event.key === "ArrowRight" && row && !isLeaf(row)) {
      event.preventDefault();
      if (!expanded.value.has(row.id)) {
        toggle(row.id);
      } else {
        move(at + 1);
      }
    } else if (event.key === "ArrowLeft" && row) {
      event.preventDefault();
      if (!isLeaf(row) && expanded.value.has(row.id)) {
        toggle(row.id);
      } else {
        for (let i = at - 1; i >= 0; i -= 1) {
          if ((list[i]?.depth ?? 0) < row.depth) {
            move(i);
            break;
          }
        }
      }
    } else if (event.key === "Enter" && row && isNarrow()) {
      event.preventDefault();
      openFromTree(hashFor(row));
    } else if (
      (event.key === "Enter" || event.key === " ") &&
      row &&
      !isLeaf(row)
    ) {
      event.preventDefault();
      toggle(row.id);
    }
  };
  const items = virtual.getVirtualItems();
  return (
    <div
      class="tree"
      ref={parent}
      tabIndex={0}
      role="tree"
      aria-label="Features and scenarios"
      aria-activedescendant={
        selected && items.some((item) => list[item.index]?.id === selected)
          ? `row-${selected}`
          : undefined
      }
      onKeyDown={onKey}
    >
      <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
        {items.map((item) => {
          const row = list[item.index];
          if (!row) {
            return null;
          }
          const leaf = isLeaf(row);
          const open = filterActive.value || expanded.value.has(row.id);
          const status: Status =
            leaf && row.scenario
              ? row.scenario.done
                ? row.scenario.status
                : "unknown"
              : "unknown";
          const wrong = leaf ? 0 : wrongIn(row.counts);
          const quiet = leaf
            ? status === "passed" || status === "skipped"
            : wrong === 0;
          const worst =
            WRONG.find((candidate) => row.counts[candidate] > 0) ?? "failed";
          return (
            <div
              key={row.id}
              id={`row-${row.id}`}
              class={`trow k-${row.node.kind} ${quiet ? "quiet" : ""}`}
              role="treeitem"
              aria-level={row.depth + 1}
              aria-selected={row.id === selected}
              aria-expanded={leaf ? undefined : open}
              style={{
                top: item.start,
                height,
                paddingLeft: 10 + row.depth * 16,
              }}
              onClick={() => {
                openFromTree(hashFor(row));
                // On a phone the row leaves the list, so it only ever opens a folder: coming back to a
                // folder the tap had closed would lose the reader's place.
                if (!leaf && !(isNarrow() && expanded.value.has(row.id))) {
                  toggle(row.id);
                }
              }}
            >
              <span
                class="chev"
                aria-hidden="true"
                onClick={(event) => {
                  // On a phone the chevron opens and closes a folder without leaving the list.
                  if (!leaf && isNarrow()) {
                    event.stopPropagation();
                    toggle(row.id);
                  }
                }}
              >
                {leaf ? null : <Icon name="chevron" size={12} />}
              </span>
              {leaf ? <StatusMark status={status} size={14} /> : null}
              {KEYWORD[row.node.kind] && (
                <span class="kw">{KEYWORD[row.node.kind]}</span>
              )}
              <span class="nm" title={row.node.name}>
                {row.node.name}
              </span>
              {leaf && row.scenario && (
                <Marks scenario={row.scenario} compact />
              )}
              {!leaf && (
                <span class="hov" aria-hidden="true">
                  {row.node.tags.slice(0, 2).map((tag) => (
                    <span class="tg" key={tag}>
                      {tag}
                    </span>
                  ))}
                  <MiniBar counts={row.counts} total={row.total} />
                  <span class="num">{row.total}</span>
                </span>
              )}
              {!leaf && <span class="sr">, {row.total} scenarios</span>}
              {!leaf && wrong > 0 && (
                <span class="bad" aria-label={`${wrong} not passing`}>
                  <StatusMark status={worst} size={10} label={false} />
                  {wrong}
                </span>
              )}
              {leaf && (
                <span class="num">
                  {row.scenario?.done ? fmtMs(row.scenario.durationMs) : ""}
                </span>
              )}
            </div>
          );
        })}
      </div>
      {list.length === 0 && (
        <div class="empty">
          {run.value?.scenarios.length === 0 ? "No scenarios in this run." : "No scenarios match the filters."}
        </div>
      )}
    </div>
  );
}
