import { REDIS_KEYS } from '../../common/constants/redis-keys';
import { PostLikedEvent } from '../../common/events/interaction.events';
import { RedisService } from '../../providers/redis/redis.service';
import { createRedisServiceStub } from '../../test-utils/doubles/redis.service.stub';
import { Mock } from '../../test-utils/types';
import { NotificationService } from '../notification/notification.service';
import { InteractionListener } from './interaction.listener';

type InteractionListenerDoubles = {
  redisService: Mock<RedisService>;
  notificationService: Mock<NotificationService>;
};

const createInteractionListener = (
  overrides: Partial<InteractionListenerDoubles> = {},
): InteractionListenerDoubles & { listener: InteractionListener } => {
  const redisService = overrides.redisService ?? createRedisServiceStub();
  const notificationService = overrides.notificationService ?? {
    pushNotification: jest.fn(),
  };

  const listener = new InteractionListener(
    redisService as unknown as RedisService,
    notificationService as unknown as NotificationService,
  );

  return { listener, redisService, notificationService };
};

describe('InteractionListener', () => {
  describe('handlePostLiked', () => {
    it('drops the cached stats of the liked post', async () => {
      const doubles = createInteractionListener();

      await doubles.listener.handlePostLiked(
        new PostLikedEvent('user-1', 'liker', 'post-1', 'owner-1'),
      );

      expect(doubles.redisService.del).toHaveBeenCalledWith(
        REDIS_KEYS.POST.STATS('post-1'),
      );
    });

    it('notifies the post owner with the liker details', async () => {
      const doubles = createInteractionListener();

      await doubles.listener.handlePostLiked(
        new PostLikedEvent('user-1', 'liker', 'post-1', 'owner-1'),
      );

      expect(doubles.notificationService.pushNotification).toHaveBeenCalledWith(
        'owner-1',
        expect.objectContaining({
          type: 'like',
          senderId: 'user-1',
          senderNickname: 'liker',
          postId: 'post-1',
        }),
      );
    });

    it('stays silent when the owner likes their own post', async () => {
      const doubles = createInteractionListener();

      await doubles.listener.handlePostLiked(
        new PostLikedEvent('owner-1', 'liker', 'post-1', 'owner-1'),
      );

      expect(doubles.redisService.del).toHaveBeenCalledWith(
        REDIS_KEYS.POST.STATS('post-1'),
      );
      expect(
        doubles.notificationService.pushNotification,
      ).not.toHaveBeenCalled();
    });
  });
});
