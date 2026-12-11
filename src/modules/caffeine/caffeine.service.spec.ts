import {
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { QueryRunner } from 'typeorm';
import { TransactionManager } from '../../common/database/transaction.manager';
import { REDIS_KEYS } from '../../common/constants/redis-keys';
import { DateUtil } from '../../common/utils/date.util';
import { RedisService } from '../../providers/redis/redis.service';
import { BrandService } from '../brand/brand.service';
import { PostService } from '../post/post.service';
import { createBrandServiceStub } from '../../test-utils/doubles/brand.service.stub';
import { createCaffeineRepositoryStub } from '../../test-utils/doubles/caffeine.repository.stub';
import { createQueryRunnerStub } from '../../test-utils/doubles/mysql.service.stub';
import { createRedisServiceStub } from '../../test-utils/doubles/redis.service.stub';
import { createTransactionManagerStub } from '../../test-utils/doubles/transaction.manager.stub';
import { createCaffeineIntakeFixture } from '../../test-utils/fixtures/caffeine.fixture';
import { Mock } from '../../test-utils/types';
import { CaffeineRepository } from './caffeine.repository';
import { CaffeineService } from './caffeine.service';
import { CreateCaffeineDto } from './dto/create-caffeine.dto';

type CaffeineServiceDoubles = {
  caffeineRepository: Mock<CaffeineRepository>;
  brandService: Mock<BrandService>;
  redisService: Mock<RedisService>;
  postService: Mock<PostService>;
  txManager: Mock<TransactionManager>;
  queryRunner: jest.Mocked<QueryRunner>;
};

const createCaffeineService = (
  overrides: Partial<CaffeineServiceDoubles> = {},
): CaffeineServiceDoubles & { service: CaffeineService } => {
  const queryRunner = overrides.queryRunner ?? createQueryRunnerStub();
  const caffeineRepository =
    overrides.caffeineRepository ?? createCaffeineRepositoryStub();
  const brandService = overrides.brandService ?? createBrandServiceStub();
  const redisService = overrides.redisService ?? createRedisServiceStub();
  const postService = overrides.postService ?? {
    getPostByIntakeId: jest.fn(),
    deletePost: jest.fn(),
  };
  const txManager =
    overrides.txManager ?? createTransactionManagerStub(queryRunner);

  const service = new CaffeineService(
    caffeineRepository as unknown as CaffeineRepository,
    brandService as unknown as BrandService,
    redisService as unknown as RedisService,
    postService as unknown as PostService,
    txManager as unknown as TransactionManager,
  );

  return {
    service,
    caffeineRepository,
    brandService,
    redisService,
    postService,
    txManager,
    queryRunner,
  };
};

const intakeDto: CreateCaffeineDto = {
  brandId: 'Starbucks',
  caffeine: 200,
  productName: 'Latte',
  size: 'Grande',
};

describe('CaffeineService', () => {
  describe('logIntake', () => {
    it('rejects the intake when the brand cannot be resolved', async () => {
      const doubles = createCaffeineService();
      doubles.brandService.resolveBrandId!.mockResolvedValue(null);

      await expect(
        doubles.service.logIntake('user-1', intakeDto),
      ).rejects.toThrow(BadRequestException);

      expect(doubles.caffeineRepository.insertIntake).not.toHaveBeenCalled();
    });

    it('inserts the intake with the resolved brand and defaulted shot and intensity', async () => {
      const doubles = createCaffeineService();
      doubles.brandService.resolveBrandId!.mockResolvedValue(1);

      await doubles.service.logIntake('user-1', intakeDto);

      expect(doubles.caffeineRepository.insertIntake).toHaveBeenCalledWith(
        {
          user_id: 'user-1',
          brand_id: 1,
          caffeine: 200,
          size: 'Grande',
          shot: 0,
          intensity: '기본',
          product_name: 'Latte',
        },
        doubles.queryRunner,
      );
    });

    it('adds the caffeine to the author daily total and commits', async () => {
      const doubles = createCaffeineService();
      doubles.brandService.resolveBrandId!.mockResolvedValue(1);

      await doubles.service.logIntake('user-1', intakeDto);

      expect(
        doubles.caffeineRepository.updateUserStatsSum,
      ).toHaveBeenCalledWith('user-1', 200, doubles.queryRunner);
      expect(doubles.queryRunner.commitTransaction).toHaveBeenCalled();
    });

    it('returns the id of the new intake', async () => {
      const doubles = createCaffeineService();
      doubles.brandService.resolveBrandId!.mockResolvedValue(1);
      doubles.caffeineRepository.insertIntake!.mockResolvedValue(123);

      const result = await doubles.service.logIntake('user-1', intakeDto);

      expect(result).toBe(123);
    });

    it('invalidates the caches that show the intake after committing', async () => {
      const doubles = createCaffeineService();
      doubles.brandService.resolveBrandId!.mockResolvedValue(1);
      const monthKey = DateUtil.getMonthKey(DateUtil.nowKst());

      await doubles.service.logIntake('user-1', intakeDto);

      expect(doubles.redisService.del).toHaveBeenCalledWith([
        REDIS_KEYS.CAFFEINE.TODAY('user-1'),
        REDIS_KEYS.CAFFEINE.MONTHLY('user-1', monthKey),
        REDIS_KEYS.USER.PROFILE('user-1'),
        REDIS_KEYS.USER.STATS('user-1'),
      ]);
    });

    it('moves the brand ranking up by one', async () => {
      const doubles = createCaffeineService();
      doubles.brandService.resolveBrandId!.mockResolvedValue(1);

      await doubles.service.logIntake('user-1', intakeDto);

      expect(doubles.redisService.zincrby).toHaveBeenCalledWith(
        REDIS_KEYS.BRAND.RANKING_ALL,
        1,
        1,
      );
    });
  });

  describe('deleteIntake', () => {
    it('rejects the deletion when the intake does not exist', async () => {
      const doubles = createCaffeineService();
      doubles.caffeineRepository.findById!.mockResolvedValue(null);

      await expect(
        doubles.service.deleteIntake('user-1', 1),
      ).rejects.toThrow(NotFoundException);

      expect(doubles.caffeineRepository.softDeleteIntake).not.toHaveBeenCalled();
    });

    it('rejects the deletion when the intake belongs to another user', async () => {
      const doubles = createCaffeineService();
      doubles.caffeineRepository.findById!.mockResolvedValue(
        createCaffeineIntakeFixture({ user_id: 'other-user' }),
      );

      await expect(
        doubles.service.deleteIntake('user-1', 1),
      ).rejects.toThrow(UnauthorizedException);

      expect(doubles.caffeineRepository.softDeleteIntake).not.toHaveBeenCalled();
    });

    it('deletes the whole post when the intake has one attached', async () => {
      const doubles = createCaffeineService();
      doubles.caffeineRepository.findById!.mockResolvedValue(
        createCaffeineIntakeFixture({ user_id: 'user-1' }),
      );
      doubles.postService.getPostByIntakeId!.mockResolvedValue('post-123');

      await doubles.service.deleteIntake('user-1', 1);

      expect(doubles.postService.deletePost).toHaveBeenCalledWith(
        'user-1',
        'post-123',
      );
      expect(doubles.caffeineRepository.softDeleteIntake).not.toHaveBeenCalled();
    });

    it('soft-deletes a standalone intake and subtracts its caffeine in one transaction', async () => {
      const doubles = createCaffeineService();
      doubles.caffeineRepository.findById!.mockResolvedValue(
        createCaffeineIntakeFixture({ user_id: 'user-1', caffeine: 150 }),
      );
      doubles.postService.getPostByIntakeId!.mockResolvedValue(null);

      await doubles.service.deleteIntake('user-1', 1);

      expect(doubles.caffeineRepository.softDeleteIntake).toHaveBeenCalledWith(
        1,
        doubles.queryRunner,
      );
      expect(
        doubles.caffeineRepository.updateUserStatsSum,
      ).toHaveBeenCalledWith('user-1', -150, doubles.queryRunner);
      expect(doubles.queryRunner.commitTransaction).toHaveBeenCalled();
    });

    it('moves the brand ranking down for the deleted standalone intake', async () => {
      const doubles = createCaffeineService();
      doubles.caffeineRepository.findById!.mockResolvedValue(
        createCaffeineIntakeFixture({ user_id: 'user-1', brand_id: 4 }),
      );
      doubles.postService.getPostByIntakeId!.mockResolvedValue(null);

      await doubles.service.deleteIntake('user-1', 1);

      expect(doubles.redisService.zincrby).toHaveBeenCalledWith(
        REDIS_KEYS.BRAND.RANKING_ALL,
        -1,
        4,
      );
    });
  });

  describe('getTodayConsumption', () => {
    it('reports an empty day when nothing was logged', async () => {
      const doubles = createCaffeineService();
      doubles.caffeineRepository.findTodayConsumption!.mockResolvedValue(null);

      const result = await doubles.service.getTodayConsumption('user-1');

      expect(result.todayCaffeine).toBe(0);
      expect(result.items).toEqual([]);
    });

    it('returns the aggregated total and the drink items', async () => {
      const doubles = createCaffeineService();
      doubles.caffeineRepository.findTodayConsumption!.mockResolvedValue({
        caffeine_sum: 300,
        cup_count: 2,
        items: [
          { brandName: 'Starbucks', caffeine: 150 },
          { brandName: 'Mega', caffeine: 150 },
        ],
      } as never);

      const result = await doubles.service.getTodayConsumption('user-1');

      expect(result.todayCaffeine).toBe(300);
      expect(result.items).toHaveLength(2);
    });
  });

  describe('getIntakeTrend', () => {
    it('aggregates a weekly trend from the intakes in range', async () => {
      const doubles = createCaffeineService();
      doubles.caffeineRepository.findDetailedIntakesInRange!.mockResolvedValue([
        {
          id: 1,
          caffeine: 450,
          created_at: new Date('2026-05-01T10:00:00Z'),
          brand_id: 1,
          brand_name: 'Starbucks',
        },
        {
          id: 2,
          caffeine: 150,
          created_at: new Date('2026-05-02T10:00:00Z'),
          brand_id: 1,
          brand_name: 'Starbucks',
        },
        {
          id: 3,
          caffeine: 200,
          created_at: new Date('2026-05-02T14:00:00Z'),
          brand_id: 2,
          brand_name: 'Mega',
        },
      ] as never);

      const result = await doubles.service.getIntakeTrend(
        'user-1',
        '2026-05-02',
        'weekly',
      );

      expect(result.metrics.sum).toBe(3);
      expect(result.metrics.totalDays).toBe(2);
      expect(result.threshold.excessiveCount).toBe(1);
      expect(result.threshold.moderateCount).toBe(1);
      expect(result.chart).toHaveLength(7);
    });

    it('ranks brands by the number of cups in the trend', async () => {
      const doubles = createCaffeineService();
      doubles.caffeineRepository.findDetailedIntakesInRange!.mockResolvedValue([
        {
          id: 1,
          caffeine: 450,
          created_at: new Date('2026-05-01T10:00:00Z'),
          brand_id: 1,
          brand_name: 'Starbucks',
        },
        {
          id: 2,
          caffeine: 150,
          created_at: new Date('2026-05-02T10:00:00Z'),
          brand_id: 1,
          brand_name: 'Starbucks',
        },
        {
          id: 3,
          caffeine: 200,
          created_at: new Date('2026-05-02T14:00:00Z'),
          brand_id: 2,
          brand_name: 'Mega',
        },
      ] as never);

      const result = await doubles.service.getIntakeTrend(
        'user-1',
        '2026-05-02',
        'weekly',
      );

      expect(result.ranking[0]).toMatchObject({ brand: 'Starbucks', cups: 2 });
      expect(result.ranking[1]).toMatchObject({ brand: 'Mega', cups: 1 });
    });
  });
});
