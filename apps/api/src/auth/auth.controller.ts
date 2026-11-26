import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { LoginSchema, type LoginInput, type UserDto } from '@wizico/shared';
import { ZodPipe } from '../common/zod.pipe';
import { AuthGuard, CurrentUser } from './auth.guard';
import { AuthService } from './auth.service';
import type { AuthUser } from './auth.types';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  login(@Body(new ZodPipe(LoginSchema)) body: LoginInput) {
    return this.auth.login(body);
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@CurrentUser() user: AuthUser): UserDto {
    return user;
  }
}
