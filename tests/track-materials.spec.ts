import { expect, test } from "playwright/test";
import { MeshBasicMaterial, MeshStandardMaterial, SRGBColorSpace, Texture } from "three";
import { prepareTrackMaterial } from "../src/game/track-materials";

test("opaque transparency helpers respect texture alpha and preserve other material modes", async () => {
  const map = new Texture();
  const helper = new MeshBasicMaterial({ name: "transparency", map });
  const masked = new MeshBasicMaterial({ name: "transparency", map, alphaTest: 0.5 });
  const blended = new MeshStandardMaterial({ name: "transparency", map, transparent: true });
  const road = new MeshBasicMaterial({ name: "road", color: "#efa210", map });
  for (const material of [helper, masked, blended, road]) {
    await prepareTrackMaterial(material, 4, async () => null);
  }
  expect(helper.alphaTest).toBe(1 / 255);
  expect(helper.visible).toBe(true);
  expect(masked.alphaTest).toBe(0.5);
  expect(blended.alphaTest).toBe(0);
  expect(road.alphaTest).toBe(0);
  expect(road.visible).toBe(true);
});

test("billboards keep embedded textures or use a locally provided image", async () => {
  const embedded = new Texture();
  const provided = new Texture();
  const loadRequests: string[] = [];
  const loadBillboard = async (name: string) => {
    loadRequests.push(name);
    return provided;
  };
  const textured = new MeshBasicMaterial({ name: "ad_embedded", map: embedded });
  const external = new MeshStandardMaterial({ name: "ad_external", alphaTest: 0.5 });

  await prepareTrackMaterial(textured, 4, loadBillboard);
  await prepareTrackMaterial(external, 4, loadBillboard);

  expect(loadRequests).toEqual(["ad_external"]);
  expect(textured.map).toBe(embedded);
  expect(embedded.rotation).toBe(0);
  expect(external.map).toBe(provided);
  expect(provided.colorSpace).toBe(SRGBColorSpace);
  expect(provided.rotation).toBe(Math.PI);
  expect(external.alphaTest).toBe(0.5);
  expect(external.visible).toBe(true);
});

test("missing billboard and fallback materials are invisible", async () => {
  const billboard = new MeshBasicMaterial({ name: "ad_missing" });
  const unnamed = new MeshBasicMaterial({ name: "__default__" });
  const missing = new MeshStandardMaterial({ name: "missing_image" });
  missing.color.setRGB(0.7, 0.7, 0.7);
  const solid = new MeshStandardMaterial({ name: "paint", color: "#77aabb" });
  for (const material of [billboard, unnamed, missing, solid]) {
    await prepareTrackMaterial(material, 4, async () => null);
  }
  expect(billboard.visible).toBe(false);
  expect(unnamed.visible).toBe(false);
  expect(missing.visible).toBe(false);
  expect(solid.visible).toBe(true);
});
