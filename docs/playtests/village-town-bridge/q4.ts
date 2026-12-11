import { resolve } from "node:path";
import { TrackCollision } from "../../../src/game/track-collision";
import { loadTrack } from "../../../tests/support/drift-course";
const orig = (TrackCollision.prototype as any).addFace;
let logs:any[] = [];
(TrackCollision.prototype as any).addFace = function(tri:any, kind:any, tol:any, overlay:any) {
  const {a,b,c}=tri;
  if (Math.min(a.x,b.x,c.x)<=119.26 && Math.max(a.x,b.x,c.x)>=119.26 && Math.min(a.z,b.z,c.z)<=-280 && Math.max(a.z,b.z,c.z)>=-280) {
    logs.push({a:a.toArray().map((v:number)=>+v.toFixed(2)),b:b.toArray().map((v:number)=>+v.toFixed(2)),c:c.toArray().map((v:number)=>+v.toFixed(2)),kind,tol,overlay});
  }
  return orig.call(this,tri,kind,tol,overlay);
};
const { collision } = await loadTrack("village_I02", resolve("public/assets"));
console.log('addFace calls',logs.length);
for (const l of logs) console.log(JSON.stringify(l));
