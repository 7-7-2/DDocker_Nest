import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ConfigService } from '@nestjs/config';
import { MessageEvent } from '@nestjs/common';
import { firstValueFrom, of } from 'rxjs';
import { DynamoDbService } from '../../providers/dynamodb/dynamodb.service';
import { RedisPubSubService } from '../../providers/redis/redis-pubsub.service';
import { RedisStreamService } from '../../providers/redis/redis-stream.service';
import { createConfigServiceStub } from '../../test-utils/doubles/config.service.stub';
import { createDynamoDbServiceStub } from '../../test-utils/doubles/dynamodb.service.stub';
import {
  createRedisPubSubServiceStub,
  createRedisStreamServiceStub,
} from '../../test-utils/doubles/redis-stream.stub';
import { createUserServiceStub } from '../../test-utils/doubles/user.service.stub';
import { Mock } from '../../test-utils/types';
import { UserService } from '../user/user.service';
import { NotificationPayloadDto } from './dto/notification-payload.dto';
import { NotificationService } from './notification.service';

type NotificationServiceDoubles = {
  redisStreamService: Mock<RedisStreamService>;
  redisPubSubService: Mock<RedisPubSubService>;
  dynamoDbService: Mock<DynamoDbService>;
  configService: Mock<ConfigService>;
  userService: Mock<UserService>;
};

const createNotificationService = (
  overrides: Partial<NotificationServiceDoubles> = {},
): NotificationServiceDoubles & { service: NotificationService } => {
  const redisStreamService =
    overrides.redisStreamService ?? createRedisStreamServiceStub();
  const redisPubSubService =
    overrides.redisPubSubService ?? createRedisPubSubServiceStub();
  const dynamoDbService =
    overrides.dynamoDbService ?? createDynamoDbServiceStub();
  const configService = overrides.configService ?? createConfigServiceStub();
  const userService = overrides.userService ?? createUserServiceStub();

  const service = new NotificationService(
    redisStreamService as unknown as RedisStreamService,
    redisPubSubService as unknown as RedisPubSubService,
    dynamoDbService as unknown as DynamoDbService,
    configService as unknown as ConfigService,
    userService as unknown as UserService,
  );

  return {
    service,
    redisStreamService,
    redisPubSubService,
    dynamoDbService,
    configService,
    userService,
  };
};

const payload: NotificationPayloadDto = {
  type: 'like',
  senderId: 'u1',
  senderNickname: 'nick',
  time: '2024-01-01',
};

describe('NotificationService', () => {
  describe('pushNotification', () => {
    it('appends the notification to the stream with the receiver id attached', async () => {
      const doubles = createNotificationService();

      await doubles.service.pushNotification('receiver-1', payload);

      expect(doubles.redisStreamService.xadd).toHaveBeenCalledWith(
        'notifications',
        '*',
        {
          receiverId: 'receiver-1',
          type: 'like',
          senderId: 'u1',
          senderNickname: 'nick',
          time: '2024-01-01',
        },
        1000,
      );
    });
  });

  describe('getNotificationStream', () => {
    it('subscribes to the channel of the requesting user', () => {
      const doubles = createNotificationService();
      doubles.redisPubSubService.fromChannel!.mockReturnValue(
        of({} as MessageEvent),
      );

      doubles.service.getNotificationStream('user-1');

      expect(doubles.redisPubSubService.fromChannel).toHaveBeenCalledWith(
        'notifications:user-1',
      );
    });

    it('forwards the events published on that channel', async () => {
      const doubles = createNotificationService();
      const event = { data: { type: 'like', text: 'hello' } } as MessageEvent;
      doubles.redisPubSubService.fromChannel!.mockReturnValue(of(event));

      const received = await firstValueFrom(
        doubles.service.getNotificationStream('user-1'),
      );

      expect(received).toEqual(event);
    });
  });

  describe('getHistory', () => {
    it('queries the receivers index newest first within the requested limit', async () => {
      const doubles = createNotificationService();
      doubles.userService.getLastNotiRead!.mockResolvedValue(
        new Date('2024-01-01T00:00:00Z'),
      );
      (doubles.dynamoDbService.db!.send as jest.Mock).mockResolvedValue({
        Items: [],
      });

      await doubles.service.getHistory('user-1', 10);

      const [command] = (doubles.dynamoDbService.db!.send as jest.Mock).mock
        .calls[0] as [QueryCommand];
      expect(command).toBeInstanceOf(QueryCommand);
      expect(command.input).toMatchObject({
        TableName: 'Notifications',
        IndexName: 'receiverId-timestamp-index',
        ExpressionAttributeValues: { ':rid': 'user-1' },
        ScanIndexForward: false,
        Limit: 10,
      });
    });

    it('returns the stored notifications and marks the new ones unread', async () => {
      const doubles = createNotificationService();
      doubles.userService.getLastNotiRead!.mockResolvedValue(
        new Date('2024-01-01T00:00:00Z'),
      );
      (doubles.dynamoDbService.db!.send as jest.Mock).mockResolvedValue({
        Items: [
          {
            notificationId: 'msg-1',
            receiverId: 'user-1',
            type: 'follow',
            senderId: 'u2',
            senderNickname: 'friend',
            timestamp: '2024-01-02T10:00:00Z',
          },
        ],
      });

      const result = await doubles.service.getHistory('user-1', 10);

      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        notificationId: 'msg-1',
        type: 'follow',
        senderNickname: 'friend',
        isRead: false,
      });
    });
  });
});
