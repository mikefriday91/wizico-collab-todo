import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import type { LoginInput, UserDto } from '@wizico/shared';
import { PrismaService } from '../prisma/prisma.service';
import { DomainError } from '../common/domain-error';
import type { AuthUser, JwtPayload } from './auth.types';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async login(input: LoginInput): Promise<{ accessToken: string; user: UserDto }> {
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    // Same error for unknown email and wrong password: no user enumeration.
    const ok = user ? await bcrypt.compare(input.password, user.passwordHash) : false;
    if (!user || !ok) throw new DomainError('UNAUTHORIZED', 'Invalid email or password');

    const payload: JwtPayload = { sub: user.id, email: user.email, name: user.name };
    return {
      accessToken: await this.jwt.signAsync(payload),
      user: { id: user.id, email: user.email, name: user.name },
    };
  }

  /** Verifies a token *and* that the user still exists (tokens outlive deleted users). */
  async verify(token: string | undefined): Promise<AuthUser> {
    if (!token) throw new DomainError('UNAUTHORIZED', 'Missing access token');
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      throw new DomainError('UNAUTHORIZED', 'Invalid or expired access token');
    }
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user) throw new DomainError('UNAUTHORIZED', 'User no longer exists');
    return { id: user.id, email: user.email, name: user.name };
  }
}
