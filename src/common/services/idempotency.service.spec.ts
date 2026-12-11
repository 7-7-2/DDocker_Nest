import { RedisService } from '../../providers/redis/redis.service';
import { createRedisServiceStub } from '../../test-utils/doubles/redis.service.stub';
import { Mock } from '../../test-utils/types';
import { REDIS_KEYS } from '../constants/redis-keys';
import { IdempotencyRecord, IdempotencyService } from './idempotency.service';

const userId = 'user-test-uuid-1';
const key = 'key-nano-id-123';
const redisKey = REDIS_KEYS.IDEMPOTENCY(userId, key);

const createIdempotencyService = (
  overrides: Partial<Mock<RedisService>> = {},
): { service: IdempotencyService; redisService: Mock<RedisService> } => {
  const redisService: Mock<RedisService> = {
    ...createRedisServiceStub(),
    ...overrides,
  };

  return {
    service: new IdempotencyService(
      redisService as unknown as RedisService,
    ),
    redisService,
  };
};

const storedRecord = (overrides: Partial<IdempotencyRecord> = {}) =>
  ({ createdAt: Date.now(), ...overrides }) as IdempotencyRecord;

describe('IdempotencyService', () => {
  describe('lockOrGet', () => {
    it('acquires the lock and writes a pending record when the key is free', async () => {
      const { service, redisService } = createIdempotencyService({
        setNx: jest.fn().mockResolvedValue(true),
      });

      const result = await service.lockOrGet(userId, key, 60);

      expect(result).toEqual({ state: 'ACQUIRED' });
      expect(redisService.setNx).toHaveBeenCalledWith(
        redisKey,
        expect.objectContaining({ status: 'PENDING' }),
        60,
      );
      expect(redisService.get).not.toHaveBeenCalled();
    });

    it('reports pending while another request still holds the key', async () => {
      const { service, redisService } = createIdempotencyService({
        setNx: jest.fn().mockResolvedValue(false),
        get: jest.fn().mockResolvedValue(storedRecord({ status: 'PENDING' })),
      });

      const result = await service.lockOrGet(userId, key);

      expect(result).toEqual({ state: 'PENDING' });
      expect(redisService.get).toHaveBeenCalledWith(redisKey);
    });

    it('returns the cached response when the key was already completed', async () => {
      const { service, redisService } = createIdempotencyService({
        setNx: jest.fn().mockResolvedValue(false),
        get: jest.fn().mockResolvedValue(
          storedRecord({
            status: 'COMPLETED',
            response: { success: true, intakeId: 99 },
          }),
        ),
      });

      const result = await service.lockOrGet(userId, key);

      expect(result).toEqual({
        state: 'COMPLETED',
        response: { success: true, intakeId: 99 },
      });
      expect(redisService.get).toHaveBeenCalledWith(redisKey);
    });

    it('falls back to pending when the held key expired before it could be read', async () => {
      const { service } = createIdempotencyService({
        setNx: jest.fn().mockResolvedValue(false),
        get: jest.fn().mockResolvedValue(null),
      });

      const result = await service.lockOrGet(userId, key);

      expect(result).toEqual({ state: 'PENDING' });
    });
  });

  describe('saveResponse', () => {
    it('stores the response as completed with the given ttl', async () => {
      const { service, redisService } = createIdempotencyService();
      const responsePayload = { success: true, postId: 'post-xyz' };

      await service.saveResponse(userId, key, responsePayload, 86400);

      expect(redisService.set).toHaveBeenCalledWith(
        redisKey,
        expect.objectContaining({
          status: 'COMPLETED',
          response: responsePayload,
        }),
        86400,
      );
    });
  });

  describe('rollback', () => {
    it('releases the key', async () => {
      const { service, redisService } = createIdempotencyService();

      await service.rollback(userId, key);

      expect(redisService.del).toHaveBeenCalledWith(redisKey);
    });
  });
});
