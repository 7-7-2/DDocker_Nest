import {
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { QueryRunner } from 'typeorm';
import {
  PostLikedEvent,
  PostUnlikedEvent,
} from '../../common/events/interaction.events';
import { REDIS_KEYS } from '../../common/constants/redis-keys';
import { TransactionManager } from '../../common/database/transaction.manager';
import { RedisService } from '../../providers/redis/redis.service';
import { createLikeRepositoryStub } from '../../test-utils/doubles/like.repository.stub';
import { createQueryRunnerStub } from '../../test-utils/doubles/mysql.service.stub';
import { createPostRepositoryStub } from '../../test-utils/doubles/post.repository.stub';
import { createRedisServiceStub } from '../../test-utils/doubles/redis.service.stub';
import { createTransactionManagerStub } from '../../test-utils/doubles/transaction.manager.stub';
import { createPostDetailRowFixture } from '../../test-utils/fixtures/post.fixture';
import { Mock } from '../../test-utils/types';
import { PostRepository } from '../post/post.repository';
import { LikeRepository } from './like.repository';
import { LikeService } from './like.service';

type LikeServiceDoubles = {
  likeRepository: Mock<LikeRepository>;
  redisService: Mock<RedisService>;
  postRepository: Mock<PostRepository>;
  eventEmitter: Mock<EventEmitter2>;
  txManager: Mock<TransactionManager>;
  queryRunner: jest.Mocked<QueryRunner>;
};

const createLikeService = (
  overrides: Partial<LikeServiceDoubles> = {},
): LikeServiceDoubles & { service: LikeService } => {
  const queryRunner = overrides.queryRunner ?? createQueryRunnerStub();
  const likeRepository = overrides.likeRepository ?? createLikeRepositoryStub();
  const redisService = overrides.redisService ?? createRedisServiceStub();
  const postRepository = overrides.postRepository ?? createPostRepositoryStub();
  const eventEmitter = overrides.eventEmitter ?? { emit: jest.fn() };
  const txManager =
    overrides.txManager ?? createTransactionManagerStub(queryRunner);

  const service = new LikeService(
    likeRepository as unknown as LikeRepository,
    redisService as unknown as RedisService,
    postRepository as unknown as PostRepository,
    eventEmitter as unknown as EventEmitter2,
    txManager as unknown as TransactionManager,
  );

  return {
    service,
    likeRepository,
    redisService,
    postRepository,
    eventEmitter,
    txManager,
    queryRunner,
  };
};

describe('LikeService', () => {
  describe('likePost', () => {
    it('rejects a duplicate like and writes nothing', async () => {
      const doubles = createLikeService();
      doubles.likeRepository.findLike!.mockResolvedValue({} as never);

      await expect(
        doubles.service.likePost('user-1', 'nick', 'post-1'),
      ).rejects.toThrow(ConflictException);

      expect(doubles.likeRepository.insertLike).not.toHaveBeenCalled();
    });

    it('rejects the like when the post does not exist', async () => {
      const doubles = createLikeService();
      doubles.postRepository.findPostDetail!.mockResolvedValue(null);

      await expect(
        doubles.service.likePost('user-1', 'nick-1', 'post-1'),
      ).rejects.toThrow(NotFoundException);

      expect(doubles.likeRepository.insertLike).not.toHaveBeenCalled();
    });

    it('writes the like and increments the post counter in one transaction', async () => {
      const doubles = createLikeService();
      doubles.postRepository.findPostDetail!.mockResolvedValue(
        createPostDetailRowFixture({ user_id: 'post-owner' }),
      );

      await doubles.service.likePost('user-1', 'nick-1', 'post-1');

      expect(doubles.likeRepository.insertLike).toHaveBeenCalledWith(
        'user-1',
        'post-1',
        doubles.queryRunner,
      );
      expect(doubles.likeRepository.updateLikeCount).toHaveBeenCalledWith(
        'post-1',
        1,
        doubles.queryRunner,
      );
      expect(doubles.queryRunner.commitTransaction).toHaveBeenCalled();
    });

    it('caches the liker in the post like set after committing', async () => {
      const doubles = createLikeService();
      doubles.postRepository.findPostDetail!.mockResolvedValue(
        createPostDetailRowFixture({ user_id: 'post-owner' }),
      );

      await doubles.service.likePost('user-1', 'nick-1', 'post-1');

      expect(doubles.redisService.sadd).toHaveBeenCalledWith(
        REDIS_KEYS.POST.LIKES('post-1'),
        'user-1',
      );
    });

    it('announces the like to the post owner', async () => {
      const doubles = createLikeService();
      doubles.postRepository.findPostDetail!.mockResolvedValue(
        createPostDetailRowFixture({ user_id: 'post-owner' }),
      );

      await doubles.service.likePost('user-1', 'nick-1', 'post-1');

      expect(doubles.eventEmitter.emit).toHaveBeenCalledWith(
        'post.liked',
        new PostLikedEvent('user-1', 'nick-1', 'post-1', 'post-owner'),
      );
    });
  });

  describe('unlikePost', () => {
    it('rejects the unlike when no like exists', async () => {
      const doubles = createLikeService();
      doubles.likeRepository.findLike!.mockResolvedValue(null);

      await expect(
        doubles.service.unlikePost('user-1', 'post-1'),
      ).rejects.toThrow(NotFoundException);

      expect(doubles.likeRepository.deleteLike).not.toHaveBeenCalled();
    });

    it('deletes the like and decrements the post counter in one transaction', async () => {
      const doubles = createLikeService();
      doubles.likeRepository.findLike!.mockResolvedValue({} as never);

      await doubles.service.unlikePost('user-1', 'post-1');

      expect(doubles.likeRepository.deleteLike).toHaveBeenCalledWith(
        'user-1',
        'post-1',
        doubles.queryRunner,
      );
      expect(doubles.likeRepository.updateLikeCount).toHaveBeenCalledWith(
        'post-1',
        -1,
        doubles.queryRunner,
      );
      expect(doubles.queryRunner.commitTransaction).toHaveBeenCalled();
    });

    it('drops the liker from the cached like set', async () => {
      const doubles = createLikeService();
      doubles.likeRepository.findLike!.mockResolvedValue({} as never);

      await doubles.service.unlikePost('user-1', 'post-1');

      expect(doubles.redisService.srem).toHaveBeenCalledWith(
        REDIS_KEYS.POST.LIKES('post-1'),
        'user-1',
      );
    });

    it('announces the unlike', async () => {
      const doubles = createLikeService();
      doubles.likeRepository.findLike!.mockResolvedValue({} as never);

      await doubles.service.unlikePost('user-1', 'post-1');

      expect(doubles.eventEmitter.emit).toHaveBeenCalledWith(
        'post.unliked',
        new PostUnlikedEvent('user-1', 'post-1'),
      );
    });
  });
});
