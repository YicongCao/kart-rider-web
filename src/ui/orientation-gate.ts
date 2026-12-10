import "./orientation-gate.css";

export interface OrientationGateOptions {
  onSuspend: () => void;
  onResume: () => void;
}

const PORTRAIT_QUERY = "(orientation: portrait)";
const COARSE_POINTER_QUERY = "(pointer: coarse)";
const FINE_POINTER_QUERY = "(pointer: fine)";
const GATE_CLASS = "is-orientation-gate";

interface UserAgentData {
  mobile?: boolean;
  platform?: string;
}

/**
 * Phone-only landscape gate. It is deliberately a native modal dialog so it
 * participates in the top layer above menu dialogs and fullscreen content.
 * Narrow desktop windows keep the normal game UI, including touchscreen
 * laptops whose primary pointer is still a fine mouse.
 */
export class OrientationGate {
  private readonly dialog: HTMLDialogElement;
  private readonly portrait = window.matchMedia(PORTRAIT_QUERY);
  private readonly coarsePointer = window.matchMedia(COARSE_POINTER_QUERY);
  private readonly finePointer = window.matchMedia(FINE_POINTER_QUERY);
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
    this.finePointer.addEventListener("change", this.sync);
    window.addEventListener("resize", this.sync, { passive: true });
    window.addEventListener("orientationchange", this.sync, { passive: true });
    document.addEventListener("fullscreenchange", this.sync);
    this.sync();
  }

  // A phone stays identifiable by UA/UA-CH even when a connected mouse makes
  // the primary pointer fine; a touchscreen laptop has no mobile signal.
  private get mobileDevice() {
    const data = (navigator as Navigator & { userAgentData?: UserAgentData }).userAgentData;
    if (data?.mobile === true) return true;
    if (data?.platform && /android|ios|iphone|ipad/i.test(data.platform)) return true;
    if (/android|iphone|ipod|ipad|windows phone|iemobile|mobile/i.test(navigator.userAgent)) {
      return true;
    }
    return false;
  }

  private get touchOnly() {
    return navigator.maxTouchPoints > 0 &&
      this.coarsePointer.matches &&
      !this.finePointer.matches;
  }

  private get blocked() {
    return this.portrait.matches && (this.mobileDevice || this.touchOnly);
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
