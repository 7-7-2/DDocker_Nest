import { NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { QueryRunner } from 'typeorm';
import {
  CommentCreatedEvent,
  CommentDeletedEvent,
} from '../../common/events/interaction.events';
import { TransactionManager } from '../../common/database/transaction.manager';
import { RedisService } from '../../providers/redis/redis.service';
import { createCommentRepositoryStub } from '../../test-utils/doubles/comment.repository.stub';
import { createQueryRunnerStub } from '../../test-utils/doubles/mysql.service.stub';
import { createPostRepositoryStub } from '../../test-utils/doubles/post.repository.stub';
import { createRedisServiceStub } from '../../test-utils/doubles/redis.service.stub';
import { createTransactionManagerStub } from '../../test-utils/doubles/transaction.manager.stub';
import { createPostDetailRowFixture } from '../../test-utils/fixtures/post.fixture';
import { Mock } from '../../test-utils/types';
import { PostRepository } from '../post/post.repository';
import { CommentRepository } from './comment.repository';
import { CommentService } from './comment.service';

type CommentServiceDoubles = {
  commentRepository: Mock<CommentRepository>;
  postRepository: Mock<PostRepository>;
  redisService: Mock<RedisService>;
  eventEmitter: Mock<EventEmitter2>;
  txManager: Mock<TransactionManager>;
  queryRunner: jest.Mocked<QueryRunner>;
};

const createCommentService = (
  overrides: Partial<CommentServiceDoubles> = {},
): CommentServiceDoubles & { service: CommentService } => {
  const queryRunner = overrides.queryRunner ?? createQueryRunnerStub();
  const commentRepository =
    overrides.commentRepository ?? createCommentRepositoryStub();
  const postRepository = overrides.postRepository ?? createPostRepositoryStub();
  const redisService = overrides.redisService ?? createRedisServiceStub();
  const eventEmitter = overrides.eventEmitter ?? { emit: jest.fn() };
  const txManager =
    overrides.txManager ?? createTransactionManagerStub(queryRunner);

  const service = new CommentService(
    commentRepository as unknown as CommentRepository,
    postRepository as unknown as PostRepository,
    redisService as unknown as RedisService,
    eventEmitter as unknown as EventEmitter2,
    txManager as unknown as TransactionManager,
  );

  return {
    service,
    commentRepository,
    postRepository,
    redisService,
    eventEmitter,
    txManager,
    queryRunner,
  };
};

const commentDto = { postId: 'post-1', content: 'Great post!' };

describe('CommentService', () => {
  describe('createComment', () => {
    it('rejects the comment when the post does not exist', async () => {
      const doubles = createCommentService();
      doubles.postRepository.findPostDetail!.mockResolvedValue(null);

      await expect(
        doubles.service.createComment('user-1', 'nick', commentDto),
      ).rejects.toThrow(NotFoundException);

      expect(doubles.commentRepository.insertComment).not.toHaveBeenCalled();
    });

    it('inserts the comment and increments the post comment count in one transaction', async () => {
      const doubles = createCommentService();
      doubles.postRepository.findPostDetail!.mockResolvedValue(
        createPostDetailRowFixture({ user_id: 'post-owner' }),
      );

      await doubles.service.createComment('user-1', 'nick-1', commentDto);

      expect(doubles.commentRepository.insertComment).toHaveBeenCalledWith(
        { user_id: 'user-1', post_id: 'post-1', content: 'Great post!' },
        doubles.queryRunner,
      );
      expect(
        doubles.commentRepository.incrementCommentCount,
      ).toHaveBeenCalledWith('post-1', doubles.queryRunner);
      expect(doubles.queryRunner.commitTransaction).toHaveBeenCalled();
    });

    it('announces the comment to the post owner', async () => {
      const doubles = createCommentService();
      doubles.postRepository.findPostDetail!.mockResolvedValue(
        createPostDetailRowFixture({ user_id: 'post-owner' }),
      );

      await doubles.service.createComment('user-1', 'nick-1', commentDto);

      expect(doubles.eventEmitter.emit).toHaveBeenCalledWith(
        'comment.created',
        new CommentCreatedEvent(
          'user-1',
          'nick-1',
          'post-1',
          'post-owner',
          'Great post!',
        ),
      );
    });
  });

  describe('deleteComment', () => {
    const deleteDto = { commentId: 1, postId: 'post-1' };

    it('soft-deletes the comment and decrements the post comment count in one transaction', async () => {
      const doubles = createCommentService();

      await doubles.service.deleteComment('user-1', deleteDto);

      expect(doubles.commentRepository.softDeleteComment).toHaveBeenCalledWith(
        1,
        'post-1',
        doubles.queryRunner,
      );
      expect(
        doubles.commentRepository.decrementCommentCount,
      ).toHaveBeenCalledWith('post-1', doubles.queryRunner);
      expect(doubles.queryRunner.commitTransaction).toHaveBeenCalled();
    });

    it('announces the deleted comment', async () => {
      const doubles = createCommentService();

      await doubles.service.deleteComment('user-1', deleteDto);

      expect(doubles.eventEmitter.emit).toHaveBeenCalledWith(
        'comment.deleted',
        new CommentDeletedEvent('post-1', 1),
      );
    });
  });
});
