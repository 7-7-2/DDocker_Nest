import {
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { QueryRunner } from 'typeorm';
import { TransactionManager } from '../../common/database/transaction.manager';
import { REDIS_KEYS } from '../../common/constants/redis-keys';
import { RedisService } from '../../providers/redis/redis.service';
import { BrandService } from '../brand/brand.service';
import { CaffeineRepository } from '../caffeine/caffeine.repository';
import { CaffeineService } from '../caffeine/caffeine.service';
import { createBrandServiceStub } from '../../test-utils/doubles/brand.service.stub';
import { createCaffeineRepositoryStub } from '../../test-utils/doubles/caffeine.repository.stub';
import { createCaffeineServiceStub } from '../../test-utils/doubles/caffeine.service.stub';
import { createPostRepositoryStub } from '../../test-utils/doubles/post.repository.stub';
import { createQueryRunnerStub } from '../../test-utils/doubles/mysql.service.stub';
import { createRedisServiceStub } from '../../test-utils/doubles/redis.service.stub';
import { createTransactionManagerStub } from '../../test-utils/doubles/transaction.manager.stub';
import {
  createPostDetailRowFixture,
  createPostStatsRowFixture,
} from '../../test-utils/fixtures/post.fixture';
import { Mock } from '../../test-utils/types';
import { CreatePostDto } from './dto/create-post.dto';
import { PostRepository } from './post.repository';
import { PostService } from './post.service';

type PostServiceDoubles = {
  postRepository: Mock<PostRepository>;
  redisService: Mock<RedisService>;
  caffeineService: Mock<CaffeineService>;
  caffeineRepository: Mock<CaffeineRepository>;
  brandService: Mock<BrandService>;
  txManager: Mock<TransactionManager>;
  queryRunner: jest.Mocked<QueryRunner>;
};

const createPostService = (
  overrides: Partial<PostServiceDoubles> = {},
): PostServiceDoubles & { service: PostService } => {
  const queryRunner = overrides.queryRunner ?? createQueryRunnerStub();
  const postRepository = overrides.postRepository ?? createPostRepositoryStub();
  const redisService = overrides.redisService ?? createRedisServiceStub();
  const caffeineService =
    overrides.caffeineService ?? createCaffeineServiceStub();
  const caffeineRepository =
    overrides.caffeineRepository ?? createCaffeineRepositoryStub();
  const brandService = overrides.brandService ?? createBrandServiceStub();
  const txManager =
    overrides.txManager ?? createTransactionManagerStub(queryRunner);

  const service = new PostService(
    postRepository as unknown as PostRepository,
    redisService as unknown as RedisService,
    caffeineService as unknown as CaffeineService,
    caffeineRepository as unknown as CaffeineRepository,
    brandService as unknown as BrandService,
    txManager as unknown as TransactionManager,
  );

  return {
    service,
    postRepository,
    redisService,
    caffeineService,
    caffeineRepository,
    brandService,
    txManager,
    queryRunner,
  };
};

const dto: CreatePostDto = {
  postId: 'post-123',
  brand: 'Starbucks',
  caffeine: 150,
  productName: 'Americano',
  size: 'Regular',
  visibility: 1,
};

describe('PostService', () => {
  describe('registerPost', () => {
    it('rejects the post and writes nothing when the brand is unknown', async () => {
      const { service, brandService, postRepository } = createPostService();
      brandService.resolveBrandId!.mockResolvedValue(null);

      await expect(service.registerPost('user-1', dto)).rejects.toThrow(
        BadRequestException,
      );

      expect(postRepository.insertPost).not.toHaveBeenCalled();
    });

    it('logs the intake with the resolved brand and the submitted drink', async () => {
      const { service, brandService, caffeineService, queryRunner } =
        createPostService();
      brandService.resolveBrandId!.mockResolvedValue(1);
      caffeineService.logIntake!.mockResolvedValue(100);

      await service.registerPost('user-1', dto);

      expect(caffeineService.logIntake).toHaveBeenCalledWith(
        'user-1',
        {
          brandId: 1,
          caffeine: 150,
          productName: 'Americano',
          size: 'Regular',
          shot: undefined,
          intensity: undefined,
        },
        queryRunner,
      );
    });

    it('saves the post row with the intake id and the requested visibility', async () => {
      const { service, brandService, caffeineService, postRepository, queryRunner } =
        createPostService();
      brandService.resolveBrandId!.mockResolvedValue(1);
      caffeineService.logIntake!.mockResolvedValue(100);

      await service.registerPost('user-1', dto);

      expect(postRepository.insertPost).toHaveBeenCalledWith(
        {
          user_id: 'user-1',
          caffeine_intake_id: 100,
          photo: undefined,
          public_id: 'post-123',
          description: undefined,
          visibility: 1,
        },
        queryRunner,
      );
    });

    it('creates the stats row and bumps the author post count inside the transaction', async () => {
      const { service, brandService, caffeineService, postRepository, queryRunner } =
        createPostService();
      brandService.resolveBrandId!.mockResolvedValue(1);
      caffeineService.logIntake!.mockResolvedValue(100);

      await service.registerPost('user-1', dto);

      expect(postRepository.insertPostStats).toHaveBeenCalledWith(
        'post-123',
        queryRunner,
      );
      expect(postRepository.updateUserStatsPostCount).toHaveBeenCalledWith(
        'user-1',
        1,
        queryRunner,
      );
      expect(queryRunner.commitTransaction).toHaveBeenCalled();
    });

    it('invalidates the post lists and the intake views after committing', async () => {
      const { service, brandService, caffeineService, redisService } =
        createPostService();
      brandService.resolveBrandId!.mockResolvedValue(1);
      caffeineService.logIntake!.mockResolvedValue(100);

      await service.registerPost('user-1', dto);

      expect(redisService.del).toHaveBeenCalledWith([
        REDIS_KEYS.USER.POSTS('user-1', 'grid'),
        REDIS_KEYS.USER.POSTS('user-1', 'list'),
      ]);
      expect(caffeineService.invalidateIntakeCaches).toHaveBeenCalledWith(
        'user-1',
      );
    });

    it('rolls back, releases the connection and reports a server error when intake logging fails', async () => {
      const { service, brandService, caffeineService, queryRunner } =
        createPostService();
      brandService.resolveBrandId!.mockResolvedValue(1);
      caffeineService.logIntake!.mockRejectedValue(new Error('Log Error'));

      await expect(service.registerPost('user-1', dto)).rejects.toThrow(
        InternalServerErrorException,
      );

      expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
      expect(queryRunner.release).toHaveBeenCalled();
    });
  });

  describe('deletePost', () => {
    const ownedPost = () =>
      createPostDetailRowFixture({
        user_id: 'user-1',
        caffeine_intake_id: 100,
        caffeine: 150,
        brand_id: 7,
      });

    it('rejects deletion and leaves the post alone when the author is someone else', async () => {
      const { service, postRepository } = createPostService();
      postRepository.findPostDetail!.mockResolvedValue(
        createPostDetailRowFixture({ user_id: 'other-user' }),
      );

      await expect(service.deletePost('user-1', 'post-123')).rejects.toThrow(
        InternalServerErrorException,
      );

      expect(postRepository.softDeletePost).not.toHaveBeenCalled();
    });

    it('soft-deletes the post, its intake and the caffeine total in one transaction', async () => {
      const { service, postRepository, caffeineRepository, queryRunner } =
        createPostService();
      postRepository.findPostDetail!.mockResolvedValue(ownedPost());

      await service.deletePost('user-1', 'post-123');

      expect(postRepository.softDeletePost).toHaveBeenCalledWith(
        'post-123',
        queryRunner,
      );
      expect(caffeineRepository.softDeleteIntake).toHaveBeenCalledWith(
        100,
        queryRunner,
      );
      expect(caffeineRepository.updateUserStatsSum).toHaveBeenCalledWith(
        'user-1',
        -150,
        queryRunner,
      );
      expect(postRepository.updateUserStatsPostCount).toHaveBeenCalledWith(
        'user-1',
        -1,
        queryRunner,
      );
      expect(queryRunner.commitTransaction).toHaveBeenCalled();
    });

    it('clears the post caches and the intake views after deleting', async () => {
      const { service, postRepository, redisService, caffeineService } =
        createPostService();
      const post = ownedPost();
      postRepository.findPostDetail!.mockResolvedValue(post);

      await service.deletePost('user-1', 'post-123');

      expect(redisService.del).toHaveBeenCalledWith([
        REDIS_KEYS.POST.DETAIL('post-123'),
        REDIS_KEYS.POST.STATS('post-123'),
        REDIS_KEYS.USER.POSTS('user-1', 'grid'),
        REDIS_KEYS.USER.POSTS('user-1', 'list'),
      ]);
      expect(
        caffeineService.invalidateIntakeCaches,
      ).toHaveBeenCalledWith('user-1', post.created_at);
    });

    it('moves the brand ranking down by one for the deleted post', async () => {
      const { service, postRepository, caffeineService } = createPostService();
      const post = ownedPost();
      postRepository.findPostDetail!.mockResolvedValue(post);

      await service.deletePost('user-1', 'post-123');

      expect(caffeineService.updateBrandRanking).toHaveBeenCalledWith(
        7,
        -1,
        post.created_at,
      );
    });
  });

  describe('getPostDetail', () => {
    it('merges the row, its stats and the brand name into the response', async () => {
      const { service, postRepository, brandService } = createPostService();
      postRepository.findPostDetail!.mockResolvedValue(
        createPostDetailRowFixture(),
      );
      postRepository.findPostStats!.mockResolvedValue(
        createPostStatsRowFixture({ post_id: 'post-123', like_count: 5, comment_count: 3 }),
      );
      brandService.resolveBrandName!.mockResolvedValue('Starbucks');

      const result = await service.getPostDetail('post-123');

      expect(result.postId).toBe('post-123');
      expect(result.likeCount).toBe(5);
      expect(result.commentCount).toBe(3);
      expect(result.brand).toBe('Starbucks');
    });

    it('reports a missing post instead of returning an empty response', async () => {
      const { service, postRepository } = createPostService();
      postRepository.findPostDetail!.mockResolvedValue(null);

      await expect(service.getPostDetail('post-123')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
