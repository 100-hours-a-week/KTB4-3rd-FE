import { describe, expect, it } from 'vitest';

import {
  getMapPinTileBounds,
  getMapPinTileCacheSeed,
  getMapPinTileKey,
  type CachedMapPinTile,
  type MapPinItem,
  type MapPinTile,
} from '@/entities/map-pin';

const PARENT: MapPinTile = { z: 14, x: 3493, y: 1587 };
const GRANDPARENT: MapPinTile = { z: 13, x: 1746, y: 793 };
const TILE_A: MapPinTile = { z: 15, x: 6986, y: 3174 };
const TILE_B: MapPinTile = { z: 15, x: 6987, y: 3174 };
const TILE_C: MapPinTile = { z: 15, x: 6986, y: 3175 };
const TILE_D: MapPinTile = { z: 15, x: 6987, y: 3175 };

function pinIn(tile: MapPinTile, id: number): MapPinItem {
  const bounds = getMapPinTileBounds(tile);
  return {
    type: 'COMMUNITY',
    id,
    lat: (bounds.sw_lat + bounds.ne_lat) / 2,
    lng: (bounds.sw_lng + bounds.ne_lng) / 2,
  };
}

function cached(items: MapPinItem[], updatedAt: number, limitExceeded = false): CachedMapPinTile {
  return {
    data: { message: 'ok', data: { items, limit: 500, limit_exceeded: limitExceeded } },
    updatedAt,
  };
}

function lookupFrom(entries: [MapPinTile, CachedMapPinTile][]) {
  const cache = new Map(entries.map(([tile, value]) => [getMapPinTileKey(tile), value]));
  return (tile: MapPinTile) => cache.get(getMapPinTileKey(tile));
}

describe('줌인: 위 레벨 타일 재사용', () => {
  it('위 레벨 타일의 핀을 이 타일 범위로 걸러서 쓰고, 원본 캐시 시각을 유지한다', () => {
    const seed = getMapPinTileCacheSeed(
      TILE_A,
      lookupFrom([[PARENT, cached([pinIn(TILE_A, 1), pinIn(TILE_B, 2)], 1000)]]),
    );

    expect(seed?.data.data.items.map((pin) => pin.id)).toEqual([1]);
    expect(seed?.data.data.limit_exceeded).toBe(false);
    expect(seed?.updatedAt).toBe(1000);
  });

  it('바로 위가 limit_exceeded면 더 위 레벨에서 찾는다', () => {
    const seed = getMapPinTileCacheSeed(
      TILE_A,
      lookupFrom([
        [PARENT, cached([], 2000, true)],
        [GRANDPARENT, cached([pinIn(TILE_A, 1)], 1000)],
      ]),
    );

    expect(seed?.data.data.items.map((pin) => pin.id)).toEqual([1]);
    expect(seed?.updatedAt).toBe(1000);
  });
});

describe('줌아웃: 하위 타일 4개 합치기', () => {
  it('하위 타일 4개가 모두 캐시에 있으면 합치고, 가장 오래된 시각을 쓴다', () => {
    const seed = getMapPinTileCacheSeed(
      PARENT,
      lookupFrom([
        [TILE_A, cached([pinIn(TILE_A, 1)], 3000)],
        [TILE_B, cached([pinIn(TILE_B, 2)], 1000)],
        [TILE_C, cached([pinIn(TILE_C, 3), pinIn(TILE_A, 1)], 2000)],
        [TILE_D, cached([], 4000)],
      ]),
    );

    expect(seed?.data.data.items.map((pin) => pin.id).sort()).toEqual([1, 2, 3]);
    expect(seed?.data.data.limit_exceeded).toBe(false);
    expect(seed?.updatedAt).toBe(1000);
  });

  it('하나라도 없으면 재사용하지 않는다', () => {
    const seed = getMapPinTileCacheSeed(
      PARENT,
      lookupFrom([
        [TILE_A, cached([], 1000)],
        [TILE_B, cached([], 1000)],
        [TILE_C, cached([], 1000)],
      ]),
    );

    expect(seed).toBeUndefined();
  });

  it('합친 핀이 limit을 넘거나 하위 타일이 limit_exceeded면 서버와 같이 limit_exceeded로 만든다', () => {
    const many = Array.from({ length: 126 }, (_, index) => index);
    const overLimit = getMapPinTileCacheSeed(
      PARENT,
      lookupFrom(
        [TILE_A, TILE_B, TILE_C, TILE_D].map((tile, tileIndex) => [
          tile,
          cached(
            many.map((index) => pinIn(tile, tileIndex * 1000 + index)),
            1000,
          ),
        ]),
      ),
    );
    const childExceeded = getMapPinTileCacheSeed(
      PARENT,
      lookupFrom([
        [TILE_A, cached([], 1000, true)],
        [TILE_B, cached([], 1000)],
        [TILE_C, cached([], 1000)],
        [TILE_D, cached([], 1000)],
      ]),
    );

    expect(overLimit?.data.data).toMatchObject({ limit_exceeded: true, items: [] });
    expect(childExceeded?.data.data).toMatchObject({ limit_exceeded: true, items: [] });
  });
});
