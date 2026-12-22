import {
  getMapPinTileKey,
  getMapPinTilesForBounds,
  type MapPinTile,
  type MapPinTileBounds,
} from '@/entities/map-pin';
import type { MapViewport } from '@/shared/ui/map';

type MoveDirection = { dx: -1 | 0 | 1; dy: -1 | 0 | 1 };

/** 화면 폭의 5% 미만 움직임은 방향으로 보지 않는다 (설계문서 6.11). */
const MIN_MOVE_RATIO = 0.05;

export function toMapPinTileBounds(viewport: MapViewport): MapPinTileBounds {
  return {
    sw_lat: viewport.southWest.lat,
    sw_lng: viewport.southWest.lng,
    ne_lat: viewport.northEast.lat,
    ne_lng: viewport.northEast.lng,
  };
}

export function getViewportTiles(viewport: MapViewport): MapPinTile[] {
  return getMapPinTilesForBounds(toMapPinTileBounds(viewport), viewport.level);
}

function getAxisDirection(delta: number, size: number): -1 | 0 | 1 {
  if (Math.abs(delta) < size * MIN_MOVE_RATIO) {
    return 0;
  }

  return delta > 0 ? 1 : -1;
}

/** 같은 레벨에서 지도 중심이 움직인 방향. 레벨이 바뀌었거나 거의 움직이지 않았으면 null. */
function getMoveDirection(previous: MapViewport, current: MapViewport): MoveDirection | null {
  if (previous.level !== current.level) {
    return null;
  }

  const getCenter = ({ northEast, southWest }: MapViewport) => ({
    lat: (northEast.lat + southWest.lat) / 2,
    lng: (northEast.lng + southWest.lng) / 2,
  });
  const from = getCenter(previous);
  const to = getCenter(current);
  const dx = getAxisDirection(to.lng - from.lng, current.northEast.lng - current.southWest.lng);
  // 타일 y는 남쪽으로 커지므로 위도와 부호가 반대다.
  const dy = getAxisDirection(from.lat - to.lat, current.northEast.lat - current.southWest.lat);

  return dx === 0 && dy === 0 ? null : { dx, dy };
}

/**
 * 이동 방향 쪽 prefetch(설계문서 6.11)를 적용했다면 미리 받았을 타일.
 * 화면에 걸친 타일을 둘러싼 한 칸 바깥 타일 중 이동 방향 쪽 줄만 고른다.
 */
export function getPrefetchCandidateTiles(
  previous: MapViewport,
  current: MapViewport,
): MapPinTile[] {
  const direction = getMoveDirection(previous, current);
  const tiles = getViewportTiles(current);

  if (!direction || tiles.length === 0) {
    return [];
  }

  const xs = tiles.map((tile) => tile.x);
  const ys = tiles.map((tile) => tile.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const edgeX = direction.dx > 0 ? maxX + 1 : minX - 1;
  const edgeY = direction.dy > 0 ? maxY + 1 : minY - 1;
  const candidates = new Map<string, MapPinTile>();
  const add = (x: number, y: number) => {
    const tile = { z: tiles[0].z, x, y };
    candidates.set(getMapPinTileKey(tile), tile);
  };

  if (direction.dx !== 0) {
    for (let y = minY - 1; y <= maxY + 1; y += 1) {
      add(edgeX, y);
    }
  }

  if (direction.dy !== 0) {
    for (let x = minX - 1; x <= maxX + 1; x += 1) {
      add(x, edgeY);
    }
  }

  return [...candidates.values()];
}
