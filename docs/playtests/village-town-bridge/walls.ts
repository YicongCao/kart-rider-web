import { resolve } from "node:path";
import { loadTrack } from "../../../tests/support/drift-course";
const track=process.argv[2]??'village_I01';
const x=Number(process.argv[3]), y=Number(process.argv[4]), z=Number(process.argv[5]);
const { collision } = await loadTrack(track, resolve("public/assets"));
const c:any=collision;
const cx=Math.floor(x/4), cz=Math.floor(z/4);
for (let dx=-2;dx<=2;dx++) for (let dz=-2;dz<=2;dz++) {
 const cell=c.columns.get(cx+dx)?.get(cz+dz); if(!cell) continue;
 for (const f of cell.walls) {
  const {a,b,c:cc}=f.triangle; const minY=Math.min(a.y,b.y,cc.y), maxY=Math.max(a.y,b.y,cc.y);
  if (maxY<y-2||minY>y+3) continue;
  const n=f.normal;
  console.log('wall', 'cell',cx+dx,cz+dz,'n',n.toArray().map((v:number)=>+v.toFixed(2)),'a',a.toArray().map((v:number)=>+v.toFixed(2)),'b',b.toArray().map((v:number)=>+v.toFixed(2)),'c',cc.toArray().map((v:number)=>+v.toFixed(2)));
 }
}
console.log('queryWall yaw0', collision.queryWall(x,y,z,0,0.9,1.4));
console.log('queryWall yawPI', collision.queryWall(x,y,z,Math.PI,0.9,1.4));
