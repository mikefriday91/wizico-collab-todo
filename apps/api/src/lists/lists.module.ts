import { Module } from '@nestjs/common';
import { InvitesController } from '../invites/invites.controller';
import { InvitesService } from '../invites/invites.service';
import { RealtimeModule } from '../realtime/realtime.module';
import { ListsController } from './lists.controller';
import { ListsService } from './lists.service';

@Module({
  imports: [RealtimeModule],
  controllers: [ListsController, InvitesController],
  providers: [ListsService, InvitesService],
  exports: [ListsService],
})
export class ListsModule {}
