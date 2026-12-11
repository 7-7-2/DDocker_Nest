import { HttpStatus, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { UserService } from '../modules/user/user.service';
import { RedisService } from '../providers/redis/redis.service';
import { createConfigServiceStub } from '../test-utils/doubles/config.service.stub';
import { createJwtServiceStub } from '../test-utils/doubles/jwt.service.stub';
import { createRedisServiceStub } from '../test-utils/doubles/redis.service.stub';
import { createUserServiceStub } from '../test-utils/doubles/user.service.stub';
import { createUserRowFixture } from '../test-utils/fixtures/user.fixture';
import { Mock } from '../test-utils/types';
import { AuthService } from './auth.service';
import { OAuthUser } from './interfaces/oauth-user.interface';

type AuthServiceDoubles = {
  jwtService: Mock<JwtService>;
  configService: Mock<ConfigService>;
  userService: Mock<UserService>;
  redisService: Mock<RedisService>;
};

const createAuthService = (
  overrides: Partial<AuthServiceDoubles> = {},
): AuthServiceDoubles & { service: AuthService } => {
  const jwtService = overrides.jwtService ?? createJwtServiceStub();
  const configService = overrides.configService ?? createConfigServiceStub();
  const userService = overrides.userService ?? createUserServiceStub();
  const redisService = overrides.redisService ?? createRedisServiceStub();

  const service = new AuthService(
    jwtService as unknown as JwtService,
    configService as unknown as ConfigService,
    userService as unknown as UserService,
    redisService as unknown as RedisService,
  );

  return { service, jwtService, configService, userService, redisService };
};

const user = createUserRowFixture();
const oauthUser: OAuthUser = {
  email: 'test@example.com',
  provider: 'google',
};

const signAccessAndRefresh = (doubles: AuthServiceDoubles) => {
  doubles.jwtService.signAsync!
    .mockResolvedValueOnce('access-token')
    .mockResolvedValueOnce('refresh-token');
};

describe('AuthService', () => {
  describe('validateToken', () => {
    it('verifies the token with the access secret and returns its payload', async () => {
      const doubles = createAuthService();
      const payload = { sub: 'test-user-uuid' };
      doubles.jwtService.verifyAsync!.mockResolvedValue(payload);

      const result = await doubles.service.validateToken('valid-token');

      expect(doubles.jwtService.verifyAsync).toHaveBeenCalledWith(
        'valid-token',
        { secret: 'test-access-secret' },
      );
      expect(result).toEqual(payload);
    });
  });

  describe('login', () => {
    it('signs a 5 minute access token and a 7 day refresh token for the user', async () => {
      const doubles = createAuthService();
      signAccessAndRefresh(doubles);

      await doubles.service.login(user);

      expect(doubles.jwtService.signAsync).toHaveBeenNthCalledWith(
        1,
        { sub: user.public_id },
        { secret: 'test-access-secret', expiresIn: '5m' },
      );
      expect(doubles.jwtService.signAsync).toHaveBeenNthCalledWith(
        2,
        { sub: user.public_id },
        { secret: 'test-refresh-secret', expiresIn: '7d' },
      );
    });

    it('stores the refresh token under the user key for seven days', async () => {
      const doubles = createAuthService();
      signAccessAndRefresh(doubles);

      await doubles.service.login(user);

      expect(doubles.redisService.set).toHaveBeenCalledWith(
        `refresh_token:${user.public_id}`,
        'refresh-token',
        7 * 24 * 60 * 60,
      );
    });

    it('returns both issued tokens', async () => {
      const doubles = createAuthService();
      signAccessAndRefresh(doubles);

      const result = await doubles.service.login(user);

      expect(result).toEqual({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
      });
    });
  });

  describe('refresh', () => {
    it('rejects a refresh token that does not match the stored one', async () => {
      const doubles = createAuthService();
      doubles.redisService.get!.mockResolvedValue('different-token');

      await expect(
        doubles.service.refresh(user, 'current-token'),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('issues a new token pair when the refresh token matches', async () => {
      const doubles = createAuthService();
      doubles.redisService.get!.mockResolvedValue('valid-refresh-token');
      doubles.jwtService.signAsync!
        .mockResolvedValueOnce('new-access-token')
        .mockResolvedValueOnce('new-refresh-token');

      const result = await doubles.service.refresh(user, 'valid-refresh-token');

      expect(result.accessToken).toBe('new-access-token');
      expect(doubles.redisService.set).toHaveBeenCalledWith(
        `refresh_token:${user.public_id}`,
        'new-refresh-token',
        7 * 24 * 60 * 60,
      );
    });
  });

  describe('processOAuthLogin', () => {
    it('logs the existing user in and answers with 200 and a token pair', async () => {
      const doubles = createAuthService();
      doubles.userService.findByEmailAndProvider!.mockResolvedValue(user);
      signAccessAndRefresh(doubles);

      const result = await doubles.service.processOAuthLogin(oauthUser);

      expect(result.status).toBe(HttpStatus.OK);
      expect(result.accessToken).toBe('access-token');
      expect(result.refreshToken).toBe('refresh-token');
    });

    it('hands over a signup token for 15 minutes when the user is new', async () => {
      const doubles = createAuthService();
      doubles.userService.findByEmailAndProvider!.mockResolvedValue(null);

      const result = await doubles.service.processOAuthLogin(oauthUser);

      expect(result.status).toBe(HttpStatus.CREATED);
      expect(result.socialEmail).toBe('test@example.com');
      expect(doubles.redisService.set).toHaveBeenCalledWith(
        'auth_handover:test-nanoid',
        oauthUser,
        900,
      );
    });
  });
});
