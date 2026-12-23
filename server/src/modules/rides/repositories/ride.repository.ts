import { prisma } from '../../../config/database';
import { Prisma, RideRequestStatus } from '@prisma/client';
import { getRideProvider } from '../providers/provider.registry';
import type { RideDeepLinkParams, RideProviderId } from '../ride.types';

const ensuredProviderIds = new Set<RideProviderId>();

async function ensureBuiltinProviderRow(providerId: RideProviderId): Promise<void> {
  if (ensuredProviderIds.has(providerId)) return;
  const adapter = getRideProvider(providerId);
  if (!adapter) return;
  await prisma.rideProvider.upsert({
    where: { id: providerId },
    create: {
      id: providerId,
      displayName: adapter.displayName(),
      icon: adapter.icon(),
      color: adapter.color(),
      enabled: true,
      supportsDeepLink: adapter.supportsDeepLink(),
      supportsApi: adapter.supportsApi(),
    },
    update: {},
  });
  ensuredProviderIds.add(providerId);
}

export const rideRepository = {
  async listEnabledProviders() {
    return prisma.rideProvider.findMany({
      where: { enabled: true },
      orderBy: { priority: 'asc' },
    });
  },

  async createRequest(input: {
    userId?: string;
    providerId: RideProviderId;
    params: RideDeepLinkParams;
  }) {
    await ensureBuiltinProviderRow(input.providerId);
    try {
      return await prisma.rideRequest.create({
        data: {
          userId: input.userId ?? null,
          providerId: input.providerId,
          pickupLatitude: input.params.pickupLatitude,
          pickupLongitude: input.params.pickupLongitude,
          pickupAddress: input.params.pickupAddress ?? null,
          destinationLatitude: input.params.destinationLatitude,
          destinationLongitude: input.params.destinationLongitude,
          destinationAddress: input.params.destinationAddress ?? null,
          vehicleType: input.params.vehicleType ?? null,
          status: RideRequestStatus.PENDING,
        },
      });
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === 'P2003') {
        ensuredProviderIds.delete(input.providerId);
        await ensureBuiltinProviderRow(input.providerId);
        return prisma.rideRequest.create({
          data: {
            userId: input.userId ?? null,
            providerId: input.providerId,
            pickupLatitude: input.params.pickupLatitude,
            pickupLongitude: input.params.pickupLongitude,
            pickupAddress: input.params.pickupAddress ?? null,
            destinationLatitude: input.params.destinationLatitude,
            destinationLongitude: input.params.destinationLongitude,
            destinationAddress: input.params.destinationAddress ?? null,
            vehicleType: input.params.vehicleType ?? null,
            status: RideRequestStatus.PENDING,
          },
        });
      }
      throw err;
    }
  },

  async markOpened(requestId: string) {
    return prisma.rideRequest.update({
      where: { id: requestId },
      data: {
        status: RideRequestStatus.OPENED,
        openedAt: new Date(),
      },
    });
  },

  async appendHistory(input: {
    userId?: string;
    requestId?: string;
    providerId: RideProviderId;
    action: string;
    metadata?: Record<string, unknown>;
  }) {
    return prisma.rideHistory.create({
      data: {
        userId: input.userId ?? null,
        requestId: input.requestId ?? null,
        providerId: input.providerId,
        action: input.action,
        metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
  },
};
