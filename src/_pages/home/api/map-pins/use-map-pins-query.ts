import { useQueries } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import {
  getMapPinTileBounds,
  getMapPinTilesForBounds,
  isInMapPinTileBounds,
  mapPinsQueries,
  type MapPinItem,
} from '@/entities/map-pin';
import type { MapViewport } from '@/shared/ui/map';

type DisplayedPins = {
  pins: MapPinItem[];
  signature: string;
  /** 한 번이라도 타일 응답을 받아 표시한 적이 있는지 */
  loaded: boolean;
};

const EMPTY_DISPLAYED_PINS: DisplayedPins = { pins: [], signature: '', loaded: false };

function getPinKey(pin: Pick<MapPinItem, 'type' | 'id'>) {
  return `${pin.type}-${pin.id}`;
}

function getViewportTiles(viewport: MapViewport) {
  return getMapPinTilesForBounds(
    {
      sw_lat: viewport.southWest.lat,
      sw_lng: viewport.southWest.lng,
      ne_lat: viewport.northEast.lat,
      ne_lng: viewport.northEast.lng,
    },
    viewport.level,
  );
}

function getSignature(pins: Map<string, MapPinItem>) {
  return [...pins.values()]
    .map((pin) => `${getPinKey(pin)}@${pin.lat},${pin.lng}`)
    .sort()
    .join('|');
}

/**
 * 지도 범위의 핀을 타일 단위로 조회한다 (설계문서 5.1~5.3).
 *
 * - 화면에 걸친 타일마다 따로 조회하고, 타일 좌표가 query key이므로 같은 타일은 캐시를 그대로 쓴다.
 * - 타일 경계 위의 핀은 두 타일에서 모두 올 수 있어 type과 id로 중복을 제거한다.
 * - 아직 응답이 없거나 실패했거나 limit_exceeded인 타일은, 직전에 표시하던 핀 중
 *   그 타일 범위 안의 핀을 계속 보여준다. limit_exceeded는 핀이 없다는 뜻이 아니라
 *   너무 많아 목록을 받지 못했다는 뜻이기 때문이다.
 * - 카카오 레벨 11 이상에서는 조회하지 않고 직전 핀을 유지하며 `isZoomedOutTooFar`를 true로 둔다.
 */
export function useMapPinsQuery(viewport: MapViewport | null) {
  const tiles = useMemo(() => (viewport ? getViewportTiles(viewport) : []), [viewport]);
  const results = useQueries({ queries: tiles.map((tile) => mapPinsQueries.tile(tile)) });
  const [displayed, setDisplayed] = useState<DisplayedPins>(EMPTY_DISPLAYED_PINS);
  const isZoomedOutTooFar = viewport !== null && tiles.length === 0;

  const merged = new Map<string, MapPinItem>();
  let hasPendingTile = false;
  let hasResolvedTile = false;
  let isLimitExceeded = false;
  let limitExceededUpdatedAt = 0;

  tiles.forEach((tile, index) => {
    const result = results[index];
    const data = result?.data?.data;

    if (data && !data.limit_exceeded) {
      hasResolvedTile = true;
      data.items.forEach((pin) => merged.set(getPinKey(pin), pin));
      return;
    }

    if (data?.limit_exceeded) {
      isLimitExceeded = true;
      limitExceededUpdatedAt = Math.max(limitExceededUpdatedAt, result.dataUpdatedAt);
    }

    hasPendingTile = true;
    const bounds = getMapPinTileBounds(tile);
    displayed.pins
      .filter((pin) => isInMapPinTileBounds(pin, bounds))
      .forEach((pin) => merged.set(getPinKey(pin), pin));
  });

  let pins = displayed.pins;

  if (tiles.length > 0) {
    const signature = getSignature(merged);
    const loaded = displayed.loaded || hasResolvedTile;

    if (signature !== displayed.signature || loaded !== displayed.loaded) {
      pins = [...merged.values()];
      setDisplayed({ pins, signature, loaded });
    }
  }

  return {
    /** 첫 응답 전에는 undefined */
    pins: displayed.loaded || hasResolvedTile ? pins : undefined,
    isError: results.some((result) => result.isError),
    isFetching: results.some((result) => result.isFetching),
    isLimitExceeded,
    /** limit_exceeded 응답을 마지막으로 받은 시각. 응답마다 안내를 다시 띄우는 데 쓴다. */
    limitExceededUpdatedAt,
    // 범위가 없거나(현재 위치 갱신 중) 조회하지 않는 레벨이어도 직전 핀을 보여주는 중이다.
    isShowingPreviousRange: displayed.loaded && (hasPendingTile || tiles.length === 0),
    isZoomedOutTooFar,
    refetch: () =>
      Promise.all(
        results
          .filter((result) => result.isError || result.data?.data.limit_exceeded)
          .map((result) => result.refetch()),
      ),
  };
}
