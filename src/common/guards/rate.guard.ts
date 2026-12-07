import { CanActivate, ExecutionContext, Injectable, HttpException } from '@nestjs/common';
import { QueueService } from '../../infrastructure/queue/queue.service';
import { AuthRequest } from '../decorators/auth';
import { hashToken } from '../utils/security';

@Injectable()
export class RateGuard implements CanActivate {
  constructor(private readonly queue: QueueService) {}
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    if (req.path.endsWith('/health') || req.path.endsWith('/ready')) return true;
    const isLogin = req.path.endsWith('/auth/login');
    const key = `${this.queue.prefix}:rate:${isLogin ? 'login' : 'api'}:${hashToken(req.ip ?? 'unknown')}:${Math.floor(Date.now() / 60000)}`;
    const redis = await this.queue.connectedRedis();
    const count = Number(
      await redis.eval(
        "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
        1,
        key,
        65,
      ),
    );
    if (count > (isLogin ? 10 : 600)) throw new HttpException('Too many requests', 429);
    return true;
  }
}
