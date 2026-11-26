import { Module } from '@nestjs/common';
import { ListLock } from '../common/list-lock';
import { ListsModule } from '../lists/lists.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { OpsService } from './ops.service';

@Module({
  imports: [ListsModule, RealtimeModule],
  providers: [OpsService, ListLock],
  exports: [OpsService],
})
export class TasksModule {}
