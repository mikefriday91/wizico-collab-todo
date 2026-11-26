import { Controller, Get, Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { ListsModule } from './lists/lists.module';
import { PrismaModule } from './prisma/prisma.module';
import { GatewayModule } from './realtime/gateway.module';
import { TasksModule } from './tasks/tasks.module';

@Controller('health')
class HealthController {
  @Get()
  health() {
    return { ok: true };
  }
}

@Module({
  imports: [PrismaModule, AuthModule, ListsModule, TasksModule, GatewayModule],
  controllers: [HealthController],
})
export class AppModule {}
