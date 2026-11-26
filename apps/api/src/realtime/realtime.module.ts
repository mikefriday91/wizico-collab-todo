import { Module } from '@nestjs/common';
import { Broadcaster } from './broadcaster.service';
import { PresenceService } from './presence.service';

/** Socket-independent realtime primitives shared by HTTP and WS code paths. */
@Module({ providers: [Broadcaster, PresenceService], exports: [Broadcaster, PresenceService] })
export class RealtimeModule {}
