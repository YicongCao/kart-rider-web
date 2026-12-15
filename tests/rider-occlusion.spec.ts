import { existsSync } from "node:fs";
import type { Mesh, Object3D } from "three";
import { chromium, type Browser, type Page } from "playwright";
import { expect, test } from "playwright/test";
import { startIsolatedViteServer } from "./support/isolated-vite";

function chromeExecutable() {
  return [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((path): path is string => !!path && existsSync(path));
}

async function inspectGrid(page: Page, legacyControl = false) {
  await page.waitForFunction(() => (window as any).kartGame.snapshot().phase === "countdown");
  return page.evaluate(async (legacy) => {
    const { Triangle, Vector2, Vector3, Raycaster } = await import("/node_modules/three/build/three.module.js");
    const { game, kartView, world, camera } = (window as any).__kartDebug;
    cancelAnimationFrame(game.animationFrame);
    const rider = kartView.rider;
    const mount = rider.parent;
    if (legacy) kartView.root.getObjectByName("seat").add(rider);
    try {
      game.gridElapsed = 0;
      const face = rider.getObjectByName("face").children[0] as Mesh;
      const wheel = kartView.handle as Mesh;
      const meshes: Object3D[] = [];
      kartView.root.traverseVisible((o: Mesh) => { if (o.isMesh) meshes.push(o); });
      const { position, uv } = face.geometry.attributes;
      const indices = face.geometry.index!;
      const eyePoint = (u: number, v: number) => {
        for (let i = 0; i < indices.count; i += 3) {
          const ids = [indices.getX(i), indices.getX(i + 1), indices.getX(i + 2)];
          const [a,b,c] = ids.map(id => new Vector3(uv.getX(id), uv.getY(id), 0));
          const weights = Triangle.getBarycoord(new Vector3(u,v,0), a,b,c,new Vector3());
          if (!weights || Math.min(...weights.toArray()) < -1e-6) continue;
          const local = new Vector3();
          ids.forEach((id,j) => local.addScaledVector(new Vector3().fromBufferAttribute(position,id),weights.getComponent(j)));
          return face.localToWorld(local);
        }
        throw Error(`Missing face UV ${u}, ${v}`);
      };
      world.scene.updateMatrixWorld(true);
      const patch = [.30,.36,.42,.46,.50,.54,.58,.64,.70].flatMap(u =>
        [.52,.60,.68,.75,.82,.90,.95].map(v => eyePoint(u,v)));
      const eye = eyePoint(.50,.75);
      const grips = ["handL","handR"].map(name => {
        const point = rider.getObjectByName(name).getWorldPosition(new Vector3());
        const pos = wheel.geometry.attributes.position, ix = wheel.geometry.index;
        let distance = Infinity;
        for (let j = 0; j < (ix?.count ?? pos.count); j += 3) {
          const [a,b,c] = [0,1,2].map(k => wheel.localToWorld(new Vector3().fromBufferAttribute(pos, ix ? ix.getX(j+k) : j+k)));
          distance = Math.min(distance, new Triangle(a,b,c).closestPointToPoint(point,new Vector3()).distanceTo(point));
        }
        return { world: point.toArray(), distance };
      });
      const ray = new Raycaster(), hits: Record<string, number> = {};
      const ahead: number[] = [];
      const state = game.vehicle.state;
      const colors: number[][][] = [];
      for (let i=0; i<=36; i++) {
        game.updateGrid(i === 0 ? 0 : 0.1);
        world.render();
        ahead.push((camera.position.x-state.x)*Math.sin(state.yaw)+(camera.position.z-state.z)*Math.cos(state.yaw));
        if (i === 36) break;
        for (const p of patch) {
          const ndc = p.clone().project(camera);
          ray.setFromCamera(new Vector2(ndc.x,ndc.y), camera);
          const hit = ray.intersectObjects(meshes,false)[0]?.object;
          const key = hit === face ? "face" : hit === wheel ? "wheel" : (hit?.name ?? "miss");
          hits[key] = (hits[key] ?? 0)+1;
        }
        if (i === 0 || i === 14 || i === 31) {
          const canvas = world.renderer.domElement;
          const copy = document.createElement("canvas"); copy.width=canvas.width; copy.height=canvas.height;
          const ctx=copy.getContext("2d",{willReadFrequently:true})!;
          ctx.drawImage(canvas,0,0);
          colors.push([.42,.5,.58].map(u=>{
            const ndc=eyePoint(u,.75).project(camera);
            return Array.from(ctx.getImageData((1+ndc.x)*copy.width/2,(1-ndc.y)*copy.height/2,1,1).data.slice(0,3));
          }));
        }
      }
      return { ahead, colors, hits, samples: patch.length * 36, fov: camera.fov, grips, eye: eye.toArray() };
    } finally {
      if (legacy) mount.add(rider);
      game.lastFrame = performance.now();
      game.animationFrame = requestAnimationFrame(game.frame);
    }
  }, legacyControl);
}

test("grid keeps both grips by the wheel and the entire lower eye patch unobstructed", async ({}, testInfo) => {
  test.setTimeout(180_000);
  const vite = await startIsolatedViteServer("rider-occlusion", { logLevel: "silent" });
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({executablePath: chromeExecutable(), args:["--ignore-gpu-blocklist"]});
    // The narrow 390×844 case is a desktop/mouse render sample, not phone play;
    // touch portrait is covered by the landscape gate rotation tests.
    for (const [width,height,dpr] of [[1280,720,1],[390,844,2]]) {
      const page=await browser.newPage({ viewport:{width,height}, deviceScaleFactor:dpr });
      await page.goto(vite.resolvedUrls!.local[0]);
      await page.getByRole("button", { name: "单人计时赛" }).click();
      await expect(page.locator('[data-menu-action="start"]')).toBeEnabled();
      await page.locator('[data-menu-action="start"]').click();
      for (const entry of ["first", "restart", "return", "old-seat-control"]) {
        const legacy = entry === "old-seat-control";
        const result=await inspectGrid(page,legacy);
        if (legacy) {
          expect(result.hits.wheel).toBeGreaterThan(50);
          expect(Math.min(...result.grips.map(g=>g.distance))).toBeGreaterThan(.18);
          break;
        }
        expect(result.hits, `${width} ${entry}: frontmost mesh across eye patch`).toEqual({face:result.samples});
        expect(Math.max(...result.grips.map(g=>g.distance))).toBeLessThan(.10);
        expect(Math.min(...result.ahead.slice(0,-1))).toBeGreaterThan(4);
        expect(result.ahead.at(-1)).toBeLessThan(-5.5);
        expect(result.fov).toBe(60);
        for (const [left,skin,right] of result.colors) {
          expect(Math.max(...left,...right)).toBeLessThan(110);
          expect(skin[0]).toBeGreaterThan(180); expect(skin[0]-skin[2]).toBeGreaterThan(50);
        }
        if (entry === "first") {
          await page.keyboard.down("ArrowLeft");
          await page.waitForFunction(() => {
            const { kartView } = (window as any).__kartDebug;
            return (window as any).kartGame.snapshot().phase === "countdown" &&
              kartView.activeRiderAction?.getClip().name === "f41" &&
              kartView.visualSteer < -0.5;
          });
          const leftWheelAngle = await page.evaluate(() => (window as any).__kartDebug.kartView.wheels[0].mesh.matrix.elements[1]);
          await page.keyboard.up("ArrowLeft");
          await page.keyboard.down("ArrowRight");
          await page.waitForFunction(() => {
            const { kartView } = (window as any).__kartDebug;
            return (window as any).kartGame.snapshot().phase === "countdown" &&
              kartView.activeRiderAction?.getClip().name === "f42" &&
              kartView.visualSteer > 0.5;
          });
          const rightWheelAngle = await page.evaluate(() => (window as any).__kartDebug.kartView.wheels[0].mesh.matrix.elements[1]);
          expect(leftWheelAngle * rightWheelAngle).toBeLessThan(0);
          await page.keyboard.up("ArrowRight");
          await page.waitForFunction(() => (window as any).__kartDebug.kartView.activeRiderAction?.getClip().name === "f40");
        }
        await page.waitForFunction(()=>(window as any).kartGame.snapshot().phase === "racing");
        await page.keyboard.down("ArrowUp"); await page.keyboard.down("ArrowRight");
        await page.waitForFunction(()=>(window as any).__kartDebug.kartView.activeRiderAction.getClip().name === "f42");
        await page.keyboard.press("Escape"); await page.keyboard.up("ArrowRight"); await page.keyboard.up("ArrowUp");
        if(entry === "restart") {
          await page.locator('[data-pause-overlay] [data-modal-action="quit"]').click();
          await page.locator('[data-menu-action="start"]').click();
        } else {
          await page.locator('[data-pause-overlay] [data-modal-action="restart"]').click();
        }
        if(entry === "first") await testInfo.attach(`grid-${width}-restart`, { body:await page.screenshot(),contentType:"image/png" });
      }
      await page.close();
    }
  } finally {
    await browser?.close(); await vite.close();
  }
});
