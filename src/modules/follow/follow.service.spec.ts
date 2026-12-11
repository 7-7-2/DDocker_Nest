import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { QueryRunner } from 'typeorm';
import {
  UserFollowedEvent,
  UserUnfollowedEvent,
} from '../../common/events/interaction.events';
import { TransactionManager } from '../../common/database/transaction.manager';
import { REDIS_KEYS } from '../../common/constants/redis-keys';
import { RedisService } from '../../providers/redis/redis.service';
import { createFollowRepositoryStub } from '../../test-utils/doubles/follow.repository.stub';
import { createQueryRunnerStub } from '../../test-utils/doubles/mysql.service.stub';
import { createRedisServiceStub } from '../../test-utils/doubles/redis.service.stub';
import { createTransactionManagerStub } from '../../test-utils/doubles/transaction.manager.stub';
import { Mock } from '../../test-utils/types';
import { FollowRepository } from './follow.repository';
import { FollowService } from './follow.service';

type FollowServiceDoubles = {
  followRepository: Mock<FollowRepository>;
  redisService: Mock<RedisService>;
  eventEmitter: Mock<EventEmitter2>;
  txManager: Mock<TransactionManager>;
  queryRunner: jest.Mocked<QueryRunner>;
};

const createFollowService = (
  overrides: Partial<FollowServiceDoubles> = {},
): FollowServiceDoubles & { service: FollowService } => {
  const queryRunner = overrides.queryRunner ?? createQueryRunnerStub();
  const followRepository =
    overrides.followRepository ?? createFollowRepositoryStub();
  const redisService = overrides.redisService ?? createRedisServiceStub();
  const eventEmitter = overrides.eventEmitter ?? { emit: jest.fn() };
  const txManager =
    overrides.txManager ?? createTransactionManagerStub(queryRunner);

  const service = new FollowService(
    followRepository as unknown as FollowRepository,
    redisService as unknown as RedisService,
    eventEmitter as unknown as EventEmitter2,
    txManager as unknown as TransactionManager,
  );

  return {
    service,
    followRepository,
    redisService,
    eventEmitter,
    txManager,
    queryRunner,
  };
};

describe('FollowService', () => {
  describe('follow', () => {
    it('rejects following yourself and writes nothing', async () => {
      const doubles = createFollowService();

      await expect(
        doubles.service.follow('user-1', 'nick', 'user-1'),
      ).rejects.toThrow(BadRequestException);

      expect(doubles.followRepository.follow).not.toHaveBeenCalled();
    });

    it('rejects a duplicate follow when the edge already exists', async () => {
      const doubles = createFollowService();
      doubles.followRepository.isFollowing!.mockResolvedValue(true);

      await expect(
        doubles.service.follow('user-1', 'nick', 'user-2'),
      ).rejects.toThrow(ConflictException);

      expect(doubles.followRepository.follow).not.toHaveBeenCalled();
    });

    it('records the follow as non-mutual and increments both follower counts', async () => {
      const doubles = createFollowService();
      doubles.followRepository.isFollowing!
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false);

      await doubles.service.follow('user-1', 'nick-1', 'user-2');

      expect(doubles.followRepository.follow).toHaveBeenCalledWith(
        'user-1',
        'user-2',
        false,
        doubles.queryRunner,
      );
      expect(doubles.followRepository.incrementFollowCounts).toHaveBeenCalledWith(
        'user-1',
        'user-2',
        doubles.queryRunner,
      );
      expect(doubles.queryRunner.commitTransaction).toHaveBeenCalled();
    });

    it('leaves the existing edge untouched when the follow is not mutual', async () => {
      const doubles = createFollowService();
      doubles.followRepository.isFollowing!
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false);

      await doubles.service.follow('user-1', 'nick-1', 'user-2');

      expect(doubles.followRepository.updateMutualStatus).not.toHaveBeenCalled();
    });

    it('marks the reverse edge mutual when the other user already follows back', async () => {
      const doubles = createFollowService();
      doubles.followRepository.isFollowing!
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true);

      await doubles.service.follow('user-1', 'nick-1', 'user-2');

      expect(doubles.followRepository.follow).toHaveBeenCalledWith(
        'user-1',
        'user-2',
        true,
        doubles.queryRunner,
      );
      expect(doubles.followRepository.updateMutualStatus).toHaveBeenCalledWith(
        'user-2',
        'user-1',
        true,
        doubles.queryRunner,
      );
    });

    it('caches the new edge in the follower set after committing', async () => {
      const doubles = createFollowService();
      doubles.followRepository.isFollowing!
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false);

      await doubles.service.follow('user-1', 'nick-1', 'user-2');

      expect(doubles.redisService.sadd).toHaveBeenCalledWith(
        REDIS_KEYS.FOLLOW.SET('user-1'),
        'user-2',
      );
    });

    it('announces the follow with the follower nickname', async () => {
      const doubles = createFollowService();
      doubles.followRepository.isFollowing!
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false);

      await doubles.service.follow('user-1', 'nick-1', 'user-2');

      expect(doubles.eventEmitter.emit).toHaveBeenCalledWith(
        'user.followed',
        new UserFollowedEvent('user-1', 'nick-1', 'user-2'),
      );
    });
  });

  describe('unfollow', () => {
    it('rejects unfollowing a user that is not followed', async () => {
      const doubles = createFollowService();
      doubles.followRepository.isFollowing!.mockResolvedValue(false);

      await expect(
        doubles.service.unfollow('user-1', 'user-2'),
      ).rejects.toThrow(NotFoundException);

      expect(doubles.followRepository.unfollow).not.toHaveBeenCalled();
    });

    it('reverses the edge and decrements both follower counts', async () => {
      const doubles = createFollowService();
      doubles.followRepository.isFollowing!.mockResolvedValue(true);
      doubles.followRepository.isMutual!.mockResolvedValue(false);

      await doubles.service.unfollow('user-1', 'user-2');

      expect(doubles.followRepository.unfollow).toHaveBeenCalledWith(
        'user-1',
        'user-2',
        doubles.queryRunner,
      );
      expect(doubles.followRepository.decrementFollowCounts).toHaveBeenCalledWith(
        'user-1',
        'user-2',
        doubles.queryRunner,
      );
      expect(doubles.queryRunner.commitTransaction).toHaveBeenCalled();
    });

    it('clears the mutual flag when the pair was mutual', async () => {
      const doubles = createFollowService();
      doubles.followRepository.isFollowing!.mockResolvedValue(true);
      doubles.followRepository.isMutual!.mockResolvedValue(true);

      await doubles.service.unfollow('user-1', 'user-2');

      expect(doubles.followRepository.updateMutualStatus).toHaveBeenCalledWith(
        'user-2',
        'user-1',
        false,
        doubles.queryRunner,
      );
    });

    it('drops the cached edge after committing', async () => {
      const doubles = createFollowService();
      doubles.followRepository.isFollowing!.mockResolvedValue(true);
      doubles.followRepository.isMutual!.mockResolvedValue(false);

      await doubles.service.unfollow('user-1', 'user-2');

      expect(doubles.redisService.srem).toHaveBeenCalledWith(
        REDIS_KEYS.FOLLOW.SET('user-1'),
        'user-2',
      );
    });

    it('announces the unfollow', async () => {
      const doubles = createFollowService();
      doubles.followRepository.isFollowing!.mockResolvedValue(true);
      doubles.followRepository.isMutual!.mockResolvedValue(false);

      await doubles.service.unfollow('user-1', 'user-2');

      expect(doubles.eventEmitter.emit).toHaveBeenCalledWith(
        'user.unfollowed',
        new UserUnfollowedEvent('user-1', 'user-2'),
      );
    });
  });
});
