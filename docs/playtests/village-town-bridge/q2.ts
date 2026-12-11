import { resolve } from "node:path";
import { loadTrack } from "../../../tests/support/drift-course";
const { collision } = await loadTrack("village_I02", resolve("public/assets"));
const c: any = collision;
let xs=[], zs=[], n=0, g=0;
for (const [x,col] of c.columns) for (const [z,cell] of col) { xs.push(x); zs.push(z); n++; g+=cell.ground.length; }
console.log('cells',n,'groundFaces',g,'x',Math.min(...xs),Math.max(...xs),'z',Math.min(...zs),Math.max(...zs));
for (let x=26;x<=34;x++) for (let z=-74;z<=-68;z++) {
 const cell=c.columns.get(x)?.get(z); if (cell) console.log(x,z,'ground',cell.ground.length,'walls',cell.walls.length);
}
console.log('hasOverlay',c.hasOverlay);
