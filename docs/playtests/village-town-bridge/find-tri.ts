import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MeshBasicMaterial, Mesh, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
const track=process.argv[2]??'village_I01';
const target=JSON.parse(process.argv[3]);
const bt=readFileSync(resolve(`public/assets/tracks/${track}/track.bin`));
const loader=new GLTFLoader().register(p=>({name:'x',loadBufferView:async(i:number)=>{const v=p.json.bufferViews[i];const s=v.byteOffset??0;return Uint8Array.from(bt.subarray(s,s+v.byteLength)).buffer;},loadMaterial:async(i:number)=>new MeshBasicMaterial({name:p.json.materials[i].name})}));
const gltf=await loader.parseAsync(readFileSync(resolve(`public/assets/tracks/${track}/track.gltf`),'utf8'),'');
gltf.scene.updateMatrixWorld(true);
gltf.scene.traverse(n=>{if(!(n instanceof Mesh))return;const id=gltf.parser.associations.get(n)?.meshes;const name=gltf.parser.json.nodes[gltf.parser.associations.get(n)?.nodes??-1]?.name;const pos=n.geometry.getAttribute('position'),idx=n.geometry.index;const count=idx?.count??pos.count;const v=(i:number)=>new Vector3().fromBufferAttribute(pos,idx?idx.getX(i):i).applyMatrix4(n.matrixWorld);
for(let i=0;i<count;i+=3){const vs=[v(i),v(i+1),v(i+2)];if(vs.some(p=>p.distanceTo(new Vector3(...target))<0.02)){console.log('mesh',id,name,'tri',i,vs.map(p=>p.toArray().map(x=>+x.toFixed(2))));}}
});
