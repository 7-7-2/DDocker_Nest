import { CaffeineRepository } from '../../modules/caffeine/caffeine.repository';
import { Mock } from '../types';
import { createQueryRunnerStub } from './mysql.service.stub';

export const createCaffeineRepositoryStub = (): Mock<CaffeineRepository> => ({
  insertIntake: jest.fn(),
  updateUserStatsSum: jest.fn(),
  findTodayConsumption: jest.fn(),
  findMonthlyDetails: jest.fn(),
  softDeleteIntake: jest.fn(),
  findById: jest.fn(),
  findDetailedIntakesInRange: jest.fn(),
  getQueryRunner: jest.fn(() => createQueryRunnerStub()),
});
