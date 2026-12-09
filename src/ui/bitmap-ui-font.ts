import { localRaceAsset } from "../game/local-race-assets";

async function loadFace(file: string, family: string, attribute: string) {
  const bundled = "/assets/ui/gf3044/fonts/" + file;
  const override = await localRaceAsset(file);
  for (const url of override ? [override, bundled] : [bundled]) {
    try {
      const font = await new FontFace(family, 'url("' + url + '") format("woff2")', { weight: "700" }).load();
      document.fonts.add(font);
      document.documentElement.setAttribute(attribute, "");
      return;
    } catch {
      // A failed override can use the bundled face. HTML remains readable during loading.
    }
  }
}

export function installBitmapUiFont() {
  void loadFace("ui-bitmap-12.woff2", "BitmapUi12", "data-bitmap-ui-font");
  void loadFace("ui-bitmap-12-bold.woff2", "BitmapUi12Bold", "data-bitmap-ui-bold-font");
}
