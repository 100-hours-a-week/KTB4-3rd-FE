import { describe, expect, it } from 'vitest';

import {
  getMapPinChildTiles,
  getMapPinTileBounds,
  getMapPinTileKey,
  getMapPinTilesForBounds,
  getMapPinTileZoom,
  isInMapPinTileBounds,
  type MapPinTile,
} from '@/entities/map-pin';

const GANGNAM = { lat: 37.4979, lng: 127.0276 };

function viewportAround(center: { lat: number; lng: number }, latSpan: number, lngSpan: number) {
  return {
    sw_lat: center.lat - latSpan / 2,
    sw_lng: center.lng - lngSpan / 2,
    ne_lat: center.lat + latSpan / 2,
    ne_lng: center.lng + lngSpan / 2,
  };
}

describe('지도 핀 타일 줌', () => {
  it('카카오 레벨 L은 Mercator 줌 20 - L에 대응한다', () => {
    expect(getMapPinTileZoom(1)).toBe(19);
    expect(getMapPinTileZoom(5)).toBe(15);
    expect(getMapPinTileZoom(9)).toBe(11);
  });

  it('레벨 10에서는 줌 11 타일을 사용하고, 레벨 11 이상에서는 조회하지 않는다', () => {
    expect(getMapPinTileZoom(10)).toBe(11);
    expect(getMapPinTileZoom(11)).toBeNull();
    expect(getMapPinTilesForBounds(viewportAround(GANGNAM, 0.5, 0.5), 11)).toEqual([]);
  });
});

describe('지도 핀 타일 목록', () => {
  it('타일 경계에 걸치지 않은 작은 범위는 타일 1개에 들어간다', () => {
    const tiles = getMapPinTilesForBounds(viewportAround(GANGNAM, 0.0001, 0.0001), 5);
    const [tile] = tiles;

    expect(tiles).toHaveLength(1);
    expect(isInMapPinTileBounds(GANGNAM, getMapPinTileBounds(tile))).toBe(true);
  });

  it('범위가 타일 경계에 걸치면 걸친 타일을 모두 반환한다', () => {
    const tile: MapPinTile = { z: 15, x: 6986, y: 3174 };
    const bounds = getMapPinTileBounds(tile);
    const corner = { lat: bounds.sw_lat, lng: bounds.ne_lng };

    const tiles = getMapPinTilesForBounds(viewportAround(corner, 0.001, 0.001), 5);

    expect(tiles.map(getMapPinTileKey)).toEqual([
      '15/6986/3174',
      '15/6987/3174',
      '15/6986/3175',
      '15/6987/3175',
    ]);
  });

  it('범위의 북동쪽 끝이 타일 경계와 정확히 겹치면 그 너머의 타일은 포함하지 않는다', () => {
    const tile: MapPinTile = { z: 15, x: 6986, y: 3174 };

    expect(getMapPinTilesForBounds(getMapPinTileBounds(tile), 5)).toEqual([tile]);
  });

  it('iPhone 16 화면(레벨 5)은 1024px 타일 최대 4개에 걸친다', () => {
    // 393×780px 화면의 레벨 5 범위 (개선 전 측정값)
    const tiles = getMapPinTilesForBounds(viewportAround(GANGNAM, 0.0281, 0.0178), 5);

    expect(tiles.length).toBeGreaterThanOrEqual(1);
    expect(tiles.length).toBeLessThanOrEqual(4);
  });
});

describe('지도 핀 타일 범위', () => {
  it('인접한 타일은 경계를 공유하고 겹치지 않는다', () => {
    const left = getMapPinTileBounds({ z: 15, x: 6986, y: 3174 });
    const right = getMapPinTileBounds({ z: 15, x: 6987, y: 3174 });
    const below = getMapPinTileBounds({ z: 15, x: 6986, y: 3175 });

    expect(right.sw_lng).toBe(left.ne_lng);
    expect(below.ne_lat).toBe(left.sw_lat);
  });

  it('위 레벨 타일 1개의 범위는 아래 레벨 타일 4개를 합친 범위와 같다', () => {
    const parent = getMapPinTileBounds({ z: 14, x: 3493, y: 1587 });
    const children = [
      { z: 15, x: 6986, y: 3174 },
      { z: 15, x: 6987, y: 3174 },
      { z: 15, x: 6986, y: 3175 },
      { z: 15, x: 6987, y: 3175 },
    ].map(getMapPinTileBounds);

    expect(Math.min(...children.map((bounds) => bounds.sw_lat))).toBeCloseTo(parent.sw_lat, 10);
    expect(Math.min(...children.map((bounds) => bounds.sw_lng))).toBeCloseTo(parent.sw_lng, 10);
    expect(Math.max(...children.map((bounds) => bounds.ne_lat))).toBeCloseTo(parent.ne_lat, 10);
    expect(Math.max(...children.map((bounds) => bounds.ne_lng))).toBeCloseTo(parent.ne_lng, 10);
  });

  it('가장 넓은 타일(줌 11)도 서버 최대 조회 범위 1.0도를 넘지 않는다', () => {
    const [tile] = getMapPinTilesForBounds(viewportAround(GANGNAM, 0.0001, 0.0001), 10);
    const bounds = getMapPinTileBounds(tile);

    expect(tile.z).toBe(11);
    expect(bounds.ne_lng - bounds.sw_lng).toBeLessThanOrEqual(1);
    expect(bounds.ne_lat - bounds.sw_lat).toBeLessThanOrEqual(1);
  });

  it('경계 위의 핀은 양쪽 타일 모두에 포함된다', () => {
    const left = getMapPinTileBounds({ z: 15, x: 6986, y: 3174 });
    const right = getMapPinTileBounds({ z: 15, x: 6987, y: 3174 });
    const pin = { lat: (left.sw_lat + left.ne_lat) / 2, lng: left.ne_lng };

    expect(isInMapPinTileBounds(pin, left)).toBe(true);
    expect(isInMapPinTileBounds(pin, right)).toBe(true);
  });
});

describe('하위 타일', () => {
  const parent: MapPinTile = { z: 14, x: 3493, y: 1587 };

  it('타일을 한 단계 아래 줌의 하위 타일 4개로 나눈다', () => {
    expect(getMapPinChildTiles(parent).map(getMapPinTileKey)).toEqual([
      '15/6986/3174',
      '15/6987/3174',
      '15/6986/3175',
      '15/6987/3175',
    ]);
  });

  it('하위 타일은 한 단계 아래 레벨의 타일과 같은 격자다', () => {
    const child = getMapPinChildTiles(parent)[3];
    const childBounds = getMapPinTileBounds(child);
    const center = {
      lat: (childBounds.sw_lat + childBounds.ne_lat) / 2,
      lng: (childBounds.sw_lng + childBounds.ne_lng) / 2,
    };

    expect(getMapPinTilesForBounds(viewportAround(center, 0.0001, 0.0001), 5)).toEqual([child]);
  });

  it('범위를 주면 그 범위에 걸친 하위 타일만 반환한다', () => {
    const northWestChild = getMapPinTileBounds({ z: 15, x: 6986, y: 3174 });
    const inside = {
      lat: (northWestChild.sw_lat + northWestChild.ne_lat) / 2,
      lng: (northWestChild.sw_lng + northWestChild.ne_lng) / 2,
    };

    expect(
      getMapPinChildTiles(parent, viewportAround(inside, 0.0001, 0.0001)).map(getMapPinTileKey),
    ).toEqual(['15/6986/3174']);
  });
});
