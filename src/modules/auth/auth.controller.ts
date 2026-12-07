import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { Admin, Current, Principal, Public } from '../../common/decorators/auth';
import { ENV, Environment } from '../../config/env';
import { equalSecret } from '../../common/utils/security';
import { ChangePasswordDto, LoginDto } from './auth.dto';
import { AuthService } from './auth.service';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Environment,
  ) {}
  private checkOrigin(req: Request) {
    if (!req.headers.origin || !this.env.CORS_ORIGINS.split(',').includes(req.headers.origin))
      throw new ForbiddenException('Origin is not allowed');
  }
  private csrf(req: Request) {
    this.checkOrigin(req);
    const header = req.headers['x-csrf-token'];
    const cookie: unknown = req.cookies?.csrf;
    if (typeof header !== 'string' || typeof cookie !== 'string' || !equalSecret(header, cookie))
      throw new ForbiddenException('CSRF validation failed');
    return header;
  }
  private writeCookies(res: Response, tokens: { refreshToken: string; csrfToken: string }) {
    const options = {
      secure: this.env.NODE_ENV === 'production',
      sameSite: 'strict' as const,
      path: '/api/v1/auth',
      maxAge: this.env.REFRESH_TTL_DAYS * 86400000,
    };
    res.cookie('refresh', tokens.refreshToken, { ...options, httpOnly: true });
    res.cookie('csrf', tokens.csrfToken, { ...options, httpOnly: false });
  }
  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.checkOrigin(req);
    const tokens = await this.auth.login(dto);
    this.writeCookies(res, tokens);
    return {
      accessToken: tokens.accessToken,
      expiresIn: tokens.expiresIn,
      csrfToken: tokens.csrfToken,
    };
  }
  @Public()
  @Post('refresh')
  @HttpCode(200)
  @ApiCookieAuth()
  @ApiHeader({ name: 'X-CSRF-Token', required: true })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const tokens = await this.auth.refresh(
      req.cookies?.refresh as string | undefined,
      this.csrf(req),
    );
    this.writeCookies(res, tokens);
    return {
      accessToken: tokens.accessToken,
      expiresIn: tokens.expiresIn,
      csrfToken: tokens.csrfToken,
    };
  }
  @Public()
  @Post('logout')
  @HttpCode(200)
  @ApiCookieAuth()
  @ApiHeader({ name: 'X-CSRF-Token', required: true })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.logout(
      req.cookies?.refresh as string | undefined,
      this.csrf(req),
    );
    res.clearCookie('refresh', {
      path: '/api/v1/auth',
      secure: this.env.NODE_ENV === 'production',
      sameSite: 'strict',
      httpOnly: true,
    });
    res.clearCookie('csrf', {
      path: '/api/v1/auth',
      secure: this.env.NODE_ENV === 'production',
      sameSite: 'strict',
      httpOnly: false,
    });
    return result;
  }
  @Get('me') @ApiBearerAuth() me(@Current() principal: Principal) {
    return this.auth.me(principal);
  }
  @Admin()
  @Patch('change-password')
  @ApiBearerAuth()
  changePassword(@Current() principal: Principal, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(principal, dto);
  }
}
