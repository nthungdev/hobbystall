import { useEffect, useRef } from "react";
import { hasPrimaryModifier } from "./utils";

export interface HotkeyOptions {
  /** Run even while focus is in a text field (⌘K, Esc, ⌘Enter). */
  allowInInput?: boolean;
  /** Run while a dialog/drawer is open (forms inside the drawer). */
  allowInLayer?: boolean;
  enabled?: boolean;
}

interface Binding extends HotkeyOptions {
  combo: string;
  handler: (event: KeyboardEvent) => void;
}

const registry: Binding[][] = [];
const SEQUENCE_TIMEOUT_MS = 1200;
let pending: { key: string; at: number } | null = null;
let installed = false;

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  )
    return true;
  if (target instanceof HTMLInputElement) {
    return ![
      "checkbox",
      "radio",
      "button",
      "submit",
      "reset",
      "range",
      "color",
      "file",
    ].includes(target.type);
  }
  return target.getAttribute("role") === "combobox";
}

/** True while a modal layer (dialog, drawer, palette, alert) is open. */
export function hasOpenLayer(): boolean {
  return !!document.querySelector(
    '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
  );
}

/** "mod+shift+enter", "?", "g" … from a keyboard event. */
export function comboFromEvent(event: KeyboardEvent): string {
  const parts: string[] = [];
  if (hasPrimaryModifier(event)) parts.push("mod");
  if (event.altKey) parts.push("alt");
  const key = event.key === " " ? "space" : event.key.toLowerCase();
  if (event.shiftKey && event.key.length > 1) parts.push("shift");
  parts.push(key);
  return parts.join("+");
}

function find(
  combo: string,
  editable: boolean,
  layer: boolean,
): Binding | undefined {
  for (let i = registry.length - 1; i >= 0; i--) {
    const match = registry[i]?.find(
      (b) =>
        b.combo === combo &&
        b.enabled !== false &&
        (!editable || b.allowInInput) &&
        (!layer || b.allowInLayer),
    );
    if (match) return match;
  }
  return undefined;
}

function isPrefix(key: string): boolean {
  return registry.some((list) =>
    list.some((b) => b.enabled !== false && b.combo.startsWith(key + " ")),
  );
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing) return;
  const editable = isEditableTarget(event.target);
  const layer = hasOpenLayer();
  const combo = comboFromEvent(event);
  const plain = !combo.includes("+");
  if (
    plain &&
    !editable &&
    pending &&
    Date.now() - pending.at < SEQUENCE_TIMEOUT_MS
  ) {
    const sequence = pending.key + " " + combo;
    pending = null;
    const binding = find(sequence, false, layer);
    if (binding) {
      event.preventDefault();
      binding.handler(event);
    }
    return;
  }
  pending = null;
  if (plain && !editable && !event.repeat && isPrefix(combo)) {
    pending = { key: combo, at: Date.now() };
    return;
  }
  const binding = find(combo, editable, layer);
  if (binding) {
    event.preventDefault();
    binding.handler(event);
  }
}

/**
 * Registers keyboard shortcuts while mounted. Later registrations win (a page over the shell).
 * Plain keys are ignored while typing unless allowInInput is set.
 */
export function useHotkeys(
  bindings: Record<string, (event: KeyboardEvent) => void>,
  options: HotkeyOptions = {},
): void {
  const latest = useRef(bindings);
  latest.current = bindings;
  const combos = Object.keys(bindings).join("|");
  const { allowInInput, allowInLayer, enabled } = options;
  useEffect(() => {
    if (!installed) {
      window.addEventListener("keydown", onKeyDown);
      installed = true;
    }
    const list: Binding[] = combos
      .split("|")
      .filter(Boolean)
      .map((combo) => ({
        combo,
        allowInInput,
        allowInLayer,
        enabled,
        handler: (event) => latest.current[combo]?.(event),
      }));
    registry.push(list);
    return () => {
      const index = registry.indexOf(list);
      if (index !== -1) registry.splice(index, 1);
    };
  }, [combos, allowInInput, allowInLayer, enabled]);
}
