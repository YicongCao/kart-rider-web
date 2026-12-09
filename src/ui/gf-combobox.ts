export interface GfComboboxOption {
  value: string;
  label: string;
  disabled?: boolean;
  groupBefore?: string;
}

export interface GfComboboxConfig {
  id: string;
  ariaLabel: string;
  dataAttribute: string;
  value: string;
  options: readonly GfComboboxOption[];
  disabled?: boolean;
  compact?: boolean;
}

const POLISH_ASSET_DIR = "/assets/ui/gf3044/polish";
const POLISH_ASSET_FILES = [
  "combo-inner-dropdown-normal.png",
  "combo-inner-dropdown-hover.png",
  "combo-inner-dropdown-active.png",
  "combo-inner-dropdown-disabled.png",
  "combo-list.png",
] as const;

/**
 * Marks the root once every original polish texture used by menu.css has
 * loaded, so the caret and dropdown frame switch to the exported 20x20 arrow
 * and nine-slice panel. When any texture is unavailable the class is never
 * added and menu.css keeps its CSS-drawn caret and border as fallback.
 */
function enablePolishAssets(root: HTMLElement) {
  let remaining = POLISH_ASSET_FILES.length;
  let failed = false;
  for (const file of POLISH_ASSET_FILES) {
    const image = new Image();
    image.onload = () => {
      remaining -= 1;
      if (remaining === 0 && !failed) root.classList.add("has-gf-polish-assets");
    };
    image.onerror = () => {
      failed = true;
    };
    image.src = `${POLISH_ASSET_DIR}/${file}`;
  }
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);
}

/**
 * Renders a GF3044-styled select-only WAI-ARIA combobox without a native select element.
 * Visual chrome is driven by CSS custom properties (--gf-control-*) so optional
 * art assets from public/assets/ui/gf3044/polish/manifest.json can override the
 * button, caret, and panel skin without changing DOM or ARIA semantics.
 */
export function renderGfCombobox(config: GfComboboxConfig): string {
  const { id, ariaLabel, dataAttribute, value, options, disabled = false, compact = false } = config;
  const listboxId = `${id}-listbox`;
  const current = options.find((option) => option.value === value) ?? options[0];
  const currentLabel = current?.label ?? "";
  const currentValue = current?.value ?? value;

  const itemsHtml = options.map((option, index) => {
    const optionId = `${id}-option-${index}`;
    const selected = option.value === currentValue;
    const separator = option.groupBefore
      ? `<div class="gf-combobox-separator" role="separator" aria-label="${escapeHtml(option.groupBefore)}"><span>${escapeHtml(option.groupBefore)}</span></div>`
      : "";
    return `${separator}<div
      id="${escapeHtml(optionId)}"
      class="gf-combobox-option${option.disabled ? " is-disabled" : ""}"
      role="option"
      data-option-value="${escapeHtml(option.value)}"
      aria-selected="${selected}"
      ${option.disabled ? 'aria-disabled="true"' : ""}
    ><span class="gf-combobox-option-check" aria-hidden="true"></span><span class="gf-combobox-option-text">${escapeHtml(option.label)}</span></div>`;
  }).join("");

  return `<div class="gf-combobox${compact ? " gf-combobox-compact" : ""}" data-gf-combobox="${escapeHtml(id)}" data-value="${escapeHtml(currentValue)}">
    <button
      type="button"
      id="${escapeHtml(id)}"
      class="gf-combobox-trigger"
      role="combobox"
      aria-label="${escapeHtml(ariaLabel)}"
      aria-haspopup="listbox"
      aria-expanded="false"
      aria-controls="${escapeHtml(listboxId)}"
      value="${escapeHtml(currentValue)}"
      data-value="${escapeHtml(currentValue)}"
      ${dataAttribute}
      ${disabled ? "disabled" : ""}
    >
      <span class="gf-combobox-label">${escapeHtml(currentLabel)}</span>
      <span class="gf-combobox-caret" aria-hidden="true">
        <svg viewBox="0 0 12 12" focusable="false"><path d="M2.2 4.2 6 8.2l3.8-4z"/></svg>
      </span>
    </button>
    <div
      id="${escapeHtml(listboxId)}"
      class="gf-combobox-listbox"
      role="listbox"
      aria-label="${escapeHtml(ariaLabel)}"
      hidden
    >${itemsHtml}</div>
  </div>`;
}

export class GfComboboxController {
  private activeBox: HTMLElement | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly onSelectValue: (trigger: HTMLButtonElement, value: string) => void,
  ) {
    document.addEventListener("pointerdown", this.onDocumentPointerDown, { capture: true });
    window.addEventListener("resize", this.onViewportChange);
    window.addEventListener("scroll", this.onViewportChange, { capture: true, passive: true });
    this.root.addEventListener("pointermove", this.onPointerMove);
    this.root.addEventListener("click", this.onClick);
    enablePolishAssets(this.root);
  }

  hasOpen(): boolean {
    if (this.activeBox && !this.activeBox.isConnected) {
      this.activeBox = null;
    }
    return this.activeBox !== null;
  }

  close(restoreFocus = false) {
    const box = this.activeBox;
    if (!box) return;
    this.activeBox = null;
    const trigger = box.querySelector<HTMLButtonElement>('[role="combobox"]');
    const listbox = box.querySelector<HTMLElement>('[role="listbox"]');
    box.classList.remove("is-open");
    if (trigger) {
      trigger.setAttribute("aria-expanded", "false");
      trigger.removeAttribute("aria-activedescendant");
    }
    if (listbox) {
      listbox.hidden = true;
      listbox.style.left = "";
      listbox.style.top = "";
      listbox.style.minWidth = "";
      listbox.style.maxHeight = "";
    }
    for (const option of box.querySelectorAll<HTMLElement>('[role="option"][data-active]')) {
      option.removeAttribute("data-active");
    }
    if (restoreFocus && trigger?.isConnected) {
      trigger.focus({ preventScroll: true });
    }
  }

  handleKeyDown(event: KeyboardEvent): boolean {
    const target = event.target instanceof Element ? event.target : null;
    const trigger = target?.closest<HTMLButtonElement>('[role="combobox"]');
    const box = trigger?.closest<HTMLElement>("[data-gf-combobox]") ?? null;

    if (event.key === "Escape" && this.hasOpen()) {
      event.preventDefault();
      event.stopPropagation();
      this.close(true);
      return true;
    }

    if (!trigger || !box || !this.root.contains(box) || trigger.disabled) {
      return false;
    }

    const isOpen = this.activeBox === box;

    if (event.key === "Tab") {
      if (isOpen) this.close(false);
      return false;
    }

    const options = this.enabledOptions(box);
    if (options.length === 0) return false;

    if (!isOpen) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
        this.open(box);
        return true;
      }
      if (event.key === "Home") {
        event.preventDefault();
        event.stopPropagation();
        this.open(box, options[0]);
        return true;
      }
      if (event.key === "End") {
        event.preventDefault();
        event.stopPropagation();
        this.open(box, options[options.length - 1]);
        return true;
      }
      return false;
    }

    const active = this.activeOption(box);
    const currentIndex = active ? options.indexOf(active) : 0;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      event.stopPropagation();
      this.setActiveOption(box, options[Math.min(options.length - 1, Math.max(0, currentIndex) + 1)]);
      return true;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      this.setActiveOption(box, options[Math.max(0, currentIndex - 1)]);
      return true;
    }
    if (event.key === "Home") {
      event.preventDefault();
      event.stopPropagation();
      this.setActiveOption(box, options[0]);
      return true;
    }
    if (event.key === "End") {
      event.preventDefault();
      event.stopPropagation();
      this.setActiveOption(box, options[options.length - 1]);
      return true;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      const chosen = this.activeOption(box) ?? options[0];
      if (chosen) this.commitOption(box, chosen);
      return true;
    }
    return false;
  }

  private open(box: HTMLElement, initialOption?: HTMLElement) {
    if (this.activeBox && this.activeBox !== box) {
      this.close(false);
    }
    const trigger = box.querySelector<HTMLButtonElement>('[role="combobox"]');
    const listbox = box.querySelector<HTMLElement>('[role="listbox"]');
    if (!trigger || !listbox || trigger.disabled) return;

    this.activeBox = box;
    box.classList.add("is-open");
    trigger.setAttribute("aria-expanded", "true");
    listbox.hidden = false;
    this.positionListbox(trigger, listbox);

    const options = this.enabledOptions(box);
    const selected = box.querySelector<HTMLElement>('[role="option"][aria-selected="true"]:not([aria-disabled="true"])');
    const target = initialOption ?? selected ?? options[0];
    if (target) this.setActiveOption(box, target);
  }

  private positionListbox(trigger: HTMLButtonElement, listbox: HTMLElement) {
    const rect = trigger.getBoundingClientRect();
    const margin = 6;
    const minWidth = Math.max(rect.width, 112);
    listbox.style.minWidth = `${Math.round(minWidth)}px`;
    listbox.style.left = "0px";
    listbox.style.top = "0px";
    listbox.style.maxHeight = "";

    const listRect = listbox.getBoundingClientRect();
    const width = Math.min(Math.max(minWidth, listRect.width), window.innerWidth - margin * 2);
    let left = rect.left;
    if (left + width > window.innerWidth - margin) {
      left = Math.max(margin, rect.right - width);
    }
    left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));

    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const preferredHeight = listRect.height;
    let top = rect.bottom + 3;
    let maxHeight = Math.max(96, spaceBelow);

    if (preferredHeight > spaceBelow && spaceAbove > spaceBelow) {
      maxHeight = Math.max(96, spaceAbove);
      const renderedHeight = Math.min(preferredHeight, maxHeight);
      top = Math.max(margin, rect.top - renderedHeight - 3);
    }

    listbox.style.left = `${Math.round(left)}px`;
    listbox.style.top = `${Math.round(top)}px`;
    listbox.style.maxHeight = `${Math.round(Math.min(maxHeight, 260))}px`;
  }

  private enabledOptions(box: HTMLElement): HTMLElement[] {
    return Array.from(box.querySelectorAll<HTMLElement>('[role="option"]:not([aria-disabled="true"])'));
  }

  private activeOption(box: HTMLElement): HTMLElement | null {
    return box.querySelector<HTMLElement>('[role="option"][data-active="true"]');
  }

  private setActiveOption(box: HTMLElement, option: HTMLElement) {
    const trigger = box.querySelector<HTMLButtonElement>('[role="combobox"]');
    for (const item of box.querySelectorAll<HTMLElement>('[role="option"][data-active]')) {
      item.removeAttribute("data-active");
    }
    option.dataset.active = "true";
    if (trigger && option.id) {
      trigger.setAttribute("aria-activedescendant", option.id);
    }
    option.scrollIntoView({ block: "nearest" });
  }

  private commitOption(box: HTMLElement, option: HTMLElement) {
    if (option.getAttribute("aria-disabled") === "true") return;
    const trigger = box.querySelector<HTMLButtonElement>('[role="combobox"]');
    const value = option.dataset.optionValue ?? "";
    const label = option.querySelector(".gf-combobox-option-text")?.textContent ?? option.textContent ?? "";
    if (!trigger) return;

    const changed = trigger.dataset.value !== value;
    box.dataset.value = value;
    trigger.value = value;
    trigger.dataset.value = value;
    const labelNode = trigger.querySelector(".gf-combobox-label");
    if (labelNode) labelNode.textContent = label;
    for (const item of box.querySelectorAll<HTMLElement>('[role="option"]')) {
      item.setAttribute("aria-selected", String(item === option));
    }

    this.close(true);
    if (changed) {
      trigger.dispatchEvent(new Event("change", { bubbles: true }));
      this.onSelectValue(trigger, value);
    }
  }

  private onClick = (event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const trigger = target.closest<HTMLButtonElement>('[role="combobox"]');
    if (trigger) {
      const box = trigger.closest<HTMLElement>("[data-gf-combobox]");
      if (!box || !this.root.contains(box) || trigger.disabled) return;
      event.stopPropagation();
      if (this.activeBox === box) this.close(true);
      else this.open(box);
      return;
    }

    const option = target.closest<HTMLElement>('[role="option"]');
    if (option) {
      const box = option.closest<HTMLElement>("[data-gf-combobox]");
      if (!box || !this.root.contains(box)) return;
      event.stopPropagation();
      this.commitOption(box, option);
    }
  };

  private onPointerMove = (event: PointerEvent) => {
    if (!this.activeBox) return;
    const target = event.target instanceof Element ? event.target : null;
    const option = target?.closest<HTMLElement>('[role="option"]:not([aria-disabled="true"])');
    if (option && this.activeBox.contains(option) && option.dataset.active !== "true") {
      this.setActiveOption(this.activeBox, option);
    }
  };

  private onDocumentPointerDown = (event: PointerEvent) => {
    if (!this.hasOpen()) return;
    const target = event.target instanceof Node ? event.target : null;
    if (target && this.activeBox?.contains(target)) return;
    this.close(false);
  };

  private onViewportChange = (event: Event) => {
    if (!this.hasOpen() || !this.activeBox) return;
    const listbox = this.activeBox.querySelector<HTMLElement>('[role="listbox"]');
    if (event.type === "scroll" && listbox && event.target instanceof Node && listbox.contains(event.target)) {
      return;
    }
    const trigger = this.activeBox.querySelector<HTMLButtonElement>('[role="combobox"]');
    if (trigger && listbox) {
      this.positionListbox(trigger, listbox);
    }
  };
}
