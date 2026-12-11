import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MeshBasicMaterial, Mesh, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
const track="village_I02";
const loader=new GLTFLoader().register(parser=>({name:"local",loadBufferView:async(index:number)=>{const view=parser.json.bufferViews[index];const start=view.byteOffset??0;return Uint8Array.from(readFileSync(resolve(`public/assets/tracks/${track}/track.bin`)).subarray(start,start+view.byteLength)).buffer;},loadMaterial:async(index:number)=>new MeshBasicMaterial({name:parser.json.materials[index].name})}));
const gltf=await loader.parseAsync(readFileSync(resolve(`public/assets/tracks/${track}/track.gltf`),"utf8"),"");
gltf.scene.updateMatrixWorld(true);
for (const [meshId, tri] of [[36,126],[36,132],[37,2013],[37,2019],[37,2088],[37,3726]]) {
 gltf.scene.traverse(n=>{ if(!(n instanceof Mesh)) return; if(gltf.parser.associations.get(n)?.meshes!==meshId) return;
  const pos=n.geometry.getAttribute('position'), idx=n.geometry.index!; const v=(i:number)=>new Vector3().fromBufferAttribute(pos,idx.getX(i)).applyMatrix4(n.matrixWorld);
  const a=v(tri), b=v(tri+1), c=v(tri+2);
  const p=new Vector3(119.26,8.58,-280);
  const ab=(b.x-a.x)*(p.z-a.z)-(b.z-a.z)*(p.x-a.x);
  const bc=(c.x-b.x)*(p.z-b.z)-(c.z-b.z)*(p.x-b.x);
  const ca=(a.x-c.x)*(p.z-c.z)-(a.z-c.z)*(p.x-c.x);
  console.log('mesh',meshId,'tri',tri,'a',a.toArray().map(v=>+v.toFixed(2)),'b',b.toArray().map(v=>+v.toFixed(2)),'c',c.toArray().map(v=>+v.toFixed(2)),'edges',ab.toFixed(3),bc.toFixed(3),ca.toFixed(3));
 });
}
