import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';

import { Icon } from '@/shared/ui/icon';

import type { ChatRoomMessage } from '@/_pages/chatting/model/chat-room';

import { ChatMessageItem } from './chat-message-item';
import type { ChatReportTarget } from '@/_pages/chatting/model/chat-report-target';

type ChatMessageListProps = {
  roomId: string;
  messages: readonly ChatRoomMessage[];
  lastReadMessageId: number | null;
  onReport: (target: ChatReportTarget) => void;
  hasPreviousMessages?: boolean;
  hasNewerMessages?: boolean;
  isFetchingPreviousMessages?: boolean;
  isFetchingNewerMessages?: boolean;
  isFetchPreviousMessagesError?: boolean;
  isFetchNewerMessagesError?: boolean;
  onLoadPreviousMessages?: () => Promise<unknown>;
  onLoadNewerMessages?: () => Promise<unknown>;
  hasNewMessages?: boolean;
  liveMessageCount?: number;
  bottomContent?: ReactNode;
  renderMessage?: (message: ChatRoomMessage, index: number) => ReactNode;
};

type LoadDirection = 'before' | 'after';

const LIST_PADDING_TOP = 95;
const LOAD_PREVIOUS_HEIGHT = 40;
const OVERSCAN_COUNT = 8;

function estimateMessageSize(message: ChatRoomMessage | undefined) {
  if (message?.kind === 'notice') {
    return 88;
  }

  return message?.variant === 'other' ? 92 : 66;
}

/**
 * 사진 요청 메시지는 선택한 사진을 내부 상태로 갖고 상위 모델에 사진 선택기를 등록한다.
 * 화면 밖에서 언마운트되면 재촬영·재선택이 동작하지 않으므로 항상 마운트한다.
 */
function shouldKeepMounted(message: ChatRoomMessage) {
  return (
    message.kind === 'notice' &&
    (message.systemType === 'SYSTEM_METER_REQUESTED' ||
      message.systemType === 'SYSTEM_TRANSFER_REQUESTED')
  );
}

function isPersistedMessage(message: ChatRoomMessage) {
  return Number.isSafeInteger(Number(message.id));
}

function getLoadStatus(
  isFetching: boolean,
  hasError: boolean,
  loadingMessage: string,
  errorMessage: string,
) {
  if (isFetching) {
    return loadingMessage;
  }

  if (hasError) {
    return errorMessage;
  }

  return null;
}

export function ChatMessageList({
  roomId,
  messages,
  lastReadMessageId,
  onReport,
  hasPreviousMessages = false,
  hasNewerMessages = false,
  isFetchingPreviousMessages = false,
  isFetchingNewerMessages = false,
  isFetchPreviousMessagesError = false,
  isFetchNewerMessagesError = false,
  onLoadPreviousMessages,
  onLoadNewerMessages,
  hasNewMessages = false,
  liveMessageCount = 0,
  bottomContent,
  renderMessage,
}: ChatMessageListProps) {
  const messagesRef = useRef<HTMLDivElement>(null);
  const previousMessagesRef = useRef<HTMLDivElement>(null);
  const nextMessagesRef = useRef<HTMLDivElement>(null);
  const initialPositionedRoomRef = useRef<string | null>(null);
  const previousLiveMessageCountRef = useRef(liveMessageCount);
  const firstPersistedMessageRef = useRef<{ id: string; start: number } | null>(null);
  const pendingAppendRef = useRef<number | null>(null);

  const hasPreviousLoader = hasPreviousMessages && Boolean(onLoadPreviousMessages);
  const getItemKey = useCallback((index: number) => messages[index]?.id ?? index, [messages]);
  const keepMountedIndexes = useMemo(
    () => messages.flatMap((message, index) => (shouldKeepMounted(message) ? [index] : [])),
    [messages],
  );
  const rangeExtractor = useCallback(
    (range: Range) =>
      [...new Set([...defaultRangeExtractor(range), ...keepMountedIndexes])].sort(
        (left, right) => left - right,
      ),
    [keepMountedIndexes],
  );
  // useVirtualizer의 반환값은 메모이제이션하지 않고 이 컴포넌트 안에서만 사용한다.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    // 이전 메시지가 앞에 추가되어도 보고 있던 메시지의 위치를 유지한다.
    anchorTo: 'end',
    count: messages.length,
    estimateSize: (index) => estimateMessageSize(messages[index]),
    getItemKey,
    getScrollElement: () => messagesRef.current,
    overscan: OVERSCAN_COUNT,
    paddingStart: LIST_PADDING_TOP + (hasPreviousLoader ? LOAD_PREVIOUS_HEIGHT : 0),
    rangeExtractor,
  });

  useLayoutEffect(() => {
    initialPositionedRoomRef.current = null;
    previousLiveMessageCountRef.current = 0;
    firstPersistedMessageRef.current = null;
    pendingAppendRef.current = null;
  }, [roomId]);

  const handleLoadMore = useCallback(
    (direction: LoadDirection) => {
      const isBefore = direction === 'before';
      const onLoad = isBefore ? onLoadPreviousMessages : onLoadNewerMessages;
      const isFetching = isBefore ? isFetchingPreviousMessages : isFetchingNewerMessages;
      const hasError = isBefore ? isFetchPreviousMessagesError : isFetchNewerMessagesError;

      if (!onLoad || isFetching || hasError) {
        return;
      }

      if (!isBefore) {
        pendingAppendRef.current = messages.length;
      }

      void onLoad().catch(() => {
        if (!isBefore) {
          pendingAppendRef.current = null;
        }
      });
    },
    [
      isFetchNewerMessagesError,
      isFetchPreviousMessagesError,
      isFetchingNewerMessages,
      isFetchingPreviousMessages,
      messages.length,
      onLoadNewerMessages,
      onLoadPreviousMessages,
    ],
  );

  useEffect(() => {
    const target = previousMessagesRef.current;
    const scrollElement = messagesRef.current;

    if (
      !target ||
      !scrollElement ||
      !hasPreviousMessages ||
      !onLoadPreviousMessages ||
      isFetchPreviousMessagesError ||
      typeof IntersectionObserver === 'undefined'
    ) {
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && !isFetchingPreviousMessages) {
          handleLoadMore('before');
        }
      },
      { root: scrollElement, rootMargin: '160px 0px 0px 0px' },
    );

    observer.observe(target);

    return () => observer.disconnect();
  }, [
    handleLoadMore,
    hasPreviousMessages,
    isFetchPreviousMessagesError,
    isFetchingPreviousMessages,
    onLoadPreviousMessages,
  ]);

  useEffect(() => {
    const target = nextMessagesRef.current;
    const scrollElement = messagesRef.current;

    if (
      !target ||
      !scrollElement ||
      !hasNewerMessages ||
      !onLoadNewerMessages ||
      isFetchNewerMessagesError ||
      typeof IntersectionObserver === 'undefined'
    ) {
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && !isFetchingNewerMessages) {
          handleLoadMore('after');
        }
      },
      { root: scrollElement, rootMargin: '0px 0px 160px 0px' },
    );

    observer.observe(target);

    return () => observer.disconnect();
  }, [
    handleLoadMore,
    hasNewerMessages,
    isFetchNewerMessagesError,
    isFetchingNewerMessages,
    onLoadNewerMessages,
  ]);

  useLayoutEffect(() => {
    const previousFirst = firstPersistedMessageRef.current;
    const firstIndex = messages.findIndex(isPersistedMessage);

    // 택시팟 안내 메시지는 항상 맨 앞에 있어 이전 메시지가 그 뒤에 삽입된다.
    // 안내 메시지를 보던 중이면 화면이 안내에 고정되므로, 삽입된 높이만큼 직접 이동한다.
    if (previousFirst && firstIndex > 0 && messages[firstIndex]?.id !== previousFirst.id) {
      const movedIndex = messages.findIndex((message) => message.id === previousFirst.id);
      const movedStart = virtualizer.measurementsCache[movedIndex]?.start;
      const scrollOffset = virtualizer.scrollOffset ?? 0;

      if (movedStart !== undefined && scrollOffset < previousFirst.start) {
        virtualizer.scrollToOffset(scrollOffset + movedStart - previousFirst.start);
      }
    }

    const first = messages[firstIndex];
    const firstStart = virtualizer.measurementsCache[firstIndex]?.start;

    firstPersistedMessageRef.current =
      first && firstStart !== undefined ? { id: first.id, start: firstStart } : null;
  });

  useLayoutEffect(() => {
    const pendingAppendCount = pendingAppendRef.current;

    if (pendingAppendCount === null || isFetchingNewerMessages) {
      return;
    }

    if (!isFetchNewerMessagesError && messages.length > pendingAppendCount) {
      virtualizer.scrollToEnd({ behavior: 'smooth' });
    }

    pendingAppendRef.current = null;
  }, [isFetchNewerMessagesError, isFetchingNewerMessages, messages.length, virtualizer]);

  useLayoutEffect(() => {
    const previousLiveMessageCount = previousLiveMessageCountRef.current;

    if (liveMessageCount > previousLiveMessageCount && pendingAppendRef.current === null) {
      virtualizer.scrollToEnd({ behavior: 'smooth' });
    }

    previousLiveMessageCountRef.current = liveMessageCount;
  }, [liveMessageCount, messages.length, virtualizer]);

  useLayoutEffect(() => {
    if (initialPositionedRoomRef.current === roomId || messages.length === 0) {
      return;
    }

    const firstUnreadIndex =
      lastReadMessageId === null
        ? -1
        : messages.findIndex(
            (message) => isPersistedMessage(message) && Number(message.id) > lastReadMessageId,
          );

    if (firstUnreadIndex === -1) {
      virtualizer.scrollToEnd();
    } else {
      virtualizer.scrollToIndex(firstUnreadIndex, { align: 'center' });
    }

    initialPositionedRoomRef.current = roomId;
  }, [lastReadMessageId, messages, roomId, virtualizer]);

  const previousMessagesStatus = getLoadStatus(
    isFetchingPreviousMessages,
    isFetchPreviousMessagesError,
    '이전 메시지를 불러오는 중이에요.',
    '이전 메시지를 불러오지 못했어요.',
  );
  const newerMessagesStatus = getLoadStatus(
    isFetchingNewerMessages,
    isFetchNewerMessagesError,
    '새 메시지를 불러오는 중이에요.',
    '새 메시지를 불러오지 못했어요.',
  );

  return (
    <div className="relative min-h-0 flex-1">
      <div
        aria-label="채팅 메시지"
        className="flex h-full min-h-0 flex-col overflow-y-auto overscroll-contain px-5 pb-8"
        data-clarity-mask="true"
        ref={messagesRef}
      >
        <div
          className="relative w-full shrink-0"
          data-testid="chat-message-virtual-list"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {hasPreviousLoader ? (
            <div
              aria-busy={isFetchingPreviousMessages}
              aria-live="polite"
              className="absolute inset-x-0 flex items-center justify-center"
              data-testid="chat-message-load-previous"
              ref={previousMessagesRef}
              style={{ height: LOAD_PREVIOUS_HEIGHT, top: LIST_PADDING_TOP }}
            >
              {previousMessagesStatus}
            </div>
          ) : null}
          {virtualizer.getVirtualItems().map(({ index, key, start }) => {
            const message = messages[index];

            if (!message) {
              return null;
            }

            // 메시지 안의 사진 확인 화면이 position: fixed를 쓰므로 transform 대신 top으로 배치한다.
            return (
              <div
                className="absolute inset-x-0 flex flex-col"
                data-index={index}
                key={key}
                ref={virtualizer.measureElement}
                style={{ top: start }}
              >
                {renderMessage ? (
                  renderMessage(message, index)
                ) : (
                  <ChatMessageItem index={index} message={message} onReport={onReport} />
                )}
              </div>
            );
          })}
        </div>
        {hasNewerMessages && onLoadNewerMessages ? (
          <div
            aria-busy={isFetchingNewerMessages}
            aria-live="polite"
            className="flex min-h-8 shrink-0 items-center justify-center py-2"
            data-testid="chat-message-load-newer"
            ref={nextMessagesRef}
          >
            {newerMessagesStatus}
          </div>
        ) : null}
        {bottomContent}
      </div>
      {hasNewMessages && onLoadNewerMessages ? (
        <button
          aria-label="새 메시지 보기"
          className="absolute bottom-5 left-1/2 z-10 inline-flex size-10 -translate-x-1/2 items-center justify-center rounded-full bg-[var(--color-bg-layer-default)] shadow-[0_2px_8px_rgba(0,0,0,0.16)] disabled:cursor-not-allowed disabled:opacity-60"
          disabled={isFetchingNewerMessages}
          onClick={() => handleLoadMore('after')}
          type="button"
        >
          <Icon aria-hidden="true" name="chevronDown" size={20} />
        </button>
      ) : null}
    </div>
  );
}
