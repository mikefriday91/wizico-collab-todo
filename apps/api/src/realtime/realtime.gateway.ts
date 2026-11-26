import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { Socket } from 'socket.io';
import { z } from 'zod';
import {
  OpEnvelopeSchema,
  type ClientToServerEvents,
  type JoinAck,
  type OpAck,
  type OpError,
  type ServerToClientEvents,
} from '@wizico/shared';
import { AuthService } from '../auth/auth.service';
import { DomainError } from '../common/domain-error';
import { parseOrThrow } from '../common/zod.pipe';
import { config } from '../config';
import { ListsService } from '../lists/lists.service';
import { OpsService } from '../tasks/ops.service';
import {
  Broadcaster,
  listRoom,
  userRoom,
  type IoServer,
  type SocketData,
} from './broadcaster.service';
import { PresenceService } from './presence.service';

type IoSocket = Socket<ClientToServerEvents, ServerToClientEvents, object, SocketData>;

const ListRef = z.object({ listId: z.uuid() });
const Focus = z.object({ listId: z.uuid(), taskId: z.uuid().nullable() });

/**
 * Realtime transport. Every handler returns an ack object and never throws: errors are
 * data (`{ ok: false, error }`) so the client can react per error code.
 */
@WebSocketGateway({
  cors: { origin: config().CORS_ORIGIN.split(','), credentials: true },
  // Fast detection of dead connections => presence does not linger for long.
  pingInterval: 10_000,
  pingTimeout: 5_000,
})
export class RealtimeGateway implements OnGatewayInit<IoServer>, OnGatewayDisconnect<IoSocket> {
  private readonly logger = new Logger(RealtimeGateway.name);

  constructor(
    private readonly auth: AuthService,
    private readonly lists: ListsService,
    private readonly ops: OpsService,
    private readonly presence: PresenceService,
    private readonly broadcaster: Broadcaster,
  ) {}

  afterInit(server: IoServer): void {
    this.broadcaster.attach(server);
    // Authenticate during the handshake: unauthenticated sockets never connect.
    server.use((socket, next) => {
      const token = (socket.handshake.auth as { token?: string } | undefined)?.token;
      this.auth
        .verify(token)
        .then((user) => {
          socket.data.user = user;
          void socket.join(userRoom(user.id));
          next();
        })
        .catch((err: unknown) => {
          const error = new Error(err instanceof DomainError ? err.code : 'UNAUTHORIZED');
          next(error);
        });
    });
  }

  handleDisconnect(socket: IoSocket): void {
    for (const listId of this.presence.leaveAll(socket.id)) this.pushPresence(listId);
  }

  @SubscribeMessage('list.join')
  async join(@ConnectedSocket() socket: IoSocket, @MessageBody() body: unknown): Promise<JoinAck> {
    return this.guard(async () => {
      const { listId } = parseOrThrow(ListRef, body);
      const snapshot = await this.lists.snapshot(listId, socket.data.user.id);
      await socket.join(listRoom(listId));
      this.presence.join(listId, socket.id, socket.data.user);
      this.pushPresence(listId);
      return { ok: true, snapshot: { ...snapshot, presence: this.presence.users(listId) } };
    });
  }

  @SubscribeMessage('list.sync')
  async sync(@ConnectedSocket() socket: IoSocket, @MessageBody() body: unknown): Promise<JoinAck> {
    return this.guard(async () => {
      const { listId } = parseOrThrow(ListRef, body);
      return { ok: true, snapshot: await this.lists.snapshot(listId, socket.data.user.id) };
    });
  }

  @SubscribeMessage('list.leave')
  async leave(@ConnectedSocket() socket: IoSocket, @MessageBody() body: unknown): Promise<void> {
    const parsed = ListRef.safeParse(body);
    if (!parsed.success) return;
    await socket.leave(listRoom(parsed.data.listId));
    if (this.presence.leave(parsed.data.listId, socket.id)) this.pushPresence(parsed.data.listId);
  }

  @SubscribeMessage('op')
  async op(@ConnectedSocket() socket: IoSocket, @MessageBody() body: unknown): Promise<OpAck> {
    return this.guard(() => this.ops.apply(socket.data.user, parseOrThrow(OpEnvelopeSchema, body)));
  }

  @SubscribeMessage('presence.focus')
  focus(@ConnectedSocket() socket: IoSocket, @MessageBody() body: unknown): void {
    const parsed = Focus.safeParse(body);
    if (!parsed.success) return;
    const { listId, taskId } = parsed.data;
    // Only sockets that joined the list (=> passed the membership check) can set presence.
    if (this.presence.focus(listId, socket.id, taskId)) this.pushPresence(listId);
  }

  private pushPresence(listId: string): void {
    this.broadcaster.toList(listId, 'presence.state', {
      listId,
      users: this.presence.users(listId),
    });
  }

  private async guard<T>(fn: () => Promise<T>): Promise<T | { ok: false; error: OpError }> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof DomainError) return { ok: false, error: err.toOpError() };
      this.logger.error(err instanceof Error ? err.stack : String(err));
      return { ok: false, error: { code: 'INTERNAL', message: 'Internal server error' } };
    }
  }
}
