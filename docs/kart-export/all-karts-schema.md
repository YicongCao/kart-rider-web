# GF3044 all-kart export contract

This contract is shared by the asset exporter and the runtime. Treat it as
frozen unless both sides update together.

## Catalog

`public/assets/karts/index.json`

```json
{
  "version": 1,
  "source": "GF3044 DataPack2 + etc_/itemTable.kml",
  "stats": { "catalog": 0, "exported": 0, "missingModel": 0, "assetsOnly": 0 },
  "karts": [
    {
      "id": "cotton1",
      "name": "cotton1",
      "displayName": "棉花糖 C1",
      "itemId": 11,
      "status": "exported",
      "reason": null,
      "grade": 1,
      "engineGrade": 1,
      "kartType": 2,
      "subCat": 1,
      "orgColorId": 4,
      "baseKart": null,
      "addonId": null,
      "hideChar": false,
      "linkCharacterId": null,
      "modelUrl": "/assets/karts/cotton1/kart.gltf",
      "metaUrl": "/assets/karts/cotton1/kart_meta.json"
    }
  ]
}
```

`status` is one of `exported`, `assets_only`, `missing_model`, `unsupported`.
Only `exported` entries carry `modelUrl`/`metaUrl` and are selectable. A
directory with a model but no catalog row is still exported and placed in
`assets_only` with a synthetic id so nothing is silently dropped. Missing
catalog models keep an audit reason and are not rendered.

## Per-kart metadata

`public/assets/karts/<id>/kart_meta.json`

```json
{
  "version": 1,
  "id": "cotton19",
  "name": "cotton19",
  "source": { "pack": "DataPack2_00004.rho5", "path": "kart_/cotton19" },
  "rig": {
    "root": "ReKart",
    "riderMount": "Relement",
    "handle": "handle",
    "wheels": ["wheel0", "wheel1", "wheel2", "wheel3"],
    "ports": [{ "name": "mod1d1", "kind": "port" }],
    "firePorts": [{ "name": "mod1a2", "kind": "fire" }],
    "hideCharacter": false
  },
  "transform": {
    "enabled": true,
    "accelFactor": 1.79,
    "timeMs": 100,
    "states": {
      "idle": "f00",
      "transformIn": "f01",
      "boost": "f02",
      "transformOut": "f03"
    }
  },
  "animations": ["f01", "f03"],
  "parameters": {}
}
```

`animations` lists exactly the names of `kart.gltf.animations` in file order.
A static mesh uses `[]`. Optional `geometryOmissions` identifies source node
paths, zero-based face indices and the reason for a documented geometry loss.

All rig lookups are by node name and are optional. The runtime must not fail a
kart because `handle`, a wheel, `port0`, or the rider mount is absent. Ports are
read from `param.xml`/regional `param@cn.xml` keys `Port0..`, `Port1..`,
`FirePort0..`; `port0` remains a legacy fallback for cotton1.

## Animations

Animation tracks are standard glTF animations in `kart.gltf`, named `f00` to
`f06`. Every animated node must be exported with TRS (or a matrix that
decomposes to the same TRS), and animation values must use the same local
coordinate convention as the rest pose.

Visibility is not representable in glTF. `kart_animations.json` carries only
visibility tracks:

```json
{
  "version": 1,
  "sequences": {
    "f00": {
      "durationMs": 0,
      "visibility": [
        { "node": "mod1b1", "keys": [{ "t": 0, "visible": false }] }
      ]
    }
  }
}
```

`transform.states` maps a primary state to its sequence ID when either a clip
or a visibility entry exists. Resolve the glTF clip and visibility sequence
independently. For a visibility-only state, retain the current local pose and
apply the sequence keys (`t` in seconds) using its own clock (`durationMs` in
milliseconds). For cotton19, f00 and f02 use this path. A clip can also exist
without a visibility entry.

The runtime applies visibility after the glTF mixer update. A sequence with no
visibility tracks still needs an entry when the source `VisTontroller` has
non-trivial records.

## Transform state machine

When `transform.enabled` is false the runtime always uses `idle`. When true:

- `idle`: hold/loop `idle`.
- boost begins: play `transformIn` once, then hold `boost`.
- boost ends: play `transformOut` once, then return to `idle`.

If a state clip is absent, keep the previous valid pose instead of throwing.
`f04`-`f06` are exported and documented when present but are not guessed into
the four primary states.

## Textures

Textures live under `public/assets/karts/textures/<sha256>.png` and are shared
by content hash. Every glTF `image.uri` must resolve. Body textures are composed
from the source `0.png`/`1.png` and the catalog `<color>` row for `orgColorId`;
do not hard-code cotton1 colours.
