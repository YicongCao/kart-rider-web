"""GF3044 track/skydome → indexed glTF. Bake the authored static pose; keep road ranges.

Based on kt_s1_gltf.py: inherited render slots, D3D winding and Z-up coordinates.
No CWD-relative texture lookup, synthetic geometry, or absolute source paths in glTF.
"""
from collections import defaultdict
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
import io
import json
import os
import re
import tempfile
import numpy as np
from PIL import Image
import kt_s1_parse as s
from track_data import metadata


def write_blob(path, data):
    if not path.exists():
        path.parent.mkdir(exist_ok=True, parents=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
            f.write(data)
        os.replace(f.name, path)


@lru_cache(maxsize=64)
def texture_dir(root):
    index = {}
    for p in sorted(root.rglob('*')):
        if p.suffix.lower() in ('.dds', '.tga', '.png', '.jpg', '.jpeg'):
            for k in (p.name.casefold(), p.stem.casefold()):
                index.setdefault(k, p)
    return index


@lru_cache(maxsize=8192)
def texture_file(src, shared):
    with Image.open(src) as im:
        if max(im.size) <= 1024 and im.format == 'PNG':
            data = src.read_bytes()
        else:
            im = im.convert('RGBA'); im.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
            buf = io.BytesIO(); im.save(buf, 'PNG'); data = buf.getvalue()
    name = sha256(data).hexdigest() + '.png'
    write_blob(shared / name, data)
    return name


def matrix(n):
    m = np.eye(4)
    if 'transform' in n:
        t = n['transform']
        basis, pos, scale = (t['basis'], t.get('position', t.get('translation')), t['scale']) if isinstance(t, dict) else (t, n['position'], n['scale'])
        m[:3,:3] = np.asarray(basis) * scale
        m[:3,3] = pos
    return m


def geometry(n):
    if 'geometry' in n:
        g = n['geometry']['value']; ps, ns, uv = [], [], []
        for f in g['faces']:
            for k in ((0,2,1) if f['winding'] else (0,1,2)):
                tc = g['texcoords'][f['texcoord'][k]]; ps.append(g['positions'][f['position'][k]])
                ns.append(g['normals'][tc['normalIndex']] if tc['normalIndex'] < len(g['normals']) else (0,1,0)); uv.append((tc['u'], tc['v']))
        return ps, ns, uv, None, np.arange(len(ps), dtype=np.uint32)
    vd = n['vertexData']['value']; ix = np.asarray(vd['indices'], dtype=np.uint32)
    if n['className'] == 'ReTriStrip' and ix.size >= 3:
        tris = np.column_stack((ix[:-2], ix[1:-1], ix[2:]))
        tris[1::2,:2] = tris[1::2,1::-1].copy()
        a,b,c = tris.T; ix = tris[(a!=b)&(b!=c)&(c!=a)].ravel()
    ps = vd['positions'] or []; normals = vd['normals'] or [(0,1,0)] * len(ps)
    uv = [u[0] if u else (0,0) for u in vd['uvs']]
    colors = vd['colors']
    if colors is not None:
        raw = np.array(colors, dtype=np.uint32)[:,None]
        colors = ((raw >> np.array([16,8,0,24],dtype=np.uint32)) & 255).astype(np.uint8)
    return ps, normals, uv, colors, ix


def collect_parts(root, src, base, *, trace=None):
    """Collect render batches in wire traversal order, optionally tracing each admitted part."""
    groups = defaultdict(list); seen = set(); movable_count = 0; degenerate = 0; empty = 0
    # These three source scenes consist of Object*/Plane*/Box* batches, not RoadObj*
    # subtrees. Their road and guard-rail materials still identify the actual triangles.
    anonymous_road_materials = {
        'track_castle_I01': r'^(road_(01|07)_j|side_(03|05)_j|ad_fence_[abc])$',
        'track_nemo_I01': r'^bk_(.*road.*|.*fence.*|sidefen_ss)$',
        'track_wkc_R05': r'^((wkc|r)_road\\d+_t|wkc_fence\\d+_t|f1_fence04_t|v_f1_fence|wkc_side_t01|ad_fence_[abc])$',
    }
    road_material = anonymous_road_materials.get(src.parent.name) if base == 'track' else None
    invalid_meshes = []
    def visit(n, parent, slots, road, owner=None, ancestors=()):
        nonlocal degenerate, empty, movable_count
        movable = owner is not None
        path = ancestors + (n,) if trace is not None else ()
        if movable and id(n) in seen:
            return  # already part of the main scene
        if not movable:
            seen.add(id(n))
        m = parent @ matrix(n); tex, cull, alpha, mode, diffuse = slots
        for slot in n.get('slots', []):
            if not slot: continue
            prop = slot['value']; kind = prop.get('kind')
            if kind == 'texture' and prop['name']: tex = prop['name']
            elif kind == 'backface': cull = prop['cull']
            elif 'alphaTestEnable' in prop: alpha = prop['alphaRef'] or 128 if prop['alphaTestEnable'] else None
            elif kind == 'material': mode, diffuse = prop['mode'], prop['diffuse']
        state = (tex,cull,alpha,mode,diffuse)
        road = road or n.get('name','').lower().startswith('road')
        if 'vertexData' in n or 'geometry' in n:
            p, normals, uv, col, ix = geometry(n)
            if not len(p) or ix.size < 3:
                empty += 1
            elif not (np.isfinite(m).all() and np.isfinite(p).all() and np.isfinite(normals).all() and np.isfinite(uv).all()):
                # The source contains non-renderable NaNs (e.g. hidden booster/water nodes).
                # Never poison bounds for the rest of the material batch.
                invalid_meshes.append(n.get('name', ''))
            else:
                if ix.size % 3 or ix.max() >= len(p): raise ValueError(f"bad triangle indices: {n['name']}")
                linear = m[:3,:3]; det = np.linalg.det(linear)
                if abs(det) < 1e-10:
                    degenerate += 1
                    nm = np.linalg.pinv(linear).T  # keep positions, including flattened scenery
                else: nm = np.linalg.inv(linear).T
                pos = np.asarray(p) @ linear.T + m[:3,3]; ns = np.asarray(normals) @ nm.T
                lens = np.linalg.norm(ns,axis=1); ns[lens < 1e-10] = (0,1,0); ns /= np.where(lens < 1e-10,1,lens)[:,None]
                if det < 0: ix = ix.reshape(-1,3)[:,[0,2,1]].ravel()
                traversable = road or bool(road_material and re.fullmatch(road_material, (tex or '').lower()))
                key = state + (col is not None,)
                groups[key].append((pos,ns,uv,col,ix,traversable and not movable))
                if trace is not None:
                    trace(key, path, owner)
                if movable: movable_count += 1
        for c in n.get('children', []): visit(c['value'],m,state,road,owner,path)
    initial = (None,2,None,0,0xffffffff)
    visit(root['scene']['value'] if base=='track' else root, np.eye(4),initial,False)
    for obj in root.get('trackObjects', []):
        if obj['kind']=='ToMovableObject': visit(obj['child']['value'],matrix(obj),initial,False,obj)
    stats = {'singularTransforms':degenerate,'skippedEmptyMeshes':empty,'nonFiniteMeshes':invalid_meshes,'movableMeshes':movable_count}
    return groups, stats


def convert(src, out, base, roots, shared):
    rd = s.Reader(src.read_bytes()); graph = s.Graph(); graph.PARSERS = s.TRACK_PARSERS
    root = graph.read_object(rd)['value']
    if rd.pos != len(rd.data):
        raise ValueError(f'{src.name}: {len(rd.data)-rd.pos} trailing bytes @ {rd.pos:#x}')
    groups, stats = collect_parts(root, src, base)
    gl = {'asset':{'version':'2.0','generator':'GF3044 static scene'},'extensionsUsed':['KHR_materials_unlit'],'scene':0,'scenes':[{'nodes':[0]}],
          'nodes':[{'rotation':[-2**-.5,0,0,2**-.5],'children':[]}], 'buffers':[], 'bufferViews':[], 'accessors':[], 'meshes':[], 'materials':[], 'textures':[], 'images':[]}
    buf = bytearray(); textures = {}; missing = set(); indexes = [texture_dir(path) for path in roots]
    def accessor(data, dtype, typ, ctype, *, indices=False, bounds=False, normalized=False):
        a = np.ascontiguousarray(data,dtype=dtype); off=len(buf); buf.extend(a.tobytes()); buf.extend(b'\0' * (-len(buf)%4))
        v=len(gl['bufferViews']); gl['bufferViews'].append({'buffer':0,'byteOffset':off,'byteLength':a.nbytes,'target':34963 if indices else 34962})
        acc={'bufferView':v,'count':len(a),'componentType':ctype,'type':typ}
        if bounds: acc.update(min=a.min(axis=0).tolist(),max=a.max(axis=0).tolist())
        if normalized: acc['normalized']=True
        gl['accessors'].append(acc);return len(gl['accessors'])-1
    for (tex,cull,alpha,mode,diffuse,has_col), parts in groups.items():
        mi=len(gl['meshes']); pbr={'roughnessFactor':1,'metallicFactor':0}
        material={'name':tex or '__default__','doubleSided':cull!=2,'pbrMetallicRoughness':pbr}
        if alpha is not None: material.update(alphaMode='MASK',alphaCutoff=alpha/255)
        if mode in (0,1): material['extensions']={'KHR_materials_unlit':{}}
        if mode==2: pbr['baseColorFactor']=[((diffuse>>shift)&255)/255 for shift in (16,8,0,24)]
        if tex:
            key=tex.casefold(); path=next((idx[k] for idx in indexes for k in (key,key.replace(' ','_'),key.replace(' ',''),key.replace('-','_')) if k in idx),None)
            if path:
                name=texture_file(path,shared)
                if name not in textures:
                    ti=textures[name]=len(gl['images']); gl['images'].append({'uri':'../textures/'+name});gl['textures'].append({'source':ti})
                pbr['baseColorTexture']={'index':textures[name]}
            else: missing.add(tex)
        if 'baseColorTexture' not in pbr:pbr.setdefault('baseColorFactor',[.7,.7,.7,1])
        gl['materials'].append(material)
        vert=offset=0; indices=[];ranges=[]
        for p,_,_,_,ix,road in parts:
            indices.append(ix+vert);vert+=len(p)
            if road:
                if ranges and sum(ranges[-1])==offset:ranges[-1][1]+=len(ix)
                else:ranges.append([offset,len(ix)])
            offset+=len(ix)
        attrs={k:accessor(np.concatenate([part[j] for part in parts]),'<f4',typ,5126,bounds=j==0) for j,k,typ in ((0,'POSITION','VEC3'),(1,'NORMAL','VEC3'),(2,'TEXCOORD_0','VEC2'))}
        if has_col:attrs['COLOR_0']=accessor(np.concatenate([x[3] for x in parts]),'u1','VEC4',5121,normalized=True)
        short=vert<=65535; ia=accessor(np.concatenate(indices),'<u2' if short else '<u4','SCALAR',5123 if short else 5125,indices=True)
        mesh={'primitives':[{'attributes':attrs,'indices':ia,'material':mi}]}
        if ranges:mesh['extras']={'roadRanges':ranges}
        gl['meshes'].append(mesh);gl['nodes'][0]['children'].append(len(gl['nodes']));gl['nodes'].append({'mesh':mi,'name':tex or '__default__'})
    if not gl['meshes'] or not gl['images']:raise ValueError(f'{src.name}: empty scene or zero textures')
    gl['buffers']=[{'uri':base+'.bin','byteLength':len(buf)}]
    (out/(base+'.bin')).write_bytes(buf);(out/(base+'.gltf')).write_text(json.dumps(gl,separators=(',',':'),allow_nan=False))
    report={'meshGroups':len(groups),'textures':len(textures),'binBytes':len(buf),**stats,'missingTextures':sorted(missing)}
    if base=='track':
        (out/'track_meta.json').write_text(json.dumps(metadata(root),separators=(',',':'),allow_nan=False))
    return report
