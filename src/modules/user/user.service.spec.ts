import {
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { QueryRunner } from 'typeorm';
import { AuthService } from '../../auth/auth.service';
import { TransactionManager } from '../../common/database/transaction.manager';
import { REDIS_KEYS } from '../../common/constants/redis-keys';
import { RedisService } from '../../providers/redis/redis.service';
import { BrandService } from '../brand/brand.service';
import { createBrandServiceStub } from '../../test-utils/doubles/brand.service.stub';
import { createQueryRunnerStub } from '../../test-utils/doubles/mysql.service.stub';
import { createRedisServiceStub } from '../../test-utils/doubles/redis.service.stub';
import { createTransactionManagerStub } from '../../test-utils/doubles/transaction.manager.stub';
import { createUserRepositoryStub } from '../../test-utils/doubles/user.repository.stub';
import { createUserRowFixture } from '../../test-utils/fixtures/user.fixture';
import { Mock } from '../../test-utils/types';
import { CreateUserDto } from './dto/create-user.dto';
import { UserRepository } from './user.repository';
import { UserService } from './user.service';

type UserServiceDoubles = {
  userRepository: Mock<UserRepository>;
  redisService: Mock<RedisService>;
  brandService: Mock<BrandService>;
  authService: Mock<AuthService>;
  txManager: Mock<TransactionManager>;
  queryRunner: jest.Mocked<QueryRunner>;
};

const createUserService = (
  overrides: Partial<UserServiceDoubles> = {},
): UserServiceDoubles & { service: UserService } => {
  const queryRunner = overrides.queryRunner ?? createQueryRunnerStub();
  const userRepository = overrides.userRepository ?? createUserRepositoryStub();
  const redisService = overrides.redisService ?? createRedisServiceStub();
  const brandService = overrides.brandService ?? createBrandServiceStub();
  const authService = overrides.authService ?? { login: jest.fn() };
  const txManager =
    overrides.txManager ?? createTransactionManagerStub(queryRunner);

  const service = new UserService(
    userRepository as unknown as UserRepository,
    redisService as unknown as RedisService,
    brandService as unknown as BrandService,
    authService as unknown as AuthService,
    txManager as unknown as TransactionManager,
  );

  return {
    service,
    userRepository,
    redisService,
    brandService,
    authService,
    txManager,
    queryRunner,
  };
};

const dto: CreateUserDto = {
  socialToken: 'handover-123',
  userId: 'new-user-id',
  nickname: 'NewUser',
  brand: 'Starbucks',
  profileUrl: 'http://img.com',
  aboutMe: 'Hello',
};

const oauthUser = { email: 'test@test.com', provider: 'google' };

const setUpSuccessfulInit = (
  doubles: UserServiceDoubles & { service: UserService },
) => {
  doubles.redisService.get!.mockResolvedValue(oauthUser);
  doubles.brandService.resolveBrandId!.mockResolvedValue(10);
  doubles.userRepository.findByPublicId!.mockResolvedValue(
    createUserRowFixture(),
  );
  doubles.authService.login!.mockResolvedValue({
    accessToken: 'at',
    refreshToken: 'rt',
  });
};

describe('UserService', () => {
  describe('setUserInit', () => {
    it('rejects the handover and writes nothing when the social token has expired', async () => {
      const doubles = createUserService();
      doubles.redisService.get!.mockResolvedValue(null);

      await expect(doubles.service.setUserInit(dto)).rejects.toThrow(
        UnauthorizedException,
      );

      expect(doubles.userRepository.insertUser).not.toHaveBeenCalled();
    });

    it('rejects the profile when the favourite brand is unknown', async () => {
      const doubles = createUserService();
      doubles.redisService.get!.mockResolvedValue(oauthUser);
      doubles.brandService.resolveBrandId!.mockResolvedValue(null);

      await expect(doubles.service.setUserInit(dto)).rejects.toThrow(
        BadRequestException,
      );

      expect(doubles.userRepository.insertUser).not.toHaveBeenCalled();
    });

    it('inserts the profile with the handover email, provider and favourite brand', async () => {
      const doubles = createUserService();
      setUpSuccessfulInit(doubles);

      await doubles.service.setUserInit(dto);

      expect(doubles.userRepository.insertUser).toHaveBeenCalledWith(
        {
          public_id: 'new-user-id',
          useremail: 'test@test.com',
          nickname: 'NewUser',
          fav_brand_id: 10,
          profile_url: 'http://img.com',
          bio: 'Hello',
          social: 'google',
          visibility: 1,
        },
        doubles.queryRunner,
      );
    });

    it('creates the initial stats row and commits the transaction', async () => {
      const doubles = createUserService();
      setUpSuccessfulInit(doubles);

      await doubles.service.setUserInit(dto);

      expect(doubles.userRepository.insertInitStats).toHaveBeenCalledWith(
        'new-user-id',
        doubles.queryRunner,
      );
      expect(doubles.queryRunner.commitTransaction).toHaveBeenCalled();
    });

    it('burns the handover token once the profile is committed', async () => {
      const doubles = createUserService();
      setUpSuccessfulInit(doubles);

      await doubles.service.setUserInit(dto);

      expect(doubles.redisService.del).toHaveBeenCalledWith(
        'auth_handover:handover-123',
      );
    });

    it('returns the issued tokens with a bearer prefix on the access token', async () => {
      const doubles = createUserService();
      setUpSuccessfulInit(doubles);

      const result = await doubles.service.setUserInit(dto);

      expect(result).toEqual({
        accessToken: 'Bearer at',
        refreshToken: 'rt',
      });
    });

    it('rolls back, releases the connection and reports a server error when the insert fails', async () => {
      const doubles = createUserService();
      setUpSuccessfulInit(doubles);
      doubles.userRepository.insertUser!.mockRejectedValue(new Error('DB Error'));

      await expect(doubles.service.setUserInit(dto)).rejects.toThrow(
        InternalServerErrorException,
      );

      expect(doubles.queryRunner.rollbackTransaction).toHaveBeenCalled();
      expect(doubles.queryRunner.release).toHaveBeenCalled();
    });
  });

  describe('getUserInfo', () => {
    it('merges the row, its caffeine sum and the brand name into the response', async () => {
      const doubles = createUserService();
      doubles.userRepository.findUserWithStats!.mockResolvedValue({
        ...createUserRowFixture(),
        sum: 500,
      });
      doubles.brandService.resolveBrandName!.mockResolvedValue('Starbucks');

      const result = await doubles.service.getUserInfo('user-id');

      expect(result.nickname).toBe('TestUser');
      expect(result.sum).toBe(500);
      expect(result.brand).toBe('Starbucks');
    });

    it('reports a missing user instead of returning an empty response', async () => {
      const doubles = createUserService();
      doubles.userRepository.findUserWithStats!.mockResolvedValue(null);

      await expect(doubles.service.getUserInfo('ghost')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('patchUserProfile', () => {
    it('patches the profile with the resolved brand id', async () => {
      const doubles = createUserService();
      doubles.brandService.resolveBrandId!.mockResolvedValue(20);

      await doubles.service.patchUserProfile('user-id', {
        nickname: 'Updated',
        brand: 'Mega',
      });

      expect(doubles.userRepository.patchUserProfile).toHaveBeenCalledWith(
        'user-id',
        { nickname: 'Updated', fav_brand_id: 20 },
      );
    });

    it('evicts the cached profile after patching', async () => {
      const doubles = createUserService();
      doubles.brandService.resolveBrandId!.mockResolvedValue(20);

      await doubles.service.patchUserProfile('user-id', {
        nickname: 'Updated',
        brand: 'Mega',
      });

      expect(doubles.redisService.del).toHaveBeenCalledWith(
        REDIS_KEYS.USER.PROFILE('user-id'),
      );
    });
  });
});
