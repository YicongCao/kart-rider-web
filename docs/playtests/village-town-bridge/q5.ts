import { resolve } from "node:path";
import { TrackCollision } from "../../../src/game/track-collision";
import { loadTrack } from "../../../tests/support/drift-course";
const proto:any = TrackCollision.prototype;
console.log('has addFace', typeof proto.addFace, Object.getOwnPropertyNames(proto));
const orig = proto.addFace;
let n=0, mins={x:1e9,z:1e9}, maxs={x:-1e9,z:-1e9};
proto.addFace = function(tri:any, kind:any, tol:any, overlay:any) {
  n++;
  const {a,b,c}=tri;
  const minx=Math.min(a.x,b.x,c.x), maxx=Math.max(a.x,b.x,c.x), minz=Math.min(a.z,b.z,c.z), maxz=Math.max(a.z,b.z,c.z);
  mins.x=Math.min(mins.x,minx); maxs.x=Math.max(maxs.x,maxx); mins.z=Math.min(mins.z,minz); maxs.z=Math.max(maxs.z,maxz);
  if (minx<=119.26 && maxx>=119.26 && minz<=-280 && maxz>=-280) console.log('CALL', tri.a.toArray(),tri.b.toArray(),tri.c.toArray());
  return orig.call(this,tri,kind,tol,overlay);
};
const { collision } = await loadTrack("village_I02", resolve("public/assets"));
console.log('addFace calls',n,'bounds',mins,maxs);
console.log('q',collision.groundHeight(119.26,10.08,-280));
