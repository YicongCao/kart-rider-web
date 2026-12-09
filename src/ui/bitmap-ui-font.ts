import { localRaceAsset } from "../game/local-race-assets";

const BUNDLED_FONT_DIR = "/assets/ui/gf3044/fonts";

async function loadFace(file: string, family: string, readyAttribute: string) {
  // Local single-player overrides win, then the files shipped with the
  // repository, then the HTML/CSS system font stack.
  const local = await localRaceAsset(file);
  const sources = [...(local ? [local] : []), `${BUNDLED_FONT_DIR}/${file}`];
  for (const url of sources) {
    try {
      const font = new FontFace(family, `url("${url}") format("woff2")`, { weight: "700" });
      await font.load();
      document.fonts.add(font);
      document.documentElement.setAttribute(readyAttribute, "");
      return;
    } catch {
      // Try the next source; the final fallback is the default text face.
    }
  }
}

export function installBitmapUiFont() {
  void loadFace("ui-bitmap-12.woff2", "BitmapUi12", "data-bitmap-ui-font");
  void loadFace("ui-bitmap-12-bold.woff2", "BitmapUi12Bold", "data-bitmap-ui-bold-font");
}
