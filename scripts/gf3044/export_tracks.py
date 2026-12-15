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
from sources import LEGACY, catalog, prepare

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


def scene_job(item, cache, signature, *, texture_source=None):
    from scene import convert
    i, row = item
    folder = row.get('folder', i); stem = 'track_'+folder; theme=i.split('_')[0]
    src = cache/'unpacked'/stem; dst=cache/'scenes'/i
    token = signature+(cache/'stamps'/stem).read_text()
    expected = ['track.gltf','track.bin','sky.gltf','sky.bin','track_meta.json','render.json']
    try:
        if (dst/'signature').is_file() and (dst/'signature').read_text()==token and all((dst/f).is_file() for f in expected):
            return i, None
        roots = []
        if texture_source is None:
            texbase=cache/'unpacked'
            prefs=[src/'texture',src,texbase/('theme_'+row.get('texTheme',theme))/'texture',texbase/('theme_'+theme)/'texture',texbase/'theme_common/texture']
            roots=list(dict.fromkeys(prefs+sorted(texbase.glob('theme_*/texture'))))
        dst.mkdir(parents=True,exist_ok=True)
        with TemporaryDirectory(dir=dst.parent) as tmp:
            tmp=Path(tmp)
            stats = {base: convert(src/f, tmp, base, roots, cache/'textures',
                                   texture_source=texture_source)
                     for f, base in [('track.1s','track'), ('skydome.1s','sky')]}
            dump(tmp/'render.json',stats);(tmp/'signature').write_text(token)
            for name in expected+['signature']:(tmp/name).replace(dst/name)
        return i, None
    except Exception as err:
        return i, f'{type(err).__name__}: {err}'


def install(src,dst):
    dst.parent.mkdir(exist_ok=True,parents=True)
    if dst.is_file() and os.path.samefile(src,dst): return
    # Never modify cache contents through a hard link. Replace the directory entry instead.
    with TemporaryDirectory(dir=dst.parent) as stage:
        tmp = Path(stage) / dst.name
        try: os.link(src,tmp)
        except OSError: shutil.copyfile(src,tmp)
        tmp.replace(dst)


def course_style(meta, theme, legacy):
    # The accepted four theme presets are UI/gameplay conventions, not measurements.
    preset=next((t for t in legacy if t['id']==theme),None)
    if preset:
        return {k:preset[k] for k in ('accent','skyColor','fogColor','halfWidth')}, 'legacy-theme'
    widths=[]
    for road in meta['roads']:
        if not road.get('gates') or not road.get('frames'):continue
        frame=road['frames'][0]; f=frame['forward']; span=math.hypot(f[0],f[2])
        if span<.01:continue
        # Horizontal extent of the authored checkpoint perpendicular to its direction.
        xs=[(p[0]*f[2]-p[2]*f[0])/span for p in road['positions']]
        if xs:
            w=(max(xs)-min(xs))/2
            if 4 <= w <= 100:widths.append(w)
    from statistics import median
    half=round(max(9.,min(28.,median(widths))),1) if widths else 16.
    # A track's native fog colour is also the clear colour behind its original skydome.
    color=meta.get('fogColor','#9ab4c5')
    return dict(accent=color,skyColor=color,fogColor=color,halfWidth=half), ('checkpoint-median-clamped' if widths else 'default-16')


def route_reason(choice, row):
    status = choice['status']
    if status == 'ok': return '闭环已通过路线选择与接缝检查。'
    if status.startswith('unsupported_mode:'):
        return f"track@zz.bml: gameType={row.get('gameType')}, laps={row.get('laps')}；非当前计时圈赛。"
    if status == 'separate_finish':
        ends = [f"{s['name']}: end={s['end']}, final={s['final']}" for s in choice['course'] if s.get('final') and s['final']!=s['end']]
        return f"原 course 声明独立终点（laps={row.get('laps','未指定')}）：" + '；'.join(ends)
    if status == 'unsupported_course_gap':
        ends = [f"{j['fromRecord']}→{j['toRecord']}: {j['gap']} m" for j in choice['unsupportedJoins']]
        return '未取得足够路面证据的 ToRoad 记录接缝：' + '；'.join(ends)
    if status == 'invalid_course':
        return f"{choice.get('reason',status)}: {json.dumps(choice.get('section',{}), ensure_ascii=False, sort_keys=True)}"
    return status


def publish_one(i, row, cache, assets, report, *, media=None, route_hold=None):
    from reviewed_road_sections import PARTS, install_scene, reviewed_scene
    from route import build_route
    theme=i.split('_')[0]; out=assets/'tracks'/i; raw=cache/'scenes'/i; un=cache/'unpacked'; card=un/('track_'+i)
    meta=load(raw/'track_meta.json'); report['render']=load(raw/'render.json')
    mm=meta['minimap']; style,report['styleSource']=course_style(meta,theme,load(assets/'tracks.json')[:4]); half=style['halfWidth']
    paths=dict(card='card.png',thumb='thumb.png',minimap='minimap.png',music='music.ogg',scene='track.gltf',sky='sky.gltf')
    if not mm or not all(math.isfinite(mm[k]) for k in ('centerX','centerY','scale')) or mm['scale']<=0:
        raise ValueError('no valid ToMinimap projection')
    native = media is not None
    theme_name = THEMES.get(theme, theme) if native else THEMES[theme]
    entry={**{k:f'tracks/{i}/{v}' for k,v in paths.items()},'id':i,'theme':theme_name,'name':row['name'],'difficulty':int(row.get('difficulty',2)),
        **{k:style[k] for k in ('accent','skyColor','fogColor')},'halfWidth':half,
        'minimapProjection':{k:mm[k] for k in ('centerX','centerY','scale')}}
    if native:
        entry.update(sourceId=row['folder'], laps=row['laps'])
    else:
        music=sorted((un/('sound_bgm_'+theme)).glob('*.ogg'),key=lambda p:(not p.name.lower().startswith(theme),p.name))
        media = {'card.png':card/'xt_trackCard.png','thumb.png':card/'xt_trackThumb.png',
                 'minimap.png':(card/'single/xt_minimap.png' if (card/'single/xt_minimap.png').is_file() else card/'xt_minimap.png'),
                 'music.ogg':music[0]}
    report['musicSource'] = media['music.ogg'].name
    files = {f:raw/f for f in ('track.gltf','sky.gltf','track.bin','sky.bin')}
    files.update(media)
    if not all(src.is_file() for src in files.values()): raise ValueError('missing source image/audio')
    scenes = {f: load(raw/f) for f in ('track.gltf','sky.gltf')}
    if native and not any(mesh.get('extras', {}).get('roadRanges') for mesh in scenes['track.gltf']['meshes']):
        raise ValueError('track.gltf has no source road triangle ranges')
    # Apply reviewed source faces at publication time, including on a scene-cache hit.
    reviewed = None
    if i in PARTS:
        source = un / ('track_' + (row.get('folder') or i)) / 'track.1s'
        reviewed = reviewed_scene(i, source, raw/'track.gltf')
        report['reviewedRoads'] = {
            'sourceBytes': source.stat().st_size,
            'sourceSha256': sha256(source.read_bytes()).hexdigest(),
            'triangles': sum(len(part.faces) for part in PARTS[i].values()),
            'gltfBytes': len(reviewed),
            'gltfSha256': sha256(reviewed).hexdigest(),
        }
    for scene in scenes.values():
        for image in scene['images']:
            name=Path(image['uri']).name; install(cache/'textures'/name,assets/'tracks/textures'/name)
    for f,src in files.items():
        if f == 'track.gltf' and reviewed is not None:
            install_scene(out/f, reviewed)
        else:
            install(src,out/f)
    report['assets']='exported'
    if native and route_hold is not None:
        route, choice = {}, {'status': route_hold['status']}
    elif native and (row.get('blocked') == 'true' or row.get('choosable') == 'false'):
        route, choice = {}, {'status': 'blocked'}
    elif native and (not row.get('gameType') or row['laps'] is None):
        route, choice = {}, {'status': 'missing_race_config'}
    elif native and (row.get('gameType') not in ('speed', 'item') or not row['laps']):
        route, choice = {}, {'status': f"unsupported_mode:{row.get('gameType')}"}
    elif row.get('gameType') in ('flag','bossGame'):
        route={}; choice={'status': 'unsupported_mode:'+row['gameType']}
    else:
        # The race catalog uses authored ToRoad only, with optional static-surface joins.
        # KAP bridge candidates are a separate investigation, not automatically promoted.
        route,choice=build_route(meta,half,scene_gltf=raw/'track.gltf')
    choice['explanation'] = route_hold['reason'] if native and route_hold is not None else route_reason(choice, row)
    report['route']=choice
    if not route:
        dump(out/'meta.json',entry,True)
        # This directory may have had a candidate from an earlier route algorithm.
        # Remove only the generated route, never original client data.
        (out/'route.json').unlink(missing_ok=True)
        return None
    p=route['points'][0];entry.update(route=f'tracks/{i}/route.json',length=route['length'],start=p['p'],startYaw=round(math.atan2(p['f'][0],p['f'][2]),5))
    dump(out/'meta.json',entry,True);dump(out/'route.json',route)
    return entry


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data',type=Path,required=True); parser.add_argument('--cache',type=Path,required=True)
    parser.add_argument('--jobs',type=int,default=4);parser.add_argument('--ids',nargs='+');parser.add_argument('--prepare-only',action='store_true');parser.add_argument('--scenes-only',action='store_true');parser.add_argument('--assets',type=Path,default=ASSETS)
    args=parser.parse_args();data,cache,assets=(p.resolve() for p in (args.data,args.cache,args.assets))
    if cache == data or cache.is_relative_to(data) or cache.is_relative_to(assets):
        parser.error('--cache must be outside --data and --assets')
    named,excluded=catalog(data,cache); selected={i:x for i,x in named.items() if i not in LEGACY and (not args.ids or i in args.ids)}
    if args.ids and set(args.ids)!=selected.keys():parser.error('unknown or legacy ID')
    prepare(data,cache,selected)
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
    reports = load(manifest)['tracks'] if manifest.exists() else {}
    if not args.ids:
        reports = {i: row for i, row in reports.items() if row.get('sourceFormat') == 'rho5'}
    for i,row in selected.items():
        report={'name':row['name'],'source':row.get('folder',i),'gameType':row.get('gameType')};reports[i]=report
        try:
            if i in errors:raise ValueError(errors[i])
            entry=publish_one(i,row,cache,assets,report)
            if entry:
                result[i]=entry;report['status']='exported'
            else:
                report.update(status='assets_only',reason=report['route']['explanation'])
        except (ValueError,IndexError,FileNotFoundError,KeyError) as e:
            report.update(status='failed',reason=str(e));errors[i]=str(e)
        print(i, report['status'], report.get('reason',''),flush=True)
    dump(assets/'tracks.json',legacy+[result[i] for i in sorted(result)],True)
    dump(manifest,{'legacy':LEGACY,'excludedUnnamed':excluded,'tracks':dict(sorted(reports.items()))},True)
    print(f'{len(result)} published; {len(errors)} failures in this run; {len(excluded)} unnamed archives excluded')
    return bool(errors)

if __name__=='__main__':sys.exit(main())
