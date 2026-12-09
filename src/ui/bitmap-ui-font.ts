import { localRaceAsset } from "../game/local-race-assets";

async function loadFace(file: string, family: string, readyAttribute: string) {
  const url = await localRaceAsset(file);
  if (!url) return;

  try {
    const font = new FontFace(family, `url("${url}") format("woff2")`, { weight: "700" });
    await font.load();
    document.fonts.add(font);
    document.documentElement.setAttribute(readyAttribute, "");
  } catch {
    // The HUD and room keep their default text face if the optional file fails.
  }
}

export function installBitmapUiFont() {
  void loadFace("ui-bitmap-12.woff2", "BitmapUi12", "data-bitmap-ui-font");
  void loadFace("ui-bitmap-12-bold.woff2", "BitmapUi12Bold", "data-bitmap-ui-bold-font");
}
