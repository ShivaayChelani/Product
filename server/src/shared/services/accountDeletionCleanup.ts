import type { Prisma } from '@prisma/client';

/**
 * Deletes and anonymizes user-linked records that have no FK cascade/SetNull
 * onto `users`. Must be called inside the same `prisma.$transaction` as
 * `tx.user.delete({ where: { id: userId } })`.
 *
 * Payment, invoice, refund, and subscription rows are intentionally untouched
 * here (their lifecycle is governed solely by schema FK rules).
 */
export async function cleanupUnlinkedUserRecords(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  await tx.searchQueryLog.deleteMany({ where: { userId } });
  await tx.syncQueue.deleteMany({ where: { userId } });
  await tx.dailyOpenReward.deleteMany({ where: { userId } });
  await tx.adMobSsvEvent.deleteMany({ where: { userId } });

  await tx.moderationCase.updateMany({
    where: { reporterId: userId },
    data: { reporterId: null, reporterName: null },
  });
  await tx.moderationCase.updateMany({
    where: { assignedModeratorId: userId },
    data: { assignedModeratorId: null, assignedModeratorName: null },
  });

  await tx.subscriptionAuditLog.updateMany({
    where: { actorId: userId },
    data: { actorId: null, ipAddress: null },
  });
  const grantedRows = await tx.subscriptionAuditLog.findMany({
    where: { after: { path: ['vendorUserId'], equals: userId } },
    select: { id: true, after: true },
  });
  for (const row of grantedRows) {
    if (row.after && typeof row.after === 'object' && !Array.isArray(row.after)) {
      const nextAfter = { ...(row.after as Record<string, unknown>), vendorUserId: null };
      await tx.subscriptionAuditLog.update({
        where: { id: row.id },
        data: { after: nextAfter as Prisma.InputJsonValue },
      });
    }
  }
}
