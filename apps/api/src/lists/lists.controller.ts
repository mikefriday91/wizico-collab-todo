import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CreateInviteSchema,
  CreateListSchema,
  type CreateInviteInput,
  type CreateListInput,
} from '@wizico/shared';
import { AuthGuard, CurrentUser } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.types';
import { ZodPipe } from '../common/zod.pipe';
import { InvitesService } from '../invites/invites.service';
import { ListsService } from './lists.service';

@Controller('lists')
@UseGuards(AuthGuard)
export class ListsController {
  constructor(
    private readonly lists: ListsService,
    private readonly invites: InvitesService,
  ) {}

  @Get()
  findMine(@CurrentUser() user: AuthUser) {
    return this.lists.listsOf(user.id);
  }

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodPipe(CreateListSchema)) body: CreateListInput,
  ) {
    return this.lists.create(user, body.title);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.lists.remove(user, id);
  }

  @Post(':id/invites')
  invite(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(CreateInviteSchema)) body: CreateInviteInput,
  ) {
    return this.invites.create(user, id, body.email);
  }
}
