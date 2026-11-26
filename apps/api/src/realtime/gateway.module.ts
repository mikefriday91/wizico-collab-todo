import { Module } from '@nestjs/common';
import { ListsModule } from '../lists/lists.module';
import { TasksModule } from '../tasks/tasks.module';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeModule } from './realtime.module';

@Module({
  imports: [RealtimeModule, ListsModule, TasksModule],
  providers: [RealtimeGateway],
})
export class GatewayModule {}
