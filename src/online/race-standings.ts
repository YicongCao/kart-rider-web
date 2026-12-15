import { Box3, Mesh, Raycaster, Vector3, type Camera, type Object3D } from "three";
import { MAX_SEATS, type RemoteBody, type SeatSnapshot } from "./protocol";
import { element, teams } from "./ui";

interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function makeDriver(seat: number) {
  const row = element("li", "duel-standing");
  const rank = element("b", "duel-standing-rank");
  const name = element("span", "duel-nickname");
  const status = element("span", "duel-condition");
  row.append(rank, element("i", "duel-seat-color"), element("span", "duel-self", "我"), name, status);
  const label = element("span", "duel-name");
  const tagName = element("span", "duel-nickname");
  const offline = element("span", "duel-offline", "离线");
  label.append(tagName, offline);
  for (const node of [row, label]) {
    node.dataset.seat = String(seat);
    node.style.setProperty("--seat-color", teams[seat]);
  }
  label.style.visibility = "hidden";
  return { row, rank, name, status, label, tagName, width: 0, height: 0 };
}

// Let flexbox truncate only the prefix. Keep the complete text in the DOM.
function setName(node: HTMLElement, full: string) {
  const chars = Array.from(full);
  node.replaceChildren(element("span", "", chars.slice(0, -3).join("")), chars.slice(-3).join(""));
}

export function nickname(names: Map<number, string>, seat: number) {
  return names.get(seat)?.trim() || `车手 ${String(seat + 1).padStart(2, "0")}`;
}

export class RaceStandings {
  private readonly list = element("ol", "duel-standings");
  private readonly drivers = Array.from({ length: MAX_SEATS }, (_, seat) => makeDriver(seat));
  private readonly projected = new Vector3();
  private readonly ray = new Raycaster();
  private readonly solids: { mesh: Mesh; box: Box3 }[] = [];
  private readonly map: HTMLElement;
  private readonly obstacles: HTMLElement[];
  private bounds: Rect[] = [];
  private layout = "";
  private snapshot?: SeatSnapshot;
  private names?: Map<number, string>;

  constructor(hud: HTMLElement) {
    this.list.setAttribute("aria-label", "实时排名");
    hud.append(this.list, ...this.drivers.map(driver => driver.label));
    this.map = hud.querySelector("[data-race-map]")!;
    this.obstacles = [this.list, this.map, ...hud.querySelectorAll<HTMLElement>(
      ".race-place, .race-portrait, .race-slots, .race-score, .race-tacho, .race-actions, .duel-rival, " +
      ".race-instruments, .touch-steer, .touch-pedals, .race-callout, .race-notice, .wrong-way",
    )];
    const observer = new ResizeObserver(() => { this.layout = ""; });
    for (const node of this.obstacles) observer.observe(node);
  }

  setTrack(root: Object3D) {
    this.solids.length = 0;
    root.traverseVisible(mesh => {
      if (!(mesh instanceof Mesh) || ![mesh.material].flat().every(material =>
        material.visible && material.depthWrite && !material.transparent && !material.alphaTest)) return;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
      this.solids.push({ mesh, box });
    });
  }

  private blocked(camera: Camera, point: Vector3) {
    const { ray } = this.ray;
    ray.origin.copy(camera.position);
    ray.direction.subVectors(point, ray.origin);
    this.ray.far = ray.direction.length() - .15;
    ray.direction.normalize();
    return this.solids.some(({ mesh, box }) =>
      ray.intersectsBox(box) && this.ray.intersectObject(mesh, false).length > 0);
  }

  reset() {
    this.snapshot = undefined;
    this.list.replaceChildren();
    this.layout = "";
    for (const { label, tagName } of this.drivers) {
      label.style.visibility = "hidden";
      tagName.replaceChildren();
      label.removeAttribute("title");
      label.removeAttribute("aria-label");
    }
  }

  // Use confirmed ranks for both displays. Only the projected positions are interpolated.
  update(snapshot: SeatSnapshot, names: Map<number, string>) {
    if (snapshot === this.snapshot && names === this.names) return;
    this.snapshot = snapshot;
    this.names = names;
    const { local, remotes, follow } = snapshot;
    const standings = [...remotes, {
      seat: local.seat, rank: local.rank, disconnected: local.disconnected,
      finished: local.finishStep !== null, dnf: local.dnfStep !== null,
    }];
    standings.sort((a, b) => (a.rank ?? MAX_SEATS + 1) - (b.rank ?? MAX_SEATS + 1) || a.seat - b.seat);
    standings.forEach(({ seat, rank, finished, dnf, disconnected }, index) => {
      const { row, name, rank: number, status, label, tagName } = this.drivers[seat];
      const self = seat === local.seat;
      const followed = seat === follow?.seat;
      const full = nickname(names, seat);
      const condition = dnf ? "DNF" : finished ? "完赛" : disconnected ? "离线" : "";
      const place = String(rank ?? "—");
      if (label.title !== full || label.hasAttribute("data-offline") !== disconnected) {
        setName(name, full);
        setName(tagName, full);
        row.title = label.title = full;
        label.toggleAttribute("data-offline", disconnected);
        label.setAttribute("aria-label", disconnected ? full + "，离线" : full);
        this.layout = "";
      }
      if (number.textContent !== place) number.textContent = place;
      if (status.textContent !== condition) status.textContent = condition;
      row.toggleAttribute("data-self", self);
      row.toggleAttribute("data-follow", followed);
      const description = [rank && `第${rank}名`, full, self && "我", followed && "观赛中", condition].filter(Boolean).join("，");
      if (row.getAttribute("aria-label") !== description) row.setAttribute("aria-label", description);
      const current = this.list.children[index];
      if (current !== row) this.list.insertBefore(row, current ?? null);
    });
  }

  project(camera: Camera, remotes: RemoteBody[], target: number, karts: ReadonlyMap<number, { tag: Vector3; model: Object3D; root: Object3D }>) {
    camera.updateMatrixWorld();
    const layout = [innerWidth, innerHeight, this.map.dataset.mapAnchor, target].join("/");
    if (this.layout !== layout) {
      this.layout = layout;
      this.bounds = this.obstacles.map(node => node.getBoundingClientRect()).filter(rect => rect.width && rect.height);
      for (const driver of this.drivers) {
        driver.width = driver.label.offsetWidth;
        driver.height = driver.label.offsetHeight;
      }
    }
    const occupied = this.bounds.slice();
    const point = this.projected;
    // Reserve only the followed kart. A trailing kart can otherwise place
    // its label squarely across the helmet of the car the camera follows.
    const focus = karts.get(target);
    if (focus?.root.visible) {
      point.copy(focus.tag).project(camera);
      const center = (point.x + 1) * innerWidth / 2;
      const top = Math.max(innerHeight * .32, (1 - point.y) * innerHeight / 2);
      focus.model.getWorldPosition(point).project(camera);
      const bottom = (1 - point.y) * innerHeight / 2;
      const radius = (bottom - top) * .45;
      if (radius > 0) occupied.push({ left: center - radius, right: center + radius, top, bottom });
    }
    let shown = 0;
    const candidates = remotes.filter(body => body.seat !== target && !body.finished && !body.dnf)
      .map(body => ({ body, distance: point.set(body.x, body.y, body.z).distanceToSquared(camera.position) }))
      .sort((a, b) => a.distance - b.distance || a.body.seat - b.body.seat);
    for (const { body, distance } of candidates) {
      if (distance > 65 ** 2) break;
      const tag = karts.get(body.seat)!.tag;
      point.copy(tag).project(camera);
      if (Math.abs(point.z) > 1 || Math.abs(point.x) > 1 || Math.abs(point.y) > 1) continue;
      const center = (point.x + 1) * innerWidth / 2;
      const bottom = (1 - point.y) * innerHeight / 2 - 8;
      // A low wall may hide the kart, or a bridge may hide just the head.
      if (this.blocked(camera, tag) && this.blocked(camera, point.set(body.x, body.y + .55, body.z))) continue;
      const { label, width, height } = this.drivers[body.seat];
      // Try slight horizontal shifts before moving farther from the roof.
      // Keep the arrow over the projected point even near a screen edge.
      levels: for (let top = Math.round(bottom - height); top >= 4; top -= height + 7) {
        const base = top + height + 5;
        for (const align of [.5, .15, .85]) {
          const left = Math.round(Math.max(4, Math.min(innerWidth - width - 4, center - width * align)));
          const right = left + width;
          if (occupied.some(rect => left < rect.right + 2 && right + 2 > rect.left &&
              top < rect.bottom + 2 && base + 2 > rect.top)) continue;
          occupied.push({ left, right, top, bottom: base });
          label.style.transform = `translate3d(${left}px,${top}px,0)`;
          const arrow = Math.round(Math.max(7, Math.min(width - 7, center - left)));
          label.style.setProperty("--arrow", arrow + "px");
          shown |= 1 << body.seat;
          break levels;
        }
      }
    }
    this.drivers.forEach(({ label }, seat) => {
      const visibility = shown & (1 << seat) ? "visible" : "hidden";
      if (label.style.visibility !== visibility) label.style.visibility = visibility;
    });
  }
}
