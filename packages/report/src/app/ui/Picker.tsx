import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import { filterOptions, type Found, type PickerOption } from "../picker.js";
import { Icon } from "./icons.js";

export interface PickerProps {
  /** The trigger's id; the search and the list are `<id>-input` and `<id>-list`. */
  id: string;
  /** What is being picked: the name of the search and of the list. */
  label: string;
  /** What the trigger shows. */
  text: string;
  options: readonly PickerOption[];
  /** The value in use, marked in the list. */
  current?: string | undefined;
  /** A first choice that lifts the filter. It is not offered while searching. */
  any?: string;
  search: string;
  onPick: (value: string) => void;
}

/**
 * A button that opens a searchable list: an ARIA 1.2 combobox with a listbox popup. The search holds the
 * focus while the list is open, and the option the keys point at is its `aria-activedescendant`.
 */
export function Picker(props: PickerProps) {
  const { id, label, current } = props;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pointed, setPointed] = useState<string>();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const found: Found[] = filterOptions(props.options, query);
  if (props.any !== undefined && !query.trim()) {
    found.unshift({
      option: { value: "", label: props.any, depth: 0, ancestors: [] },
      match: true,
    });
  }
  // What the keys point at: the last one moved to, else the value in use, else the first match.
  const has = (value: string | undefined): boolean =>
    found.some(({ option }) => option.value === value);
  const active = has(pointed)
    ? pointed
    : !query.trim() && has(current ?? "")
    ? current ?? ""
    : found.find(({ match }) => match)?.option.value;
  const at = found.findIndex(({ option }) => option.value === active);
  const matches = found.filter(
    ({ option, match }) => match && option.value !== ""
  ).length;

  const show = (): void => {
    setQuery("");
    setPointed(undefined);
    setOpen(true);
  };
  const close = (): void => {
    setOpen(false);
    trigger.current?.focus();
  };
  const pick = (value: string): void => {
    close();
    props.onPick(value);
  };

  useLayoutEffect(() => {
    if (open) {
      input.current?.focus();
    }
  }, [open]);
  // Scrolls the list alone: `scrollIntoView` would move the panes around it as well.
  useLayoutEffect(() => {
    const box = list.current;
    const row = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!box || !row) {
      return;
    }
    if (row.offsetTop < box.scrollTop) {
      box.scrollTop = row.offsetTop;
    } else if (
      row.offsetTop + row.offsetHeight >
      box.scrollTop + box.clientHeight
    ) {
      box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight;
    }
  }, [open, active]);
  // A press or a focus elsewhere closes the list, and leaves the focus where the reader put it.
  useEffect(() => {
    if (!open) {
      return;
    }
    const outside = (event: Event): void => {
      if (!root.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  const onKey = (event: KeyboardEvent): void => {
    // The keys that finish a composed character (an input method) are the input method's.
    if (event.isComposing) {
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const to = at + (event.key === "ArrowDown" ? 1 : -1);
      const next = found[Math.max(0, Math.min(found.length - 1, to))];
      if (next) {
        setPointed(next.option.value);
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (active !== undefined) {
        pick(active);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Tab") {
      // Not prevented: the browser moves on from the trigger.
      close();
    }
  };

  return (
    <div class="picker" ref={root}>
      <button
        type="button"
        id={id}
        ref={trigger}
        class="chip picker-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            show();
          }
        }}
      >
        {current !== undefined && <span class="sr">{label}: </span>}
        <span class="picker-text">{props.text}</span>
        <Icon name="chevron" size={10} />
      </button>
      {open && (
        <div class="picker-pop">
          <input
            id={`${id}-input`}
            ref={input}
            class="picker-search"
            type="text"
            role="combobox"
            aria-label={label}
            aria-autocomplete="list"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={at < 0 ? undefined : `${id}-o${at}`}
            autocomplete="off"
            spellcheck={false}
            placeholder={props.search}
            value={query}
            onInput={(event) => {
              setQuery((event.target as HTMLInputElement).value);
              setPointed(undefined);
            }}
            onKeyDown={onKey}
          />
          <ul id={`${id}-list`} ref={list} role="listbox" aria-label={label}>
            {found.map(({ option, match }, index) => (
              <li
                key={option.value}
                id={`${id}-o${index}`}
                role="option"
                data-value={option.value}
                class={`${match ? "" : "context"} ${
                  option.value === current ? "current" : ""
                }`}
                aria-selected={index === at}
                style={{ paddingLeft: 8 + option.depth * 16 }}
                // The focus stays in the search.
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setPointed(option.value)}
                onClick={() => pick(option.value)}
              >
                <span class="picker-name">{option.label}</span>
                {option.secondary && (
                  <span class="picker-id">{option.secondary}</span>
                )}
                {option.path && <span class="sr">, in {option.path}</span>}
                {option.count !== undefined && (
                  <span class="n">
                    {option.count}
                    <span class="sr">
                      {option.count === 1 ? " scenario" : " scenarios"}
                    </span>
                  </span>
                )}
                {option.value === current && (
                  <span class="sr">, current filter</span>
                )}
              </li>
            ))}
          </ul>
          {found.length === 0 && (
            <div class="picker-none" aria-hidden="true">
              No matches
            </div>
          )}
          <span class="sr" role="status">
            {query.trim()
              ? matches
                ? `${matches} ${matches === 1 ? "match" : "matches"}`
                : "No matches"
              : ""}
          </span>
        </div>
      )}
    </div>
  );
}
