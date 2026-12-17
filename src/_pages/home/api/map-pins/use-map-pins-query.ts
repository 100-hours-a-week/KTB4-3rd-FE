import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import {
  getMapPinChildTiles,
  getMapPinTileBounds,
  getMapPinTileBoundsIntersection,
  getMapPinTileKey,
  getMapPinTilesForBounds,
  isInMapPinTileBounds,
  mapPinsQueries,
  shouldSkipMapPinTileRequest,
  type MapPinItem,
  type MapPinsResponse,
  type MapPinTile,
  type MapPinTileBounds,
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

function toBounds(viewport: MapViewport): MapPinTileBounds {
  return {
    sw_lat: viewport.southWest.lat,
    sw_lng: viewport.southWest.lng,
    ne_lat: viewport.northEast.lat,
    ne_lng: viewport.northEast.lng,
  };
}

/** 요청을 보내도 되는 타일과 그 하위 타일. */
function getFetchTileKeys(viewport: MapViewport | null) {
  if (!viewport) {
    return new Set<string>();
  }

  const bounds = toBounds(viewport);
  const tiles = getMapPinTilesForBounds(bounds, viewport.level);
  const childTiles = tiles.flatMap((tile) => getMapPinChildTiles(tile, bounds));

  return new Set([...tiles, ...childTiles].map(getMapPinTileKey));
}

function isSameViewport(a: MapViewport | null, b: MapViewport | null) {
  return (
    a !== null &&
    b !== null &&
    a.level === b.level &&
    a.southWest.lat === b.southWest.lat &&
    a.southWest.lng === b.southWest.lng &&
    a.northEast.lat === b.northEast.lat &&
    a.northEast.lng === b.northEast.lng
  );
}

function getSignature(pins: Map<string, MapPinItem>) {
  return [...pins.values()]
    .map((pin) => `${getPinKey(pin)}@${pin.lat},${pin.lng}`)
    .sort()
    .join('|');
}

type TileQueryResult = {
  data?: MapPinsResponse;
  isError: boolean;
  isFetching: boolean;
  refetch: () => Promise<unknown>;
};

function isLimitExceededResult(result: TileQueryResult | undefined) {
  return result?.data?.data.limit_exceeded === true;
}

/**
 * 지도 범위의 핀을 타일 단위로 조회한다 (설계문서 5.1~5.4, 5.6).
 *
 * - 화면에 걸친 타일마다 따로 조회하고, 타일 좌표가 query key이므로 같은 타일은 캐시를 그대로 쓴다.
 * - 이 타일의 캐시가 없으면 다른 줌 레벨의 캐시(위 레벨 타일, 또는 하위 타일 4개)로 바로 그린다.
 * - 타일 경계 위의 핀은 두 타일에서 모두 올 수 있어 type과 id로 중복을 제거한다.
 * - limit_exceeded 타일은 화면에 걸친 하위 타일(한 단계 아래 줌)로 나눠 다시 조회한다. 분할은 1단계까지만 한다.
 * - 하위 타일이나 이웃 타일이 최근(30초 안) limit_exceeded였던 타일은 빈 응답을 받을 가능성이 높아
 *   요청하지 않고 바로 하위 타일로 나눠 조회한다 (`shouldSkipMapPinTileRequest`).
 * - 하위 타일에서도 limit_exceeded면, 그 하위 타일 중 요청 범위(`fetchViewport`)에 걸친 부분만 잘라 한 번 더 조회한다.
 *   잘라 낸 범위 요청은 요청 범위가 그리는 범위와 같아진 뒤(디바운스가 끝난 뒤)에만 보낸다.
 *   화면 밖의 밀집 지점 때문에 화면 안의 핀까지 받지 못하는 경우를 막기 위해서다.
 *   잘라 낸 범위에서도 limit_exceeded면(화면 안에만 핀이 500개를 넘으면) 그 영역만 확대 안내 대상(`limitExceededTileKeys`)이 된다.
 * - 아직 응답이 없거나, 실패했거나, 분할 후에도 limit_exceeded인 영역은 직전에 표시하던 핀 중
 *   그 영역 안의 핀을 계속 보여준다. limit_exceeded는 핀이 없다는 뜻이 아니라
 *   너무 많아 목록을 받지 못했다는 뜻이기 때문이다.
 * - 요청은 `fetchViewport`에 걸친 타일만 보낸다. 아직 디바운스 중인 범위의 타일은 캐시만 그린다 (5.5).
 * - 카카오 레벨 11 이상에서는 조회하지 않고 직전 핀을 유지하며 `isZoomedOutTooFar`를 true로 둔다.
 */
export function useMapPinsQuery(
  /** 핀을 그릴 범위 */
  viewport: MapViewport | null,
  /** 요청을 보낼 범위 */
  fetchViewport: MapViewport | null = viewport,
) {
  const queryClient = useQueryClient();
  const bounds = useMemo(() => (viewport ? toBounds(viewport) : null), [viewport]);
  const tiles = useMemo(
    () => (viewport && bounds ? getMapPinTilesForBounds(bounds, viewport.level) : []),
    [bounds, viewport],
  );
  const fetchTileKeys = useMemo(() => getFetchTileKeys(fetchViewport), [fetchViewport]);
  const toTileQuery = (tile: MapPinTile, skip = false) => ({
    ...mapPinsQueries.tile(tile, queryClient),
    enabled: !skip && fetchTileKeys.has(getMapPinTileKey(tile)),
  });
  const skippedTiles = tiles.map((tile) => shouldSkipMapPinTileRequest(queryClient, tile));
  const tileResults: TileQueryResult[] = useQueries({
    queries: tiles.map((tile, index) => toTileQuery(tile, skippedTiles[index])),
  });
  const isSplitTile = (index: number) =>
    skippedTiles[index] || isLimitExceededResult(tileResults[index]);
  const splitTiles = tiles.filter((_, index) => isSplitTile(index));
  const childTiles = bounds ? splitTiles.flatMap((tile) => getMapPinChildTiles(tile, bounds)) : [];
  const childResults: TileQueryResult[] = useQueries({
    queries: childTiles.map((tile) => toTileQuery(tile)),
  });
  const fetchBounds = useMemo(
    () => (fetchViewport ? toBounds(fetchViewport) : null),
    [fetchViewport],
  );
  const clippedTiles = fetchBounds
    ? childTiles
        .filter((_, index) => isLimitExceededResult(childResults[index]))
        .flatMap((tile) => {
          const clipped = getMapPinTileBoundsIntersection(getMapPinTileBounds(tile), fetchBounds);

          return clipped ? [{ tile, bounds: clipped }] : [];
        })
    : [];
  // 디바운스 중에는 요청 범위가 이전 화면이라, 그리는 범위의 하위 타일과 잘라 낸 범위가 어긋난다.
  // 그래서 두 범위가 같아진 뒤에만 요청하고, 그 전에는 캐시된 응답만 쓴다.
  const isFetchViewportCurrent = isSameViewport(viewport, fetchViewport);
  const clippedResults: TileQueryResult[] = useQueries({
    queries: clippedTiles.map(({ tile, bounds: clipped }) => ({
      ...mapPinsQueries.tileInBounds(tile, clipped),
      enabled: isFetchViewportCurrent,
    })),
  });
  const [displayed, setDisplayed] = useState<DisplayedPins>(EMPTY_DISPLAYED_PINS);
  const isZoomedOutTooFar = viewport !== null && tiles.length === 0;

  const merged = new Map<string, MapPinItem>();
  const limitExceededTileKeys: string[] = [];
  let hasPendingArea = false;
  let hasResolvedTile = false;

  const showPreviousPinsIn = (tile: MapPinTile) => {
    hasPendingArea = true;
    const tileBounds = getMapPinTileBounds(tile);
    displayed.pins
      .filter((pin) => isInMapPinTileBounds(pin, tileBounds))
      .forEach((pin) => merged.set(getPinKey(pin), pin));
  };

  const mergeTile = (tile: MapPinTile, result: TileQueryResult | undefined) => {
    const data = result?.data?.data;

    if (!data || data.limit_exceeded) {
      showPreviousPinsIn(tile);
      return;
    }

    hasResolvedTile = true;
    data.items.forEach((pin) => merged.set(getPinKey(pin), pin));
  };

  tiles.forEach((tile, index) => {
    if (!isSplitTile(index)) {
      mergeTile(tile, tileResults[index]);
    }
  });

  childTiles.forEach((tile, index) => {
    const result = childResults[index];

    if (!isLimitExceededResult(result)) {
      mergeTile(tile, result);
      return;
    }

    const clippedIndex = clippedTiles.findIndex((clipped) => clipped.tile === tile);
    const clipped = clippedResults[clippedIndex]?.data?.data;
    const clippedBounds = clippedTiles[clippedIndex]?.bounds;

    if (!clipped || !clippedBounds || clipped.limit_exceeded) {
      if (clipped?.limit_exceeded) {
        limitExceededTileKeys.push(getMapPinTileKey(tile));
      }
      showPreviousPinsIn(tile);
      return;
    }

    // 잘라 낸 범위 밖(화면 밖)의 핀은 받지 않았으므로, 그 부분은 직전 핀을 그대로 둔다.
    const tileBounds = getMapPinTileBounds(tile);
    const previous = displayed.pins.filter(
      (pin) => isInMapPinTileBounds(pin, tileBounds) && !isInMapPinTileBounds(pin, clippedBounds),
    );
    previous.forEach((pin) => merged.set(getPinKey(pin), pin));
    hasResolvedTile = true;
    clipped.items.forEach((pin) => merged.set(getPinKey(pin), pin));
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

  const results = [...tileResults, ...childResults, ...clippedResults];

  return {
    /** 첫 응답 전에는 undefined */
    pins: displayed.loaded || hasResolvedTile ? pins : undefined,
    isError: results.some((result) => result.isError),
    isFetching: results.some((result) => result.isFetching),
    /** 하위 타일로 나누고 화면 범위로 잘라도 핀이 너무 많아 표시하지 못한 영역이 화면에 있는지 */
    isLimitExceeded: limitExceededTileKeys.length > 0,
    /** 확대 안내 대상 타일. 값이 바뀔 때(새 영역에 들어갈 때)마다 안내를 다시 띄우는 데 쓴다. */
    limitExceededKey: limitExceededTileKeys.join(','),
    // 범위가 없거나(현재 위치 갱신 중) 조회하지 않는 레벨이어도 직전 핀을 보여주는 중이다.
    isShowingPreviousRange: displayed.loaded && (hasPendingArea || tiles.length === 0),
    isZoomedOutTooFar,
    /** 실패한 타일만 다시 요청한다. */
    refetch: () =>
      Promise.all(results.filter((result) => result.isError).map((result) => result.refetch())),
  };
}
