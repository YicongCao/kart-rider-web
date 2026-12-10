import "./orientation-gate.css";

export interface OrientationGateOptions {
  onSuspend: () => void;
  onResume: () => void;
}

const PORTRAIT_QUERY = "(orientation: portrait)";
const COARSE_POINTER_QUERY = "(pointer: coarse)";
const GATE_CLASS = "is-orientation-gate";

/**
 * Phone-only landscape gate. It is deliberately a native modal dialog so it
 * participates in the top layer above menu dialogs and fullscreen content.
 * Narrow desktop windows without touch keep the normal game UI.
 */
export class OrientationGate {
  private readonly dialog: HTMLDialogElement;
  private readonly portrait = window.matchMedia(PORTRAIT_QUERY);
  private readonly coarsePointer = window.matchMedia(COARSE_POINTER_QUERY);
  private active = false;

  constructor(private readonly options: OrientationGateOptions) {
    const dialog = document.createElement("dialog");
    dialog.className = "orientation-gate";
    dialog.setAttribute("aria-labelledby", "orientation-gate-title");
    dialog.innerHTML = `<p id="orientation-gate-title">请横屏游玩</p>`;
    dialog.addEventListener("cancel", (event) => event.preventDefault());
    document.body.append(dialog);
    this.dialog = dialog;

    this.portrait.addEventListener("change", this.sync);
    this.coarsePointer.addEventListener("change", this.sync);
    window.addEventListener("resize", this.sync, { passive: true });
    window.addEventListener("orientationchange", this.sync, { passive: true });
    document.addEventListener("fullscreenchange", this.sync);
    this.sync();
  }

  private get blocked() {
    return (navigator.maxTouchPoints > 0 || this.coarsePointer.matches) && this.portrait.matches;
  }

  private sync = () => {
    const active = this.blocked;
    if (active === this.active) return;
    this.active = active;
    document.documentElement.classList.toggle(GATE_CLASS, active);
    if (active) {
      if (!this.dialog.open) this.dialog.showModal();
      this.options.onSuspend();
    } else {
      if (this.dialog.open) this.dialog.close();
      this.options.onResume();
    }
  };
}
