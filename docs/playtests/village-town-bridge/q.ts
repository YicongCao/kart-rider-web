import { resolve } from "node:path";
import { loadTrack } from "../../../tests/support/drift-course";
const { collision } = await loadTrack("village_I02", resolve("public/assets"));
for (const y of [8.6, 9, 10.08, 20, 30, 5]) console.log(y, collision.groundHeight(119.26, y, -280), collision.groundHeight(133, y, -280), collision.groundHeight(105, y, -280));
const c: any = collision;
const cell = c.columns.get(Math.floor(119.26/4))?.get(Math.floor(-280/4));
console.log('cell', cell?.ground.length, 'walls', cell?.walls.length, 'resets', cell?.resets?.length);
for (const f of cell?.ground ?? []) {
  const t=f.triangle; console.log('face', t.a.toArray().map((v:number)=>+v.toFixed(2)), t.b.toArray().map((v:number)=>+v.toFixed(2)), t.c.toArray().map((v:number)=>+v.toFixed(2)), 'n', f.normal.toArray().map((v:number)=>+v.toFixed(2)));
}
