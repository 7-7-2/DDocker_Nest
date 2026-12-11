import { CommentRepository } from '../../modules/comment/comment.repository';
import { Mock } from '../types';
import { createQueryRunnerStub } from './mysql.service.stub';

export const createCommentRepositoryStub = (): Mock<CommentRepository> => ({
  insertComment: jest.fn(),
  insertReply: jest.fn(),
  incrementCommentCount: jest.fn(),
  decrementCommentCount: jest.fn(),
  softDeleteComment: jest.fn(),
  softDeleteReply: jest.fn(),
  findCommentsByPost: jest.fn(),
  findRepliesByComment: jest.fn(),
  checkDeletionPermission: jest.fn(),
  getQueryRunner: jest.fn(() => createQueryRunnerStub()),
});
