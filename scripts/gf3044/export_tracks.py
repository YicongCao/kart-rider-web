#!/usr/bin/env python3
"""Batch-convert GF3044 courses; cache scenes separately from route selection and publication."""
import argparse
from concurrent.futures import ProcessPoolExecutor
from hashlib import sha256
from itertools import repeat
import json
import math
import os
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))  # explicitly trusted siblings, including when invoked with python -I
from sources import LEGACY, catalog, prepare, unpack

ASSETS = HERE.parents[1] / 'public/assets'
THEMES = dict(beach='滨海', brodi='布罗迪', castle='城堡', china='龙行华夏', desert='沙漠', factory='工厂', fairy='童话', forest='森林', gold='黄金文明', ice='冰山', jurassic='侏罗纪', mechanic='机械', mine='矿山', moonhill='月光之城', nemo='积木', northeu='太空', nymph='精灵', park='游乐场', pirate='海盗', steam='蒸汽', sword='刀剑', tomb='墓地', village='城镇', wkc='WKC', world='世界')


def dump(path, obj, pretty=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(obj, ensure_ascii=False, allow_nan=False, indent=2 if pretty else None, separators=None if pretty else (',',':'))+'\n')
    tmp.replace(path)


def load(path):
    return json.loads(path.read_bytes())


def scene_signature(cache):
    h = sha256()
    for name in ('scene.py','track_data.py','kt_s1_parse.py'):
        h.update((HERE/name).read_bytes())
    for p in sorted((cache/'stamps').glob('theme_*')):
        h.update(p.name.encode()); h.update(p.read_bytes())
    return h.hexdigest()


def scene_job(item, cache, signature):
    from scene import convert
    i, row = item
    folder = row.get('folder', i); stem = 'track_'+folder; theme=i.split('_')[0]
    src = cache/'unpacked'/stem; dst=cache/'scenes'/i
    token = signature+(cache/'stamps'/stem).read_text()
    expected = ['track.gltf','track.bin','sky.gltf','sky.bin','track_meta.json','render.json']
    try:
        if (dst/'signature').is_file() and (dst/'signature').read_text()==token and all((dst/f).is_file() for f in expected):
            return i, None
        texbase=cache/'unpacked'
        prefs=[src/'texture',texbase/('theme_'+row.get('texTheme',theme))/'texture',texbase/('theme_'+theme)/'texture',texbase/'theme_common/texture']
        roots=list(dict.fromkeys(prefs+sorted(texbase.glob('theme_*/texture'))))
        dst.mkdir(parents=True,exist_ok=True)
        with TemporaryDirectory(dir=dst.parent) as tmp:
            tmp=Path(tmp)
            stats={base:convert(src/f,tmp,base,roots,cache/'textures') for f,base in [('track.1s','track'),('skydome.1s','sky')]}
            dump(tmp/'render.json',stats);(tmp/'signature').write_text(token)
            for name in expected+['signature']:(tmp/name).replace(dst/name)
        return i, None
    except Exception as err:
        return i, f'{type(err).__name__}: {err}'


def install(src,dst):
    dst.parent.mkdir(exist_ok=True,parents=True)
    if dst.is_file() and os.path.samefile(src,dst): return
    # Never modify cache contents through a hard link. Replace the directory entry instead.
    tmp=dst.with_name(dst.name+'.installing')
    try: os.link(src,tmp)
    except OSError: shutil.copyfile(src,tmp)
    tmp.replace(dst)


def publish_one(i, row, cache, assets, report):
    from route import build_route
    theme=i.split('_')[0]; out=assets/'tracks'/i; raw=cache/'scenes'/i; un=cache/'unpacked'; card=un/('track_'+i)
    meta=load(raw/'track_meta.json'); report['render']=load(raw/'render.json')
    mm=meta['minimap']; cfg=load(assets/'tracks.json'); style=next((t for t in cfg[:4] if t['id']==theme),cfg[0]); half=style['halfWidth']
    if row.get('gameType')=='flag':raise ValueError('track@zz.bml: flag arena (laps=0); no authored lap for time trial')
    route, choice=build_route(meta,half); report['route']=choice
    if not route: raise ValueError('route: '+choice['status'])
    if not mm or not all(math.isfinite(mm[k]) for k in ('centerX','centerY','scale')) or mm['scale']<=0: raise ValueError('no valid ToMinimap projection')
    paths=dict(card='card.png',thumb='thumb.png',minimap='minimap.png',music='music.ogg',scene='track.gltf',sky='sky.gltf',route='route.json')
    p=route['points'][0]; entry={**{k:f'tracks/{i}/{v}' for k,v in paths.items()},'id':i,'theme':THEMES[theme],'name':row['name'],'difficulty':int(row.get('difficulty',2)),
        **{k:style[k] for k in ('accent','skyColor','fogColor')},'halfWidth':half,'length':route['length'],'start':p['p'],'startYaw':round(math.atan2(p['f'][0],p['f'][2]),5),
        'minimapProjection':{k:mm[k] for k in ('centerX','centerY','scale')}}
    music=sorted((un/('sound_bgm_'+theme)).glob('*.ogg'),key=lambda p:(not p.name.lower().startswith(theme),p.name))
    report['musicSource']=music[0].name
    files={f:raw/f for f in ('track.gltf','sky.gltf','track.bin','sky.bin')};files.update({'card.png':card/'xt_trackCard.png','thumb.png':card/'xt_trackThumb.png','minimap.png':card/'xt_minimap.png','music.ogg':music[0]})
    if not all(src.is_file() for src in files.values()): raise ValueError('missing source image/audio')
    for f in ('track.gltf','sky.gltf'):
        for image in load(raw/f)['images']:
            name=Path(image['uri']).name; install(cache/'textures'/name,assets/'tracks/textures'/name)
    for f,src in files.items(): install(src,out/f)
    dump(out/'meta.json',entry,True);dump(out/'route.json',route)
    return entry


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data',type=Path,required=True); parser.add_argument('--cache',type=Path,required=True)
    parser.add_argument('--jobs',type=int,default=4);parser.add_argument('--ids',nargs='+');parser.add_argument('--prepare-only',action='store_true');parser.add_argument('--scenes-only',action='store_true');parser.add_argument('--assets',type=Path,default=ASSETS)
    args=parser.parse_args();data,cache,assets=(p.resolve() for p in (args.data,args.cache,args.assets))
    named,excluded=catalog(data,cache); selected={i:x for i,x in named.items() if i not in LEGACY and (not args.ids or i in args.ids)}
    if args.ids and set(args.ids)!=selected.keys():parser.error('unknown or legacy ID')
    prepare(data,cache)
    for row in selected.values():
        if 'folder' in row:unpack(data,cache,'track_'+row['folder'])
    if args.prepare_only:return
    errors={};sig=scene_signature(cache)
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        for i,err in pool.map(scene_job,selected.items(),repeat(cache),repeat(sig)):
            if err:errors[i]=err
            print(i,err or 'scene ready',flush=True)
    if args.scenes_only:return bool(errors)
    index=load(assets/'tracks.json'); legacy=[t for t in index if t['id'] in LEGACY.values()]; result={t['id']:t for t in index if t['id'] not in selected and t not in legacy}
    if len(legacy)!=4:raise ValueError('missing original four entries')
    for t in legacy:
        p=assets/'tracks'/t['id']/'meta.json'
        if load(p)!=t:dump(p,t,True)
    reportdir=assets.parents[1]/'docs/track-export'; manifest=reportdir/'manifest.json'
    reports=load(manifest)['tracks'] if manifest.exists() and args.ids else {}
    for i,row in selected.items():
        report={'name':row['name'],'source':row.get('folder',i),'gameType':row.get('gameType')};reports[i]=report
        try:
            if i in errors:raise ValueError(errors[i])
            entry=publish_one(i,row,cache,assets,report);result[i]=entry;report['status']='exported'
        except (ValueError,IndexError,FileNotFoundError,KeyError) as e:
            report.update(status='failed',reason=str(e));errors[i]=str(e)
        print(i, report['status'], report.get('reason',''),flush=True)
    dump(assets/'tracks.json',legacy+[result[i] for i in sorted(result)],True)
    dump(manifest,{'legacy':LEGACY,'excludedUnnamed':excluded,'tracks':dict(sorted(reports.items()))},True)
    print(f'{len(result)} published; {len(errors)} failures in this run; {len(excluded)} unnamed archives excluded')
    return bool(errors)

if __name__=='__main__':sys.exit(main())
