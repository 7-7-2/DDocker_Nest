import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ConfigService } from '@nestjs/config';
import { DynamoDbService } from '../../providers/dynamodb/dynamodb.service';
import { RedisService } from '../../providers/redis/redis.service';
import { RedisStreamService } from '../../providers/redis/redis-stream.service';
import { createConfigServiceStub } from '../../test-utils/doubles/config.service.stub';
import { createDynamoDbServiceStub } from '../../test-utils/doubles/dynamodb.service.stub';
import { createRedisServiceStub } from '../../test-utils/doubles/redis.service.stub';
import { createRedisStreamServiceStub } from '../../test-utils/doubles/redis-stream.stub';
import { createUserServiceStub } from '../../test-utils/doubles/user.service.stub';
import { Mock } from '../../test-utils/types';
import { UserService } from '../user/user.service';
import { NotificationConsumer } from './notification.consumer';

type NotificationConsumerDoubles = {
  redisService: Mock<RedisService>;
  redisStreamService: Mock<RedisStreamService>;
  dynamoDbService: Mock<DynamoDbService>;
  configService: Mock<ConfigService>;
  userService: Mock<UserService>;
};

const createNotificationConsumer = (
  overrides: Partial<NotificationConsumerDoubles> = {},
): NotificationConsumerDoubles & { consumer: NotificationConsumer } => {
  const redisService = overrides.redisService ?? createRedisServiceStub();
  const redisStreamService =
    overrides.redisStreamService ?? createRedisStreamServiceStub();
  const dynamoDbService =
    overrides.dynamoDbService ?? createDynamoDbServiceStub();
  const configService = overrides.configService ?? createConfigServiceStub();
  const userService = overrides.userService ?? createUserServiceStub();

  const consumer = new NotificationConsumer(
    redisService as unknown as RedisService,
    redisStreamService as unknown as RedisStreamService,
    dynamoDbService as unknown as DynamoDbService,
    configService as unknown as ConfigService,
    userService as unknown as UserService,
  );

  return {
    consumer,
    redisService,
    redisStreamService,
    dynamoDbService,
    configService,
    userService,
  };
};

const msgId = '12345-0';
const fields = [
  'receiverId',
  'user-target',
  'senderId',
  'user-sender',
  'senderNickname',
  'CoolCat',
  'type',
  'like',
  'postId',
  'post-99',
];

const setUpNewNotification = (doubles: NotificationConsumerDoubles) => {
  doubles.userService.getLastNotiRead!.mockResolvedValue(
    new Date('2024-01-01T00:00:00Z'),
  );
  (doubles.dynamoDbService.db!.send as jest.Mock).mockResolvedValue({});
};

describe('NotificationConsumer', () => {
  describe('processMessage', () => {
    it('writes the notification row with a duplicate guard', async () => {
      const doubles = createNotificationConsumer();
      setUpNewNotification(doubles);

      await doubles.consumer.processMessage(msgId, fields);

      const [command] = (doubles.dynamoDbService.db!.send as jest.Mock).mock
        .calls[0] as [PutCommand];
      expect(command).toBeInstanceOf(PutCommand);
      expect(command.input).toMatchObject({
        TableName: 'Notifications',
        ConditionExpression: 'attribute_not_exists(notificationId)',
        Item: {
          notificationId: msgId,
          receiverId: 'user-target',
          senderId: 'user-sender',
          senderNickname: 'CoolCat',
          type: 'like',
          postId: 'post-99',
        },
      });
    });

    it('signals the receiver over pubsub with an unread notification', async () => {
      const doubles = createNotificationConsumer();
      setUpNewNotification(doubles);

      await doubles.consumer.processMessage(msgId, fields);

      expect(doubles.redisService.publish).toHaveBeenCalledWith(
        'notifications:user-target',
        expect.objectContaining({
          notificationId: msgId,
          type: 'like',
          senderNickname: 'CoolCat',
          isRead: false,
        }),
      );
    });

    it('acknowledges the stream entry once it is stored', async () => {
      const doubles = createNotificationConsumer();
      setUpNewNotification(doubles);

      await doubles.consumer.processMessage(msgId, fields);

      expect(doubles.redisStreamService.xack).toHaveBeenCalledWith(
        'notifications',
        'nestconsumer',
        msgId,
      );
    });

    it('acknowledges the stream entry even when the notification already exists', async () => {
      const doubles = createNotificationConsumer();
      setUpNewNotification(doubles);
      const duplicate = new Error('Duplicate');
      duplicate.name = 'ConditionalCheckFailedException';
      (doubles.dynamoDbService.db!.send as jest.Mock).mockRejectedValue(
        duplicate,
      );

      await doubles.consumer.processMessage(msgId, fields);

      expect(doubles.redisStreamService.xack).toHaveBeenCalledWith(
        'notifications',
        'nestconsumer',
        msgId,
      );
    });
  });
});
