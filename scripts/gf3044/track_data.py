"""Extract the authored race data; mesh root and road frames use the same -90° X rotation."""
def world(v):
    return [v[0], v[2], -v[1]]


def metadata(root):
    meta = {'roads': [], 'start': None, 'minimap': None}
    for obj in root['trackObjects']:
        if obj['kind'] == 'ToRoad':
            for rec in obj['records']:
                meta['roads'].append({**rec, 'objName': obj['name'], 'cyclic': obj['cyclic'],
                    'positions': [world(p) for p in rec['positions']],
                    'frames': [{k: world(v) for k, v in f.items()} for f in rec['frames']]})
        elif obj['kind'] == 'TrackObject' and obj['name'] == 'track' and obj['property']:
            for node in obj['property']['value']['children']:
                if node['name'] == 'fog':
                    attrs = {a['name']: a['value'] for a in node['attributes']}
                    if all(k in attrs for k in 'rgb'):
                        meta['fogColor'] = '#' + ''.join(f'{int(attrs[k]):02x}' for k in 'rgb')
                if node['name'] == 'course':
                    meta['course'] = node  # retain authored branch and nested alternative courses
        elif obj['kind'] == 'ToMinimap':
            meta['minimap'] = {k: obj[k] for k in ('centerX','centerY','scale','canvasWidth','canvasHeight')}
        elif obj['kind'] == 'ToDummy' and obj['name'].lower() == 'start':
            meta['start'] = {'transform': obj['transform']}
    return meta
