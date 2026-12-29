import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ChattingPage,
  createChatRoom,
  createChatRoomMessageFromApi,
  generalChatRoom,
} from '@/_pages/chatting';
import { ChatRoomContent } from '@/_pages/chatting/ui/chat-room-content';
import { ChatMessageItem } from '@/_pages/chatting/ui/chat-message-item';
import { TaxiPotChatMessageItem } from '@/_pages/chatting/ui/taxi-pot-chat-message-item';
import { TaxiPotChatRoomContent } from '@/_pages/chatting/ui/taxi-pot-chat-room-content';
import { SnackbarProvider } from '@/_app/providers';
import { useAuthStore } from '@/entities/auth';
import { BankCode } from '@/entities/user';
import {
  emitMockChatRoomMessage,
  emitMockSettlementAnalysisFinished,
} from '@/shared/api/mocks/chat-room-websocket.handlers';
import type { ChatRoomWebSocketConnectionValue } from '@/features/chatting';
import { server } from '@/shared/api/mocks/server';
import { useSnackbarStore } from '@/shared/model/stores/snackbar-store';
import { SnackbarViewport } from '@/shared/ui/snackbar-viewport';

const navigation = vi.hoisted(() => ({
  push: vi.fn<(path: string) => void>(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: navigation.push }),
}));

const MOCK_VIEWPORT_HEIGHT = 800;
const MOCK_MESSAGE_HEIGHT = 80;

class MockIntersectionObserver {
  private static observers = new Set<MockIntersectionObserver>();

  constructor(private readonly callback: IntersectionObserverCallback) {
    MockIntersectionObserver.observers.add(this);
  }

  static reset() {
    MockIntersectionObserver.observers.clear();
  }

  static trigger() {
    for (const observer of MockIntersectionObserver.observers) {
      observer.callback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        observer as unknown as IntersectionObserver,
      );
    }
  }

  observe() {}

  disconnect() {
    MockIntersectionObserver.observers.delete(this);
  }
}

afterEach(() => {
  cleanup();
  MockIntersectionObserver.reset();
  document.querySelectorAll('[data-base-ui-portal]').forEach((portal) => portal.remove());
  useAuthStore.getState().clearTokens();
  useSnackbarStore.getState().reset();
  navigation.push.mockReset();
  Reflect.deleteProperty(URL, 'createObjectURL');
  Reflect.deleteProperty(URL, 'revokeObjectURL');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

beforeEach(() => {
  useAuthStore.getState().setAccessToken('mock-access-token');
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  // jsdom에는 레이아웃이 없으므로 가상 리스트가 렌더링 범위를 계산할 높이를 제공한다.
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(MOCK_VIEWPORT_HEIGHT);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(MOCK_MESSAGE_HEIGHT);
});

function renderChattingPage(roomId = '501') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <SnackbarProvider>
        <ChattingPage roomId={roomId} />
      </SnackbarProvider>
    </QueryClientProvider>,
  );
}

function mockMeterPhotoChatRoom() {
  server.use(
    http.get('*/chat-rooms/599/messages', () =>
      HttpResponse.json({
        message: '조회에 성공했습니다',
        data: {
          items: [
            {
              id: 1700,
              type: 'SYSTEM_METER_REQUESTED',
              content: '미터기 사진을 보내주세요',
              created_at: '2026-09-05T08:30:00.000Z',
            },
          ],
          before_cursor: null,
          after_cursor: null,
        },
      }),
    ),
    http.get('*/taxi-pots/30', () =>
      HttpResponse.json({
        message: '조회에 성공했습니다',
        data: {
          id: 30,
          chat_room_id: 599,
          status: 'COMPLETED',
          origin_name: '판교역',
          dest_name: '강남역',
          departure_at: '2026-09-05T08:30:00.000Z',
          current_count: 2,
          capacity: 4,
          host_id: 7,
          settlement_id: 77,
        },
      }),
    ),
    http.get('*/settlements/77/analysis-status', () =>
      HttpResponse.json({
        message: '미터기 금액 인식 상태를 조회했습니다',
        data: {
          group_settlement_status: 'PENDING',
          meter_analysis_status: 'PENDING',
          total_amount: null,
          remaining_meter_attempts: 1,
        },
      }),
    ),
  );

  Object.defineProperties(URL, {
    createObjectURL: {
      configurable: true,
      value: vi.fn<(file: Blob) => string>(() => 'blob:meter-preview'),
    },
    revokeObjectURL: {
      configurable: true,
      value: vi.fn<(url: string) => void>(),
    },
  });
}

function mockTransferPhotoChatRoom() {
  server.use(
    http.get('*/chat-rooms/599/messages', () =>
      HttpResponse.json({
        message: '조회에 성공했습니다',
        data: {
          items: [
            {
              id: 1701,
              type: 'SYSTEM_TRANSFER_REQUESTED',
              content: '송금해주세요',
              settlement: {
                settlement_id: 77,
                total_amount: 18000,
                amount_per_person: 6000,
                payee: {
                  id: 7,
                  name: '김방장',
                  bank_name: 'kb',
                  account_no: '11012345678',
                },
              },
              created_at: '2026-09-05T08:30:00.000Z',
            },
          ],
          before_cursor: null,
          after_cursor: null,
        },
      }),
    ),
    http.get('*/taxi-pots/30', () =>
      HttpResponse.json({
        message: '조회에 성공했습니다',
        data: {
          id: 30,
          chat_room_id: 599,
          status: 'COMPLETED',
          origin_name: '판교역',
          dest_name: '강남역',
          departure_at: '2026-09-05T08:30:00.000Z',
          current_count: 2,
          capacity: 4,
          host_id: 7,
          settlement_id: 77,
        },
      }),
    ),
    http.get('*/settlements/77/participants/me', () =>
      HttpResponse.json({
        message: '내 송금 상태를 조회했습니다',
        data: {
          participant_count: 3,
          group_settlement_status: 'REQUESTED',
          member_analysis_status: 'PENDING',
          amount: 6000,
          payee: {
            name: '김방장',
            bank_name: 'kb',
            account_no: '11012345678',
          },
        },
      }),
    ),
  );

  mockCurrentUserId(8);
  Object.defineProperties(URL, {
    createObjectURL: {
      configurable: true,
      value: vi.fn<(file: Blob) => string>(() => 'blob:transfer-preview'),
    },
    revokeObjectURL: {
      configurable: true,
      value: vi.fn<(url: string) => void>(),
    },
  });
}

function mockCurrentUserId(id: number) {
  server.use(
    http.get('*/users/me', () =>
      HttpResponse.json({
        message: '내 정보 조회에 성공했습니다',
        data: {
          id,
          nickname: '테스트 유저',
          profile_image_url: null,
          has_bank_account: false,
        },
      }),
    ),
  );
}

function mockCarpoolRideActionChatRoom(options?: {
  rated?: boolean;
  status?: 'RECRUITING' | 'IN_PROGRESS' | 'COMPLETED';
}) {
  const { rated, status = 'RECRUITING' } = options ?? {};

  server.use(
    http.get('*/chat-rooms/700', () =>
      HttpResponse.json({
        message: '조회에 성공했습니다',
        data: {
          id: 700,
          companion_id: 51,
          kind: 'CARPOOL',
          title: '카풀 채팅방',
          host_id: 7,
          origin_name: '판교역',
          dest_name: '강남역',
          departure_at: '2026-09-05T08:30:00.000Z',
          current_count: 2,
          capacity: 4,
          companion_status: status,
          closed_at: null,
          last_read_message_id: null,
          ...(rated === undefined ? {} : { rated }),
          participants: [
            { id: 7, nickname: '방장' },
            { id: 8, nickname: '동승자' },
          ],
        },
      }),
    ),
    http.get('*/chat-rooms/700/messages', () =>
      HttpResponse.json({
        message: '조회에 성공했습니다',
        data: { items: [], before_cursor: null, after_cursor: null },
      }),
    ),
  );
}

async function emitTaxiPotMessage(
  type:
    | 'SYSTEM_RIDE_START_REQUESTED'
    | 'SYSTEM_RIDE_STARTED'
    | 'SYSTEM_RIDE_END_REQUESTED'
    | 'SYSTEM_RIDE_ENDED'
    | 'SYSTEM_SETTLEMENT_COMPLETED'
    | 'SYSTEM_TRANSFER_UNVERIFIED',
) {
  await new Promise((resolve) => setTimeout(resolve, 30));

  if (type === 'SYSTEM_SETTLEMENT_COMPLETED' || type === 'SYSTEM_TRANSFER_UNVERIFIED') {
    emitMockChatRoomMessage('599', {
      id: Date.now(),
      type,
      content:
        type === 'SYSTEM_TRANSFER_UNVERIFIED'
          ? '송금 확인이 어려워요. 대면으로 송금 내역을 확인한 뒤 방장이 정산을 완료해주세요'
          : '정산이 완료됐어요',
      created_at: new Date().toISOString(),
    });
    return;
  }

  emitMockChatRoomMessage('599', {
    id: Date.now(),
    type,
    created_at: new Date().toISOString(),
  });
}

describe('ChattingPage', () => {
  it('상대방 메시지 좌측에 프로필 아바타를 표시하고 이미지 오류 시 기본 아바타로 전환한다', () => {
    const message = {
      id: 'message-with-avatar',
      kind: 'bubble' as const,
      content: '안녕하세요',
      senderNickname: '루디',
      senderProfileImageUrl: 'https://cdn.moyeota.app/profile/rudy.jpg',
      variant: 'other' as const,
    };

    const { rerender } = render(
      <ChatMessageItem index={0} message={message} onReport={() => {}} />,
    );
    const avatar = screen.getByRole('img', { name: '루디 프로필' });
    const bubble = screen.getByText('안녕하세요').closest<HTMLElement>('[data-variant]');
    const messageRow = avatar.parentElement?.parentElement;

    expect(messageRow?.firstElementChild).toBe(avatar.parentElement);
    expect(messageRow).toContainElement(bubble);

    expect(avatar).toHaveAttribute(
      'src',
      expect.stringContaining('https://cdn.moyeota.app/profile/rudy.jpg'),
    );

    fireEvent.error(avatar);

    expect(avatar).toHaveAttribute('src', expect.stringContaining('/avatars/avatar-default.svg'));

    rerender(
      <ChatMessageItem
        index={0}
        message={{ ...message, senderProfileImageUrl: null }}
        onReport={() => {}}
      />,
    );

    expect(screen.getByRole('img', { name: '루디 프로필' })).toHaveAttribute(
      'src',
      expect.stringContaining('/avatars/avatar-default.svg'),
    );
  });

  it('채팅방 ID를 동적으로 반영한 목업 채팅방을 생성한다', () => {
    expect(createChatRoom('501')).toMatchObject({
      id: '501',
      title: generalChatRoom.title,
      memberCount: generalChatRoom.memberCount,
    });
  });

  it('채팅방 상세와 메시지 목록 API 응답을 UI에 반영한다', async () => {
    renderChattingPage();

    expect(await screen.findByRole('heading', { name: '8시 판교역' })).toBeInTheDocument();
    expect(screen.getByText('3/4')).toBeInTheDocument();
    expect(screen.getByText('3분 뒤 도착합니다')).toBeInTheDocument();
    expect(screen.getByText('3분 뒤 도착합니다').closest('[data-variant]')).toHaveAttribute(
      'data-variant',
      'me',
    );
    expect(screen.getByText('루디 님이 입장하셨어요')).toBeInTheDocument();
    expect(screen.getByText('민준 님이 퇴장하셨어요')).toBeInTheDocument();
    expect(screen.getByText('운행이 시작됐나요?')).toBeInTheDocument();
    expect(screen.getByText('운행이 종료됐어요')).toBeInTheDocument();
    expect(screen.getByLabelText('채팅 메시지')).toHaveClass('overflow-y-auto');
    expect(screen.getByRole('textbox', { name: '메시지 입력' }).closest('form')).toHaveClass(
      '!h-[calc(98px+env(safe-area-inset-bottom,0px))]',
      '!pb-[env(safe-area-inset-bottom,0px)]',
    );
  });

  it('기존 운행 시작 요청 메시지를 방장용 시스템 액션으로 표시한다', async () => {
    mockCurrentUserId(7);

    server.use(
      http.get('*/chat-rooms/599/messages', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            items: [
              {
                id: 1452,
                type: 'SYSTEM_RIDE_START_REQUESTED',
                created_at: '2026-09-05T07:58:12.000Z',
              },
            ],
            before_cursor: null,
            after_cursor: null,
          },
        }),
      ),
      http.get('*/taxi-pots/30', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            id: 30,
            chat_room_id: 599,
            status: 'RECRUITING',
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            current_count: 2,
            capacity: 4,
            host_id: 7,
          },
        }),
      ),
    );

    renderChattingPage('599');

    expect(
      await screen.findByTestId('taxi-pot-ride-action', undefined, { timeout: 5000 }),
    ).toHaveTextContent('운행이 시작됐나요?');
    expect(screen.queryByText('운행이 시작됐나요?')?.closest('[data-variant]')).toBeNull();
  });

  it('웹소켓 연결 중에도 채팅 입력은 가능하고 전송만 비활성화한다', () => {
    const sendMessage = vi.fn<(content: string) => boolean>(() => false);
    const connection = {
      error: null,
      sendMessage,
      status: 'connecting',
    } satisfies ChatRoomWebSocketConnectionValue;

    render(
      <ChatRoomContent
        connection={connection}
        liveMessages={[]}
        room={{ ...generalChatRoom, memberCount: 2 }}
      />,
    );

    const input = screen.getByRole('textbox', { name: '메시지 입력' });
    const sendButton = screen.getByRole('button', { name: '메시지 전송' });

    expect(input).toBeEnabled();
    expect(sendButton).toBeDisabled();

    fireEvent.change(input, { target: { value: '입장 직후 입력한 메시지' } });

    expect(input).toHaveValue('입장 직후 입력한 메시지');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('채팅방 인원이 한 명이면 메시지 입력 영역을 비활성화한다', () => {
    const connection = {
      error: null,
      sendMessage: vi.fn<(content: string) => boolean>(() => true),
      status: 'open',
    } satisfies ChatRoomWebSocketConnectionValue;

    render(<ChatRoomContent connection={connection} liveMessages={[]} room={generalChatRoom} />);

    expect(screen.getByRole('textbox', { name: '메시지 입력' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '메시지 전송' })).toBeDisabled();
  });

  it('미터기 분석이 완료되면 미터기 요청 메시지를 목록에서 숨긴다', () => {
    const meterRequestMessage = {
      id: 'meter-request-message',
      kind: 'notice' as const,
      content: '택시 미터기 사진을 보내주세요',
      systemType: 'SYSTEM_METER_REQUESTED' as const,
      variant: 'system' as const,
    };
    const connection = {
      error: null,
      sendMessage: vi.fn<(content: string) => boolean>(() => true),
      status: 'open',
    } satisfies ChatRoomWebSocketConnectionValue;

    render(
      <TaxiPotChatRoomContent
        connection={connection}
        liveMessages={[]}
        room={{ ...generalChatRoom, messages: [...generalChatRoom.messages, meterRequestMessage] }}
        onReport={() => {}}
        isTaxiPotHost={false}
        onRideActionConfirm={() => {}}
        rideActionLoading={false}
        settlement={{
          meter: {
            hideMeterRequestMessage: true,
            isTaxiPotHost: false,
            uploadingMeterPhoto: false,
          },
          transfer: {
            completingSettlement: false,
            isTaxiPotHost: false,
            transferSubmissionBlockedSettlementId: null,
            uploadingTransferPhoto: false,
          },
        }}
        taxiPotDetail={{
          capacity: 4,
          chat_room_id: 599,
          current_count: 2,
          departure_at: '2026-09-05T08:30:00.000Z',
          dest_name: '강남역',
          host_id: 7,
          id: 30,
          origin_name: '판교역',
          status: 'RECRUITING',
        }}
      />,
    );

    expect(screen.queryByText('택시 미터기 사진을 보내주세요')).not.toBeInTheDocument();
  });

  it('웹소켓 입퇴장 메시지에 따라 헤더 인원수와 메시지 입력 상태를 동기화한다', async () => {
    renderChattingPage('501');

    expect(await screen.findByRole('heading', { name: '8시 판교역' })).toBeInTheDocument();
    expect(screen.getByText('3/4')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '메시지 입력' })).toBeEnabled();

    emitMockChatRoomMessage('501', {
      id: 1501,
      type: 'SYSTEM_JOIN',
      joiner: { id: 15, name: '타요' },
      created_at: '2026-10-01T10:00:00.000Z',
    });

    expect(await screen.findByText('타요 님이 입장하셨어요')).toBeInTheDocument();
    expect(await screen.findByText('4/4')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '메시지 입력' })).toBeEnabled();

    emitMockChatRoomMessage('501', {
      id: 1501,
      type: 'SYSTEM_JOIN',
      joiner: { id: 15, name: '타요' },
      created_at: '2026-10-01T10:00:00.000Z',
    });

    await waitFor(() => expect(screen.getAllByText('4/4')).toHaveLength(1));

    emitMockChatRoomMessage('501', {
      id: 1502,
      type: 'SYSTEM_LEAVE',
      leaver: { id: 15, name: '타요' },
      created_at: '2026-10-01T10:01:00.000Z',
    });

    expect(await screen.findByText('3/4')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '메시지 입력' })).toBeEnabled();
  });

  it('새로운 메시지가 추가되면 메시지 목록을 하단으로 스크롤한다', () => {
    const connection = {
      error: null,
      sendMessage: vi.fn<(content: string) => boolean>(() => true),
      status: 'open',
    } satisfies ChatRoomWebSocketConnectionValue;
    const { rerender } = render(
      <ChatRoomContent connection={connection} liveMessages={[]} room={generalChatRoom} />,
    );
    const messageList = screen.getByLabelText('채팅 메시지');
    const scrollTo = vi.fn<(options: ScrollToOptions) => void>();

    Object.defineProperty(messageList, 'scrollHeight', {
      configurable: true,
      value: MOCK_VIEWPORT_HEIGHT + 640,
    });
    Object.defineProperty(messageList, 'scrollTo', {
      configurable: true,
      value: scrollTo,
    });

    rerender(
      <ChatRoomContent
        connection={connection}
        liveMessages={[
          {
            id: 'live-message',
            kind: 'bubble',
            content: '새로운 메시지',
            variant: 'other',
          },
        ]}
        room={generalChatRoom}
      />,
    );

    expect(scrollTo).toHaveBeenCalledWith({ behavior: 'smooth', top: 640 });
  });

  it('메시지가 많으면 화면 주변 메시지만 렌더링하고 사진 요청 메시지는 유지한다', () => {
    const connection = {
      error: null,
      sendMessage: vi.fn<(content: string) => boolean>(() => true),
      status: 'open',
    } satisfies ChatRoomWebSocketConnectionValue;
    const messages = Array.from({ length: 500 }, (_, index) => ({
      id: String(index + 1),
      kind: 'bubble' as const,
      content: `메시지 ${index + 1}`,
      variant: 'other' as const,
    }));

    const { container } = render(
      <ChatRoomContent
        connection={connection}
        liveMessages={[]}
        room={{
          ...generalChatRoom,
          messages: [
            ...messages,
            {
              id: '501',
              kind: 'notice',
              content: '택시 미터기 사진을 보내주세요',
              systemType: 'SYSTEM_METER_REQUESTED',
            },
          ],
        }}
      />,
    );

    expect(screen.getByText('메시지 1')).toBeInTheDocument();
    expect(screen.queryByText('메시지 300')).not.toBeInTheDocument();
    expect(screen.getByText('택시 미터기 사진을 보내주세요')).toBeInTheDocument();
    expect(container.querySelectorAll('[data-message-id]').length).toBeLessThan(50);
  });

  it('메시지 목록 상단 sentinel에 도달하면 이전 메시지를 조회한다', async () => {
    renderChattingPage();
    await screen.findByRole('heading', { name: '8시 판교역' });

    const messageList = screen.getByLabelText('채팅 메시지');
    Object.defineProperty(messageList, 'scrollTop', {
      configurable: true,
      value: 0,
      writable: true,
    });

    fireEvent.scroll(messageList);
    MockIntersectionObserver.trigger();

    expect(await screen.findByText('조금 늦을 것 같아요.')).toBeInTheDocument();
  });

  it('새 메시지 버튼이 표시되어도 하단 sentinel에 도달하면 이후 메시지를 조회한다', async () => {
    server.use(
      http.get('*/chat-rooms/501/messages', ({ request }) => {
        const searchParams = new URL(request.url).searchParams;

        if (searchParams.get('direction') === 'after') {
          return HttpResponse.json({
            message: '조회에 성공했습니다',
            data: {
              items: [
                {
                  id: 1454,
                  type: 'TEXT',
                  sender: { id: 7, nickname: '우림', profile_image_url: null },
                  content: '새 메시지예요.',
                  created_at: '2026-09-05T08:11:00.000Z',
                },
              ],
              before_cursor: null,
              after_cursor: null,
            },
          });
        }

        return HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            items: [
              {
                id: 1441,
                type: 'TEXT',
                sender: { id: 7, nickname: '우림', profile_image_url: null },
                content: '기존 메시지예요.',
                created_at: '2026-09-05T07:41:12.000Z',
              },
            ],
            before_cursor: null,
            after_cursor: 'v1.eyJpZCI6MTQ1M30',
          },
        });
      }),
    );

    renderChattingPage();
    expect(await screen.findByText('기존 메시지예요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '새 메시지 보기' })).toBeInTheDocument();

    const messageList = screen.getByLabelText('채팅 메시지');
    fireEvent.scroll(messageList);
    MockIntersectionObserver.trigger();

    expect(await screen.findByText('새 메시지예요.')).toBeInTheDocument();
  });

  it('택시팟 상세 API 응답으로 안내 영역을 렌더링한다', async () => {
    renderChattingPage('599');

    expect(await screen.findByRole('heading', { name: '5시 판교역' })).toBeInTheDocument();
    expect(await screen.findByTestId('taxi-pot-announcement')).toBeInTheDocument();
  });

  it('미터기 사진 제출이 202이면 확인 화면을 닫고 분석 중 모달을 표시한다', async () => {
    const user = userEvent.setup();
    mockMeterPhotoChatRoom();
    server.use(
      http.post('*/settlements/77/meter-image', () =>
        HttpResponse.json(
          {
            message: '미터기 금액 분석 상태를 확인하세요.',
            data: {
              group_settlement_status: 'PENDING',
              meter_analysis_status: 'ANALYZING',
              total_amount: null,
              analysis_started_at: '2026-09-07T09:00:03',
              remaining_meter_attempts: 1,
            },
          },
          { status: 202 },
        ),
      ),
    );

    renderChattingPage('599');
    expect(await screen.findByText('미터기 사진을 보내주세요')).toBeInTheDocument();

    await user.upload(
      screen.getByLabelText('택시 미터기 사진 선택'),
      new File(['meter'], 'meter.png', { type: 'image/png' }),
    );
    await user.click(screen.getByRole('button', { name: '전송' }));

    expect(
      await screen.findByRole('dialog', { name: '이미지를 분석하고있어요' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '사진 확인' })).not.toBeInTheDocument();
  });

  it('미터기 사진 제출 오류는 사진 확인 화면을 닫고 서버 오류를 Snackbar로 표시한다', async () => {
    const user = userEvent.setup();
    mockMeterPhotoChatRoom();
    server.use(
      http.post('*/settlements/77/meter-image', () =>
        HttpResponse.json(
          {
            message: '이미 업로드된 이미지가 없습니다.',
            error: { code: 'IMAGE_NOT_EXISTS', field: null },
          },
          { status: 422 },
        ),
      ),
    );

    renderChattingPage('599');
    expect(await screen.findByText('미터기 사진을 보내주세요')).toBeInTheDocument();

    await user.upload(
      screen.getByLabelText('택시 미터기 사진 선택'),
      new File(['meter'], 'meter.png', { type: 'image/png' }),
    );
    await user.click(screen.getByRole('button', { name: '전송' }));

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '사진 확인' })).not.toBeInTheDocument();
    });
    expect(navigation.push).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('이미 업로드된 이미지가 없습니다.');
  });

  it('송금 인증사진 제출이 202이면 확인 화면을 닫고 분석 중 모달을 표시한다', async () => {
    const user = userEvent.setup();
    mockTransferPhotoChatRoom();
    server.use(
      http.post('*/settlements/77/transfer-proof', () =>
        HttpResponse.json(
          {
            message: 'AI 송금 분석 상태를 확인하세요.',
            data: {
              group_settlement_status: 'REQUESTED',
              remaining_transfer_attempts: 1,
            },
          },
          { status: 202 },
        ),
      ),
    );

    renderChattingPage('599');
    expect(await screen.findByText('송금한 화면을 첨부해주세요')).toBeInTheDocument();

    await user.upload(
      screen.getByLabelText('송금 사진 선택'),
      new File(['transfer'], 'transfer.png', { type: 'image/png' }),
    );
    await user.click(screen.getByRole('button', { name: '전송' }));

    expect(
      await screen.findByRole('dialog', { name: '이미지를 분석하고있어요' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '사진 확인' })).not.toBeInTheDocument();
  });

  it('송금 인증사진 제출 오류는 사진 확인 화면을 닫고 서버 오류를 Snackbar로 표시한다', async () => {
    const user = userEvent.setup();
    mockTransferPhotoChatRoom();
    server.use(
      http.post('*/settlements/77/transfer-proof', () =>
        HttpResponse.json(
          {
            message: '서버의 기존 재시도 제한 메시지',
            error: { code: 'TRANSFER_RETRY_LIMIT_EXCEEDED', field: null },
          },
          { status: 409 },
        ),
      ),
    );

    renderChattingPage('599');
    expect(await screen.findByText('송금한 화면을 첨부해주세요')).toBeInTheDocument();

    await user.upload(
      screen.getByLabelText('송금 사진 선택'),
      new File(['transfer'], 'transfer.png', { type: 'image/png' }),
    );
    await user.click(screen.getByRole('button', { name: '전송' }));

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '사진 확인' })).not.toBeInTheDocument();
    });
    expect(navigation.push).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent(
      '인증 횟수를 모두 사용했어요. 대면 인증을 해주세요.',
    );
  });

  it('송금 금액이 불일치하면 Snackbar를 표시하고 재제출할 수 있다', async () => {
    const user = userEvent.setup();
    mockTransferPhotoChatRoom();
    server.use(
      http.post('*/settlements/77/transfer-proof', () =>
        HttpResponse.json(
          {
            message: 'AI 송금 분석 상태를 확인하세요.',
            data: {
              group_settlement_status: 'REQUESTED',
              remaining_transfer_attempts: 1,
            },
          },
          { status: 202 },
        ),
      ),
    );

    renderChattingPage('599');
    expect(await screen.findByText('송금한 화면을 첨부해주세요')).toBeInTheDocument();

    await user.upload(
      screen.getByLabelText('송금 사진 선택'),
      new File(['transfer'], 'transfer.png', { type: 'image/png' }),
    );
    await user.click(screen.getByRole('button', { name: '전송' }));
    expect(
      await screen.findByRole('dialog', { name: '이미지를 분석하고있어요' }),
    ).toBeInTheDocument();

    emitMockSettlementAnalysisFinished({
      type: 'TRANSFER_ANALYZED',
      settlement_id: 77,
      user_id: 8,
      name: '테스트 유저',
      member_analysis_status: 'PASSED',
      transfer_completed: false,
      remaining_transfer_attempts: 1,
    });

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('송금 금액이 일치하지 않아요');
      expect(
        screen.queryByRole('dialog', { name: '이미지를 분석하고있어요' }),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: '사진 첨부하기' })).not.toBeDisabled();
  });

  it('송금 인증 횟수를 모두 사용하면 대면 비교 안내를 표시하고 제출 버튼을 막는다', async () => {
    const user = userEvent.setup();
    mockTransferPhotoChatRoom();
    server.use(
      http.post('*/settlements/77/transfer-proof', () =>
        HttpResponse.json(
          {
            message: 'AI 송금 분석 상태를 확인하세요.',
            data: {
              group_settlement_status: 'REQUESTED',
              remaining_transfer_attempts: 0,
            },
          },
          { status: 202 },
        ),
      ),
    );

    renderChattingPage('599');
    expect(await screen.findByText('송금한 화면을 첨부해주세요')).toBeInTheDocument();

    await user.upload(
      screen.getByLabelText('송금 사진 선택'),
      new File(['transfer'], 'transfer.png', { type: 'image/png' }),
    );
    await user.click(screen.getByRole('button', { name: '전송' }));
    expect(
      await screen.findByRole('dialog', { name: '이미지를 분석하고있어요' }),
    ).toBeInTheDocument();

    emitMockSettlementAnalysisFinished({
      type: 'TRANSFER_ANALYZED',
      settlement_id: 77,
      user_id: 8,
      name: '테스트 유저',
      member_analysis_status: 'FAILED',
      transfer_completed: false,
      remaining_transfer_attempts: 0,
    });

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        '인증 횟수를 모두 사용했어요. 대면 인증을 해주세요.',
      );
      expect(
        screen.queryByRole('dialog', { name: '이미지를 분석하고있어요' }),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: '사진 첨부하기' })).toBeDisabled();
    expect(
      screen.queryByRole('dialog', { name: '사진 인식을 실패했어요' }),
    ).not.toBeInTheDocument();
  });

  it('나가기 버튼을 누르면 확인 후 DELETE 요청을 보내고 홈으로 이동한다', async () => {
    const user = userEvent.setup();

    renderChattingPage('599');
    await screen.findByTestId('taxi-pot-announcement');

    await user.click(screen.getByRole('button', { name: '채팅방 나가기' }));

    expect(screen.getByRole('dialog', { name: '채팅방을 나갈까요?' })).toBeInTheDocument();
    expect(screen.getByText('한번 나가면 다시 들어올 수 없어요')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('dialog', { name: '채팅방을 나갈까요?' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '채팅방 나가기' }));
    await user.click(screen.getByRole('button', { name: '확인' }));

    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/'));
    expect(screen.getByRole('status')).toHaveTextContent('채팅방을 나갔어요');
  });

  it('일반 동행모집에서 나갈 때 DELETE 요청만 보낸다', async () => {
    const user = userEvent.setup();
    const requests: string[] = [];

    server.use(
      http.delete('*/companion-posts/10/participants/me', () => {
        requests.push('leave');
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderChattingPage('501');
    await screen.findByRole('heading', { name: '8시 판교역' });

    await user.click(screen.getByRole('button', { name: '채팅방 나가기' }));
    await user.click(screen.getByRole('button', { name: '확인' }));

    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/'));
    expect(requests).toEqual(['leave']);
  });

  it('카풀 채팅방에서 나갈 때 카풀 나가기 API를 호출한다', async () => {
    const user = userEvent.setup();
    const requests: string[] = [];

    server.use(
      http.get('*/chat-rooms/700', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            id: 700,
            companion_id: 51,
            kind: 'CARPOOL',
            title: '카풀 채팅방',
            host_id: 7,
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            current_count: 2,
            capacity: 4,
            companion_status: 'RECRUITING',
            closed_at: null,
            last_read_message_id: null,
          },
        }),
      ),
      http.get('*/chat-rooms/700/messages', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: { items: [], before_cursor: null, after_cursor: null },
        }),
      ),
      http.delete('*/carpools/51/participants/me', () => {
        requests.push('leave');
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderChattingPage('700');
    await screen.findByRole('heading', { name: '카풀 채팅방' });

    await user.click(screen.getByRole('button', { name: '채팅방 나가기' }));
    await user.click(screen.getByRole('button', { name: '확인' }));

    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/'));
    expect(requests).toEqual(['leave']);
  });

  it('뒤로가기 버튼을 누르면 마지막 메시지를 읽음 처리한 뒤 채팅방을 나간다', async () => {
    const user = userEvent.setup();
    const requests: string[] = [];

    navigation.push.mockImplementation((path) => {
      requests.push('navigate');
      expect(path).toBe('/chat');
    });

    server.use(
      http.put('*/chat-rooms/501/read-marker', async ({ request }) => {
        requests.push('read-marker');
        expect(await request.json()).toEqual({ last_read_message_id: '1453' });

        return HttpResponse.json({
          message: '읽음 처리되었습니다',
          data: { last_read_message_id: 1453, has_unread: false },
        });
      }),
    );

    renderChattingPage('501');
    await screen.findByRole('heading', { name: '8시 판교역' });

    const backLink = screen.getByRole('link', { name: '뒤로가기' });
    expect(backLink).toHaveAttribute('href', '/chat');

    await user.click(backLink);

    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/chat'));
    expect(requests).toEqual(['read-marker', 'navigate']);
  });

  it('방장이면 택시팟 입장 안내 메시지를 순서대로 렌더링한다', async () => {
    server.use(
      http.get('*/taxi-pots/30', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            id: 30,
            chat_room_id: 599,
            status: 'RECRUITING',
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            current_count: 1,
            capacity: 4,
            host_id: 7,
          },
        }),
      ),
    );

    renderChattingPage('599');

    expect(await screen.findByText('이번 매칭의 방장이 됐어요!')).toBeInTheDocument();
    expect(screen.getByText(/방장 결제 후 정산/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('같이 갈 사람을 찾는 중이에요');
  });

  it('방장이 아닌 택시팟의 입장 시스템 메시지를 렌더링한다', async () => {
    renderChattingPage('600');

    expect(await screen.findByRole('heading', { name: '9시 서울역' })).toBeInTheDocument();
    expect(screen.getByText('타요 님이 입장하셨어요')).toBeInTheDocument();
  });

  it('채팅방 상세와 메시지 목록 API를 병렬로 요청한다', async () => {
    const startedRequests: string[] = [];
    let resolveDetail: (() => void) | undefined;
    let resolveMessages: (() => void) | undefined;

    server.use(
      http.get('*/chat-rooms/501', async () => {
        startedRequests.push('detail');
        await new Promise<void>((resolve) => {
          resolveDetail = resolve;
        });

        return HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            id: 501,
            companion_id: 10,
            kind: 'GENERAL',
            title: '8시 판교역',
            host_id: 7,
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            current_count: 3,
            capacity: 4,
            companion_status: 'IN_PROGRESS',
            closed_at: null,
            last_read_message_id: 1440,
          },
        });
      }),
      http.get('*/chat-rooms/501/messages', async () => {
        startedRequests.push('messages');
        await new Promise<void>((resolve) => {
          resolveMessages = resolve;
        });

        return HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            items: [
              {
                id: 1440,
                type: 'SYSTEM_JOIN',
                content: null,
                joiner: { id: 9, name: '루디' },
                created_at: '2026-09-05T07:40:00.000Z',
              },
            ],
            before_cursor: null,
            after_cursor: null,
          },
        });
      }),
    );

    renderChattingPage();

    await waitFor(() => {
      expect(startedRequests).toHaveLength(2);
      expect(new Set(startedRequests)).toEqual(new Set(['detail', 'messages']));
    });

    resolveDetail?.();
    resolveMessages?.();

    expect(await screen.findByRole('heading', { name: '8시 판교역' })).toBeInTheDocument();
  });

  it('메시지를 입력하고 전송하면 내 메시지를 추가한다', async () => {
    const user = userEvent.setup();

    renderChattingPage();
    await screen.findByText('3분 뒤 도착합니다');

    const input = screen.getByRole('textbox', { name: '메시지 입력' });
    await user.type(input, '새로운 메시지');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '메시지 전송' })).toBeEnabled();
    });
    await user.click(screen.getByRole('button', { name: '메시지 전송' }));

    expect(await screen.findByText('새로운 메시지')).toBeInTheDocument();
    expect(screen.getByText('새로운 메시지').closest('[data-variant]')).toHaveAttribute(
      'data-variant',
      'me',
    );
    expect(input).toHaveValue('');
  });

  it('택시팟 웹소켓 TEXT 메시지의 sender.name을 표시한다', async () => {
    mockCurrentUserId(1);
    renderChattingPage('599');
    await screen.findByTestId('taxi-pot-announcement');
    await new Promise((resolve) => setTimeout(resolve, 30));

    emitMockChatRoomMessage('599', {
      id: 1501,
      type: 'TEXT',
      sender: { id: 9, name: '김동균', profile_image_url: null },
      content: '아하',
      created_at: '2026-09-29T23:31:25.384056368',
    });

    expect(await screen.findByText('김동균')).toBeInTheDocument();
    expect(screen.getByText('아하').closest('[data-variant]')).toHaveAttribute(
      'data-variant',
      'other',
    );
  });

  it('방장이 운행 시작을 확인하면 PATCH 성공 후 액션을 숨기고 나가기 버튼을 숨긴다', async () => {
    const user = userEvent.setup();

    server.use(
      http.get('*/taxi-pots/30', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            id: 30,
            chat_room_id: 599,
            status: 'RECRUITING',
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            current_count: 1,
            capacity: 4,
            host_id: 7,
          },
        }),
      ),
      http.patch('*/taxi-pots/30', async ({ request }) => {
        expect(await request.json()).toEqual({ status: 'IN_PROGRESS' });

        return HttpResponse.json({
          message: '운행 상태가 변경됐어요',
          data: {
            id: 30,
            chat_room_id: 599,
            status: 'IN_PROGRESS',
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            current_count: 4,
            capacity: 4,
            host_id: 7,
          },
        });
      }),
    );

    renderChattingPage('599');
    await screen.findByTestId('taxi-pot-announcement');
    await emitTaxiPotMessage('SYSTEM_RIDE_START_REQUESTED');

    expect(await screen.findByText('운행이 시작됐나요?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '확인' }));

    expect(screen.queryByTestId('taxi-pot-ride-action')).not.toBeInTheDocument();
    expect(screen.queryByText('운행이 시작됐어요')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '채팅방 나가기' })).not.toBeInTheDocument();
  });

  it('카풀 채팅방의 운행 시작 요청은 방장에게만 액션 카드로 표시한다', async () => {
    mockCurrentUserId(7);
    mockCarpoolRideActionChatRoom();

    renderChattingPage('700');
    await screen.findByRole('heading', { name: '카풀 채팅방' });

    emitMockChatRoomMessage('700', {
      id: 1700,
      type: 'SYSTEM_RIDE_START_REQUESTED',
      created_at: new Date().toISOString(),
    });

    const actionNotice = await screen.findByTestId('taxi-pot-ride-action');

    expect(actionNotice).toHaveTextContent('운행이 시작됐나요?');
    expect(screen.getByRole('button', { name: '확인' })).toBeInTheDocument();
    expect(screen.getAllByText('운행이 시작됐나요?')).toHaveLength(1);
  });

  it('카풀 채팅방의 운행 시작 요청은 동승자에게 표시하지 않는다', async () => {
    mockCurrentUserId(8);
    mockCarpoolRideActionChatRoom();

    renderChattingPage('700');
    await screen.findByRole('heading', { name: '카풀 채팅방' });

    emitMockChatRoomMessage('700', {
      id: 1700,
      type: 'SYSTEM_RIDE_START_REQUESTED',
      created_at: new Date().toISOString(),
    });

    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(screen.queryByTestId('taxi-pot-ride-action')).not.toBeInTheDocument();
    expect(screen.queryByText('운행이 시작됐나요?')).not.toBeInTheDocument();
  });

  it('카풀 채팅방에서 운행 종료 이벤트를 받으면 평가 모달을 연다', async () => {
    mockCurrentUserId(7);
    mockCarpoolRideActionChatRoom();

    renderChattingPage('700');
    await screen.findByRole('heading', { name: '카풀 채팅방' });

    emitMockChatRoomMessage('700', {
      id: 1701,
      type: 'SYSTEM_RIDE_ENDED',
      created_at: new Date().toISOString(),
    });

    expect(
      await screen.findByRole('dialog', { name: '만족도를 입력해주세요.' }),
    ).toBeInTheDocument();
    expect(screen.getByText('동승자에 대한 만족도를 입력해주세요.')).toBeInTheDocument();
  });

  it('카풀 채팅방 상세의 rated가 false면 동승자에게 평가 모달을 연다', async () => {
    mockCurrentUserId(8);
    mockCarpoolRideActionChatRoom({ rated: false, status: 'COMPLETED' });

    renderChattingPage('700');

    expect(
      await screen.findByRole('dialog', { name: '만족도를 입력해주세요.' }),
    ).toBeInTheDocument();
  });

  it('카풀 채팅방 상세의 rated가 true면 평가 모달을 열지 않는다', async () => {
    mockCurrentUserId(8);
    mockCarpoolRideActionChatRoom({ rated: true, status: 'COMPLETED' });

    renderChattingPage('700');

    await screen.findByRole('heading', { name: '카풀 채팅방' });
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: '만족도를 입력해주세요.' }),
      ).not.toBeInTheDocument(),
    );
  });

  it('카풀 평가를 제출하면 카풀 companion_id로 평가 API를 호출한다', async () => {
    const user = userEvent.setup();
    const submitRatingsRequest = vi.fn<() => void>();

    mockCurrentUserId(7);
    mockCarpoolRideActionChatRoom();
    server.use(
      http.post('*/companions/51/ratings', async ({ request }) => {
        expect(await request.json()).toEqual({
          ratings: [{ score: 5, target_user_id: 8 }],
        });
        submitRatingsRequest();
        return HttpResponse.json({ message: '평가가 제출되었습니다', data: null }, { status: 201 });
      }),
    );

    renderChattingPage('700');
    await screen.findByRole('heading', { name: '카풀 채팅방' });
    emitMockChatRoomMessage('700', {
      id: 1701,
      type: 'SYSTEM_RIDE_ENDED',
      created_at: new Date().toISOString(),
    });

    await screen.findByRole('dialog', { name: '만족도를 입력해주세요.' });
    await user.click(screen.getByRole('button', { name: '확인' }));

    await waitFor(() => expect(submitRatingsRequest).toHaveBeenCalledTimes(1));
  });

  it('카풀 방장이 운행 시작을 확인하면 carpools PATCH에 IN_PROGRESS를 전송한다', async () => {
    const user = userEvent.setup();

    mockCurrentUserId(7);
    server.use(
      http.get('*/chat-rooms/501', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            id: 501,
            companion_id: 51,
            kind: 'CARPOOL',
            title: '카풀 채팅방',
            host_id: 7,
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            current_count: 2,
            capacity: 4,
            companion_status: 'RECRUITING',
            closed_at: null,
            last_read_message_id: null,
          },
        }),
      ),
      http.get('*/chat-rooms/501/messages', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            items: [
              {
                id: 1700,
                type: 'SYSTEM_RIDE_START_REQUESTED',
                created_at: '2026-09-05T07:58:12.000Z',
              },
            ],
            before_cursor: null,
            after_cursor: null,
          },
        }),
      ),
      http.patch('*/carpools/51', async ({ request }) => {
        expect(await request.json()).toEqual({ status: 'IN_PROGRESS' });

        return HttpResponse.json({
          message: '운행 상태가 변경됐어요',
          data: {
            id: 51,
            status: 'IN_PROGRESS',
            host: { id: 7, name: '김우림', profile_image_url: null },
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00',
            car_model: '포르쉐 911',
            current_count: 2,
            capacity: 4,
            is_full: false,
            participants: [
              { id: 7, name: '김우림', profile_image_url: null },
              { id: 9, name: '이루디', profile_image_url: null },
            ],
          },
        });
      }),
    );

    renderChattingPage('501');

    expect(await screen.findByTestId('taxi-pot-ride-action')).toHaveTextContent(
      '운행이 시작됐나요?',
    );
    await user.click(screen.getByRole('button', { name: '확인' }));

    await waitFor(() =>
      expect(screen.queryByTestId('taxi-pot-ride-action')).not.toBeInTheDocument(),
    );
  });

  it('운행 상태 변경 PATCH가 실패하면 액션을 유지하고 오류 Snackbar를 표시한다', async () => {
    const user = userEvent.setup();

    server.use(
      http.get('*/taxi-pots/30', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            id: 30,
            chat_room_id: 599,
            status: 'RECRUITING',
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            current_count: 1,
            capacity: 4,
            host_id: 7,
          },
        }),
      ),
      http.patch('*/taxi-pots/30', () =>
        HttpResponse.json(
          {
            message: '서버 오류가 발생했습니다',
            error: { code: 'INTERNAL_SERVER_ERROR', field: null },
          },
          { status: 500 },
        ),
      ),
    );

    renderChattingPage('599');
    await screen.findByTestId('taxi-pot-announcement');
    await emitTaxiPotMessage('SYSTEM_RIDE_START_REQUESTED');

    expect(await screen.findByText('운행이 시작됐나요?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '확인' }));

    expect(
      (await screen.findAllByRole('status')).find((element) =>
        element.textContent?.includes('요청 중 오류가 발생했어요'),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('운행이 시작됐나요?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '채팅방 나가기' })).toBeInTheDocument();
  });

  it('비방장이 운행 시작 웹소켓 메시지를 받으면 시작 알림으로 바꾸고 나가기 버튼을 숨긴다', async () => {
    renderChattingPage('599');
    await screen.findByTestId('taxi-pot-announcement');
    await emitTaxiPotMessage('SYSTEM_RIDE_STARTED');

    expect(await screen.findByText('운행이 시작됐어요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '채팅방 나가기' })).not.toBeInTheDocument();
  });

  it('송금 인증 실패 시스템 메시지를 받으면 방장이 기존 정산 완료 API를 호출할 수 있다', async () => {
    const user = userEvent.setup();
    const completeSettlementRequest = vi.fn<() => void>();

    server.use(
      http.get('*/taxi-pots/30', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            id: 30,
            chat_room_id: 599,
            status: 'COMPLETED',
            settlement_id: 77,
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            current_count: 4,
            capacity: 4,
            host_id: 7,
          },
        }),
      ),
      http.post('*/settlements/77/completion', () => {
        completeSettlementRequest();
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderChattingPage('599');
    await screen.findByTestId('taxi-pot-announcement');
    await emitTaxiPotMessage('SYSTEM_TRANSFER_UNVERIFIED');

    expect(await screen.findByText('모두의 송금이 잘 전달됐나요?')).toBeInTheDocument();
    expect(
      screen.getByText('송금 확인이 어려우면 대면으로 내역 확인 후 버튼을 눌러주세요.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '확인했어요' }));

    await waitFor(() => expect(completeSettlementRequest).toHaveBeenCalledTimes(1));
  });

  it('방장이 정산 완료 메시지를 받으면 평가 모달을 열고 백드롭으로 닫히지 않는다', async () => {
    const user = userEvent.setup();

    server.use(
      http.get('*/taxi-pots/30', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            id: 30,
            chat_room_id: 599,
            status: 'IN_PROGRESS',
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            current_count: 1,
            capacity: 4,
            host_id: 7,
          },
        }),
      ),
      http.patch('*/taxi-pots/30', async ({ request }) => {
        expect(await request.json()).toEqual({ status: 'COMPLETED' });

        return HttpResponse.json({
          message: '운행 상태가 변경됐어요',
          data: {
            id: 30,
            chat_room_id: 599,
            status: 'COMPLETED',
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            current_count: 4,
            capacity: 4,
            host_id: 7,
          },
        });
      }),
    );

    renderChattingPage('599');
    await screen.findByTestId('taxi-pot-announcement');
    await emitTaxiPotMessage('SYSTEM_RIDE_END_REQUESTED');

    expect(await screen.findByTestId('taxi-pot-ride-action')).toHaveTextContent(
      '운행이 종료됐나요?',
    );
    await user.click(screen.getByRole('button', { name: '확인' }));
    await waitFor(() =>
      expect(screen.queryByTestId('taxi-pot-ride-action')).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByRole('dialog', { name: '만족도를 입력해주세요.' }),
    ).not.toBeInTheDocument();
    await emitTaxiPotMessage('SYSTEM_SETTLEMENT_COMPLETED');

    const dialog = await screen.findByRole('dialog', { name: '만족도를 입력해주세요.' });
    fireEvent.click(screen.getByTestId('dialog-backdrop'));

    expect(dialog).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '채팅방 나가기' })).not.toBeInTheDocument();
  });

  it('비방장이 정산 완료 웹소켓 이벤트를 받으면 평가 모달을 연다', async () => {
    mockCurrentUserId(9);

    server.use(
      http.get('*/taxi-pots/30', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            id: 30,
            chat_room_id: 599,
            status: 'IN_PROGRESS',
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            current_count: 2,
            capacity: 4,
            host_id: 7,
          },
        }),
      ),
    );

    renderChattingPage('599');
    await screen.findByTestId('taxi-pot-announcement');
    await emitTaxiPotMessage('SYSTEM_RIDE_ENDED');

    expect(
      screen.queryByRole('dialog', { name: '만족도를 입력해주세요.' }),
    ).not.toBeInTheDocument();
    await emitTaxiPotMessage('SYSTEM_SETTLEMENT_COMPLETED');

    expect(
      await screen.findByRole('dialog', { name: '만족도를 입력해주세요.' }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('taxi-pot-ride-action')).not.toBeInTheDocument();
  });

  it('평가 모달 확인 버튼을 누르면 동승자 평가를 제출한다', async () => {
    const user = userEvent.setup();

    server.use(
      http.get('*/taxi-pots/30', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            id: 30,
            chat_room_id: 599,
            status: 'IN_PROGRESS',
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            current_count: 1,
            capacity: 4,
            host_id: 7,
          },
        }),
      ),
      http.patch('*/taxi-pots/30', () =>
        HttpResponse.json({
          message: '운행 상태가 변경됐어요',
          data: {
            id: 30,
            chat_room_id: 599,
            status: 'COMPLETED',
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            current_count: 4,
            capacity: 4,
            host_id: 7,
          },
        }),
      ),
      http.post('*/companions/30/ratings', async ({ request }) => {
        expect(await request.json()).toEqual({
          ratings: [{ target_user_id: 9, score: 3 }],
        });

        return HttpResponse.json({ message: '평가가 제출되었습니다', data: null }, { status: 201 });
      }),
    );

    renderChattingPage('599');
    await screen.findByTestId('taxi-pot-announcement');
    await emitTaxiPotMessage('SYSTEM_RIDE_END_REQUESTED');

    await user.click(await screen.findByRole('button', { name: '확인' }));
    await waitFor(() =>
      expect(screen.queryByTestId('taxi-pot-ride-action')).not.toBeInTheDocument(),
    );
    await emitTaxiPotMessage('SYSTEM_SETTLEMENT_COMPLETED');
    await screen.findByRole('dialog', { name: '만족도를 입력해주세요.' });
    await user.click(screen.getByRole('radio', { name: '루디 3점' }));
    await user.click(screen.getByRole('button', { name: '확인' }));

    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: '만족도를 입력해주세요.' }),
      ).not.toBeInTheDocument(),
    );
  });

  it('평가 모달에서 유저를 신고하면 참여 중인 동행 ID를 신고 API에 보낸다', async () => {
    const user = userEvent.setup();

    server.use(
      http.get('*/taxi-pots/30', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            id: 30,
            chat_room_id: 599,
            status: 'IN_PROGRESS',
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            current_count: 1,
            capacity: 4,
            host_id: 7,
          },
        }),
      ),
      http.patch('*/taxi-pots/30', () =>
        HttpResponse.json({
          message: '운행 상태가 변경됐어요',
          data: {
            id: 30,
            chat_room_id: 599,
            status: 'COMPLETED',
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            current_count: 4,
            capacity: 4,
            host_id: 7,
          },
        }),
      ),
      http.post('*/reports', async ({ request }) => {
        expect(await request.json()).toEqual({
          companion_id: 30,
          reason: 'NO_SHOW',
          reason_text: null,
          reported_user_id: 9,
        });

        return HttpResponse.json(
          {
            message: '신고가 접수되었습니다',
            data: { id: 4, created_at: '2026-09-06T09:00:00' },
          },
          { status: 201 },
        );
      }),
    );

    renderChattingPage('599');
    await screen.findByTestId('taxi-pot-announcement');
    await emitTaxiPotMessage('SYSTEM_RIDE_END_REQUESTED');

    await user.click(await screen.findByRole('button', { name: '확인' }));
    await waitFor(() =>
      expect(screen.queryByTestId('taxi-pot-ride-action')).not.toBeInTheDocument(),
    );
    await emitTaxiPotMessage('SYSTEM_SETTLEMENT_COMPLETED');
    await screen.findByRole('dialog', { name: '만족도를 입력해주세요.' });
    await user.click(screen.getByRole('button', { name: '루디 신고하기' }));
    await user.click(screen.getByRole('radio', { name: '노쇼' }));
    await user.click(screen.getByRole('button', { name: '신고하기' }));

    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: '신고 사유를 선택해주세요' }),
      ).not.toBeInTheDocument(),
    );
  });

  it('타인의 메시지를 1초 이상 누르면 신고 메뉴를 연다', async () => {
    mockCurrentUserId(1);
    renderChattingPage();
    await screen.findByText('3분 뒤 도착합니다');
    expect(screen.getByText('우림')).toBeInTheDocument();
    vi.useFakeTimers();

    const trigger = screen.getAllByLabelText('메시지 메뉴 열기')[0];
    fireEvent.pointerDown(trigger, { button: 0, pointerId: 1, pointerType: 'touch' });

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole('menu', { name: '메시지 메뉴 열기' })).toBeInTheDocument();

    fireEvent.pointerUp(trigger, { pointerId: 1, pointerType: 'touch' });
  });

  it.each(['채팅 신고하기', '유저 신고하기'])(
    '신고 메뉴의 %s를 누르면 신고 모달을 연다',
    async (item) => {
      const user = userEvent.setup();
      mockCurrentUserId(1);
      renderChattingPage();
      await screen.findByText('3분 뒤 도착합니다');

      await user.click(screen.getAllByLabelText('메시지 메뉴 열기')[0]);
      await user.click(screen.getByRole('menuitem', { name: item }));

      expect(screen.getByRole('dialog', { name: '신고 사유를 선택해주세요' })).toBeInTheDocument();
    },
  );

  it('메시지 텍스트를 누르면 복사 메뉴를 열고 content를 클립보드에 복사한다', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    mockCurrentUserId(7);
    renderChattingPage();

    await screen.findByText('3분 뒤 도착합니다');
    await waitFor(() =>
      expect(screen.getByText('3분 뒤 도착합니다').closest('[data-variant]')).toHaveAttribute(
        'data-variant',
        'me',
      ),
    );

    await user.click(screen.getByLabelText('메시지 메뉴 열기'));
    await user.click(screen.getByRole('menuitem', { name: '복사하기' }));

    expect(writeText).toHaveBeenCalledWith('3분 뒤 도착합니다');
  });

  it('정산 계좌번호를 누르면 클립보드에 복사하고 복사완료 Snackbar를 표시한다', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const message = {
      id: 'settlement-request',
      kind: 'notice' as const,
      content: '방장이 정산을 요청했어요',
      settlement: {
        settlement_id: 7,
        total_amount: 26000,
        amount_per_person: 13000,
        payee: {
          id: 1,
          name: '테스트 유저',
          bank_name: BankCode.TOSS,
          account_no: '000-0000-0000',
        },
      },
      systemType: 'SYSTEM_TRANSFER_REQUESTED' as const,
      variant: 'system' as const,
    };

    render(
      <SnackbarProvider>
        <TaxiPotChatMessageItem
          index={0}
          message={message}
          onReport={() => {}}
          transfer={{ currentUserId: 2 }}
        />
        <SnackbarViewport />
      </SnackbarProvider>,
    );

    await user.click(screen.getByRole('button', { name: '토스뱅크 000-0000-0000 복사' }));

    expect(writeText).toHaveBeenCalledWith('토스뱅크 000-0000-0000');
    expect(await screen.findByRole('status')).toHaveTextContent('복사완료');
    expect(screen.getByRole('region', { name: '방장의 정산 요청' }).parentElement).toHaveClass(
      'self-start',
    );
  });

  it('동명이인 송금 완료 메시지는 메시지의 user_id로 인증 사진 조회 대상을 전달한다', async () => {
    const user = userEvent.setup();
    const onViewTransferProof = vi.fn<(settlementId: number, userId: number) => void>();
    const duplicateNickname = '동승자';
    const message = createChatRoomMessageFromApi({
      id: 1702,
      type: 'SYSTEM_TRANSFER_DONE',
      content: `${duplicateNickname}님이 송금을 완료했어요! 금액 6,000원`,
      user_id: 8,
      created_at: '2026-09-05T08:31:00.000Z',
    });

    render(
      <TaxiPotChatMessageItem
        index={0}
        message={message}
        onReport={() => {}}
        transfer={{
          isTaxiPotHost: true,
          onViewTransferProof,
          transferSettlementId: 77,
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: '인증사진 보기' }));

    expect(onViewTransferProof).toHaveBeenCalledWith(77, 8);
  });

  it('ChatNotice는 메시지 목록 중앙에 배치한다', () => {
    const message = {
      id: 'system-start',
      kind: 'notice' as const,
      content: '운행이 시작됐어요',
      systemType: 'SYSTEM_RIDE_STARTED' as const,
      variant: 'system' as const,
    };

    render(<ChatMessageItem index={0} message={message} onReport={() => {}} />);

    expect(screen.getByText('운행이 시작됐어요').closest('[data-variant]')).toHaveClass(
      'self-center',
    );
  });

  it('방장이 아니면 미터기 요청을 기다림 안내를 ChatNotice로 표시한다', () => {
    const message = {
      id: 'meter-request',
      kind: 'notice' as const,
      content: '택시 미터기 사진을 보내주세요',
      systemType: 'SYSTEM_METER_REQUESTED' as const,
      variant: 'system' as const,
    };

    render(
      <TaxiPotChatMessageItem
        index={0}
        message={message}
        onReport={() => {}}
        meter={{ onSendMeterPhoto: () => {} }}
        transfer={{ isTaxiPotHost: false }}
      />,
    );

    const notice = screen.getByText('방장의 정산 요청을 기다리고있어요');

    expect(notice).toHaveAttribute('data-variant', 'system');
    expect(notice).toHaveClass('self-center', 'mb-[44px]');
    expect(screen.queryByText('택시 미터기 사진을 보내주세요')).not.toBeInTheDocument();
  });

  it('송금 인증 실패 시스템 메시지는 방장에게만 표시한다', () => {
    const message = {
      id: 'transfer-unverified',
      kind: 'notice' as const,
      content: '송금 확인이 어려워요. 대면으로 송금 내역을 확인한 뒤 방장이 정산을 완료해주세요',
      systemType: 'SYSTEM_TRANSFER_UNVERIFIED' as const,
      variant: 'system' as const,
    };

    const { rerender } = render(
      <TaxiPotChatMessageItem
        index={0}
        message={message}
        onReport={() => {}}
        transfer={{ isTaxiPotHost: true, transferSettlementId: 77 }}
      />,
    );

    expect(screen.getByText('모두의 송금이 잘 전달됐나요?')).toBeInTheDocument();
    expect(
      screen.getByText('송금 확인이 어려우면 대면으로 내역 확인 후 버튼을 눌러주세요.'),
    ).toBeInTheDocument();

    rerender(
      <TaxiPotChatMessageItem
        index={0}
        message={message}
        onReport={() => {}}
        transfer={{ isTaxiPotHost: false, transferSettlementId: 77 }}
      />,
    );

    expect(screen.queryByText('모두의 송금이 잘 전달됐나요?')).not.toBeInTheDocument();
    expect(
      screen.queryByText('송금 확인이 어려우면 대면으로 내역 확인 후 버튼을 눌러주세요.'),
    ).not.toBeInTheDocument();
  });

  it('신고하기 버튼을 누르면 신고 API 요청을 보낸다', async () => {
    const user = userEvent.setup();
    mockCurrentUserId(1);

    server.use(
      http.post('*/reports', async ({ request }) => {
        expect(await request.json()).toEqual({
          reason: 'ABUSE',
          reason_text: null,
          reported_message_id: 1441,
          reported_user_id: 7,
        });

        return HttpResponse.json(
          {
            message: '신고가 접수되었습니다',
            data: { id: 4, created_at: '2026-09-06T09:00:00' },
          },
          { status: 201 },
        );
      }),
    );

    renderChattingPage();
    await screen.findByText('3분 뒤 도착합니다');

    await user.click(screen.getAllByLabelText('메시지 메뉴 열기')[0]);
    await user.click(screen.getByRole('menuitem', { name: '채팅 신고하기' }));
    await user.click(screen.getByRole('button', { name: '신고하기' }));

    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: '신고 사유를 선택해주세요' }),
      ).not.toBeInTheDocument(),
    );
  });

  it('유저 신고하기를 누르면 참여 중인 동행 ID를 신고 API에 보낸다', async () => {
    const user = userEvent.setup();
    mockCurrentUserId(1);

    server.use(
      http.post('*/reports', async ({ request }) => {
        expect(await request.json()).toEqual({
          companion_id: 10,
          reason: 'NO_SHOW',
          reason_text: null,
          reported_user_id: 7,
        });

        return HttpResponse.json(
          {
            message: '신고가 접수되었습니다',
            data: { id: 4, created_at: '2026-09-06T09:00:00' },
          },
          { status: 201 },
        );
      }),
    );

    renderChattingPage();
    await screen.findByText('3분 뒤 도착합니다');

    await user.click(screen.getAllByLabelText('메시지 메뉴 열기')[0]);
    await user.click(screen.getByRole('menuitem', { name: '유저 신고하기' }));
    await user.click(screen.getByRole('radio', { name: '노쇼' }));
    await user.click(screen.getByRole('button', { name: '신고하기' }));

    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: '신고 사유를 선택해주세요' }),
      ).not.toBeInTheDocument(),
    );
  });
});
