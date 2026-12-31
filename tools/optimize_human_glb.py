#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""human.glb 경량화(순수 Python·numpy, 외부 도구/네트워크 불필요).

SwingCheck — `models/human.glb` (Innerscene CC0 53본 리그, 4.99 MB) 를 런타임·리그를
하나도 바꾸지 않고 재인코딩한다.

  1) 쓰이지 않는 TEXCOORD_0 제거 — `serve3d/js/rig.js` 의 `createBodyMaterial()` 은
     텍스처 맵(map) 없는 MeshStandardMaterial 이라 UV 를 전혀 읽지 않는다.
  2) 정점 용접 — 같은 위치·법선·관절·가중치를 가진 UV 이음매 중복 정점 17,471개를 합친다
     (70,985 → 53,514). 65,536 미만이라 인덱스를 UNSIGNED_SHORT 로 줄일 수 있다(4→2바이트).
  3) 스켈레톤(53본 노드 이름·회전·이동·스케일·계층)·inverseBindMatrices·재질·extras 는 그대로(지문 검증).

레벨:
  lossless (기본, 적용분) : 위 1~2만. 정점 속성 float32 비트 동일 → 4,994,820 → 3,016,032 B
  quant-n                : + NORMAL 정규화 int8(KHR_mesh_quantization). 스키닝 비트 동일, 셰이딩만 0.39° 이내
  quant                  : + WEIGHTS_0 정규화 uint8. −61% 로 가장 작지만 스킨드 위치가 나노미터~마이크로미터 변함

POSITION 은 접지 않는다 — three.js GLTFLoader 는 메시 노드 변환을 bindMatrix 에 반영하지 않고
bind 하므로(AttachedBindMode), 위치를 정수화해 노드 스케일로 복원하면 스키닝이 깨진다(실측).

사용:
    python3 tools/optimize_human_glb.py models/human.glb -o out.glb --level lossless
    python3 tools/optimize_human_glb.py --measure models/human.glb          # 구조 측정만
"""
import argparse
import hashlib
import json
import struct
import sys

import numpy as np

MAGIC_GLTF = 0x46546C67
CHUNK_JSON = 0x4E4F534A
CHUNK_BIN = 0x004E4942
COMP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def read_glb(path):
    data = open(path, "rb").read()
    magic, ver, length = struct.unpack("<III", data[:12])
    assert magic == MAGIC_GLTF and ver == 2, "GLB 2.0 이 아님"
    assert length == len(data), "GLB 길이 헤더 불일치"
    off = 12
    chunks = []
    while off < length:
        clen, ctype = struct.unpack("<II", data[off:off + 8])
        chunks.append((ctype, data[off + 8:off + 8 + clen]))
        off += 8 + clen
    assert chunks[0][0] == CHUNK_JSON and chunks[1][0] == CHUNK_BIN
    j = json.loads(chunks[0][1].decode("utf-8"))
    return j, chunks[1][1]


def accessor_bytes(j, binbuf, idx):
    a = j["accessors"][idx]
    bv = j["bufferViews"][a["bufferView"]]
    off = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    n = a["count"] * COMP[a["type"]]
    dt = {5120: "i1", 5121: "u1", 5122: "<i2", 5123: "<u2", 5125: "<u4", 5126: "<f4"}[a["componentType"]]
    stride = bv.get("byteStride")
    if stride and stride != np.dtype(dt).itemsize * COMP[a["type"]]:
        raw = np.frombuffer(binbuf, dtype=np.uint8, count=stride * a["count"], offset=off).reshape(a["count"], stride)
        arr = np.frombuffer(raw[:, :np.dtype(dt).itemsize * COMP[a["type"]]].tobytes(), dtype=dt)
    else:
        arr = np.frombuffer(binbuf, dtype=dt, count=n, offset=off)
    return arr.reshape(a["count"], COMP[a["type"]]) if COMP[a["type"]] > 1 else arr


def measure(path):
    j, bn = read_glb(path)
    prim = j["meshes"][0]["primitives"][0]
    a = lambda k: j["accessors"][prim["attributes"][k] if isinstance(k, str) and k in prim["attributes"] else prim[k]]
    pos = accessor_bytes(j, bn, prim["attributes"]["POSITION"])
    nor = accessor_bytes(j, bn, prim["attributes"]["NORMAL"])
    uv = accessor_bytes(j, bn, prim["attributes"]["TEXCOORD_0"]) if "TEXCOORD_0" in prim["attributes"] else None
    jn = accessor_bytes(j, bn, prim["attributes"]["JOINTS_0"])
    wt = accessor_bytes(j, bn, prim["attributes"]["WEIGHTS_0"])
    idx = accessor_bytes(j, bn, prim["indices"])
    skin = j["skins"][0]
    out = {
        "file_bytes": len(open(path, "rb").read()),
        "json_bytes": len(json.dumps(j).encode()),
        "vertices": int(pos.shape[0]),
        "triangles": int(idx.shape[0] // 3),
        "unique_positions": int(np.unique(pos, axis=0).shape[0]),
        "attributes": sorted(prim["attributes"].keys()),
        "index_component": "u32" if idx.dtype == np.uint32 else ("u16" if idx.dtype == np.uint16 else str(idx.dtype)),
        "joints": len(skin["joints"]),
        "bone_names": [j["nodes"][i].get("name") for i in skin["joints"]],
        "animations": len(j.get("animations", [])),
        "textures": len(j.get("textures", [])),
        "images": len(j.get("images", [])),
        "materials": [m.get("name") for m in j.get("materials", [])],
        "extensionsUsed": j.get("extensionsUsed", []),
        "extensionsRequired": j.get("extensionsRequired", []),
        "weight_sums": [float(wt.astype(np.float64).sum(1).min()), float(wt.astype(np.float64).sum(1).max())],
    }
    return out


def bone_fingerprint(j, bn):
    """스켈레톤(53본 노드 TRS·계층·inverseBindMatrices) 지문 — 최적화 전후가 같아야 한다."""
    skin = j["skins"][0]
    nodes = []
    for i in skin["joints"]:
        n = j["nodes"][i]
        nodes.append({k: n[k] for k in ("name", "rotation", "translation", "scale", "matrix", "children") if k in n})
    ibm = accessor_bytes(j, bn, skin["inverseBindMatrices"])
    h = hashlib.sha256()
    h.update(json.dumps(nodes, sort_keys=True, separators=(",", ":")).encode())
    h.update(np.ascontiguousarray(ibm, dtype="<f4").tobytes())
    return h.hexdigest()


def build(src, dst, level="quant"):
    j, bn = read_glb(src)
    assert len(j["meshes"]) == 1 and len(j["meshes"][0]["primitives"]) == 1, "단일 메시·단일 프리미티브만 지원"
    prim = j["meshes"][0]["primitives"][0]
    attrs = prim["attributes"]
    pos = accessor_bytes(j, bn, attrs["POSITION"]).astype(np.float64)
    nor = accessor_bytes(j, bn, attrs["NORMAL"]).astype(np.float64)
    jn = accessor_bytes(j, bn, attrs["JOINTS_0"]).astype(np.uint8)
    wt = accessor_bytes(j, bn, attrs["WEIGHTS_0"]).astype(np.float64)
    idx = accessor_bytes(j, bn, prim["indices"]).astype(np.int64)
    ibm = accessor_bytes(j, bn, j["skins"][0]["inverseBindMatrices"]).astype("<f4")
    skin = j["skins"][0]
    mesh_node_idx = next(i for i, n in enumerate(j["nodes"]) if n.get("mesh") == 0 and n.get("skin") == 0)
    mesh_node = j["nodes"][mesh_node_idx]
    assert not any(k in mesh_node for k in ("matrix", "rotation", "translation", "scale")), "메시 노드에 기존 변환이 있음 — 스크립트 확장 필요"

    # ── 1) 정점 용접: 위치가 같은 정점은 법선·관절·가중치도 같은지 확인 후 하나로 ──
    key_pos = np.ascontiguousarray(pos).view(np.dtype((np.void, pos.dtype.itemsize * 3))).ravel()
    uniq, inv = np.unique(key_pos, return_inverse=True)
    newn = len(uniq)
    # 대표 인덱스 첫 등장
    rep = np.full(newn, -1, dtype=np.int64)
    for i in range(len(pos) - 1, -1, -1):
        rep[inv[i]] = i
    # 같은 그룹의 법선·관절·가중치가 모두 같은지 (다르면 용접 불가)
    same = (np.array_equal(nor[rep][inv], nor) and np.array_equal(jn[rep][inv], jn) and np.array_equal(wt[rep][inv], wt))
    assert same, "위치가 같아도 법선/가중치가 다른 정점이 있음 — 용접 불가"
    P = pos[rep].copy()
    N = nor[rep].copy()
    J = jn[rep].copy()
    W = wt[rep].copy()
    new_idx = inv[idx].astype(np.int64)                # 원래 정점 인덱스 → 용접된 정점 인덱스

    # ── 2) 정점 속성 인코딩 ──────────────────────────────────────────────────
    # POSITION 은 float32 그대로 둔다 — three.js GLTFLoader 는 메시 노드 변환을 bindMatrix 에
    # 반영하지 않고 bind 하므로(AttachedBindMode), 위치를 정수로 접으려면 노드 스케일이 필요하고
    # 그러면 스키닝이 깨진다(실측 확인). 법선·가중치만 접는다.
    buffers = []          # (bytes, target)
    accessors = []
    bufferViews = []

    def add_view(b, target=None, stride=None):
        bufferViews.append({"buffer": 0, "byteOffset": 0, "byteLength": len(b), **({"byteStride": stride} if stride else {}), **({"target": target} if target else {})})
        buffers.append(b)
        return len(bufferViews) - 1

    def add_acc(view, ctype, atype, count, **kw):
        a = {"bufferView": view, "componentType": ctype, "count": int(count), "type": atype}
        a.update(kw)
        accessors.append(a)
        return len(accessors) - 1

    FLOAT, UBYTE, USHORT, BYTE = 5126, 5121, 5123, 5120
    new_attrs = {}
    # POSITION: 원본 float32 값 그대로(용접만)
    v = add_view(P.astype("<f4").tobytes(), 34962)
    new_attrs["POSITION"] = add_acc(v, FLOAT, "VEC3", newn,
                                    min=[float(x) for x in P.min(0)], max=[float(x) for x in P.max(0)])
    assert newn <= 65535
    if level == "lossless":
        v = add_view(N.astype("<f4").tobytes(), 34962)
        new_attrs["NORMAL"] = add_acc(v, FLOAT, "VEC3", newn)
        v = add_view(J.tobytes(), 34962)
        new_attrs["JOINTS_0"] = add_acc(v, UBYTE, "VEC4", newn)
        v = add_view(W.astype("<f4").tobytes(), 34962)
        new_attrs["WEIGHTS_0"] = add_acc(v, FLOAT, "VEC4", newn)
        ext_used = None
    else:
        # NORMAL: 정규화 int8 (3 + 1 패딩 = stride 4) — 최대 각도 오차 0.39° (KHR_mesh_quantization)
        nl = np.linalg.norm(N, axis=1, keepdims=True)
        Nn = N / np.where(nl > 1e-9, nl, 1.0)
        qn = np.clip(np.round(Nn * 127.0), -127, 127).astype("i1")
        nbuf = np.zeros((newn, 4), dtype="i1")
        nbuf[:, :3] = qn
        v = add_view(nbuf.tobytes(), 34962, stride=4)
        new_attrs["NORMAL"] = add_acc(v, BYTE, "VEC3", newn, normalized=True)
        # JOINTS_0 u8 그대로
        v = add_view(J.tobytes(), 34962)
        new_attrs["JOINTS_0"] = add_acc(v, UBYTE, "VEC4", newn)
        ext_used = ["KHR_mesh_quantization"]
        if level == "quant-n":
            # 법선만 접음 — 스키닝(정점 위치)은 비트 동일
            v = add_view(W.astype("<f4").tobytes(), 34962)
            new_attrs["WEIGHTS_0"] = add_acc(v, FLOAT, "VEC4", newn)
        else:
            # WEIGHTS_0 정규화 u8 — 최대잉여법: 합이 정확히 255가 되게 소수부가 큰 성분부터 +1
            s = W.sum(1, keepdims=True)
            Wq = W / np.where(s > 0, s, 1.0)
            f = Wq * 255.0
            qw = np.floor(f).astype(np.int64)
            rem = (255 - qw.sum(1)).astype(np.int64)
            frac = f - qw
            order = np.argsort(-frac, axis=1, kind="stable")
            for r in np.nonzero(rem)[0]:
                qw[r, order[r, :rem[r]]] += 1
            assert (qw >= 0).all() and (qw <= 255).all() and (qw.sum(1) == 255).all()
            wbuf = qw.astype(np.uint8)
            v = add_view(wbuf.tobytes(), 34962)
            new_attrs["WEIGHTS_0"] = add_acc(v, UBYTE, "VEC4", newn, normalized=True)
    v = add_view(new_idx.astype("<u2").tobytes(), 34963)
    idx_acc = add_acc(v, USHORT, "SCALAR", len(new_idx))
    v = add_view(ibm.tobytes())
    ibm_acc = add_acc(v, FLOAT, "MAT4", ibm.shape[0])

    # ── 버퍼 조립(4바이트 정렬 패딩) ──
    out_buf = bytearray()
    for bv, b in zip(bufferViews, buffers):
        while len(out_buf) % 4:
            out_buf.append(0)
        bv["byteOffset"] = len(out_buf)
        out_buf += b
    while len(out_buf) % 4:
        out_buf.append(0)

    nj = {"asset": j["asset"].copy(), "scene": j.get("scene", 0), "scenes": j["scenes"], "nodes": j["nodes"],
          "materials": j["materials"], "meshes": [{"name": j["meshes"][0].get("name"), "primitives": [{"attributes": new_attrs, "indices": idx_acc, "material": prim.get("material", 0)}]}],
          "skins": [{"joints": skin["joints"], "inverseBindMatrices": ibm_acc, **({"name": skin["name"]} if "name" in skin else {})}],
          "accessors": accessors, "bufferViews": bufferViews, "buffers": [{"byteLength": len(out_buf)}]}
    if "name" in j["meshes"][0]:
        nj["meshes"][0]["name"] = j["meshes"][0]["name"]
    nj["asset"]["generator"] = j["asset"].get("generator", "") + " → SwingCheck tools/optimize_human_glb.py (" + level + ")"
    if ext_used:
        nj["extensionsUsed"] = ext_used
        nj["extensionsRequired"] = ext_used

    # 지문: 스켈레톤은 손대지 않았으므로 원본과 같아야 한다.
    fp_before = bone_fingerprint(j, bn)
    fp_after = bone_fingerprint(nj, out_buf)
    assert fp_before == fp_after, "스켈레톤 지문이 달라짐"

    js = json.dumps(nj, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    while len(js) % 4:
        js += b" "
    total = 12 + 8 + len(js) + 8 + len(out_buf)
    with open(dst, "wb") as f:
        f.write(struct.pack("<III", MAGIC_GLTF, 2, total))
        f.write(struct.pack("<II", len(js), CHUNK_JSON)); f.write(js)
        f.write(struct.pack("<II", len(out_buf), CHUNK_BIN)); f.write(out_buf)
    return {"level": level, "src_bytes": len(open(src, "rb").read()), "dst_bytes": total,
            "vertices_before": int(len(pos)), "vertices_after": newn, "bone_fingerprint": fp_after,
            "mesh_node": mesh_node_idx}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("-o", "--out")
    ap.add_argument("--level", choices=["lossless", "quant-n", "quant"], default="lossless")
    ap.add_argument("--measure", action="store_true")
    a = ap.parse_args()
    if a.measure:
        j, bn = read_glb(a.src)
        m = measure(a.src)
        m["bone_fingerprint"] = bone_fingerprint(j, bn)
        print(json.dumps(m, ensure_ascii=False, indent=1))
        return
    r = build(a.src, a.out, a.level)
    print(json.dumps(r, ensure_ascii=False))


if __name__ == "__main__":
    main()
