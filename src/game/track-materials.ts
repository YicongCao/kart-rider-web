import { LinearFilter, MeshBasicMaterial, MeshStandardMaterial, SRGBColorSpace, type Material, type Texture } from "three";

const EXPORT_PLACEHOLDER_GRAY = 0.7;

export async function prepareTrackMaterial(
  material: Material,
  anisotropy: number,
  loadBillboard: (name: string) => Promise<Texture | null>,
) {
  if (!(material instanceof MeshBasicMaterial || material instanceof MeshStandardMaterial)) return;

  const billboard = material.name.startsWith("ad_");
  if (!material.map && billboard) {
    material.map = await loadBillboard(material.name);
    if (material.map) {
      material.map.center.set(0.5, 0.5);
      material.map.rotation = Math.PI;
      material.color.set("#ffffff");
      material.needsUpdate = true;
    }
  }

  if (material.map) {
    // Some GF3044 tracks export the transparent helper texture as OPAQUE.
    // Discard clear texels before they can write color or depth.
    if (material.name === "transparency" && !material.transparent && material.alphaTest === 0) {
      material.alphaTest = 1 / 255;
    }
    material.map.colorSpace = SRGBColorSpace;
    material.map.anisotropy = anisotropy;
    material.map.minFilter = LinearFilter;
    material.map.needsUpdate = true;
  } else if (billboard || material.name === "__default__" ||
    [material.color.r, material.color.g, material.color.b]
      .every((channel) => Math.abs(channel - EXPORT_PLACEHOLDER_GRAY) < 1e-6)) {
    material.visible = false;
  }

  if (material instanceof MeshBasicMaterial) {
    material.fog = true;
    material.toneMapped = false;
  }
}
