import type { MapPinsQuery } from '@/entities/map-pin/api/map-pins.types';

/**
 * 지도 핀 조회 타일 (설계문서 5.1).
 *
 * - 타일 좌표는 Web Mercator로 계산한다. 줌 z에서 세계 전체는 256 × 2^z px 정사각형이다.
 * - 타일 한 변은 1024px이므로 한 축의 타일 수는 2^(z-2)개다.
 * - 카카오 레벨 L은 Mercator 줌 20 - L에 대응한다 (Z0 = 20, 실측 19.92~19.99).
 * - 서버 최대 조회 범위(위도·경도 폭 1.0도) 때문에 타일 줌은 11보다 작게 내려가지 않고,
 *   카카오 레벨 11 이상에서는 핀을 조회하지 않는다.
 */

export type MapPinTile = {
  z: number;
  x: number;
  y: number;
};

export type MapPinTileBounds = MapPinsQuery;

export const MAP_PIN_TILE_SIZE_PX = 1024;
export const KAKAO_LEVEL_MERCATOR_ZOOM_OFFSET = 20;
export const MIN_MAP_PIN_TILE_ZOOM = 11;
export const MAX_MAP_PIN_LEVEL = 10;

const WORLD_TILE_SIZE_PX = 256;
const MAX_MERCATOR_LAT = 85.05112878;

function tileCount(z: number) {
  return (WORLD_TILE_SIZE_PX * 2 ** z) / MAP_PIN_TILE_SIZE_PX;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

/** 카카오 레벨에 대응하는 타일 줌. 핀을 조회하지 않는 레벨이면 null. */
export function getMapPinTileZoom(level: number) {
  if (level > MAX_MAP_PIN_LEVEL) {
    return null;
  }

  return Math.max(KAKAO_LEVEL_MERCATOR_ZOOM_OFFSET - level, MIN_MAP_PIN_TILE_ZOOM);
}

/** 경도를 타일 x 좌표(소수)로 바꾼다. */
function lngToTileX(lng: number, z: number) {
  return ((lng + 180) / 360) * tileCount(z);
}

/** 위도를 타일 y 좌표(소수)로 바꾼다. y는 북쪽에서 남쪽으로 커진다. */
function latToTileY(lat: number, z: number) {
  const radians = (clamp(lat, -MAX_MERCATOR_LAT, MAX_MERCATOR_LAT) * Math.PI) / 180;

  return ((1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2) * tileCount(z);
}

function tileXToLng(x: number, z: number) {
  return (x / tileCount(z)) * 360 - 180;
}

function tileYToLat(y: number, z: number) {
  return (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / tileCount(z)))) * 180) / Math.PI;
}

function getTilesAtZoom(bounds: MapPinTileBounds, z: number): MapPinTile[] {
  const maxIndex = tileCount(z) - 1;
  const minX = clamp(Math.floor(lngToTileX(bounds.sw_lng, z)), 0, maxIndex);
  const maxX = clamp(Math.ceil(lngToTileX(bounds.ne_lng, z)) - 1, minX, maxIndex);
  const minY = clamp(Math.floor(latToTileY(bounds.ne_lat, z)), 0, maxIndex);
  const maxY = clamp(Math.ceil(latToTileY(bounds.sw_lat, z)) - 1, minY, maxIndex);
  const tiles: MapPinTile[] = [];

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      tiles.push({ z, x, y });
    }
  }

  return tiles;
}

/**
 * 남서·북동 모서리로 주어진 범위에 걸친 타일 목록.
 * 범위의 북동쪽 끝이 타일 경계와 정확히 겹치면 그 너머의 타일은 포함하지 않는다.
 */
export function getMapPinTilesForBounds(bounds: MapPinTileBounds, level: number): MapPinTile[] {
  const z = getMapPinTileZoom(level);

  return z === null ? [] : getTilesAtZoom(bounds, z);
}

/**
 * 타일을 한 단계 아래 줌의 하위 타일 4개로 나눈다 (설계문서 5.4).
 * 범위를 주면 그 범위에 걸친 하위 타일만 반환한다.
 */
export function getMapPinChildTiles(tile: MapPinTile, bounds?: MapPinTileBounds): MapPinTile[] {
  const children = [0, 1].flatMap((dy) =>
    [0, 1].map((dx) => ({ z: tile.z + 1, x: tile.x * 2 + dx, y: tile.y * 2 + dy })),
  );

  if (!bounds) {
    return children;
  }

  const visible = new Set(getTilesAtZoom(bounds, tile.z + 1).map(getMapPinTileKey));

  return children.filter((child) => visible.has(getMapPinTileKey(child)));
}

/** 타일의 남서·북동 모서리. 핀 조회 API의 조회 범위로 그대로 사용한다. */
export function getMapPinTileBounds({ z, x, y }: MapPinTile): MapPinTileBounds {
  return {
    sw_lat: tileYToLat(y + 1, z),
    sw_lng: tileXToLng(x, z),
    ne_lat: tileYToLat(y, z),
    ne_lng: tileXToLng(x + 1, z),
  };
}

/** 두 범위가 겹치는 부분. 겹치지 않으면 null. */
export function getMapPinTileBoundsIntersection(
  a: MapPinTileBounds,
  b: MapPinTileBounds,
): MapPinTileBounds | null {
  const intersection = {
    sw_lat: Math.max(a.sw_lat, b.sw_lat),
    sw_lng: Math.max(a.sw_lng, b.sw_lng),
    ne_lat: Math.min(a.ne_lat, b.ne_lat),
    ne_lng: Math.min(a.ne_lng, b.ne_lng),
  };

  return intersection.sw_lat < intersection.ne_lat && intersection.sw_lng < intersection.ne_lng
    ? intersection
    : null;
}

export function getMapPinTileKey({ z, x, y }: MapPinTile) {
  return `${z}/${x}/${y}`;
}

/** 서버와 같이 경계를 양쪽 모두 포함해 판단한다. */
export function isInMapPinTileBounds(
  position: { lat: number; lng: number },
  bounds: MapPinTileBounds,
) {
  return (
    position.lat >= bounds.sw_lat &&
    position.lat <= bounds.ne_lat &&
    position.lng >= bounds.sw_lng &&
    position.lng <= bounds.ne_lng
  );
}
