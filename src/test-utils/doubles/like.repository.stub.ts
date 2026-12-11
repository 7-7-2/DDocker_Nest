import { LikeRepository } from '../../modules/like/like.repository';
import { Mock } from '../types';
import { createQueryRunnerStub } from './mysql.service.stub';

export const createLikeRepositoryStub = (): Mock<LikeRepository> => ({
  insertLike: jest.fn(),
  deleteLike: jest.fn(),
  findLike: jest.fn(),
  updateLikeCount: jest.fn(),
  getQueryRunner: jest.fn(() => createQueryRunnerStub()),
});
