import type { RefreshSession } from '../../generated/prisma/client';
import type { PrismaService } from '../../infrastructure/database/prisma.service';

export async function isSessionActive(
  db: PrismaService,
  session: RefreshSession,
): Promise<boolean> {
  if (session.expiresAt <= new Date()) return false;
  if (!session.revokedAt) return true;
  // Rotation consumes a refresh secret, but another tab may still hold an
  // unexpired access/playback JWT. Accept it only while this same family has
  // a live successor. Logout, replay, blocking and password resets revoke all
  // successors, so they still invalidate every token immediately.
  if (!session.lastUsedAt) return false;
  return Boolean(
    await db.refreshSession.findFirst({
      where: {
        familyId: session.familyId,
        userId: session.userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    }),
  );
}
