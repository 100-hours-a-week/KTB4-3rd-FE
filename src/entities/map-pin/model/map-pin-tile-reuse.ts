import type { MapPinsResponse } from '@/entities/map-pin/api/map-pins.types';
import {
  getMapPinChildTiles,
  getMapPinTileBounds,
  isInMapPinTileBounds,
  MIN_MAP_PIN_TILE_ZOOM,
  type MapPinTile,
} from '@/entities/map-pin/model/map-pin-tile';

/**
 * 줌 레벨 간 타일 재사용 (설계문서 5.6).
 *
 * 핀 조회 API는 줌 레벨과 관계없이 같은 핀을 반환하고 타일은 레벨 간에 정확히 4분할되므로,
 * 다른 레벨의 캐시로 이 타일의 응답을 만들 수 있다.
 */

export type CachedMapPinTile = {
  data: MapPinsResponse;
  updatedAt: number;
};

/** 캐시에서 타일 응답을 찾는다. 없으면 undefined. */
export type MapPinTileCacheLookup = (tile: MapPinTile) => CachedMapPinTile | undefined;

function getParentTile({ z, x, y }: MapPinTile): MapPinTile {
  return { z: z - 1, x: Math.floor(x / 2), y: Math.floor(y / 2) };
}

/**
 * 줌인: 이 타일을 포함하는 위 레벨 타일 중 가장 가까운, limit_exceeded가 아닌 캐시를
 * 이 타일 범위로 걸러서 사용한다. 여러 단계 위도 찾는다.
 */
function fromAncestor(tile: MapPinTile, lookup: MapPinTileCacheLookup) {
  const bounds = getMapPinTileBounds(tile);

  for (let ancestor = getParentTile(tile); ancestor.z >= MIN_MAP_PIN_TILE_ZOOM;) {
    const cached = lookup(ancestor);

    if (cached && !cached.data.data.limit_exceeded) {
      return {
        data: {
          ...cached.data,
          data: {
            ...cached.data.data,
            items: cached.data.data.items.filter((pin) => isInMapPinTileBounds(pin, bounds)),
          },
        },
        updatedAt: cached.updatedAt,
      };
    }

    ancestor = getParentTile(ancestor);
  }

  return undefined;
}

/**
 * 줌아웃: 한 단계 아래 레벨의 타일 4개가 모두 캐시에 있으면 합쳐서 사용한다.
 * 하나라도 limit_exceeded이거나 합친 핀이 limit을 넘으면, 서버와 같이 limit_exceeded로 만든다.
 * 같은 위치인데 캐시 여부에 따라 화면이 달라지지 않게 하기 위해서다.
 */
function fromChildren(tile: MapPinTile, lookup: MapPinTileCacheLookup) {
  const children = getMapPinChildTiles(tile).map(lookup);

  if (children.some((child) => child === undefined)) {
    return undefined;
  }

  const cachedChildren = children as CachedMapPinTile[];
  const [first] = cachedChildren;
  const { limit } = first.data.data;
  const updatedAt = Math.min(...cachedChildren.map((child) => child.updatedAt));
  const items = new Map(
    cachedChildren.flatMap((child) =>
      child.data.data.items.map((pin) => [`${pin.type}-${pin.id}`, pin] as const),
    ),
  );
  const limitExceeded =
    cachedChildren.some((child) => child.data.data.limit_exceeded) || items.size > limit;

  return {
    data: {
      ...first.data,
      data: {
        limit,
        limit_exceeded: limitExceeded,
        items: limitExceeded ? [] : [...items.values()],
      },
    },
    updatedAt,
  };
}

/** 다른 줌 레벨의 캐시로 만든 타일 응답. 만들 수 없으면 undefined. */
export function getMapPinTileCacheSeed(
  tile: MapPinTile,
  lookup: MapPinTileCacheLookup,
): CachedMapPinTile | undefined {
  return fromAncestor(tile, lookup) ?? fromChildren(tile, lookup);
}
